import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { askProfile, status } from "../mcp/providers.mjs";

const here = resolve(fileURLToPath(import.meta.url), "..");
const serverPath = resolve(here, "../mcp/server.mjs");

function startMockHttpServer() {
  const requests = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : null;
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: parsed });

      if (req.url === "/fail/chat/completions") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "bad key" } }));
        return;
      }

      if (req.url.endsWith("/chat/completions")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          model: parsed?.model || "mock-model",
          choices: [{ message: { content: `OK:${req.url}:${parsed?.messages?.at(-1)?.content}` } }],
          usage: { prompt_tokens: 12, completion_tokens: 7 },
        }));
        return;
      }

      if (req.url.includes(":generateContent")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          candidates: [{ content: { parts: [{ text: `GEMINI_OK:${parsed?.contents?.[0]?.parts?.[0]?.text}` }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        }));
        return;
      }

      res.writeHead(404);
      res.end("not found");
    });
  });

  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolvePromise({
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function createTempMockScripts(dir) {
  const stdinScript = join(dir, "mock-stdin-cli");
  writeFileSync(stdinScript, `#!/usr/bin/env node
const chunks = [];
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("end", () => {
  process.stdout.write("STDIN_CLI_OK:" + process.argv.slice(2).join("|") + "::" + chunks.join("").trim());
});
`);
  chmodSync(stdinScript, 0o755);

  const argScript = join(dir, "mock-arg-cli");
  writeFileSync(argScript, `#!/usr/bin/env node
process.stdout.write("ARG_CLI_OK:" + process.argv.slice(2).join("|"));
`);
  chmodSync(argScript, 0o755);

  const failScript = join(dir, "mock-fail-cli");
  writeFileSync(failScript, `#!/usr/bin/env node
process.stderr.write("authentication required");
process.exit(2);
`);
  chmodSync(failScript, 0o755);

  const slowScript = join(dir, "mock-slow-cli");
  writeFileSync(slowScript, `#!/usr/bin/env node
setTimeout(() => { process.stdout.write("TOO_LATE"); }, 10000);
`);
  chmodSync(slowScript, 0o755);

  return { stdinScript, argScript, failScript, slowScript };
}

function spawnMcpServer(env = {}) {
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const rl = createInterface({ input: child.stdout });
  const pending = new Map();
  let nextId = 1;

  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  const rpc = (method, params = {}) => new Promise((resolvePromise, rejectPromise) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      rejectPromise(new Error(`RPC ${method} timed out`));
    }, 5000);
    pending.set(id, {
      resolve: (msg) => {
        clearTimeout(timer);
        resolvePromise(msg);
      },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });

  const close = () => {
    rl.close();
    child.kill("SIGTERM");
  };

  return { rpc, close };
}

test("CLI transport: stdin prompt, arg prompt, timeout, and non-zero exit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-coord-cli-"));
  try {
    const { stdinScript, argScript, failScript, slowScript } = createTempMockScripts(dir);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      profiles: {
        codex_mock: {
          backends: [{
            id: "mock-codex",
            transport: "cli",
            command: stdinScript,
            args: ["exec", "--ephemeral", "-"],
            promptMode: "stdin",
          }],
        },
        arg_mock: {
          backends: [{
            id: "mock-agy",
            transport: "cli",
            command: argScript,
            args: ["-p", "{{prompt}}", "--output-format", "text"],
            modelFlag: "--model",
            promptMode: "arg",
          }],
        },
        fail_mock: {
          backends: [{
            id: "mock-fail",
            transport: "cli",
            command: failScript,
            args: ["-p", "{{prompt}}"],
          }],
        },
        slow_mock: {
          backends: [{
            id: "mock-slow",
            transport: "cli",
            command: slowScript,
            args: ["-p", "{{prompt}}"],
          }],
        },
      },
    }));

    const r1 = await askProfile("codex_mock", "review api tests", { configPath: cfgPath, system: "be strict" });
    assert.equal(r1.transport, "cli");
    assert.equal(r1.backend, "mock-codex");
    assert.equal(r1.text, "STDIN_CLI_OK:exec|--ephemeral|-::<system>\nbe strict\n</system>\n\nreview api tests");

    const r2 = await askProfile("arg_mock", "audit bias", { configPath: cfgPath, model: "gemini-3.5-pro" });
    assert.equal(r2.text, "ARG_CLI_OK:--model|gemini-3.5-pro|-p|audit bias|--output-format|text");

    await assert.rejects(
      () => askProfile("fail_mock", "hello", { configPath: cfgPath }),
      /exited with code 2: authentication required/,
    );

    await assert.rejects(
      () => askProfile("slow_mock", "hello", { configPath: cfgPath, timeoutMs: 150 }),
      /timed out/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("OpenAI-compatible (DeepSeek/GLM/Ollama) and Gemini API transports", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-coord-http-"));
  const mock = await startMockHttpServer();
  try {
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      profiles: {
        glm: {
          backends: [{
            id: "glm-api",
            transport: "openai-compatible",
            base_url: `${mock.baseUrl}/api/paas/v4`,
            api_key_env: "TEST_ZAI_KEY",
            model: "glm-5.4",
          }],
        },
        ollama: {
          backends: [{
            id: "ollama-local",
            transport: "openai-compatible",
            base_url: `${mock.baseUrl}/v1`,
            requiresKey: false,
            model: "qwen2.5-coder:14b",
          }],
        },
        gemini_rest: {
          backends: [{
            id: "gemini-api",
            transport: "gemini-api",
            base_url: `${mock.baseUrl}/v1beta`,
            api_key_env: "TEST_GEMINI_KEY",
            model: "gemini-3.5-pro",
          }],
        },
        bad_auth: {
          backends: [{
            id: "bad-auth",
            transport: "openai-compatible",
            base_url: `${mock.baseUrl}/fail`,
            api_key_env: "TEST_ZAI_KEY",
            model: "glm-5.4",
          }],
        },
      },
    }));

    const env = { ...process.env, TEST_ZAI_KEY: "secret-glm-token", TEST_GEMINI_KEY: "secret-gem-token" };

    const rGlm = await askProfile("glm", "check assertions", { configPath: cfgPath, system: "QA reviewer", env });
    assert.equal(rGlm.transport, "openai-compatible");
    assert.equal(rGlm.model, "glm-5.4");
    assert.equal(rGlm.text, "OK:/api/paas/v4/chat/completions:check assertions");
    assert.equal(mock.requests[0].headers.authorization, "Bearer secret-glm-token");
    assert.equal(mock.requests[0].body.messages[0].role, "system");
    assert.equal(mock.requests[0].body.max_tokens, 8000);

    const rOllama = await askProfile("ollama", "local check", { configPath: cfgPath, env });
    assert.equal(rOllama.text, "OK:/v1/chat/completions:local check");
    assert.equal(mock.requests[1].headers.authorization, undefined);

    const rGem = await askProfile("gemini_rest", "visual check", { configPath: cfgPath, system: "blind reader", env });
    assert.equal(rGem.transport, "gemini-api");
    assert.equal(rGem.text, "GEMINI_OK:visual check");
    assert.equal(mock.requests[2].headers["x-goog-api-key"], "secret-gem-token");
    assert.equal(mock.requests[2].body.systemInstruction.parts[0].text, "blind reader");

    await assert.rejects(
      () => askProfile("bad_auth", "hi", { configPath: cfgPath, env }),
      /HTTP 401 \(check the API key\)/,
    );
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Fallback chain: falls back from unavailable/failing CLI to OpenAI-compatible API", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-coord-fb-"));
  const mock = await startMockHttpServer();
  try {
    const { failScript } = createTempMockScripts(dir);
    const cfgPath = join(dir, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      profiles: {
        gpt: {
          backends: [
            { id: "missing-cli", transport: "cli", command: "definitely-nonexistent-binary-xyz" },
            { id: "unauthed-cli", transport: "cli", command: failScript, args: ["-p", "{{prompt}}"] },
            {
              id: "deepseek-fallback",
              transport: "openai-compatible",
              base_url: `${mock.baseUrl}/deepseek`,
              api_key_env: "TEST_DS_KEY",
              model: "deepseek-flash",
            },
          ],
        },
      },
    }));

    const env = { ...process.env, TEST_DS_KEY: "ds-key" };
    const st = status({ configPath: cfgPath, env });
    assert.equal(st.profiles.gpt.ready, true);

    const res = await askProfile("gpt", "fallback test", { configPath: cfgPath, env });
    assert.equal(res.backend, "deepseek-fallback");
    assert.equal(res.transport, "openai-compatible");
    assert.equal(res.text, "OK:/deepseek/chat/completions:fallback test");
    assert.equal(res.fallback_errors.length, 2);
    assert.equal(res.fallback_errors[0].backend, "missing-cli");
    assert.equal(res.fallback_errors[1].backend, "unauthed-cli");
  } finally {
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MCP JSON-RPC stdio lifecycle: initialize, tools/list, coordinator_status, route_qa_task, ask_model, ask_gpt", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-coord-mcp-"));
  const mock = await startMockHttpServer();
  const { argScript } = createTempMockScripts(dir);
  const cfgPath = join(dir, "models.json");
  const outPath = join(dir, "review.md");

  writeFileSync(cfgPath, JSON.stringify({
    profiles: {
      gpt: {
        backends: [{ id: "codex-mock", transport: "cli", command: argScript, args: ["-p", "{{prompt}}"] }],
      },
      deepseek: {
        backends: [{
          id: "deepseek-api",
          transport: "openai-compatible",
          base_url: `${mock.baseUrl}/deepseek`,
          api_key_env: "TEST_DS_KEY",
          model: "deepseek-flash",
        }],
      },
    },
  }));

  const mcp = spawnMcpServer({
    QA_COORDINATOR_CONFIG: cfgPath,
    TEST_DS_KEY: "secret-ds-value-must-never-leak",
  });

  try {
    const init = await mcp.rpc("initialize", { protocolVersion: "2025-06-18" });
    assert.equal(init.result.serverInfo.name, "qa-coordinator");
    assert.equal(init.result.serverInfo.version, "0.2.0");

    const ping = await mcp.rpc("ping");
    assert.deepEqual(ping.result, {});

    const list = await mcp.rpc("tools/list");
    const toolNames = list.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, ["coordinator_status", "route_qa_task", "ask_model", "ask_gpt", "ask_gemini"]);

    const statusRes = await mcp.rpc("tools/call", { name: "coordinator_status", arguments: {} });
    const statusText = statusRes.result.content[0].text;
    assert.ok(!statusText.includes("secret-ds-value-must-never-leak"), "must never leak API keys");
    const statusObj = JSON.parse(statusText);
    assert.equal(statusObj.version, "0.2.0");
    assert.ok(statusObj.ready_profiles.includes("gpt"));
    assert.ok(statusObj.ready_profiles.includes("deepseek"));

    const routeRes = await mcp.rpc("tools/call", {
      name: "route_qa_task",
      arguments: { lane: "api-contract-review", description: "wallet payout auth checks" },
    });
    const routeObj = JSON.parse(routeRes.result.content[0].text);
    assert.equal(routeObj.lane, "api-contract-review");
    assert.equal(routeObj.sensitive, true);
    assert.equal(routeObj.recommended.reviewer, "gpt");
    assert.equal(routeObj.recommended.bias_reader, "deepseek");
    assert.equal(routeObj.scoring.blocking_threshold, 15);

    const askModelRes = await mcp.rpc("tools/call", {
      name: "ask_model",
      arguments: { profile: "deepseek", prompt: "score findings", output_path: outPath },
    });
    const askModelObj = JSON.parse(askModelRes.result.content[0].text);
    assert.equal(askModelObj.backend, "deepseek-api");
    assert.equal(askModelObj.transport, "openai-compatible");
    assert.equal(askModelObj.text, "OK:/deepseek/chat/completions:score findings");
    assert.equal(readFileSync(outPath, "utf8").trim(), "OK:/deepseek/chat/completions:score findings");

    const askGptRes = await mcp.rpc("tools/call", {
      name: "ask_gpt",
      arguments: { prompt: "alias check" },
    });
    const askGptObj = JSON.parse(askGptRes.result.content[0].text);
    assert.equal(askGptObj.profile, "gpt");
    assert.equal(askGptObj.backend, "codex-mock");
    assert.equal(askGptObj.text, "ARG_CLI_OK:-p|alias check");
  } finally {
    mcp.close();
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
