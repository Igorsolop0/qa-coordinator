import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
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

function startMock(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : null;
      requests.push({ url: req.url, body: parsed });
      handler(req, res, parsed);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        requests,
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

test("parseCliOutput reads Claude, Codex JSONL and Gemini usage, and falls back to text", () => {
  const claude = parseCliOutput(JSON.stringify({
    result: "review ok",
    usage: { input_tokens: 11, output_tokens: 4 },
    model: "claude-opus",
  }));
  assert.equal(claude.text, "review ok");
  assert.equal(claude.usage.input, 11);
  assert.equal(claude.usage.output, 4);

  const stream = parseCliOutput([
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "partial" }] } }),
    JSON.stringify({ type: "result", result: "stream ok", usage: { input_tokens: 3, output_tokens: 2 } }),
  ].join("\n"));
  assert.equal(stream.text, "stream ok");
  assert.equal(stream.usage.input, 3);

  const plain = parseCliOutput("plain reviewer text");
  assert.equal(plain.text, "plain reviewer text");
  assert.equal(plain.structured, false);
});

test("auth reports distinguish subscription, api_key and signed-out", () => {
  const sub = parseAuthReport(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }), "", 0);
  assert.equal(sub.signedIn, true);
  assert.equal(sub.authMode, "subscription");
  const spoof = parseAuthReport(JSON.stringify({ loggedIn: false }), "", 0);
  assert.equal(spoof.signedIn, false);
});

test("classifyError maps auth, rate limit and 5xx", () => {
  assert.equal(classifyError({ httpStatus: 401, message: "nope" }), "AUTH_EXPIRED");
  assert.equal(classifyError({ httpStatus: 429, message: "slow down" }), "RATE_LIMITED");
  assert.equal(classifyError({ httpStatus: 503, message: "unavailable" }), "TRANSIENT_NETWORK");
});

test("openai-compatible empty length finish_reason is an explicit truncation error", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-trunc-")));
  const mock = await startMock((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      choices: [{ finish_reason: "length", message: { content: "" } }],
      usage: { prompt_tokens: 9, completion_tokens: 16384 },
    }));
  });
  try {
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        deepseek: {
          family: "deepseek",
          backends: [{
            id: "deepseek-api",
            transport: "openai-compatible",
            base_url: `${mock.baseUrl}/v1`,
            api_key_env: "TEST_KEY",
            model: "deepseek-flash",
            family: "deepseek",
          }],
        },
      },
    }));
    await assert.rejects(
      () => askProfile("deepseek", "review", { configPath: cfgPath, env: { ...isolatedEnv(dir), TEST_KEY: "k" }, cwd: dir }),
      /finish_reason: "length".*max_output_tokens/,
    );
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openai-compatible non-empty length finish_reason preserves truncation info", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-trunc-keep-")));
  const mock = await startMock((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      choices: [{ finish_reason: "length", message: { content: "partial review" } }],
      usage: { prompt_tokens: 9, completion_tokens: 20 },
    }));
  });
  try {
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        glm: {
          family: "zhipu",
          max_output_tokens: 2048,
          backends: [{
            id: "glm-api",
            transport: "openai-compatible",
            base_url: `${mock.baseUrl}/v1`,
            api_key_env: "TEST_KEY",
            model: "glm-5.4",
            family: "zhipu",
          }],
        },
      },
    }));
    const result = await askProfile("glm", "review", { configPath: cfgPath, env: { ...isolatedEnv(dir), TEST_KEY: "k" }, cwd: dir });
    assert.equal(result.text, "partial review");
    assert.equal(result.finish_reason, "length");
    assert.equal(result.truncated, true);
    assert.equal(mock.requests[0].body.max_tokens, 2048);
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HTTP 429 is retried and AUTH_EXPIRED is not", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-retry-")));
  let hits = 0;
  const mock = await startMock((req, res) => {
    hits += 1;
    if (req.url.includes("/auth/")) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "bad key" } }));
      return;
    }
    if (hits < 3) {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "slow down" } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "RECOVERED" } }] }));
  });
  try {
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      limits: { retry_backoff_ms: 0, max_retries: 2 },
      profiles: {
        glm: {
          family: "zhipu",
          backends: [{ id: "glm-api", transport: "openai-compatible", base_url: `${mock.baseUrl}/v1`, api_key_env: "TEST_KEY", model: "glm-5.4", family: "zhipu" }],
        },
        bad: {
          family: "zhipu",
          backends: [{ id: "bad-api", transport: "openai-compatible", base_url: `${mock.baseUrl}/auth`, api_key_env: "TEST_KEY", model: "glm-5.4", family: "zhipu" }],
        },
      },
    }));
    const env = { ...isolatedEnv(dir), TEST_KEY: "k" };
    const result = await askProfile("glm", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 });
    assert.equal(result.text, "RECOVERED");
    assert.equal(hits, 3);
    const before = hits;
    await assert.rejects(() => askProfile("bad", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 }), /HTTP 401/);
    assert.equal(hits, before + 1);
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("paid API fallback stays off when a signed-in CLI is usable", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-paid-")));
  clearAuthCache();
  const mock = await startMock((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "PAID" } }] }));
  });
  try {
    const cli = writeCli(join(dir, "ok-cli"), `#!/usr/bin/env node
if (process.argv[2] === "login") process.exit(0);
process.stderr.write("cli failed");
process.exit(2);
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        gpt: {
          family: "openai",
          backends: [
            { id: "cli", transport: "cli", command: cli, authProbe: ["login", "status"], args: [], promptMode: "stdin", family: "openai" },
            { id: "api", transport: "openai-compatible", base_url: `${mock.baseUrl}/v1`, api_key_env: "TEST_KEY", model: "gpt-x", family: "openai" },
          ],
        },
      },
    }));
    const env = { ...isolatedEnv(dir), TEST_KEY: "paid-key-value" };
    const st = await status({ configPath: cfgPath, env });
    assert.equal(st.profiles.gpt.ready, true);
    assert.equal(st.profiles.gpt.active_backend, "cli");
    await assert.rejects(
      () => askProfile("gpt", "review", { configPath: cfgPath, env, cwd: dir, retryBackoffMs: 0 }),
      /paid API fallback is disabled/,
    );
    assert.equal(mock.requests.length, 0);
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("missing or signed-out CLI does not hide a ready API backend", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-api-only-")));
  clearAuthCache();
  const mock = await startMock((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "API_OK" } }] }));
  });
  try {
    const signedOut = writeCli(join(dir, "codex"), `#!/usr/bin/env node
if (process.argv[2] === "login") process.exit(1);
process.stdout.write("SHOULD_NOT_RUN");
`);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        missing: {
          family: "openai",
          backends: [
            { id: "codex-cli", transport: "cli", command: "definitely-missing-codex-xyz", family: "openai" },
            { id: "openai-api", transport: "openai-compatible", base_url: `${mock.baseUrl}/v1`, api_key_env: "TEST_KEY", model: "gpt-x", family: "openai" },
          ],
        },
        signedout: {
          family: "openai",
          backends: [
            { id: "codex-cli", transport: "cli", command: signedOut, authProbe: ["login", "status"], family: "openai" },
            { id: "openai-api", transport: "openai-compatible", base_url: `${mock.baseUrl}/v1`, api_key_env: "TEST_KEY", model: "gpt-x", family: "openai" },
          ],
        },
      },
    }));
    const env = { ...isolatedEnv(dir), TEST_KEY: "paid-key-value" };
    const st = await status({ configPath: cfgPath, env });
    assert.equal(st.profiles.missing.ready, true);
    assert.equal(st.profiles.missing.active_backend, "openai-api");
    assert.equal(st.profiles.signedout.ready, true);
    assert.equal(st.profiles.signedout.active_backend, "openai-api");
    const missing = await askProfile("missing", "review", { configPath: cfgPath, env, cwd: dir });
    const signed = await askProfile("signedout", "review", { configPath: cfgPath, env, cwd: dir });
    assert.equal(missing.backend, "openai-api");
    assert.equal(signed.backend, "openai-api");
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unrestricted policy allows a family that was not listed", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-unrestricted-")));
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
    writeFileSync(join(project, "AGENTS.md"), "# Notes\n");
    writeFileSync(join(project, "qa-coordinator.project.json"), JSON.stringify({ policy_mode: "unrestricted" }));
    const env = {
      PATH: `${bin}${delimiter}${nodeDir}`,
      HOME: home,
      QA_COORDINATOR_CONFIG: join(dir, "models.json"),
      QA_COORDINATOR_PROJECT_DIR: project,
      QA_COORDINATOR_RUN_DIR: join(dir, "runs"),
    };
    const loaded = loadConfig({ env });
    assert.equal(loaded.config.policy.policy_mode, "unrestricted");
    assert.equal(loaded.config.policy.allowed_families, null);
    const report = await runDoctor({ env });
    assert.equal(report.ok, true, JSON.stringify(report.missing_required));
    assert.equal(report.checks.find((c) => c.id === "project-profile").severity, "recommended");
    const result = await askProfile("gpt", "review", { env, cwd: project });
    assert.equal(result.text, "CLI_OK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Codex images use -i and Claude images use stream-json", () => {
  const image = "/tmp/shot.png";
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
  assert.equal(claude.args[claude.args.indexOf("--input-format") + 1], "stream-json");
  assert.equal(claude.args[claude.args.indexOf("--output-format") + 1], "stream-json");
  assert.ok(claude.args.includes("--verbose"));
  assert.equal(detectImageType(PNG), "image/png");
});

test("subscription CLIs strip CLAUDECODE and keep Gemini env auth", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-env-")));
  clearAuthCache();
  try {
    const dump = writeCli(join(dir, "dump-cli"), `#!/usr/bin/env node
process.stdout.write(JSON.stringify({
  CLAUDECODE: process.env.CLAUDECODE || null,
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || null
}));
`);
    const gemini = writeCli(join(dir, "gemini"), `#!/usr/bin/env node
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
        claude: { family: "anthropic", backends: [{ id: "claude-cli", transport: "cli", command: dump, preset: "claude", args: [], promptMode: "stdin", family: "anthropic" }] },
        gemini: { family: "google", backends: [{ id: "gemini-cli", transport: "cli", command: gemini, preset: "gemini-cli", args: [], promptMode: "stdin", family: "google", authProbe: ["auth", "status"] }] },
      },
    }));
    const env = {
      ...isolatedEnv(dir),
      PATH: `${dir}${delimiter}${nodeDir}`,
      CLAUDECODE: "1",
      ANTHROPIC_API_KEY: "sk-ant-secret-value",
      GEMINI_API_KEY: "gem-env-secret",
    };
    const dumped = JSON.parse((await askProfile("claude", "x", { configPath: cfgPath, env, cwd: dir })).text);
    assert.equal(dumped.CLAUDECODE, null);
    assert.equal(dumped.ANTHROPIC_API_KEY, null);
    const st = await status({ configPath: cfgPath, env });
    assert.equal(st.profiles.gemini.ready, true, JSON.stringify(st.profiles.gemini));
    const gem = await askProfile("gemini", "review", { configPath: cfgPath, env, cwd: dir });
    assert.equal(gem.text, "GEMINI_ENV_OK");
    const scrubbed = scrubbedEnv(env, { preset: "claude" }, { authMode: "subscription" });
    assert.equal(scrubbed.CLAUDECODE, undefined);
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
