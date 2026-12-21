// QA Gate Ledger: path-confined qa-ledger.json + trace.jsonl under .qa-runs/<run-id>/.

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import {
  confinePath,
  loadConfig,
  projectDirectory,
  readConfinedFile,
} from "./providers.mjs";
import { appendTrace, assertRunId, runLedgerDir } from "./trace.mjs";

export const DEFAULT_STEPS = [
  "repro",
  "spec",
  "verify_red",
  "fix",
  "verify_green",
  "cross_review",
  "bias_read",
  "security_check",
];

export const DEFAULT_RISK_TIERS = {
  low: ["verify_green", "cross_review"],
  medium: ["repro", "spec", "verify_red", "fix", "verify_green", "cross_review"],
  high: [...DEFAULT_STEPS],
};

const SETUP_CRASH_RE = /\b(401|403|unauthori[sz]ed|forbidden|timed? ?out|timeout|econnreset|econnrefused|enoent|cannot find module|setup (?:failed|crash)|beforeAll)\b/i;
const ASSERTION_RE = /\b(AssertionError|ERR_ASSERTION|assert(?:ion)? failed|expect\s*\(|toBe(?:Visible|Enabled|Hidden)?\s*\(|toEqual\s*\(|toHave\w*\s*\()/i;
const COMMIT_ID_RE = /^[0-9a-f]{7,40}$/i;
const ledgerLocks = new Map();

function nowIso() {
  return new Date().toISOString();
}

function findGit(env = process.env) {
  const candidates = [];
  for (const dir of String(env.PATH || "").split(delimiter).filter(Boolean)) {
    candidates.push(join(dir, process.platform === "win32" ? "git.exe" : "git"));
  }
  candidates.push("/usr/bin/git", "/bin/git");
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return "git";
}

function gitEnv(env = process.env) {
  const path = String(env.PATH || "");
  const extras = ["/usr/bin", "/bin"].filter((dir) => !path.split(delimiter).includes(dir));
  return { ...env, PATH: [path, ...extras].filter(Boolean).join(delimiter) };
}

function git(args, cwd, env = process.env) {
  const childEnv = gitEnv(env);
  const result = spawnSync(findGit(childEnv), args, { cwd, encoding: "utf8", env: childEnv });
  return {
    ok: result.status === 0,
    stdout: (result.stdout || "").trim(),
    stderr: (result.stderr || "").trim(),
    status: result.status,
  };
}

function currentHead(cwd, env = process.env) {
  const head = git(["rev-parse", "HEAD"], cwd, env);
  return head.ok ? head.stdout : null;
}

function ledgerPath(runId, env) {
  return join(projectDirectory(env), ".qa-runs", assertRunId(runId), "qa-ledger.json");
}

function readLedger(runId, env = process.env) {
  const project = projectDirectory(env);
  const path = ledgerPath(runId, env);
  if (!existsSync(path)) throw new Error(`no QA ledger for run "${runId}"; call qa_gate_start first`);
  const { data } = readConfinedFile(path, [project], { env, base: project, label: "ledger path" });
  return JSON.parse(data.toString("utf8"));
}

async function withLedgerLock(runId, fn) {
  const id = assertRunId(runId);
  const previous = ledgerLocks.get(id) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  ledgerLocks.set(id, previous.then(() => current));
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (ledgerLocks.get(id) === current) ledgerLocks.delete(id);
  }
}

function assertCommitId(value, label) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !COMMIT_ID_RE.test(value.trim())) {
    throw new Error(`${label} must be a git commit id`);
  }
  return value.trim();
}

function upsertFinding(record, finding) {
  if (!finding || typeof finding !== "object") return;
  const id = finding.id || `f${record.findings.length + 1}`;
  const next = {
    id,
    summary: finding.summary || finding.text || "",
    status: finding.status === "fixed" ? "fixed" : "open",
  };
  const existing = record.findings.find((item) => item.id === id);
  if (existing) {
    if (next.summary) existing.summary = next.summary;
    existing.status = next.status;
    return;
  }
  record.findings.push(next);
}

function writeLedger(ledger, env = process.env) {
  const project = projectDirectory(env);
  const dir = join(project, ".qa-runs", ledger.run_id);
  mkdirSync(dir, { recursive: true });
  const path = confinePath(join(dir, "qa-ledger.json"), [project], {
    env,
    base: project,
    label: "ledger path",
    noFollowLeaf: true,
    refuseHardLinks: true,
  });
  writeFileSync(path, `${JSON.stringify(ledger, null, 2)}\n`);
  return path;
}

function requiredSteps(riskTier, policy) {
  const tiers = { ...DEFAULT_RISK_TIERS, ...(policy?.risk_tiers || {}) };
  if (Array.isArray(policy?.required_gates) && policy.required_gates.length) return [...policy.required_gates];
  const steps = tiers[riskTier] || tiers.high || DEFAULT_STEPS;
  return [...steps];
}

function stepRecord(ledger, step) {
  if (!ledger.steps[step]) {
    ledger.steps[step] = {
      status: "pending",
      verified: false,
      evidence: [],
      findings: [],
    };
  }
  return ledger.steps[step];
}

function openFindings(ledger) {
  const open = [];
  for (const [step, record] of Object.entries(ledger.steps || {})) {
    for (const finding of record.findings || []) {
      if (finding.status !== "fixed") open.push({ step, ...finding });
    }
  }
  return open;
}

function assertionCount(text) {
  return (String(text).match(/\b(expect|assert|toEqual|toBe|toHave|should)\b/g) || []).length;
}

export async function qaGateStart(args = {}, options = {}) {
  const env = options.env || process.env;
  const runId = assertRunId(args.run_id);
  const { config } = loadConfig({ env, projectDir: options.projectDir || projectDirectory(env), configPath: options.configPath });
  const riskTier = typeof args.risk_tier === "string" && args.risk_tier.trim() ? args.risk_tier.trim() : "high";
  const lanes = Array.isArray(args.lanes) && args.lanes.length
    ? args.lanes.map(String)
    : (config.policy.lanes || []);
  const steps = requiredSteps(riskTier, config.policy);
  const project = projectDirectory(env);
  await runLedgerDir(runId, env);
  mkdirSync(join(project, ".qa-runs", runId), { recursive: true });
  const existing = ledgerPath(runId, env);
  if (existsSync(existing)) {
    if (args.restart !== true) {
      throw new Error(`QA ledger for run "${runId}" already exists; pass restart: true to archive it and start again`);
    }
    const archived = join(project, ".qa-runs", runId, `qa-ledger.${Date.now()}.json`);
    renameSync(existing, archived);
  }
  const head = currentHead(project, env);
  const ledger = {
    run_id: runId,
    ticket: typeof args.ticket === "string" ? args.ticket : "",
    risk_tier: riskTier,
    lanes,
    required_steps: steps,
    started_at: nowIso(),
    start_sha: head,
    frozen_baseline_sha: assertCommitId(args.frozen_baseline_sha, "frozen_baseline_sha") || head,
    frozen_test_files: Array.isArray(args.frozen_test_files) ? args.frozen_test_files.map(String) : [],
    steps: Object.fromEntries(steps.map((step) => [step, { status: "pending", verified: false, evidence: [], findings: [] }])),
    reviews: [],
    verdict: null,
  };
  const path = writeLedger(ledger, env);
  return { ok: true, path, ledger };
}

export async function qaRecordEvidence(args = {}, options = {}) {
  const env = options.env || process.env;
  return withLedgerLock(args.run_id, async () => {
    const ledger = readLedger(args.run_id, env);
    const step = String(args.step || "").trim();
    if (!step) throw new Error("step is required");
    const record = stepRecord(ledger, step);
    const evidence = {
      ts: nowIso(),
      status: args.status || "recorded",
      commit_sha: args.commit_sha || currentHead(projectDirectory(env), env),
      command: args.command || null,
      exit_code: args.exit_code ?? null,
      artifacts: Array.isArray(args.artifacts) ? args.artifacts : [],
      output: typeof args.output === "string" ? args.output : (typeof args.findings === "string" ? args.findings : null),
    };
    record.evidence.push(evidence);
    record.verified = false;
    if (args.status) record.status = args.status;
    const findings = Array.isArray(args.findings) ? args.findings : [];
    for (const finding of findings) upsertFinding(record, finding);
    writeLedger(ledger, env);
    return { ok: true, run_id: ledger.run_id, step, record };
  });
}

function latestEvidence(record) {
  return record.evidence?.at(-1) || null;
}

function verifyRed(record) {
  const evidence = latestEvidence(record);
  if (!evidence) return { ok: false, reason: "verify_red has no recorded evidence" };
  const output = evidence.output || "";
  const failed = evidence.exit_code !== 0 && evidence.exit_code !== null;
  if (!failed && evidence.status !== "fail" && evidence.status !== "red") {
    return { ok: false, reason: "verify_red needs a failing run (non-zero exit or status fail/red)" };
  }
  const assertion = ASSERTION_RE.test(output) || evidence.status === "assertion_failure";
  if (SETUP_CRASH_RE.test(output) && !assertion) {
    return { ok: false, reason: "verify_red looks like 401/403/timeout/setup crash rather than an assertion failure" };
  }
  if (!assertion) {
    return { ok: false, reason: "verify_red output does not indicate an assertion failure" };
  }
  return { ok: true, reason: "failing run is an assertion failure" };
}

function verifyCrossReview(ledger, env) {
  const reviews = Array.isArray(ledger.reviews) ? ledger.reviews : [];
  if (!reviews.length) return { ok: false, reason: "cross_review has no qa_cross_review result" };
  const head = currentHead(projectDirectory(env), env);
  const current = [...reviews].reverse().find((review) => !head || !review.commit_sha || review.commit_sha === head);
  if (!current) return { ok: false, reason: `cross_review has no review for current HEAD ${head}` };
  const open = (ledger.steps.cross_review?.findings || []).filter((finding) => finding.status !== "fixed");
  if (open.length) return { ok: false, reason: "cross_review still has open findings" };
  return { ok: true, reason: "cross_review recorded a qa_cross_review result for current HEAD" };
}

function verifyGreen(ledger, record, env) {
  const evidence = latestEvidence(record);
  if (!evidence) return { ok: false, reason: "verify_green has no recorded evidence" };
  if (evidence.exit_code != null && evidence.exit_code !== 0) {
    return { ok: false, reason: "verify_green needs a passing run with exit_code 0" };
  }
  if (evidence.exit_code == null && evidence.status !== "pass" && evidence.status !== "green") {
    return { ok: false, reason: "verify_green needs a passing run" };
  }
  const project = projectDirectory(env);
  const head = currentHead(project, env);
  if (head && evidence.commit_sha && evidence.commit_sha !== head) {
    return { ok: false, reason: `verify_green commit ${evidence.commit_sha} does not match current HEAD ${head}` };
  }
  const baseline = ledger.frozen_baseline_sha;
  const files = ledger.frozen_test_files || [];
  if (baseline && files.length) {
    const commit = assertCommitId(baseline, "frozen_baseline_sha");
    for (const file of files) {
      const confined = confinePath(file, [project], { env, base: project, label: "frozen test file" });
      if (!existsSync(confined)) {
        return { ok: false, reason: `frozen test file was removed: ${file}` };
      }
      const before = git(["show", "--end-of-options", `${commit}:${file}`], project, env);
      if (!before.ok) {
        return { ok: false, reason: `frozen test file was missing at baseline or could not be read: ${file}` };
      }
      const after = readFileSync(confined, "utf8");
      if (assertionCount(after) < assertionCount(before.stdout)) {
        return { ok: false, reason: `frozen test file was weakened: ${file}` };
      }
    }
  }
  return { ok: true, reason: "passing run matches HEAD and frozen tests were not weakened" };
}

export async function qaVerifyStep(args = {}, options = {}) {
  const env = options.env || process.env;
  if (args.output || args.exit_code !== undefined || args.command || args.commit_sha) {
    await qaRecordEvidence({ ...args, status: args.status }, options);
    return qaVerifyStep({ run_id: args.run_id, step: args.step }, options);
  }
  return withLedgerLock(args.run_id, async () => {
    const ledger = readLedger(args.run_id, env);
    const step = String(args.step || "").trim();
    if (!step) throw new Error("step is required");
    const record = stepRecord(ledger, step);
    let result;
    if (step === "verify_red") result = verifyRed(record);
    else if (step === "verify_green") result = verifyGreen(ledger, record, env);
    else if (step === "cross_review") result = verifyCrossReview(ledger, env);
    else {
      const evidence = latestEvidence(record);
      const done = record.status === "pass" || record.status === "fixed" || record.status === "ok" || evidence?.status === "pass";
      result = done
        ? { ok: true, reason: `${step} has recorded evidence` }
        : { ok: false, reason: `${step} is not marked pass/fixed and has no passing evidence` };
    }
    record.verified = result.ok;
    record.verify_reason = result.reason;
    if (result.ok && (record.status === "pending" || record.status === "recorded")) record.status = "pass";
    writeLedger(ledger, env);
    return { ok: result.ok, run_id: ledger.run_id, step, verified: result.ok, reason: result.reason, record };
  });
}

export async function qaCrossReview(args = {}, options = {}) {
  const env = options.env || process.env;
  const ledger = readLedger(args.run_id, env);
  const route = options.route;
  const ask = options.ask;
  if (typeof route !== "function" || typeof ask !== "function") {
    throw new Error("qa_cross_review needs route and ask handlers");
  }
  const routed = await route({
    lane: args.lane || ledger.lanes[0] || "e2e-review",
    description: args.description || ledger.ticket || "cross review",
    author_profile: args.author_profile,
    sensitive: args.sensitive,
  });
  const profile = args.profile || routed.recommended?.reviewer;
  if (!profile) throw new Error("no reviewer profile is ready for qa_cross_review");
  const prompt = args.prompt || `Review the work for ticket ${ledger.ticket || ledger.run_id}. Return findings only.`;
  const started = Date.now();
  let result;
  try {
    result = await ask(profile, {
      prompt,
      system: args.system,
      model: args.model,
      images: args.images,
      run_id: ledger.run_id,
    });
  } catch (err) {
    await appendTrace({
      profile,
      backend: null,
      model: args.model || null,
      auth_mode: null,
      duration_ms: Date.now() - started,
      status: "error",
      error_code: err.code || null,
      usage: {},
    }, { env, runId: ledger.run_id });
    throw err;
  }
  const findings = Array.isArray(args.findings) ? args.findings : parseFindings(result.text);
  const review = {
    ts: nowIso(),
    profile: result.profile || profile,
    backend: result.backend,
    model: result.model,
    family: result.family,
    usage: result.usage || {},
    text: result.text,
    findings,
    commit_sha: currentHead(projectDirectory(env), env),
  };
  const applied = await withLedgerLock(args.run_id, async () => {
    const fresh = readLedger(args.run_id, env);
    fresh.reviews.push(review);
    const record = stepRecord(fresh, "cross_review");
    record.evidence.push({
      ts: review.ts,
      status: findings.some((f) => f.status !== "fixed") ? "fail" : "pass",
      commit_sha: currentHead(projectDirectory(env), env),
      command: `ask_model ${profile}`,
      exit_code: 0,
      artifacts: [],
      output: result.text,
    });
    record.verified = false;
    for (const finding of findings) upsertFinding(record, finding);
    record.status = record.findings.some((f) => f.status !== "fixed") ? "fail" : "pass";
    writeLedger(fresh, env);
    return record;
  });
  await appendTrace({
    profile: review.profile,
    backend: review.backend,
    model: review.model,
    auth_mode: result.auth_mode || null,
    duration_ms: Date.now() - started,
    status: "ok",
    error_code: null,
    usage: review.usage,
  }, { env, runId: ledger.run_id });
  return { ok: true, run_id: ledger.run_id, routed, review, record: applied };
}

function parseFindings(text) {
  const findings = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = line.match(/^\s*[-*]\s+\[(open|fixed)\]\s+(.+)/i)
      || line.match(/^\s*[-*]\s+FINDING:\s*(?:\[(open|fixed)\]\s+)?(.+)/i);
    if (match) findings.push({ summary: match[2].trim(), status: (match[1] || "open").toLowerCase() });
  }
  return findings;
}

export async function qaGateFinalize(args = {}, options = {}) {
  const env = options.env || process.env;
  return withLedgerLock(args.run_id, async () => {
    const ledger = readLedger(args.run_id, env);
    const missing = [];
    const unverified = [];
    const unfixed = [];
    for (const step of ledger.required_steps) {
      const record = ledger.steps[step];
      if (!record || record.status === "pending" || !(record.evidence || []).length) {
        missing.push(step);
        continue;
      }
      if (step === "verify_red") {
        const red = verifyRed(record);
        record.verified = red.ok;
        record.verify_reason = red.reason;
      } else if (step === "verify_green") {
        const green = verifyGreen(ledger, record, env);
        record.verified = green.ok;
        record.verify_reason = green.reason;
      } else if (step === "cross_review") {
        const review = verifyCrossReview(ledger, env);
        record.verified = review.ok;
        record.verify_reason = review.reason;
      }
      if (!record.verified) unverified.push(step);
    }
    for (const finding of openFindings(ledger)) unfixed.push(finding);
    const blocked = missing.length + unverified.length + unfixed.length > 0;
    ledger.verdict = blocked ? "BLOCKED" : "PASS";
    ledger.finalized_at = nowIso();
    ledger.finalize = { missing, unverified, unfixed };
    writeLedger(ledger, env);
    return {
      verdict: ledger.verdict,
      run_id: ledger.run_id,
      missing,
      unverified,
      unfixed,
      ledger,
    };
  });
}

export { readLedger };
