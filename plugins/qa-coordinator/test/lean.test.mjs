import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askProfile, loadConfig } from "../mcp/providers.mjs";


function project(policy) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-lean-")));
  const dir = join(top, "project");
  mkdirSync(dir);
  if (policy) writeFileSync(join(dir, "qa-coordinator.project.json"), JSON.stringify(policy));
  const env = { PATH: process.env.PATH, HOME: top, QA_COORDINATOR_RUN_DIR: top, QA_COORDINATOR_PROJECT_DIR: dir };
  return { top, dir, env };
}

test("policy_mode unrestricted allows any model connected now or later; restricted keeps the list", () => {
  const open = project({ policy_mode: "unrestricted" });
  const closed = project({ policy_mode: "restricted", allowed_families: ["anthropic"] });
  const bad = project({ policy_mode: "open" });
  try {
    assert.deepEqual(loadConfig({ env: open.env }).config.policy.allowed_families, ["*"]);
    assert.deepEqual(loadConfig({ env: closed.env }).config.policy.allowed_families, ["anthropic"]);
    assert.throws(() => loadConfig({ env: bad.env }), /"policy_mode" must be "unrestricted" or "restricted"/);
  } finally {
    for (const box of [open, closed, bad]) rmSync(box.top, { recursive: true, force: true });
  }
});

test("an OpenAI-compatible answer cut by finish_reason length says to raise the output limit", async () => {
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "" }, finish_reason: "length" }] }));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const box = project({ policy_mode: "unrestricted" });
  try {
    const configPath = join(box.top, "models.json");
    writeFileSync(configPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        deepseek: {
          family: "deepseek",
          backends: [{
            id: "deepseek-api",
            transport: "openai-compatible",
            base_url: `http://127.0.0.1:${server.address().port}/v1`,
            api_key_env: "TEST_DEEPSEEK_KEY",
            model: "deepseek-test",
          }],
        },
      },
    }));
    await assert.rejects(
      askProfile("deepseek", "hi", { env: { ...box.env, TEST_DEEPSEEK_KEY: "k" }, configPath, maxRetries: 0 }),
      /used all 16384 output tokens before answering \(finish_reason "length"/,
    );
  } finally {
    server.close();
    rmSync(box.top, { recursive: true, force: true });
  }
});

test("a CLI reviewer that answers with nothing passes its stderr on, and agy stays in plan mode", async () => {
  const { top, dir, env } = project({ policy_mode: "unrestricted" });
  try {
    const script = join(top, "silent-cli");
    writeFileSync(script, `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => process.stderr.write("jetski: no output produced, a tool required the command permission"));
`, { mode: 0o755 });
    const cfgPath = join(top, "models.json");
    writeFileSync(cfgPath, JSON.stringify({
      replace_defaults: true,
      profiles: {
        silent: { family: "google", backends: [{ id: "silent-cli", transport: "cli", command: script, args: [], promptMode: "stdin" }] },
      },
    }));
    await assert.rejects(
      () => askProfile("silent", "review this", { configPath: cfgPath, env, cwd: dir }),
      /returned empty output: jetski: no output produced, a tool required the command permission/,
    );
    const { CLI_PRESETS } = await import("../mcp/providers.mjs");
    assert.deepEqual(CLI_PRESETS.antigravity.args.slice(0, 2), ["--mode", "plan"]);
    assert.ok(CLI_PRESETS.antigravity.args.includes("--sandbox"));
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("no command shares its name with a skill, which would keep SKILL.md from loading", () => {
  const plugin = fileURLToPath(new URL("..", import.meta.url));
  const commands = join(plugin, "commands");
  const names = existsSync(commands) ? readdirSync(commands).map((file) => file.replace(/\.md$/, "")) : [];
  const skills = readdirSync(join(plugin, "skills"));
  assert.deepEqual(names.filter((name) => skills.includes(name)), []);
});
