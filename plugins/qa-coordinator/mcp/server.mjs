#!/usr/bin/env node
// qa-coordinator MCP server v0.2.0 (stdio, newline-delimited JSON-RPC 2.0, zero dependencies).
// Tools: coordinator_status, route_qa_task, ask_model, ask_gpt, ask_gemini.
// All ask_* calls are report-only: reviewers return findings and never edit project files.

import { createInterface } from "node:readline";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { askProfile, loadConfig, status } from "./providers.mjs";

const VERSION = "0.2.0";

// Canonical v0.2.0 QA lanes + v0.1.0 legacy job aliases.
const LANES = {
  "test-gen": {
    skill: "e2e-writer / api-contract-writer",
    author_candidates: ["claude", "gpt", "opencode"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "openrouter", "xai", "ollama"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt", "xai", "openrouter"],
    summary: "Generate Playwright API or E2E tests via qa-skills, then independently review.",
  },
  "api-contract-review": {
    skill: "api-contract-reviewer",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "openrouter", "ollama"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt"],
    summary: "Independent API contract test review (assertions, boundary checks, mutation proof).",
  },
  "e2e-review": {
    skill: "pw-test-review",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "openrouter", "ollama"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt"],
    summary: "Independent Playwright E2E review + optional visual/screenshot bias check.",
  },
  "bias-audit": {
    skill: "-",
    author_candidates: [],
    review_candidates: [],
    bias_candidates: ["gemini", "gpt", "deepseek", "glm", "xai", "openrouter", "ollama"],
    summary: "Blind read by a model that did not author or review the work.",
  },
  "failure-triage": {
    skill: "pw-failure-triage",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "ollama"],
    bias_candidates: ["gemini", "deepseek", "glm"],
    summary: "Triage red Playwright runs and verify flaky vs product-bug classifications.",
  },
  "shift-left": {
    skill: "qa-shift-left",
    author_candidates: ["claude"],
    review_candidates: ["gpt", "deepseek", "glm", "gemini", "xai", "openrouter", "ollama"],
    bias_candidates: ["gemini", "deepseek", "glm", "gpt"],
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

const SENSITIVE = /\b(money|payment|payments|credit|credits|balance|price|payout|login|sign[- ]?in|auth|permission|permissions|privacy|password|wallet|token|billing|checkout)\b/i;

let calls = 0;
const maxCalls = () => loadConfig().config?.limits?.max_calls_per_run ?? 20;

function pickReady(candidates, profilesMap, exclude = new Set()) {
  for (const name of candidates) {
    if (exclude.has(name)) continue;
    if (profilesMap[name]?.ready) return name;
  }
  return null;
}

const tools = [
  {
    name: "coordinator_status",
    description: "Inspect configured model profiles and backends (CLI binaries, auth readiness, API key env presence). Never prints secret values.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "route_qa_task",
    description: "Recommend the best available model profiles for a QA lane given currently ready providers, applying the dual-reviewer rule for money/auth/privacy.",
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
        author_profile: {
          type: "string",
          description: "Profile that authored the work (excluded from independent review & bias recommendations).",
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
        model: { type: "string", description: "Optional model ID override." },
        timeout_ms: { type: "number", description: "Optional timeout in milliseconds." },
        cwd: { type: "string", description: "Optional working directory for CLI transports." },
        images: { type: "array", items: { type: "string" }, description: "Optional absolute paths to png/jpg/webp images." },
        output_path: { type: "string", description: "Optional file path to save the response text." },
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
      },
      required: ["prompt"],
    },
  },
];

async function handleAsk(profile, args) {
  if (typeof args.prompt !== "string" || !args.prompt.trim()) {
    throw new Error("prompt is required");
  }
  if (calls >= maxCalls()) {
    throw new Error(`call budget for this server process reached (${maxCalls()}); ask the user before continuing`);
  }
  calls++;
  const r = await askProfile(profile, args.prompt, {
    system: args.system,
    model: args.model,
    timeoutMs: args.timeout_ms,
    cwd: args.cwd,
    images: args.images || [],
  });
  if (args.output_path) {
    const p = resolve(args.output_path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, r.text.endsWith("\n") ? r.text : r.text + "\n");
  }
  return {
    profile: r.profile,
    backend: r.backend,
    transport: r.transport,
    model: r.model,
    usage: r.usage,
    saved_to: args.output_path || null,
    fallback_errors: r.fallback_errors,
    text: r.text,
  };
}

export async function callTool(name, args = {}) {
  if (name === "coordinator_status") {
    const st = status();
    return {
      version: VERSION,
      ...st,
      ready_profiles: Object.entries(st.profiles).filter(([, p]) => p.ready).map(([k]) => k),
      calls_used: calls,
      max_calls_per_run: maxCalls(),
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
    const st = status();
    const sensitive = SENSITIVE.test(args.description || "");
    const exclude = new Set();
    if (args.author_profile) exclude.add(args.author_profile);

    const author = lane.author_candidates.length > 0
      ? pickReady(lane.author_candidates, st.profiles) || lane.author_candidates[0]
      : null;
    if (author && !args.author_profile) exclude.add(author);

    const reviewer = lane.review_candidates.length > 0
      ? pickReady(lane.review_candidates, st.profiles, exclude)
      : null;
    if (reviewer) exclude.add(reviewer);

    const biasReader = lane.bias_candidates.length > 0
      ? pickReady(lane.bias_candidates, st.profiles, exclude)
      : null;

    const readyProfiles = Object.entries(st.profiles).filter(([, p]) => p.ready).map(([k]) => k);

    return {
      lane: laneKey,
      requested,
      skill: lane.skill,
      summary: lane.summary,
      sensitive,
      recommended: {
        author,
        reviewer: reviewer || (lane.review_candidates[0] ? `${lane.review_candidates[0]} (not ready)` : null),
        bias_reader: biasReader || (lane.bias_candidates[0] ? `${lane.bias_candidates[0]} (not ready)` : null),
      },
      ready_profiles: readyProfiles,
      scoring: {
        formula: "frequency (1-10) * severity (1-10)",
        blocking_threshold: 15,
        sensitive_override: "Money, auth, permissions, or privacy findings with severity >= 8 always block.",
      },
      note: sensitive
        ? "Sensitive area detected: run two independent reviewers on different model families (both separate from the author)."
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

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
  const rl = createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    const { id, method, params } = req;
    if (id === undefined) return; // JSON-RPC notification
    try {
      if (method === "initialize") {
        return send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: params?.protocolVersion || "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "qa-coordinator", version: VERSION },
          },
        });
      }
      if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
      if (method === "tools/list") return send({ jsonrpc: "2.0", id, result: { tools } });
      if (method === "tools/call") {
        try {
          const out = await callTool(params?.name, params?.arguments);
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
