// Parse structured CLI output for usage, duration and cost. Falls back to plain text.

function asNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function pickUsage(raw) {
  if (!raw || typeof raw !== "object") return {};
  const input = asNumber(raw.input_tokens ?? raw.prompt_tokens ?? raw.inputTokens ?? raw.promptTokenCount ?? raw.input);
  const output = asNumber(raw.output_tokens ?? raw.completion_tokens ?? raw.outputTokens ?? raw.candidatesTokenCount ?? raw.output);
  const cacheRead = asNumber(raw.cache_read_input_tokens ?? raw.cacheReadInputTokens ?? raw.cached_tokens);
  const usage = {};
  if (input !== undefined) usage.input = input;
  if (output !== undefined) usage.output = output;
  if (cacheRead !== undefined) usage.cache_read = cacheRead;
  return usage;
}

function pickCost(raw) {
  if (!raw || typeof raw !== "object") return undefined;
  return asNumber(raw.total_cost_usd ?? raw.cost_usd ?? raw.costUsd ?? raw.cost);
}

function pickDuration(raw) {
  if (!raw || typeof raw !== "object") return undefined;
  return asNumber(raw.duration_ms ?? raw.durationMs ?? raw.elapsed_ms);
}

function textFromContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("");
  }
  return "";
}

function extractFromObject(obj) {
  if (!obj || typeof obj !== "object") return null;
  const usage = pickUsage(obj.usage || obj.stats || obj.usageMetadata || obj);
  const cost = pickCost(obj) ?? pickCost(obj.usage) ?? pickCost(obj.stats);
  const duration = pickDuration(obj) ?? pickDuration(obj.stats);
  const model = typeof obj.model === "string" ? obj.model : undefined;

  let text = "";
  if (typeof obj.result === "string") text = obj.result;
  else if (typeof obj.response === "string") text = obj.response;
  else if (typeof obj.text === "string") text = obj.text;
  else if (typeof obj.message === "string") text = obj.message;
  else if (obj.message && typeof obj.message === "object") text = textFromContent(obj.message.content);
  else if (obj.item && typeof obj.item === "object") {
    text = typeof obj.item.text === "string" ? obj.item.text : textFromContent(obj.item.content);
  } else if (Array.isArray(obj.messages)) {
    text = obj.messages.map((m) => textFromContent(m?.content) || m?.text || "").filter(Boolean).join("\n");
  }

  if (!text && !Object.keys(usage).length && cost === undefined && duration === undefined) return null;
  return { text: text.trim(), usage, cost, duration_ms: duration, model };
}

function parseJsonValue(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseJsonl(text) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 1) return null;
  const objects = [];
  for (const line of lines) {
    if (!line.startsWith("{") && !line.startsWith("[")) return null;
    const parsed = parseJsonValue(line);
    if (!parsed) return null;
    objects.push(parsed);
  }
  if (!objects.length) return null;

  let textOut = "";
  let usage = {};
  let cost;
  let duration;
  let model;
  for (const obj of objects) {
    const extracted = extractFromObject(obj);
    if (!extracted) continue;
    if (extracted.text) textOut = extracted.text;
    if (Object.keys(extracted.usage).length) usage = extracted.usage;
    if (extracted.cost !== undefined) cost = extracted.cost;
    if (extracted.duration_ms !== undefined) duration = extracted.duration_ms;
    if (extracted.model) model = extracted.model;
    if (obj.type === "turn.completed" || obj.type === "result") {
      const nested = extractFromObject(obj.usage ? { ...obj, usage: obj.usage } : obj);
      if (nested?.text) textOut = nested.text;
      if (nested && Object.keys(nested.usage).length) usage = nested.usage;
    }
  }
  if (!textOut && !Object.keys(usage).length) return null;
  return { text: textOut, usage, cost, duration_ms: duration, model, structured: true };
}

export function parseCliOutput(stdout) {
  const raw = String(stdout || "").trim();
  if (!raw) return { text: "", usage: {}, structured: false };

  const asJson = parseJsonValue(raw);
  if (asJson && typeof asJson === "object") {
    const extracted = extractFromObject(asJson);
    if (extracted?.text) {
      return { ...extracted, structured: true };
    }
    if (extracted && Object.keys(extracted.usage).length) {
      return { ...extracted, text: raw, structured: true };
    }
  }

  const jsonl = parseJsonl(raw);
  if (jsonl?.text) return jsonl;

  return { text: raw, usage: {}, structured: false };
}

export function parseAuthReport(stdout, stderr, exitCode) {
  const combined = `${stdout || ""}\n${stderr || ""}`.trim();
  const json = parseJsonValue(String(stdout || "").trim()) || parseJsonValue(combined);
  let signedIn = exitCode === 0;
  let authMode = "unknown";

  if (json && typeof json === "object") {
    if (json.loggedIn === false || json.authenticated === false || json.signedIn === false) signedIn = false;
    if (json.loggedIn === true || json.authenticated === true || json.signedIn === true) signedIn = true;
    const method = String(json.authMethod || json.method || json.mode || json.loginMethod || json.type || "").toLowerCase();
    const provider = String(json.provider || json.accountType || "").toLowerCase();
    if (/api[_-]?key|apikey/.test(method) || json.apiKey === true) authMode = "api_key";
    else if (/vertex|bedrock|cloud|gcp|azure/.test(method) || /vertex|bedrock/.test(provider)) authMode = "cloud";
    else if (/oauth|subscription|claude\.ai|chatgpt|plus|pro|max|google/.test(method) || json.subscription === true) {
      authMode = "subscription";
    }
  }

  const lower = combined.toLowerCase();
  if (/\b(not (?:logged|signed) in|logged out|unauthenticated|no credentials)\b/.test(lower)) signedIn = false;
  if (/\b(logged in|signed in|authenticated)\b/.test(lower) && exitCode === 0) signedIn = true;

  if (authMode === "unknown" && !json) {
    if (/\b(using api key|api[_ -]?key login|logged in using api key)\b/.test(lower)) authMode = "api_key";
    else if (/\b(vertex|bedrock|google cloud|gcp)\b/.test(lower)) authMode = "cloud";
    else if (/\b(chatgpt|claude\.ai|subscription|oauth|plus|pro plan|max plan|google account)\b/.test(lower)) {
      authMode = "subscription";
    }
  }

  return { signedIn, authMode, raw: combined };
}
