#!/usr/bin/env node
// qa-coordinator MCP server v0.2.0 (stdio, newline-delimited JSON-RPC 2.0, zero dependencies).
// Tools: project_doctor, coordinator_status, route_qa_task, ask_model, ask_gpt, ask_gemini.
// All ask_* calls are report-only: reviewers return findings and never edit project files.

import { createInterface } from "node:readline";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  askProfile,
  confinePath,
  loadConfig,
  runDirectory,
  status,
} from "./providers.mjs";
import { confineWorkingDirectory, resolveRunOutputPath, writeRunOutput } from "./providers.mjs";
import { runDoctor } from "./doctor.mjs";

const VERSION = "0.2.0";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2024-11-05"];
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

const LANES = {
  "test-gen": {
    skill: "e2e-writer / api-contract-writer",
    author_candidates: ["claude", "gpt", "opencode"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "openrouter", "xai", "ollama", "claude", "opencode"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt", "xai", "openrouter", "claude", "opencode", "ollama"],
    summary: "Generate Playwright API or E2E tests via qa-skills, then independently review.",
  },
  "api-contract-review": {
    skill: "api-contract-reviewer",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "openrouter", "ollama", "opencode", "claude"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt", "claude", "opencode"],
    summary: "Independent API contract test review (assertions, boundary checks, mutation proof).",
  },
  "e2e-review": {
    skill: "pw-test-review",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "openrouter", "ollama", "opencode", "claude"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt", "claude", "opencode"],
    summary: "Independent Playwright E2E review + optional visual/screenshot bias check.",
  },
  "bias-audit": {
    skill: "-",
    author_candidates: [],
    review_candidates: [],
    bias_candidates: ["gemini", "gpt", "deepseek", "glm", "xai", "openrouter", "ollama", "claude", "opencode"],
    summary: "Blind read by a model that did not author or review the work.",
  },
  "failure-triage": {
    skill: "pw-failure-triage",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "ollama", "opencode", "claude"],
    bias_candidates: ["gemini", "deepseek", "glm", "claude"],
    summary: "Triage red Playwright runs and verify flaky vs product-bug classifications.",
  },
  "shift-left": {
    skill: "qa-shift-left",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "openrouter", "ollama", "opencode", "claude"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt", "claude", "opencode"],
    summary: "Shift-left test plan & requirement ambiguity check before implementation.",
  },
};

const LEGACY_ALIASES = {
  "test-plan": "shift-left",
  "api-tests": "api-contract-review",
  "e2e-tests": "e2e-review",
  "test-review": "e2e-review",
  "bias-check": "bias-audit",
  "red-run": "failure-triage",
};

const SENSITIVE = /\b(money|payments?|credits?|balance|prices?|payouts?|log[- ]?ins?|sign[- ]?ins?|auth(?:entication|orization)?|permissions?|privacy|passwords?|wallets?|billing|checkout|withdrawals?|deposits?|refunds?|pii|api[- ]keys?|access[- ]tokens?|auth(?:entication)?[- ]tokens?)\b/i;

function isSensitive(text, projectTerms = []) {
  if (SENSITIVE.test(text)) return true;
  const patterns = projectTerms
    .filter((term) => typeof term === "string" && term.trim())
    .map((term) => term.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"));
  if (patterns.length === 0) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${patterns.join("|")})(?![\\p{L}\\p{N}_])`, "iu").test(text);
}

const callsByRun = new Map();

function runKey(args = {}) {
  return typeof args.run_id === "string" && args.run_id.trim() ? args.run_id.trim() : "default";
}

function maxCalls() {
  return loadConfig().config?.limits?.max_calls_per_run ?? 20;
}

function callsUsed(runId) {
  return callsByRun.get(runId) || 0;
}

function orderedReady(preferred, profilesMap, excludeNames, excludeFamilies) {
  const names = [];
  const seen = new Set();
  for (const name of [...preferred, ...Object.keys(profilesMap)]) {
    if (seen.has(name)) continue;
    seen.add(name);
    const profile = profilesMap[name];
    if (!profile?.ready) continue;
    if (excludeNames.has(name)) continue;
    if (profile.family && excludeFamilies.has(profile.family)) continue;
    names.push(name);
  }
  return names;
}

function pickDistinctFamilies(candidates, profilesMap, count, excludeFamilies) {
  const picked = [];
  const usedFamilies = new Set(excludeFamilies);
  for (const name of candidates) {
    const family = profilesMap[name]?.family;
    if (!family || usedFamilies.has(family)) continue;
    picked.push(name);
    usedFamilies.add(family);
    if (picked.length >= count) break;
  }
  return picked;
}

const tools = [
  {
    name: "project_doctor",
    description: "Run this first, before route_qa_task or any ask_* call. Read-only check of the project's QA setup: instruction file sections, qa-coordinator.project.json policy, Playwright config, the qa-skills plugin and ready model families. If ok is false, dispatch nothing: show each missing_required check with its fix and offer to fix them with the user.",
    inputSchema: {
      type: "object",
      properties: {
        test_dir: { type: "string", description: "Test project folder relative to the project root; overrides test_dir from qa-coordinator.project.json." },
      },
    },
  },
  {
    name: "coordinator_status",
    description: "Inspect configured model profiles and backends (CLI binaries, auth readiness, API key env presence). Never prints secret values.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: { type: "string", description: "Optional run id whose call budget should be reported." },
      },
    },
  },
  {
    name: "route_qa_task",
    description: "Recommend ready author, independent reviewer, and bias reader profiles. Sensitive tasks return two reviewers from distinct model families.",
    inputSchema: {
      type: "object",
      properties: {
        lane: {
          type: "string",
          enum: [...Object.keys(LANES), ...Object.keys(LEGACY_ALIASES)],
          description: "QA lane (test-gen, api-contract-review, e2e-review, bias-audit, failure-triage, shift-left; legacy v0.1.0 job names also accepted).",
        },
        job: {
          type: "string",
          description: "Legacy alias for lane (backwards compatibility with v0.1.0).",
        },
        description: {
          type: "string",
          description: "Short description of the task; used to detect money/auth/permission sensitivity.",
        },
        sensitive: {
          type: "boolean",
          description: "Explicit sensitivity override. When omitted, sensitivity is inferred from description.",
        },
        author_profile: {
          type: "string",
          description: "Profile that authored the work (excluded from independent review and bias recommendations).",
        },
      },
    },
  },
  {
    name: "ask_model",
    description: "Send a report-only prompt to any configured profile (e.g. gpt, gemini, deepseek, glm, claude, opencode, ollama) using its CLI subscription or OpenAI-compatible/Gemini API fallback chain.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string", description: "Profile name from models.json or built-in defaults (e.g. gpt, gemini, deepseek, glm, claude, ollama)." },
        prompt: { type: "string", description: "Prompt text to send." },
        system: { type: "string", description: "Optional system prompt." },
        model: { type: "string", description: "Optional model ID override, applied only when compatible with the backend family." },
        timeout_ms: { type: "number", description: "Optional timeout in milliseconds." },
        cwd: { type: "string", description: "Optional working directory for CLI transports." },
        images: { type: "array", items: { type: "string" }, description: "Optional png/jpg/webp paths inside the project or run directory." },
        output_path: { type: "string", description: "Optional file path inside QA_COORDINATOR_RUN_DIR (default ~/.qa-coordinator-runs)." },
        run_id: { type: "string", description: "Optional run id for call-budget scoping." },
      },
      required: ["profile", "prompt"],
    },
  },
  {
    name: "ask_gpt",
    description: "Backwards-compatible alias for ask_model with profile='gpt' (Codex CLI subscription -> OpenAI API fallback).",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        system: { type: "string" },
        model: { type: "string" },
        timeout_ms: { type: "number" },
        cwd: { type: "string" },
        images: { type: "array", items: { type: "string" } },
        output_path: { type: "string" },
        run_id: { type: "string" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "ask_gemini",
    description: "Backwards-compatible alias for ask_model with profile='gemini' (Antigravity CLI -> Gemini CLI -> Gemini API fallback).",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        system: { type: "string" },
        model: { type: "string" },
        timeout_ms: { type: "number" },
        cwd: { type: "string" },
        images: { type: "array", items: { type: "string" } },
        output_path: { type: "string" },
        run_id: { type: "string" },
      },
      required: ["prompt"],
    },
  },
];

function saveOutput(outputPath, text) {
  return writeRunOutput(outputPath, text, process.env);
}

async function handleAsk(profile, args) {
  if (typeof args.prompt !== "string" || !args.prompt.trim()) {
    throw new Error("prompt is required");
  }
  const cwd = args.cwd != null && args.cwd !== "" ? confineWorkingDirectory(args.cwd, process.env) : undefined;
  const outputPath = args.output_path != null && args.output_path !== ""
    ? resolveRunOutputPath(args.output_path, process.env)
    : null;
  const runId = runKey(args);
  if (callsUsed(runId) >= maxCalls()) {
    throw new Error(`call budget for run "${runId}" reached (${maxCalls()}); ask the user before continuing`);
  }
  const r = await askProfile(profile, args.prompt, {
    system: args.system,
    model: args.model,
    timeoutMs: args.timeout_ms,
    cwd,
    images: args.images || [],
  });
  callsByRun.set(runId, callsUsed(runId) + 1);
  let savedTo = null;
  if (outputPath) {
    savedTo = saveOutput(outputPath, r.text);
  }
  return {
    profile: r.profile,
    backend: r.backend,
    transport: r.transport,
    family: r.family,
    model: r.model,
    usage: r.usage,
    saved_to: savedTo,
    fallback_errors: r.fallback_errors,
    text: r.text,
  };
}

export async function callTool(name, args = {}) {
  if (name === "project_doctor") {
    return runDoctor({ testDir: args.test_dir });
  }

  if (name === "coordinator_status") {
    const st = await status();
    const runId = runKey(args);
    return {
      version: VERSION,
      ...st,
      ready_profiles: Object.entries(st.profiles).filter(([, p]) => p.ready).map(([k]) => k),
      calls_used: callsUsed(runId),
      max_calls_per_run: maxCalls(),
      run_id: runId,
    };
  }

  if (name === "route_qa_task") {
    const requested = args.lane || args.job;
    if (!requested) {
      throw new Error(`lane is required; use one of ${Object.keys(LANES).join(", ")}`);
    }
    const laneKey = LANES[requested] ? requested : LEGACY_ALIASES[requested];
    if (!laneKey) {
      throw new Error(`unknown lane "${requested}"; use one of ${Object.keys(LANES).join(", ")}`);
    }
    const lane = LANES[laneKey];
    const st = await status();
    const inferred = isSensitive(String(args.description || ""), st.policy?.sensitive_terms || []);
    const sensitive = typeof args.sensitive === "boolean" ? args.sensitive : inferred;

    const authorProfile = typeof args.author_profile === "string" && args.author_profile.trim()
      ? args.author_profile.trim()
      : null;
    let author = null;
    if (authorProfile) {
      author = st.profiles[authorProfile]?.ready ? authorProfile : null;
    } else if (lane.author_candidates.length > 0) {
      author = lane.author_candidates.find((candidate) => st.profiles[candidate]?.ready) || null;
    }

    const excludeNames = new Set();
    const excludeFamilies = new Set();
    if (authorProfile) excludeNames.add(authorProfile);
    if (author) {
      excludeNames.add(author);
      if (st.profiles[author]?.family) excludeFamilies.add(st.profiles[author].family);
    } else if (authorProfile && st.profiles[authorProfile]?.family) {
      excludeFamilies.add(st.profiles[authorProfile].family);
    }

    const reviewPool = orderedReady(lane.review_candidates, st.profiles, excludeNames, excludeFamilies);
    const reviewers = sensitive
      ? pickDistinctFamilies(reviewPool, st.profiles, 2, excludeFamilies)
      : reviewPool.slice(0, 1);

    const biasExcludeNames = new Set(excludeNames);
    const biasExcludeFamilies = new Set(excludeFamilies);
    for (const reviewer of reviewers) {
      biasExcludeNames.add(reviewer);
      if (st.profiles[reviewer]?.family) biasExcludeFamilies.add(st.profiles[reviewer].family);
    }
    const biasPool = orderedReady(lane.bias_candidates, st.profiles, biasExcludeNames, new Set());
    const biasReader = biasPool.find((candidate) => {
      const family = st.profiles[candidate]?.family;
      return !family || !biasExcludeFamilies.has(family);
    }) || biasPool[0] || null;

    const readyProfiles = Object.entries(st.profiles).filter(([, p]) => p.ready).map(([k]) => k);
    const dualReviewPossible = !sensitive || reviewers.length >= 2;
    const reason = sensitive && reviewers.length < 2
      ? `dual review needs two ready model families distinct from the author; found ${reviewers.length}`
      : null;

    return {
      lane: laneKey,
      requested,
      skill: lane.skill,
      summary: lane.summary,
      sensitive,
      dual_review_possible: dualReviewPossible,
      reason,
      reviewers,
      recommended: {
        author,
        reviewer: reviewers[0] || null,
        reviewers,
        bias_reader: biasReader,
      },
      ready_profiles: readyProfiles,
      scoring: {
        formula: "frequency (1-10) * severity (1-10)",
        blocking_threshold: 15,
        sensitive_override: "Money, auth, permissions, or privacy findings with severity >= 8 always block.",
      },
      note: sensitive
        ? (dualReviewPossible
          ? "Sensitive area detected: run the two independent reviewers on different model families, both separate from the author."
          : reason)
        : "Default routing based on currently ready providers; the user's explicit choice wins.",
    };
  }

  if (name === "ask_model") {
    if (typeof args.profile !== "string" || !args.profile.trim()) {
      throw new Error("profile is required");
    }
    return handleAsk(args.profile.trim(), args);
  }
  if (name === "ask_gpt") return handleAsk("gpt", args);
  if (name === "ask_gemini") return handleAsk("gemini", args);

  throw new Error(`unknown tool ${name}`);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  }
}

if (isMainModule()) {
  const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  const rl = createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    try {
      if (!isPlainObject(req)) {
        return send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } });
      }
      const { id, method, params } = req;
      if (id === undefined) return;
      if (method === "initialize") {
        const requested = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : DEFAULT_PROTOCOL_VERSION;
        return send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "qa-coordinator", version: VERSION },
          },
        });
      }
      if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
      if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools } });
      if (method === "tools/call") {
        try {
          const out = await callTool(params?.name, params?.arguments || {});
          return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] } });
        } catch (e) {
          return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `error: ${e.message}` }], isError: true } });
        }
      }
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
    } catch (e) {
      send({ jsonrpc: "2.0", id, error: { code: -32603, message: e.message } });
    }
  });
}

export { SENSITIVE, callsByRun };
