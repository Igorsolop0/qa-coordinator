import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callTool } from "../mcp/server.mjs";
import { qaGateFinalize, qaGateStart, qaRecordEvidence, qaVerifyStep } from "../mcp/ledger.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = resolve(here, "../scripts/qa-gate.mjs");
const nodeDir = dirname(process.execPath);

function gitBinary() {
  for (const candidate of ["/usr/bin/git", "/bin/git"]) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return "git";
}

function git(cwd, args) {
  const env = { ...process.env, PATH: `${process.env.PATH || ""}${delimiter}/usr/bin${delimiter}/bin` };
  const result = spawnSync(gitBinary(), args, { cwd, encoding: "utf8", env });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return (result.stdout || "").trim();
}

function sandbox() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "qa-ledger-")));
  const home = join(root, "home");
  const project = join(root, "project");
  const bin = join(root, "bin");
  for (const dir of [home, project, bin]) mkdirSync(dir);
  const cli = join(bin, "review-cli");
  writeFileSync(cli, `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => process.stdout.write(JSON.stringify({ result: "REVIEW_OK: no blocking finding", usage: { input_tokens: 6, output_tokens: 2 } })));
`);
  chmodSync(cli, 0o755);
  writeFileSync(join(root, "models.json"), JSON.stringify({
    replace_defaults: true,
    profiles: {
      gpt: { family: "openai", backends: [{ id: "gpt-cli", transport: "cli", command: cli, args: [], promptMode: "stdin", family: "openai" }] },
      gemini: { family: "google", backends: [{ id: "gem-cli", transport: "cli", command: cli, args: [], promptMode: "stdin", family: "google" }] },
    },
  }));
  writeFileSync(join(project, "qa-coordinator.project.json"), JSON.stringify({
    allowed_families: ["openai", "google"],
    risk_tiers: { high: ["verify_red", "verify_green", "cross_review"] },
  }));
  writeFileSync(join(project, "spec.test.mjs"), "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('x', () => assert.equal(1, 1));\n");
  git(project, ["init"]);
  git(project, ["config", "user.email", "qa@example.test"]);
  git(project, ["config", "user.name", "QA"]);
  git(project, ["add", "."]);
  git(project, ["commit", "-m", "baseline"]);
  const sha = git(project, ["rev-parse", "HEAD"]);
  const env = {
    PATH: `${bin}${delimiter}${nodeDir}${delimiter}/usr/bin${delimiter}/bin`,
    HOME: home,
    QA_COORDINATOR_CONFIG: join(root, "models.json"),
    QA_COORDINATOR_PROJECT_DIR: project,
    QA_COORDINATOR_RUN_DIR: join(root, "runs"),
  };
  return { root, home, project, env, sha, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

async function withEnv(env, fn) {
  const previous = { ...process.env };
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key];
    }
    Object.assign(process.env, previous);
  }
}

test("qa gate ledger records, verifies red/green, and finalizes PASS or BLOCKED", async () => {
  const box = sandbox();
  try {
    await withEnv(box.env, async () => {
      const started = await callTool("qa_gate_start", {
        run_id: "run-1",
        ticket: "TICKET-1",
        risk_tier: "high",
        lanes: ["e2e-review"],
        frozen_baseline_sha: box.sha,
        frozen_test_files: ["spec.test.mjs"],
      });
      assert.equal(started.ledger.required_steps.includes("verify_red"), true);
      assert.equal(existsSync(join(box.project, ".qa-runs", "run-1", "qa-ledger.json")), true);

      const blocked = await callTool("qa_gate_finalize", { run_id: "run-1" });
      assert.equal(blocked.verdict, "BLOCKED");
      assert.ok(blocked.missing.includes("verify_red"));

      await callTool("qa_record_evidence", {
        run_id: "run-1",
        step: "verify_red",
        status: "fail",
        commit_sha: box.sha,
        command: "npm test",
        exit_code: 1,
        output: "AssertionError: expected 1 to equal 2",
      });
      const red = await callTool("qa_verify_step", { run_id: "run-1", step: "verify_red" });
      assert.equal(red.ok, true, red.reason);

      await callTool("qa_record_evidence", {
        run_id: "run-1",
        step: "verify_red",
        status: "fail",
        exit_code: 1,
        output: "HTTP 401 unauthorized timeout",
      });
      const crash = await callTool("qa_verify_step", { run_id: "run-1", step: "verify_red" });
      assert.equal(crash.ok, false);
      assert.match(crash.reason, /401|assertion/);

      await callTool("qa_record_evidence", {
        run_id: "run-1",
        step: "verify_red",
        status: "fail",
        commit_sha: box.sha,
        command: "npm test",
        exit_code: 1,
        output: "AssertionError: expected value",
      });
      assert.equal((await callTool("qa_verify_step", { run_id: "run-1", step: "verify_red" })).ok, true);

      await callTool("qa_record_evidence", {
        run_id: "run-1",
        step: "verify_green",
        status: "pass",
        commit_sha: box.sha,
        command: "npm test",
        exit_code: 0,
        output: "ok 1",
      });
      const green = await callTool("qa_verify_step", { run_id: "run-1", step: "verify_green" });
      assert.equal(green.ok, true, green.reason);

      writeFileSync(join(box.project, "spec.test.mjs"), "import test from 'node:test';\ntest('x', () => {});\n");
      git(box.project, ["add", "spec.test.mjs"]);
      git(box.project, ["commit", "-m", "weaken"]);
      const weakenedSha = git(box.project, ["rev-parse", "HEAD"]);
      await callTool("qa_record_evidence", {
        run_id: "run-1",
        step: "verify_green",
        status: "pass",
        commit_sha: weakenedSha,
        exit_code: 0,
        output: "ok",
      });
      const weakened = await callTool("qa_verify_step", { run_id: "run-1", step: "verify_green" });
      assert.equal(weakened.ok, false);
      assert.match(weakened.reason, /weakened/);

      git(box.project, ["checkout", box.sha, "--", "spec.test.mjs"]);
      git(box.project, ["commit", "-m", "restore"]);
      const restored = git(box.project, ["rev-parse", "HEAD"]);
      await callTool("qa_record_evidence", {
        run_id: "run-1",
        step: "verify_green",
        status: "pass",
        commit_sha: restored,
        exit_code: 0,
        output: "ok",
      });
      assert.equal((await callTool("qa_verify_step", { run_id: "run-1", step: "verify_green" })).ok, true);

      const review = await callTool("qa_cross_review", {
        run_id: "run-1",
        profile: "gpt",
        prompt: "review the candidate",
        author_profile: "gemini",
        findings: [{ id: "r1", summary: "missing edge", status: "open" }],
      });
      assert.equal(review.review.usage.input, 6);
      assert.equal(review.record.findings[0].status, "open");
      assert.equal((await callTool("qa_verify_step", { run_id: "run-1", step: "cross_review" })).ok, false);

      await callTool("qa_record_evidence", {
        run_id: "run-1",
        step: "cross_review",
        status: "pass",
        findings: [{ id: "r1", summary: "missing edge", status: "fixed" }],
      });
      const afterFix = JSON.parse(readFileSync(join(box.project, ".qa-runs", "run-1", "qa-ledger.json"), "utf8"));
      assert.equal(afterFix.steps.cross_review.findings.length, 1);
      assert.equal(afterFix.steps.cross_review.findings[0].status, "fixed");
      assert.equal((await callTool("qa_verify_step", { run_id: "run-1", step: "cross_review" })).ok, true);

      const pass = await callTool("qa_gate_finalize", { run_id: "run-1" });
      assert.equal(pass.verdict, "PASS", JSON.stringify(pass));
      const trace = readFileSync(join(box.project, ".qa-runs", "run-1", "trace.jsonl"), "utf8");
      assert.match(trace, /"usage"/);
    });
  } finally {
    box.cleanup();
  }
});

test("ledger paths stay inside the project and reject traversal run ids", async () => {
  const box = sandbox();
  try {
    await withEnv(box.env, async () => {
      await assert.rejects(() => qaGateStart({ run_id: "../escape" }), /run_id must be/);
      await qaGateStart({ run_id: "safe-run", risk_tier: "low" }, { env: box.env });
      const outside = join(box.root, "outside.json");
      writeFileSync(outside, "{}\n");
      symlinkSync(outside, join(box.project, ".qa-runs", "safe-run", "qa-ledger.json.link"));
      await assert.rejects(
        () => qaRecordEvidence({ run_id: "missing-run", step: "verify_green" }, { env: box.env }),
        /no QA ledger/,
      );
    });
  } finally {
    box.cleanup();
  }
});

test("qa-gate CLI finalize exits non-zero when BLOCKED and zero when PASS", async () => {
  const box = sandbox();
  try {
    const start = spawnSync(process.execPath, [cliPath, "start", "--run-id", "cli-run", "--risk-tier", "low", "--ticket", "CLI"], {
      env: box.env,
      encoding: "utf8",
    });
    assert.equal(start.status, 0, start.stderr);
    const blocked = spawnSync(process.execPath, [cliPath, "finalize", "--run-id", "cli-run"], { env: box.env, encoding: "utf8" });
    assert.equal(blocked.status, 1);
    assert.match(blocked.stdout, /BLOCKED/);

    spawnSync(process.execPath, [cliPath, "record", "--run-id", "cli-run", "--step", "verify_green", "--status", "pass", "--exit-code", "0", "--commit-sha", box.sha, "--output", "ok"], { env: box.env });
    const verifyGreen = spawnSync(process.execPath, [cliPath, "verify", "--run-id", "cli-run", "--step", "verify_green"], { env: box.env, encoding: "utf8" });
    assert.equal(verifyGreen.status, 0, verifyGreen.stderr + verifyGreen.stdout);

    await withEnv(box.env, async () => {
      await callTool("qa_cross_review", { run_id: "cli-run", profile: "gpt", prompt: "review", author_profile: "gemini" });
    });
    const verifyReview = spawnSync(process.execPath, [cliPath, "verify", "--run-id", "cli-run", "--step", "cross_review"], { env: box.env, encoding: "utf8" });
    assert.equal(verifyReview.status, 0, verifyReview.stderr + verifyReview.stdout);

    const pass = spawnSync(process.execPath, [cliPath, "finalize", "--run-id", "cli-run"], { env: box.env, encoding: "utf8" });
    assert.equal(pass.status, 0, pass.stderr + pass.stdout);
    assert.match(pass.stdout, /PASS/);
  } finally {
    box.cleanup();
  }
});

test("direct ledger helpers verify a setup crash as not red", async () => {
  const box = sandbox();
  try {
    await qaGateStart({ run_id: "red-run", risk_tier: "high" }, { env: box.env });
    await qaRecordEvidence({
      run_id: "red-run",
      step: "verify_red",
      status: "fail",
      exit_code: 1,
      output: "Error: connect ETIMEDOUT",
    }, { env: box.env });
    const red = await qaVerifyStep({ run_id: "red-run", step: "verify_red" }, { env: box.env });
    assert.equal(red.ok, false);
    const fin = await qaGateFinalize({ run_id: "red-run" }, { env: box.env });
    assert.equal(fin.verdict, "BLOCKED");
  } finally {
    box.cleanup();
  }
});

test("stale verification, failing green runs, and frozen-test bypasses cannot PASS", async () => {
  const box = sandbox();
  try {
    await qaGateStart({
      run_id: "strict-run",
      risk_tier: "low",
      frozen_baseline_sha: box.sha,
      frozen_test_files: ["spec.test.mjs"],
    }, { env: box.env });
    await qaRecordEvidence({
      run_id: "strict-run",
      step: "verify_green",
      status: "pass",
      commit_sha: box.sha,
      exit_code: 0,
      output: "ok",
    }, { env: box.env });
    assert.equal((await qaVerifyStep({ run_id: "strict-run", step: "verify_green" }, { env: box.env })).ok, true);
    const fakePass = await qaVerifyStep({ run_id: "strict-run", step: "cross_review", status: "pass" }, { env: box.env });
    assert.equal(fakePass.ok, false);

    await qaRecordEvidence({
      run_id: "strict-run",
      step: "verify_green",
      status: "fail",
      exit_code: 1,
      output: "3 failed",
    }, { env: box.env });
    const stale = await qaGateFinalize({ run_id: "strict-run" }, { env: box.env });
    assert.equal(stale.verdict, "BLOCKED");

    const inherited = await qaVerifyStep({
      run_id: "strict-run",
      step: "verify_green",
      exit_code: 1,
      output: "3 failed",
    }, { env: box.env });
    assert.equal(inherited.ok, false);

    await assert.rejects(
      () => qaGateStart({ run_id: "bad-sha", frozen_baseline_sha: "--output=/tmp/x" }, { env: box.env }),
      /commit id/,
    );
    await qaRecordEvidence({
      run_id: "strict-run",
      step: "verify_green",
      frozen_test_files: [],
      frozen_baseline_sha: box.sha,
    }, { env: box.env });
    const ledger = JSON.parse(readFileSync(join(box.project, ".qa-runs", "strict-run", "qa-ledger.json"), "utf8"));
    assert.deepEqual(ledger.frozen_test_files, ["spec.test.mjs"]);
  } finally {
    box.cleanup();
  }
});

test("verify_red rejects mocha and TAP setup crashes even when runner words appear", async () => {
  const box = sandbox();
  try {
    await qaGateStart({ run_id: "crash-run", risk_tier: "high" }, { env: box.env });
    await qaRecordEvidence({
      run_id: "crash-run",
      step: "verify_red",
      status: "fail",
      exit_code: 1,
      command: "npx mocha expect-login.spec.ts",
      output: "1 failing\n Error: Request failed with status code 401",
    }, { env: box.env });
    const mocha = await qaVerifyStep({ run_id: "crash-run", step: "verify_red" }, { env: box.env });
    assert.equal(mocha.ok, false);

    await qaRecordEvidence({
      run_id: "crash-run",
      step: "verify_red",
      status: "fail",
      exit_code: 1,
      output: "not ok 1 - login\nError: connect ECONNREFUSED",
    }, { env: box.env });
    const tap = await qaVerifyStep({ run_id: "crash-run", step: "verify_red" }, { env: box.env });
    assert.equal(tap.ok, false);
  } finally {
    box.cleanup();
  }
});

test("verify_red accepts Playwright and Jest assertion failures", async () => {
  const box = sandbox();
  try {
    await qaGateStart({ run_id: "pw-run", risk_tier: "high" }, { env: box.env });
    for (const output of [
      "Error: expect(received).toBe(expected)",
      "expect(locator).toBeVisible() failed\nTimeout: 5000ms",
      "expect(received).toEqual(expected)",
    ]) {
      await qaRecordEvidence({
        run_id: "pw-run",
        step: "verify_red",
        status: "fail",
        exit_code: 1,
        output,
      }, { env: box.env });
      const red = await qaVerifyStep({ run_id: "pw-run", step: "verify_red" }, { env: box.env });
      assert.equal(red.ok, true, `${output}: ${red.reason}`);
    }
  } finally {
    box.cleanup();
  }
});

test("qa_gate_start refuses an existing ledger unless restart archives it", async () => {
  const box = sandbox();
  try {
    await qaGateStart({
      run_id: "keep-run",
      risk_tier: "high",
      frozen_test_files: ["spec.test.mjs"],
    }, { env: box.env });
    await qaRecordEvidence({
      run_id: "keep-run",
      step: "cross_review",
      findings: [{ id: "r1", summary: "open issue", status: "open" }],
    }, { env: box.env });
    await assert.rejects(
      () => qaGateStart({ run_id: "keep-run", risk_tier: "low" }, { env: box.env }),
      /already exists/,
    );
    const kept = JSON.parse(readFileSync(join(box.project, ".qa-runs", "keep-run", "qa-ledger.json"), "utf8"));
    assert.deepEqual(kept.frozen_test_files, ["spec.test.mjs"]);
    assert.equal(kept.steps.cross_review.findings[0].id, "r1");
    assert.equal(kept.risk_tier, "high");

    await qaGateStart({ run_id: "keep-run", risk_tier: "low", restart: true }, { env: box.env });
    const restarted = JSON.parse(readFileSync(join(box.project, ".qa-runs", "keep-run", "qa-ledger.json"), "utf8"));
    assert.equal(restarted.risk_tier, "low");
    assert.deepEqual(restarted.frozen_test_files, []);
    const archived = (await import("node:fs")).readdirSync(join(box.project, ".qa-runs", "keep-run")).filter((name) => name.startsWith("qa-ledger.") && name !== "qa-ledger.json");
    assert.equal(archived.length, 1);
  } finally {
    box.cleanup();
  }
});

test("cross_review cannot PASS from caller status without qa_cross_review", async () => {
  const box = sandbox();
  try {
    await qaGateStart({ run_id: "review-run", risk_tier: "low" }, { env: box.env });
    await qaRecordEvidence({
      run_id: "review-run",
      step: "verify_green",
      status: "pass",
      commit_sha: box.sha,
      exit_code: 0,
      output: "ok",
    }, { env: box.env });
    assert.equal((await qaVerifyStep({ run_id: "review-run", step: "verify_green" }, { env: box.env })).ok, true);
    const fake = await qaVerifyStep({ run_id: "review-run", step: "cross_review", status: "pass", output: "reviewed" }, { env: box.env });
    assert.equal(fake.ok, false);
    const fin = await qaGateFinalize({ run_id: "review-run" }, { env: box.env });
    assert.equal(fin.verdict, "BLOCKED");
    assert.ok(fin.unverified.includes("cross_review") || fin.missing.includes("cross_review"));
  } finally {
    box.cleanup();
  }
});
