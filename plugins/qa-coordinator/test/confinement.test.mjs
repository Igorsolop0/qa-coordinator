import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { confinePath, projectDirectory, writeRunOutput } from "../mcp/providers.mjs";

const here = resolve(fileURLToPath(import.meta.url), "..");
const serverPath = resolve(here, "../mcp/server.mjs");
const scriptPath = resolve(here, "../skills/qa-coordinator/scripts/ask-model.mjs");
const nodeDir = dirname(process.execPath);
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

function makeSandbox(limits = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-conf-")));
  const home = join(top, "home");
  const run = join(home, "runs");
  const project = join(top, "project");
  const outside = join(top, "outside");
  for (const dir of [home, run, project, outside]) mkdirSync(dir, { recursive: true });

  const marker = join(top, "backend-calls.log");
  const cli = join(top, "mock-cli");
  writeFileSync(cli, `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const chunks = [];
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("end", () => {
  appendFileSync(${JSON.stringify(marker)}, "call:" + process.argv.slice(2).join("|") + "\\n");
  process.stdout.write("MOCK_OK:" + process.argv.slice(2).join("|") + "::" + chunks.join("").trim());
});
`);
  chmodSync(cli, 0o755);
  const whereCli = join(top, "where-cli");
  writeFileSync(whereCli, `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => process.stdout.write("CWD:" + process.cwd()));
`);
  chmodSync(whereCli, 0o755);

  const config = join(top, "models.json");
  writeFileSync(config, JSON.stringify({
    replace_defaults: true,
    limits,
    profiles: {
      mock: {
        family: "openai",
        backends: [{
          id: "mock-cli",
          transport: "cli",
          command: cli,
          args: [],
          promptMode: "stdin",
          imageFlag: "--file",
          supportsImages: true,
          family: "openai",
        }],
      },
      where: {
        family: "openai",
        backends: [{ id: "where-cli", transport: "cli", command: whereCli, args: [], promptMode: "stdin", family: "openai" }],
      },
    },
  }));

  const env = {
    PATH: nodeDir,
    HOME: home,
    QA_COORDINATOR_RUN_DIR: run,
    QA_COORDINATOR_PROJECT_DIR: project,
    QA_COORDINATOR_CONFIG: config,
  };
  const backendCalls = () => (existsSync(marker) ? readFileSync(marker, "utf8").split("\n").filter(Boolean) : []);
  return { top, home, run, project, outside, env, backendCalls, cleanup: () => rmSync(top, { recursive: true, force: true }) };
}

function spawnMcpServer(env, cwd) {
  const child = spawn(process.execPath, [serverPath], { env, cwd, stdio: ["pipe", "pipe", "pipe"] });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    const waiter = pending.get(msg.id);
    if (waiter) {
      pending.delete(msg.id);
      waiter(msg);
    }
  });
  const rpc = (method, params = {}) => new Promise((resolvePromise, rejectPromise) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      rejectPromise(new Error(`RPC ${method} timed out`));
    }, 8000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolvePromise(msg);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const ask = async (args) => {
    const res = await rpc("tools/call", { name: "ask_model", arguments: { profile: "mock", prompt: "review", ...args } });
    const text = res.result.content[0].text;
    return res.result.isError ? { error: text } : JSON.parse(text);
  };
  const close = () => {
    rl.close();
    child.kill("SIGTERM");
  };
  return { rpc, ask, close };
}

function runScript(sb, args, cwd = sb.project) {
  return spawnSync(process.execPath, [scriptPath, ...args], { cwd, env: sb.env, encoding: "utf8" });
}

test("confinePath rejects symlinks that lead outside the roots, dangling or not", () => {
  const sb = makeSandbox();
  try {
    symlinkSync(join(sb.outside, "target.md"), join(sb.run, "link.md"));
    assert.throws(() => confinePath(join(sb.run, "link.md"), [sb.run]), /outside the allowed/);
    assert.throws(() => confinePath("link.md", [sb.run]), /outside the allowed/);

    symlinkSync(join(sb.outside, "newdir"), join(sb.run, "dangling-dir"));
    assert.throws(() => confinePath(join(sb.run, "dangling-dir", "x.md"), [sb.run]), /outside the allowed/);

    symlinkSync(sb.outside, join(sb.run, "outdir"));
    assert.throws(() => confinePath(join(sb.run, "outdir", "x.md"), [sb.run]), /outside the allowed/);

    symlinkSync("missing/../outdir/x.md", join(sb.run, "hidden.md"));
    assert.throws(() => confinePath(join(sb.run, "hidden.md"), [sb.run]), /outside the allowed/);

    symlinkSync("loop-b", join(sb.run, "loop-a"));
    symlinkSync("loop-a", join(sb.run, "loop-b"));
    assert.throws(() => confinePath(join(sb.run, "loop-a", "x.md"), [sb.run]), /too many symbolic links/);

    mkdirSync(join(sb.run, "sub"));
    symlinkSync(join(sb.run, "sub"), join(sb.run, "inner"));
    assert.equal(confinePath(join(sb.run, "inner", "x.md"), [sb.run]), join(sb.run, "sub", "x.md"));
    assert.equal(confinePath(join(sb.run, "new.md"), [sb.run]), join(sb.run, "new.md"));
  } finally {
    sb.cleanup();
  }
});

test("confinePath keeps a symlinked root, accepts ..names, resolves relative paths and ~/", () => {
  const sb = makeSandbox();
  try {
    const realRoot = join(sb.top, "real-root");
    const aliasRoot = join(sb.top, "alias-root");
    mkdirSync(realRoot);
    symlinkSync(realRoot, aliasRoot);
    assert.equal(confinePath(join(aliasRoot, "a", "out.md"), [aliasRoot]), join(realRoot, "a", "out.md"));

    assert.equal(confinePath(join(sb.run, "..notes.md"), [sb.run]), join(sb.run, "..notes.md"));
    assert.throws(() => confinePath(join(sb.run, "..", "x.md"), [sb.run]), /outside the allowed/);

    assert.equal(confinePath("reviews/a.md", [sb.run]), join(sb.run, "reviews", "a.md"));
    assert.equal(confinePath("a.md", [sb.run, sb.project], { base: sb.project }), join(sb.project, "a.md"));

    const env = { HOME: sb.home };
    assert.equal(confinePath("~/runs/a.md", [sb.run], { env }), join(sb.run, "a.md"));
    assert.throws(() => confinePath("~/elsewhere.md", [sb.run], { env }), /outside the allowed/);
  } finally {
    sb.cleanup();
  }
});

test("projectDirectory comes from QA_COORDINATOR_PROJECT_DIR or the start cwd", () => {
  assert.equal(projectDirectory({ QA_COORDINATOR_PROJECT_DIR: "/some/project" }), "/some/project");
  assert.equal(projectDirectory({}), process.cwd());
});

test("ask_model output_path: dangling symlink is rejected before the backend runs (stdio server)", async () => {
  const sb = makeSandbox({ max_calls_per_run: 1 });
  symlinkSync(join(sb.outside, "target.md"), join(sb.run, "link.md"));
  writeFileSync(join(sb.run, "kept.md"), "original\n");
  symlinkSync(join(sb.run, "kept.md"), join(sb.run, "inner-link.md"));
  const mcp = spawnMcpServer(sb.env);
  try {
    const dangling = await mcp.ask({ output_path: "link.md", run_id: "r1" });
    assert.match(dangling.error, /outside the allowed/);
    const absolute = await mcp.ask({ output_path: join(sb.run, "link.md"), run_id: "r1" });
    assert.match(absolute.error, /outside the allowed/);
    const leafLink = await mcp.ask({ output_path: "inner-link.md", run_id: "r1" });
    assert.match(leafLink.error, /symbolic link/);
    const escape = await mcp.ask({ output_path: join(sb.outside, "new", "out.md"), run_id: "r1" });
    assert.match(escape.error, /outside the allowed/);
    assert.equal(existsSync(join(sb.outside, "target.md")), false);
    assert.equal(existsSync(join(sb.outside, "new")), false);
    assert.equal(readFileSync(join(sb.run, "kept.md"), "utf8"), "original\n");
    assert.deepEqual(sb.backendCalls(), []);

    const relative = await mcp.ask({ output_path: "reviews/ok.md", run_id: "r1" });
    assert.equal(relative.saved_to, join(sb.run, "reviews", "ok.md"));
    assert.equal(readFileSync(relative.saved_to, "utf8"), "MOCK_OK:::review\n");

    const tilde = await mcp.ask({ output_path: "~/runs/tilde.md", run_id: "r2" });
    assert.equal(tilde.saved_to, join(sb.run, "tilde.md"));

    const dotted = await mcp.ask({ output_path: "..notes.md", run_id: "r3" });
    assert.equal(dotted.saved_to, join(sb.run, "..notes.md"));
    assert.equal(sb.backendCalls().length, 3);
  } finally {
    mcp.close();
    sb.cleanup();
  }
});

test("ask_model cwd and images: the project root never comes from the tool cwd (stdio server)", async () => {
  const sb = makeSandbox();
  writeFileSync(join(sb.outside, "secret.png"), PNG);
  mkdirSync(join(sb.project, "sub"));
  writeFileSync(join(sb.project, "sub", "shot.png"), PNG);
  symlinkSync(join(sb.outside, "secret.png"), join(sb.project, "linked.png"));
  const mcp = spawnMcpServer(sb.env);
  try {
    const rootCwd = await mcp.ask({ cwd: "/", images: [join(sb.outside, "secret.png")] });
    assert.match(rootCwd.error, /outside the allowed/);
    const outsideCwd = await mcp.ask({ cwd: sb.outside });
    assert.match(outsideCwd.error, /outside the allowed/);
    const outsideImage = await mcp.ask({ images: [join(sb.outside, "secret.png")] });
    assert.match(outsideImage.error, /outside the allowed/);
    const linkedImage = await mcp.ask({ images: ["linked.png"] });
    assert.match(linkedImage.error, /outside the allowed/);
    const escapingRelative = await mcp.ask({ cwd: "sub", images: ["../../outside/secret.png"] });
    assert.match(escapingRelative.error, /outside the allowed/);
    assert.deepEqual(sb.backendCalls(), []);

    const viaCwd = await mcp.ask({ cwd: "sub", images: ["shot.png"] });
    assert.equal(viaCwd.text, `MOCK_OK:--file|${join(sb.project, "sub", "shot.png")}::review`);
    const viaRoot = await mcp.ask({ images: ["sub/shot.png"] });
    assert.equal(viaRoot.text, `MOCK_OK:--file|${join(sb.project, "sub", "shot.png")}::review`);
    const runCwd = await mcp.ask({ cwd: sb.run });
    assert.equal(runCwd.text, "MOCK_OK:::review");
    assert.equal(sb.backendCalls().length, 3);
  } finally {
    mcp.close();
    sb.cleanup();
  }
});

test("without QA_COORDINATOR_PROJECT_DIR the project root is the server start cwd (stdio server)", async () => {
  const sb = makeSandbox();
  writeFileSync(join(sb.outside, "secret.png"), PNG);
  writeFileSync(join(sb.project, "shot.png"), PNG);
  const { QA_COORDINATOR_PROJECT_DIR, ...env } = sb.env;
  const mcp = spawnMcpServer(env, sb.project);
  try {
    const rootCwd = await mcp.ask({ cwd: "/", images: [join(sb.outside, "secret.png")] });
    assert.match(rootCwd.error, /outside the allowed/);
    const outsideCwd = await mcp.ask({ cwd: sb.outside, images: ["secret.png"] });
    assert.match(outsideCwd.error, /outside the allowed/);
    assert.deepEqual(sb.backendCalls(), []);

    const inside = await mcp.ask({ images: ["shot.png"] });
    assert.equal(inside.text, `MOCK_OK:--file|${join(sb.project, "shot.png")}::review`);
    assert.equal(sb.backendCalls().length, 1);
  } finally {
    mcp.close();
    sb.cleanup();
  }
});

test("ask-model.mjs confines the prompt, images and output", () => {
  const sb = makeSandbox();
  try {
    writeFileSync(join(sb.project, "prompt.md"), "check this");
    writeFileSync(join(sb.outside, "secret.md"), "secret");
    writeFileSync(join(sb.outside, "secret.png"), PNG);
    symlinkSync(join(sb.outside, "secret.md"), join(sb.project, "linked-prompt.md"));
    symlinkSync(join(sb.outside, "target.md"), join(sb.run, "link.md"));

    const cases = [
      [["mock", join(sb.outside, "secret.md"), "out.md"], /outside the allowed/],
      [["mock", "linked-prompt.md", "out.md"], /outside the allowed/],
      [["mock", "prompt.md", join(sb.outside, "new", "out.md")], /outside the allowed/],
      [["mock", "prompt.md", "link.md"], /outside the allowed/],
      [["mock", "prompt.md", "out.md", join(sb.outside, "secret.png")], /outside the allowed/],
    ];
    for (const [args, message] of cases) {
      const res = runScript(sb, args);
      assert.equal(res.status, 1, `${args.join(" ")}: ${res.stdout}${res.stderr}`);
      assert.match(res.stderr, message);
    }
    assert.equal(existsSync(join(sb.outside, "new")), false);
    assert.equal(existsSync(join(sb.outside, "target.md")), false);
    assert.equal(existsSync(join(sb.run, "out.md")), false);
    assert.deepEqual(sb.backendCalls(), []);

    const ok = runScript(sb, ["mock", "prompt.md", "reviews/out.md"]);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, new RegExp(`^ok ${join(sb.run, "reviews", "out.md")} `));
    assert.equal(readFileSync(join(sb.run, "reviews", "out.md"), "utf8"), "MOCK_OK:::check this\n");
    assert.equal(existsSync(join(sb.project, "reviews")), false);
    assert.equal(sb.backendCalls().length, 1);
  } finally {
    sb.cleanup();
  }
});

test("ask-model.mjs exports only what it exported before", async () => {
  const mod = await import(scriptPath);
  assert.deepEqual(Object.keys(mod).sort(), ["ask", "loadConfig", "status"]);
});

test("a CLI reviewer runs in the project root when no cwd is given (stdio server and script)", async () => {
  const sb = makeSandbox();
  writeFileSync(join(sb.project, "prompt.md"), "where");
  const mcp = spawnMcpServer(sb.env, sb.outside);
  try {
    const res = await mcp.ask({ profile: "where" });
    assert.equal(res.text, `CWD:${sb.project}`);
    const inRun = await mcp.ask({ profile: "where", cwd: sb.run });
    assert.equal(inRun.text, `CWD:${sb.run}`);

    const script = runScript(sb, ["where", join(sb.project, "prompt.md"), "where.md"], sb.run);
    assert.equal(script.status, 0, script.stderr);
    assert.equal(readFileSync(join(sb.run, "where.md"), "utf8"), `CWD:${sb.project}\n`);
  } finally {
    mcp.close();
    sb.cleanup();
  }
});

test("hard links are refused for the output path, images and the script prompt", async () => {
  const sb = makeSandbox();
  writeFileSync(join(sb.outside, "target.md"), "outside\n");
  linkSync(join(sb.outside, "target.md"), join(sb.run, "hard.md"));
  writeFileSync(join(sb.outside, "secret.png"), PNG);
  linkSync(join(sb.outside, "secret.png"), join(sb.project, "hard.png"));
  writeFileSync(join(sb.outside, "secret.md"), "secret");
  linkSync(join(sb.outside, "secret.md"), join(sb.project, "hard-prompt.md"));
  writeFileSync(join(sb.project, "prompt.md"), "check this");
  const mcp = spawnMcpServer(sb.env);
  try {
    const output = await mcp.ask({ output_path: "hard.md" });
    assert.match(output.error, /hard link/);
    const image = await mcp.ask({ images: ["hard.png"] });
    assert.match(image.error, /hard link/);
    assert.deepEqual(sb.backendCalls(), []);
    assert.equal(readFileSync(join(sb.outside, "target.md"), "utf8"), "outside\n");

    const prompt = runScript(sb, ["mock", "hard-prompt.md", "out.md"]);
    assert.equal(prompt.status, 1);
    assert.match(prompt.stderr, /hard link/);
    const scriptOut = runScript(sb, ["mock", "prompt.md", "hard.md"]);
    assert.equal(scriptOut.status, 1);
    assert.match(scriptOut.stderr, /hard link/);
    assert.throws(() => writeRunOutput("hard.md", "x", sb.env), /hard link/);
    assert.equal(readFileSync(join(sb.outside, "target.md"), "utf8"), "outside\n");
    assert.deepEqual(sb.backendCalls(), []);
  } finally {
    mcp.close();
    sb.cleanup();
  }
});

test("writeRunOutput writes nothing when the path changes after it was opened", () => {
  const sb = makeSandbox();
  try {
    mkdirSync(join(sb.run, "sub"));
    assert.throws(
      () => writeRunOutput("sub/out.md", "payload", sb.env, {
        afterOpen: () => {
          renameSync(join(sb.run, "sub"), join(sb.run, "sub-moved"));
          symlinkSync(sb.outside, join(sb.run, "sub"));
        },
      }),
      /changed/,
    );
    assert.equal(existsSync(join(sb.outside, "out.md")), false);
    assert.equal(statSync(join(sb.run, "sub-moved", "out.md")).size, 0);

    writeFileSync(join(sb.run, "swap.md"), "old\n");
    assert.throws(
      () => writeRunOutput("swap.md", "payload", sb.env, {
        afterOpen: () => {
          unlinkSync(join(sb.run, "swap.md"));
          writeFileSync(join(sb.run, "swap.md"), "new\n");
        },
      }),
      /changed/,
    );
    assert.equal(readFileSync(join(sb.run, "swap.md"), "utf8"), "new\n");

    assert.equal(writeRunOutput("swap.md", "replaced", sb.env), join(sb.run, "swap.md"));
    assert.equal(readFileSync(join(sb.run, "swap.md"), "utf8"), "replaced\n");
  } finally {
    sb.cleanup();
  }
});
