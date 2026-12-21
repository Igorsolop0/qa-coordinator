import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAuthReport, parseCliOutput } from "../mcp/cli-output.mjs";
import { classifyError } from "../mcp/errors.mjs";
import {
  askProfile,
  buildCliInvocation,
  CLI_PRESETS,
  clearAuthCache,
  detectImageType,
  loadConfig,
  scrubbedEnv,
  status,
} from "../mcp/providers.mjs";
import { runDoctor } from "../mcp/doctor.mjs";

const nodeDir = dirname(process.execPath);
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

function isolatedEnv(home, extra = {}) {
  return {
    PATH: `${home}${delimiter}${nodeDir}`,
    HOME: home,
    QA_COORDINATOR_RUN_DIR: home,
    QA_COORDINATOR_PROJECT_DIR: home,
    ...extra,
  };
}

function writeCli(path, source) {
  writeFileSync(path, source);
  chmodSync(path, 0o755);
  return path;
}

test("parseCliOutput reads Claude, Codex JSONL and Gemini usage, and falls back to text", () => {
  const claude = parseCliOutput(JSON.stringify({
    result: "review ok",
    usage: { input_tokens: 11, output_tokens: 4 },
    total_cost_usd: 0.02,
    duration_ms: 1200,
    model: "claude-opus",
  }));
  assert.equal(claude.text, "review ok");
  assert.equal(claude.usage.input, 11);
  assert.equal(claude.usage.output, 4);
  assert.equal(claude.cost, 0.02);
  assert.equal(claude.duration_ms, 1200);

  const codex = parseCliOutput([
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "codex review" } }),
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 9, output_tokens: 3 } }),
  ].join("\n"));
  assert.equal(codex.text, "codex review");
  assert.equal(codex.usage.input, 9);
  assert.equal(codex.usage.output, 3);

  const gemini = parseCliOutput(JSON.stringify({ response: "gemini review", stats: { input_tokens: 5, output_tokens: 2 } }));
  assert.equal(gemini.text, "gemini review");
  assert.equal(gemini.usage.input, 5);

  const plain = parseCliOutput("plain reviewer text");
  assert.equal(plain.text, "plain reviewer text");
  assert.deepEqual(plain.usage, {});
  assert.equal(plain.structured, false);
});

test("auth reports distinguish subscription, api_key, cloud and signed-out without relying only on exit 0", () => {
  const sub = parseAuthReport(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }), "", 0);
  assert.equal(sub.signedIn, true);
  assert.equal(sub.authMode, "subscription");

  const key = parseAuthReport(JSON.stringify({ loggedIn: true, authMethod: "api_key" }), "", 0);
  assert.equal(key.authMode, "api_key");

  const cloud = parseAuthReport("Logged in using Vertex AI", "", 0);
  assert.equal(cloud.authMode, "cloud");

  const spoof = parseAuthReport(JSON.stringify({ loggedIn: false }), "", 0);
  assert.equal(spoof.signedIn, false);

  const chatgpt = parseAuthReport("Logged in using ChatGPT", "", 0);
  assert.equal(chatgpt.authMode, "subscription");
});

test("classifyError maps auth, rate limit, network, capability and config failures", () => {
  assert.equal(classifyError({ httpStatus: 401, message: "nope" }), "AUTH_EXPIRED");
  assert.equal(classifyError({ httpStatus: 429, message: "slow down" }), "RATE_LIMITED");
  assert.equal(classifyError({ httpStatus: 503, message: "unavailable" }), "TRANSIENT_NETWORK");
  assert.equal(classifyError({ message: "read ECONNRESET" }), "TRANSIENT_NETWORK");
  assert.equal(classifyError({ code: "UNSUPPORTED_IMAGES", message: "no images" }), "UNSUPPORTED_CAPABILITY");
  assert.equal(classifyError({ message: "configuration error: family local" }), "CONFIG_ERROR");
});

test("CLI JSON backends return real usage and traces land in .qa-runs", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-usage-")));
  try {
    const cli = writeCli(join(dir, "json-cli"), `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => {
  process.stdout.write(JSON.stringify({
    result: "JSON_OK",
    usage: { input_tokens: 21, output_tokens: 8 },
    duration_ms: 33,
    total_cost_usd: 0.01
  }));
});
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: { claude: { family: "anthropic", backends: [{ id: "json-cli", transport: "cli", command: cli, args: [], promptMode: "stdin", family: "anthropic" }] } },
    }));
    const env = isolatedEnv(dir);
    const result = await askProfile("claude", "review", { configPath: cfgPath, env, cwd: dir, runId: "run-usage", retryBackoffMs: 0 });
    assert.equal(result.text, "JSON_OK");
    assert.equal(result.usage.input, 21);
    assert.equal(result.usage.output, 8);
    assert.equal(result.usage.cost, 0.01);
    const trace = readFileSync(join(dir, ".qa-runs", "run-usage", "trace.jsonl"), "utf8").trim();
    const row = JSON.parse(trace);
    assert.equal(row.run_id, "run-usage");
    assert.equal(row.profile, "claude");
    assert.equal(row.status, "ok");
    assert.equal(row.usage.input, 21);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("plain-text CLI output still works when JSON is not returned", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-plain-")));
  try {
    const cli = writeCli(join(dir, "plain-cli"), `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => process.stdout.write("PLAIN_OK"));
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: { gpt: { family: "openai", backends: [{ id: "plain", transport: "cli", command: cli, args: ["--json"], promptMode: "stdin", family: "openai" }] } },
    }));
    const result = await askProfile("gpt", "review", { configPath: cfgPath, env: isolatedEnv(dir), cwd: dir, retryBackoffMs: 0 });
    assert.equal(result.text, "PLAIN_OK");
    assert.deepEqual(result.usage, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("subscription CLIs do not inherit paid API keys; api_key mode may", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-keys-")));
  try {
    const dump = writeCli(join(dir, "dump-cli"), `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || null,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || null,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || null,
  CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR || null,
  HOME: process.env.HOME || null,
  CLAUDECODE: process.env.CLAUDECODE || null,
  CLAUDE_PID: process.env.CLAUDE_PID || null
}));
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        sub: { backends: [{ id: "sub", transport: "cli", command: dump, preset: "claude", args: [], promptMode: "stdin", family: "anthropic" }] },
        keyed: { backends: [{ id: "keyed", transport: "cli", command: dump, preset: "claude", args: [], promptMode: "stdin", family: "anthropic", auth_mode: "api_key" }] },
      },
    }));
    const env = {
      ...isolatedEnv(dir),
      ANTHROPIC_API_KEY: "sk-ant-secret-value",
      OPENAI_API_KEY: "sk-openai-secret",
      GEMINI_API_KEY: "gem-secret-value",
      CLAUDE_CONFIG_DIR: join(dir, "claude-home"),
      CLAUDECODE: "1",
      CLAUDE_PID: "99",
      CLAUDE_CODE_SESSION_ID: "sess",
    };
    const sub = JSON.parse((await askProfile("sub", "x", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 })).text);
    assert.equal(sub.ANTHROPIC_API_KEY, null);
    assert.equal(sub.OPENAI_API_KEY, null);
    assert.equal(sub.CLAUDE_CONFIG_DIR, env.CLAUDE_CONFIG_DIR);
    assert.equal(sub.HOME, dir);
    assert.equal(sub.CLAUDECODE, null);
    assert.equal(sub.CLAUDE_PID, null);

    const keyed = JSON.parse((await askProfile("keyed", "x", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 })).text);
    assert.equal(keyed.ANTHROPIC_API_KEY, "sk-ant-secret-value");

    const scrubbed = scrubbedEnv(env, { preset: "claude" }, { authMode: "subscription" });
    assert.equal(scrubbed.HOME, dir);
    assert.equal(scrubbed.CLAUDE_CONFIG_DIR, env.CLAUDE_CONFIG_DIR);
    assert.equal(scrubbed.ANTHROPIC_API_KEY, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("coordinator_status reports auth_mode and supports_images", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-authmode-")));
  clearAuthCache();
  try {
    const cli = writeCli(join(dir, "auth-cli"), `#!/usr/bin/env node
if (process.argv[2] === "auth") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }));
  process.exit(0);
}
process.stdout.write("OK");
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        claude: {
          family: "anthropic",
          backends: [{
            id: "claude-cli",
            transport: "cli",
            command: cli,
            authProbe: ["auth", "status", "--json"],
            args: [],
            promptMode: "stdin",
            family: "anthropic",
            supportsImages: true,
          }],
        },
      },
    }));
    const st = await status({ configPath: cfgPath, env: isolatedEnv(dir) });
    assert.equal(st.profiles.claude.ready, true);
    assert.equal(st.profiles.claude.auth_mode, "subscription");
    assert.equal(st.profiles.claude.supports_images, true);
    assert.equal(st.allow_paid_fallback, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("images on Codex use -i and Claude uses stream-json with magic-byte MIME checks", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-imgcli-")));
  try {
    const image = join(dir, "shot.png");
    writeFileSync(image, PNG);
    const fake = join(dir, "shot.jpg");
    writeFileSync(fake, PNG);

    const codex = buildCliInvocation(
      { ...CLI_PRESETS.codex, preset: "codex", command: "codex", args: [...CLI_PRESETS.codex.args], imageFlag: "-i", supportsImages: true, promptMode: "stdin" },
      { prompt: "look", images: [image] },
    );
    assert.ok(codex.args.includes("-i"));
    assert.ok(codex.args.includes(image));

    const claude = buildCliInvocation(
      { ...CLI_PRESETS.claude, preset: "claude", command: "claude", args: [...CLI_PRESETS.claude.args], promptMode: "stdin", supportsImages: true, imageTransport: "stream-json" },
      { prompt: "look", images: [{ path: image, type: "image/png", data: PNG.toString("base64") }] },
    );
    assert.ok(claude.args.includes("--input-format"));
    assert.equal(claude.args[claude.args.indexOf("--input-format") + 1], "stream-json");
    assert.equal(claude.args[claude.args.indexOf("--output-format") + 1], "stream-json");
    assert.ok(claude.args.includes("--verbose"));
    assert.equal(claude.args.includes("json"), false);
    const payload = JSON.parse(claude.stdinData);
    assert.equal(payload.message.content[1].source.media_type, "image/png");
    assert.equal(detectImageType(PNG), "image/png");

    const cfgPath = join(dir, "models.json");
    const cli = writeCli(join(dir, "img-cli"), `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => process.stdout.write("IMG:" + process.argv.slice(2).join("|")));
`);
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        gpt: { family: "openai", backends: [{ id: "codex-cli", transport: "cli", command: cli, preset: "codex", args: ["exec", "-"], promptMode: "stdin", imageFlag: "-i", supportsImages: true, family: "openai" }] },
      },
    }));
    const ok = await askProfile("gpt", "look", { configPath: cfgPath, env: isolatedEnv(dir), cwd: dir, images: [image], retryBackoffMs: 0 });
    assert.match(ok.text, /-i\|/);

    await assert.rejects(
      () => askProfile("gpt", "look", { configPath: cfgPath, env: isolatedEnv(dir), cwd: dir, images: [fake], retryBackoffMs: 0 }),
      /magic bytes/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paid API fallback stays off by default and AUTH_EXPIRED does not fail over", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-paid-")));
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "PAID" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const failCli = writeCli(join(dir, "fail-cli"), `#!/usr/bin/env node
process.stderr.write("temporary glitch");
process.exit(2);
`);
    const authCli = writeCli(join(dir, "auth-cli"), `#!/usr/bin/env node
process.stderr.write("401 unauthorized: session expired");
process.exit(1);
`);
    const cfgPath = join(dir, "models.json");
    const { port } = server.address();
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        gpt: {
          family: "openai",
          backends: [
            { id: "cli", transport: "cli", command: failCli, args: [], promptMode: "stdin", family: "openai" },
            { id: "api", transport: "openai-compatible", base_url: `http://127.0.0.1:${port}/v1`, api_key_env: "TEST_KEY", model: "gpt-x", family: "openai" },
          ],
        },
        expired: {
          family: "openai",
          backends: [
            { id: "cli", transport: "cli", command: authCli, args: [], promptMode: "stdin", family: "openai" },
            { id: "other-cli", transport: "cli", command: failCli, args: [], promptMode: "stdin", family: "openai" },
          ],
        },
      },
    }));
    const env = { ...isolatedEnv(dir), TEST_KEY: "paid-key-value" };
    await assert.rejects(
      () => askProfile("gpt", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 }),
      /paid API fallback is disabled/,
    );
    assert.equal(requests.length, 0);

    await assert.rejects(
      () => askProfile("expired", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 }),
      /AUTH_EXPIRED|stopped/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("RATE_LIMITED and TRANSIENT_NETWORK retry with injectable backoff", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-retry-")));
  try {
    const counter = join(dir, "count");
    writeFileSync(counter, "0");
    const cli = writeCli(join(dir, "flaky-cli"), `#!/usr/bin/env node
const fs = require("node:fs");
const n = Number(fs.readFileSync(${JSON.stringify(counter)}, "utf8")) + 1;
fs.writeFileSync(${JSON.stringify(counter)}, String(n));
if (n < 3) {
  process.stderr.write("HTTP 429 rate limited");
  process.exit(1);
}
process.stdout.write("RECOVERED");
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      limits: { retry_backoff_ms: 0, max_retries: 2 },
      profiles: { gpt: { family: "openai", backends: [{ id: "flaky", transport: "cli", command: cli, args: [], promptMode: "stdin", family: "openai" }] } },
    }));
    const started = Date.now();
    const result = await askProfile("gpt", "review", { configPath: cfgPath, env: isolatedEnv(dir), cwd: dir, retryBackoffMs: 0 });
    assert.equal(result.text, "RECOVERED");
    assert.equal(readFileSync(counter, "utf8"), "3");
    assert.ok(Date.now() - started < 2000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("doctor accepts a harness repo whose gate commands live in package.json", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-docsoft-")));
  const home = join(dir, "home");
  const project = join(dir, "project");
  const bin = join(dir, "bin");
  for (const folder of [home, project, bin]) mkdirSync(folder);
  try {
    const cli = writeCli(join(bin, "mock-cli"), `#!/usr/bin/env node
process.stdout.write("CLI_OK");
`);
    writeFileSync(join(dir, "models.json"), JSON.stringify({
      replace_defaults: true,
      profiles: { gpt: { family: "openai", backends: [{ id: "gpt-cli", transport: "cli", command: cli, args: [], promptMode: "stdin", family: "openai" }] } },
    }));
    writeFileSync(join(project, "AGENTS.md"), "# Notes\nNo required headings here.\n");
    writeFileSync(join(project, "package.json"), JSON.stringify({ scripts: { test: "node --test", lint: "echo lint" } }));
    writeFileSync(join(project, "qa-coordinator.project.json"), JSON.stringify({
      allowed_families: ["openai"],
      gate_commands: ["npm test"],
    }));
    const report = await runDoctor({
      env: {
        PATH: `${bin}${delimiter}${nodeDir}`,
        HOME: home,
        QA_COORDINATOR_CONFIG: join(dir, "models.json"),
        QA_COORDINATOR_PROJECT_DIR: project,
        QA_COORDINATOR_RUN_DIR: join(dir, "runs"),
      },
    });
    assert.equal(report.ok, true, JSON.stringify(report.missing_required));
    assert.equal(report.checks.find((c) => c.id === "project-profile").severity, "recommended");
    assert.equal(report.checks.find((c) => c.id === "gate-commands").status, "ok");
    assert.equal(loadConfig({ env: { HOME: home, QA_COORDINATOR_PROJECT_DIR: project, QA_COORDINATOR_CONFIG: join(dir, "models.json") } }).config.policy.gate_commands[0], "npm test");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing CLI does not block a ready paid API when that API is the usable backend", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-api-only-")));
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "API_OK" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        gpt: {
          family: "openai",
          backends: [
            { id: "codex-cli", transport: "cli", command: "definitely-missing-codex-xyz", family: "openai" },
            { id: "openai-api", transport: "openai-compatible", base_url: `http://127.0.0.1:${server.address().port}/v1`, api_key_env: "TEST_KEY", model: "gpt-x", family: "openai" },
          ],
        },
      },
    }));
    const env = { ...isolatedEnv(dir), TEST_KEY: "paid-key-value" };
    const st = await status({ configPath: cfgPath, env });
    assert.equal(st.profiles.gpt.ready, true);
    const result = await askProfile("gpt", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 });
    assert.equal(result.backend, "openai-api");
    assert.equal(result.text, "API_OK");
    assert.equal(requests.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("signed-out CLI does not block a ready paid API when fallback is off", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-signedout-api-")));
  clearAuthCache();
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "API_OK" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const cli = writeCli(join(dir, "codex"), `#!/usr/bin/env node
if (process.argv[2] === "login") process.exit(1);
process.stdout.write("SHOULD_NOT_RUN");
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        gpt: {
          family: "openai",
          backends: [
            { id: "codex-cli", transport: "cli", command: cli, authProbe: ["login", "status"], family: "openai" },
            { id: "openai-api", transport: "openai-compatible", base_url: `http://127.0.0.1:${server.address().port}/v1`, api_key_env: "TEST_KEY", model: "gpt-x", family: "openai" },
          ],
        },
      },
    }));
    const env = { ...isolatedEnv(dir), TEST_KEY: "paid-key-value" };
    const st = await status({ configPath: cfgPath, env });
    assert.equal(st.profiles.gpt.ready, true);
    assert.equal(st.profiles.gpt.active_backend, "openai-api");
    const result = await askProfile("gpt", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 });
    assert.equal(result.backend, "openai-api");
    assert.equal(result.text, "API_OK");
    assert.equal(requests.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("gemini-cli keeps GEMINI_API_KEY for env authentication and probes", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-gem-env-")));
  clearAuthCache();
  try {
    const cli = writeCli(join(dir, "gemini"), `#!/usr/bin/env node
if (process.argv[2] === "auth") {
  if (!process.env.GEMINI_API_KEY) process.exit(1);
  process.stdout.write("Logged in using api key");
  process.exit(0);
}
process.stdout.write(JSON.stringify({ response: process.env.GEMINI_API_KEY ? "GEMINI_ENV_OK" : "NO_KEY" }));
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        gemini: {
          family: "google",
          backends: [{ id: "gemini-cli", transport: "cli", command: cli, preset: "gemini-cli", args: [], promptMode: "stdin", family: "google", authProbe: ["auth", "status"] }],
        },
      },
    }));
    const env = { ...isolatedEnv(dir), PATH: `${dir}${delimiter}${nodeDir}`, GEMINI_API_KEY: "gem-env-secret" };
    const st = await status({ configPath: cfgPath, env });
    assert.equal(st.profiles.gemini.ready, true, JSON.stringify(st.profiles.gemini));
    const result = await askProfile("gemini", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 });
    assert.equal(result.text, "GEMINI_ENV_OK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI timeouts are not retried", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-noretry-")));
  try {
    const counter = join(dir, "count");
    writeFileSync(counter, "0");
    const cli = writeCli(join(dir, "slow-cli"), `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(counter)}, String(Number(fs.readFileSync(${JSON.stringify(counter)}, "utf8")) + 1));
setTimeout(() => process.stdout.write("LATE"), 8000);
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      limits: { max_retries: 2, retry_backoff_ms: 0 },
      profiles: { gpt: { family: "openai", backends: [{ id: "slow", transport: "cli", command: cli, args: [], promptMode: "stdin", family: "openai" }] } },
    }));
    await assert.rejects(
      () => askProfile("gpt", "review", { configPath: cfgPath, env: isolatedEnv(dir), cwd: dir, timeoutMs: 1500, retryBackoffMs: 0 }),
      /timed out/,
    );
    const started = Date.now();
    while (readFileSync(counter, "utf8") === "0" && Date.now() - started < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(readFileSync(counter, "utf8"), "1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
