import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { unverifiedCitations } from "../mcp/attachments.mjs";

const serverPath = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));

// A reviewer CLI that keeps what it was sent and cites one line that exists and two that do not.
const REVIEWER = `#!/usr/bin/env node
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (c) => { input += c; });
process.stdin.on("end", () => {
  fs.writeFileSync(process.argv[1] + ".stdin", input);
  process.stdout.write("Weak assertion at tests/login.spec.ts:2. Also tests/invented.spec.ts:4 and login.spec.ts:99.");
});
`;

async function box(run) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-files-")));
  const project = join(top, "project");
  const runs = join(top, "runs");
  for (const dir of [join(project, "tests"), join(project, "fixtures/.auth"), runs, join(top, "outside")]) mkdirSync(dir, { recursive: true });
  const reviewer = join(top, "reviewer");
  writeFileSync(reviewer, REVIEWER);
  chmodSync(reviewer, 0o755);
  writeFileSync(join(project, "tests/login.spec.ts"), "import { test } from '@playwright/test';\nexpect(1).toBe(1);\n");
  writeFileSync(join(runs, "brief.md"), "Review these files.\n");
  writeFileSync(join(top, "models.json"), JSON.stringify({
    replace_defaults: true,
    profiles: { mock: { family: "openai", backends: [{ id: "mock-cli", transport: "cli", command: reviewer, args: [], promptMode: "stdin" }] } },
  }));
  const policy = (families) => writeFileSync(join(project, "qa-coordinator.project.json"), JSON.stringify({ allowed_families: families }));
  policy(["openai"]);
  const env = {
    PATH: `${dirname(process.execPath)}${delimiter}/usr/bin`,
    HOME: top,
    QA_COORDINATOR_RUN_DIR: runs,
    QA_COORDINATOR_PROJECT_DIR: project,
    QA_COORDINATOR_CONFIG: join(top, "models.json"),
  };
  const child = spawn(process.execPath, [serverPath], { env, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout });
  const ask = (args) => new Promise((done) => {
    lines.once("line", (line) => {
      const result = JSON.parse(line).result;
      const text = result.content[0].text;
      done(result.isError ? { error: text } : JSON.parse(text));
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_model", arguments: { profile: "mock", ...args } } })}\n`);
  });
  const sent = () => {
    try {
      return readFileSync(`${reviewer}.stdin`, "utf8");
    } catch {
      return null;
    }
  };
  try {
    await run({ top, project, runs, ask, sent, policy });
  } finally {
    child.kill();
    rmSync(top, { recursive: true, force: true });
  }
}

test("ask_model appends prompt_path and files under headers and reports invented citations", () => box(async ({ runs, ask, sent }) => {
  const out = await ask({ prompt_path: join(runs, "brief.md"), files: ["tests/login.spec.ts"] });
  assert.equal(out.error, undefined);
  assert.equal(sent(), "Review these files.\n\n\n=== FILE: tests/login.spec.ts ===\nimport { test } from '@playwright/test';\nexpect(1).toBe(1);\n=== END FILE: tests/login.spec.ts ===");
  assert.deepEqual(out.unverified_citations, [
    { citation: "tests/invented.spec.ts:4", reason: "no such file" },
    { citation: "login.spec.ts:99", reason: "no such line: the file has 2 lines" },
  ]);
  const record = JSON.parse(readFileSync(out.log_path, "utf8"));
  assert.deepEqual(record.files, ["tests/login.spec.ts"]);
  assert.match(record.prompt, /=== FILE: tests\/login\.spec\.ts ===/);
}));

test("ask_model refuses secrets, escapes, non-files and oversized prompts before anything is sent", () => box(async ({ top, project, runs, ask, sent }) => {
  writeFileSync(join(project, ".env"), "TOKEN=abc\n");
  writeFileSync(join(project, ".env.local"), "TOKEN=abc\n");
  writeFileSync(join(project, "server.pem"), "x\n");
  writeFileSync(join(project, "fixtures/.auth/user.json"), "{}\n");
  writeFileSync(join(project, "notes.txt"), "-----BEGIN RSA PRIVATE KEY-----\n");
  writeFileSync(join(project, "big.txt"), "x".repeat(401 * 1024));
  writeFileSync(join(top, "outside/data.txt"), "outside\n");
  writeFileSync(join(top, "outside/linked.txt"), "outside\n");
  symlinkSync(join(project, ".env"), join(project, "harmless.txt"));
  symlinkSync(join(top, "outside/data.txt"), join(project, "escape.txt"));
  linkSync(join(top, "outside/linked.txt"), join(project, "hard.txt"));
  assert.equal(spawnSync("/usr/bin/mkfifo", [join(project, "pipe.txt")]).status, 0);

  const refused = [
    [".env", /secret or key file/],
    [".env.local", /secret or key file/],
    ["harmless.txt", /secret or key file/],
    ["server.pem", /secret or key file/],
    ["fixtures/.auth/user.json", /secret or key file/],
    ["notes.txt", /holds a private key/],
    ["escape.txt", /outside the allowed/],
    ["../outside/data.txt", /outside the allowed/],
    ["hard.txt", /hard link/],
    ["pipe.txt", /not a regular file/],
    ["tests", /not a regular file/],
    ["missing.ts", /does not exist/],
    ["big.txt", /over 409600 bytes/],
  ];
  for (const [file, message] of refused) {
    assert.match((await ask({ prompt: "review", files: [file] })).error, message, file);
    assert.match((await ask({ prompt_path: file })).error, message, `prompt_path ${file}`);
  }
  assert.match((await ask({})).error, /exactly one of prompt and prompt_path/);
  assert.match((await ask({ prompt: "x", prompt_path: join(runs, "brief.md") })).error, /exactly one of/);
  assert.equal(sent(), null);
  assert.ok(!readdirSync(runs).includes("calls"), "a refused call leaves no record and takes no budget");
}));

test("ask_model judges secret-like names by the file type and every file by its content", () => box(async ({ project, ask, sent }) => {
  const write = (name, text) => {
    mkdirSync(dirname(join(project, name)), { recursive: true });
    writeFileSync(join(project, name), text);
  };
  const byName = [".dev.vars", "prod.tfvars", ".htpasswd", "auth.json", "kubeconfig", ".env.bak", "server.pem.old", "api_token.txt", "client-secret.json", "config/env.yaml", "secrets/prod.yaml", "credentials.json.bak"];
  for (const name of byName) {
    write(name, "plain\n");
    assert.match((await ask({ prompt: "review", files: [name] })).error, /secret or key file/, name);
  }
  const byContent = { "a.ts": "const k = 'sk-abcdefgh12345678';\n", "b.txt": "Authorization: Bearer abcdefgh12345678\n", "tokens.ts": "export const t = 'ghp-abcdefgh12345678';\n" };
  for (const [name, text] of Object.entries(byContent)) {
    write(name, text);
    assert.match((await ask({ prompt: "review", files: [name] })).error, /looks like a key or token/, name);
  }
  assert.equal(sent(), null);

  write("tokens.ts", "export const spacing = { small: 4 };\n");
  write("environment/tokens.css", ":root { --gap: 4px; }\n");
  const clean = await ask({ prompt: "review", files: ["tokens.ts", "environment/tokens.css"] });
  assert.equal(clean.error, undefined);
}));

test("allowed_families is checked before any file is read", () => box(async ({ ask, sent, policy }) => {
  policy(["google"]);
  const out = await ask({ prompt: "review", files: ["no-such-file.ts"] });
  assert.match(out.error, /family "openai" is not allowed/);
  assert.equal(sent(), null);
}));

test("the citation check reads diff prefixes and hard-linked files", () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-diff-")));
  try {
    mkdirSync(join(top, "project/src"), { recursive: true });
    writeFileSync(join(top, "project/src/x.ts"), "a\nb\n");
    linkSync(join(top, "project/src/x.ts"), join(top, "project/src/linked.ts"));
    const env = { HOME: top, QA_COORDINATOR_PROJECT_DIR: join(top, "project") };
    assert.deepEqual(unverifiedCitations("a/src/x.ts:1 b/src/x.ts:2 src/linked.ts:2", { env }), []);
    assert.deepEqual(unverifiedCitations("b/src/x.ts:3", { env }).map((c) => c.citation), ["b/src/x.ts:3"]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("the citation check accepts real lines and ignores what is not a file citation", () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-cite-")));
  try {
    mkdirSync(join(top, "project/app/(group)"), { recursive: true });
    writeFileSync(join(top, "project/app/(group)/page.tsx"), "a\nb\nc\n");
    const env = { HOME: top, QA_COORDINATOR_PROJECT_DIR: join(top, "project") };
    const clean = "See (app/(group)/page.tsx:1-3), ./app/(group)/page.tsx:2:14, http://localhost:3000, https://x.test/a.js:9, 12:30 and node:22.";
    assert.deepEqual(unverifiedCitations(clean, { env }), []);
    assert.deepEqual(unverifiedCitations("app/(group)/page.tsx:3-9 and ../../etc/hosts.txt:1", { env }).map((c) => c.citation), ["app/(group)/page.tsx:3-9", "../../etc/hosts.txt:1"]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
