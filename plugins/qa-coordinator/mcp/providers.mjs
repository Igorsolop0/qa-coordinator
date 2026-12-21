// Hybrid multi-model provider router for qa-coordinator v0.2.0 (zero external dependencies).
// Transports:
//   1. "cli"               — invokes official unmodified local CLI binaries (subscription login, like T3 Code)
//   2. "openai-compatible" — standard /chat/completions HTTP adapter (DeepSeek, GLM/Z.AI, OpenRouter, xAI, OpenAI, Ollama)
//   3. "gemini-api"        — native Google AI Studio REST endpoint (:generateContent)

import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(here, "..");

export const CLI_PRESETS = {
  codex: {
    command: "codex",
    // Official 2026 Codex CLI headless mode: stdin as prompt via "-", read-only sandbox, ephemeral session.
    args: ["exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check", "-"],
    modelFlag: "-m",
    promptMode: "stdin",
    loginCommand: "codex login",
    authProbe: ["login", "status"],
    notes: "ChatGPT Plus / Pro subscription via official OpenAI Codex CLI",
  },
  antigravity: {
    command: "agy",
    // Official 2026 Antigravity CLI headless mode: agy -p "<prompt>" --output-format text
    args: ["-p", "{{prompt}}", "--output-format", "text"],
    modelFlag: "--model",
    promptMode: "arg",
    loginCommand: "agy (run interactive once to sign in with Google)",
    notes: "Google account subscription via official unmodified Antigravity CLI",
  },
  "gemini-cli": {
    command: "gemini",
    // Official Gemini CLI headless mode: gemini -p "<prompt>"
    args: ["-p", "{{prompt}}"],
    modelFlag: "--model",
    promptMode: "arg",
    loginCommand: "gemini (sign in interactively or set GEMINI_API_KEY)",
    notes: "Google Gemini CLI fallback",
  },
  claude: {
    command: "claude",
    // Official 2026 Claude Code headless mode: DO NOT pass --bare, because --bare disables subscription login.
    args: ["-p", "{{prompt}}", "--output-format", "text"],
    modelFlag: "--model",
    systemFlag: "--append-system-prompt",
    promptMode: "arg",
    loginCommand: "claude auth login",
    notes: "Claude Pro / Max subscription via official Claude Code CLI",
  },
  opencode: {
    command: "opencode",
    // Official 2026 OpenCode CLI headless mode: opencode run --archived "<prompt>"
    args: ["run", "--archived", "{{prompt}}"],
    modelFlag: "--model",
    promptMode: "arg",
    loginCommand: "opencode auth login",
    notes: "Multi-provider subscription / auth via official OpenCode CLI",
  },
};

export const DEFAULT_CONFIG = {
  limits: {
    max_output_tokens: 8000,
    timeout_seconds: 300,
    max_calls_per_run: 20,
  },
  profiles: {
    gpt: {
      description: "Primary independent reviewer (ChatGPT subscription via Codex CLI, fallback to OpenAI API)",
      backends: [
        {
          id: "codex-cli",
          transport: "cli",
          preset: "codex",
          model_env: "QA_CODEX_MODEL",
          model: "",
        },
        {
          id: "openai-api",
          transport: "openai-compatible",
          base_url: "https://api.openai.com/v1",
          base_url_env: "OPENAI_BASE_URL",
          api_key_env: "OPENAI_API_KEY",
          model_env: "QA_GPT_MODEL",
          model: "gpt-6.2-sol",
          max_tokens_param: "max_completion_tokens",
        },
      ],
    },
    gemini: {
      description: "Independent bias reader & visual checker (Antigravity CLI subscription -> Gemini CLI -> Gemini API)",
      backends: [
        {
          id: "antigravity-cli",
          transport: "cli",
          preset: "antigravity",
          model_env: "QA_ANTIGRAVITY_MODEL",
          model: "",
        },
        {
          id: "gemini-cli",
          transport: "cli",
          preset: "gemini-cli",
          model_env: "QA_GEMINI_CLI_MODEL",
          model: "",
        },
        {
          id: "gemini-api",
          transport: "gemini-api",
          base_url: "https://generativelanguage.googleapis.com/v1beta",
          base_url_env: "GEMINI_BASE_URL",
          api_key_env: "GEMINI_API_KEY",
          model_env: "QA_GEMINI_MODEL",
          model: "gemini-3.5-pro",
        },
      ],
    },
    claude: {
      description: "Claude Pro/Max subscription via official Claude Code CLI",
      backends: [
        {
          id: "claude-cli",
          transport: "cli",
          preset: "claude",
          model_env: "QA_CLAUDE_MODEL",
          model: "",
        },
      ],
    },
    deepseek: {
      description: "DeepSeek OpenAI-compatible API (DeepSeek-V4.1-Flash / V4-Pro)",
      backends: [
        {
          id: "deepseek-api",
          transport: "openai-compatible",
          base_url: "https://api.deepseek.com",
          base_url_env: "DEEPSEEK_BASE_URL",
          api_key_env: "DEEPSEEK_API_KEY",
          model_env: "QA_DEEPSEEK_MODEL",
          model: "deepseek-flash",
        },
      ],
    },
    glm: {
      description: "Z.AI / Zhipu GLM OpenAI-compatible API",
      backends: [
        {
          id: "glm-api",
          transport: "openai-compatible",
          base_url: "https://api.z.ai/api/paas/v4",
          base_url_env: "ZAI_BASE_URL",
          api_key_env: "ZAI_API_KEY",
          model_env: "QA_GLM_MODEL",
          model: "glm-5.4",
        },
      ],
    },
    openrouter: {
      description: "OpenRouter OpenAI-compatible gateway",
      backends: [
        {
          id: "openrouter-api",
          transport: "openai-compatible",
          base_url: "https://openrouter.ai/api/v1",
          base_url_env: "OPENROUTER_BASE_URL",
          api_key_env: "OPENROUTER_API_KEY",
          model_env: "QA_OPENROUTER_MODEL",
          model: "",
        },
      ],
    },
    xai: {
      description: "xAI Grok OpenAI-compatible API",
      backends: [
        {
          id: "xai-api",
          transport: "openai-compatible",
          base_url: "https://api.x.ai/v1",
          base_url_env: "XAI_BASE_URL",
          api_key_env: "XAI_API_KEY",
          model_env: "QA_XAI_MODEL",
          model: "grok-4.7",
        },
      ],
    },
    opencode: {
      description: "OpenCode CLI (multi-provider local auth)",
      backends: [
        {
          id: "opencode-cli",
          transport: "cli",
          preset: "opencode",
          model_env: "QA_OPENCODE_MODEL",
          model: "",
        },
      ],
    },
    ollama: {
      description: "Local Ollama server (OpenAI-compatible, no API key required)",
      backends: [
        {
          id: "ollama-local",
          transport: "openai-compatible",
          base_url: "http://127.0.0.1:11434/v1",
          base_url_env: "OLLAMA_BASE_URL",
          requiresKey: false,
          model_env: "QA_OLLAMA_MODEL",
          model: "qwen2.5-coder:14b",
        },
      ],
    },
  },
};

function isExecutable(filePath) {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findBinary(cmd, env = process.env) {
  if (!cmd || typeof cmd !== "string") return null;
  if (cmd.includes("/") || cmd.includes("\\")) {
    return isExecutable(cmd) ? cmd : null;
  }
  const pathEnv = env.PATH || "";
  const dirs = pathEnv.split(delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = join(dir, cmd + ext);
      if (isExecutable(full)) return full;
    }
  }
  return null;
}

function normalizeBackend(raw, fallbackId = "default") {
  if (!raw || typeof raw !== "object") return null;
  // Support v0.1.0 legacy "backend" key alongside v0.2.0 "transport" key.
  let transport = raw.transport || raw.backend;
  if (transport === "gemini") transport = "gemini-api";
  if (!transport) {
    transport = raw.preset || raw.command ? "cli" : "openai-compatible";
  }

  const preset = raw.preset && CLI_PRESETS[raw.preset] ? CLI_PRESETS[raw.preset] : null;
  const baseUrl = raw.base_url || raw.baseUrl || raw.default_base_url || "";
  const apiKeyEnv = raw.api_key_env || raw.apiKeyEnv || "";
  const baseUrlEnv = raw.base_url_env || raw.baseUrlEnv || "";
  const modelEnv = raw.model_env || raw.modelEnv || "";
  const requiresKey = raw.requiresKey !== undefined
    ? Boolean(raw.requiresKey)
    : raw.requires_key !== undefined
      ? Boolean(raw.requires_key)
      : transport !== "cli";

  return {
    id: raw.id || raw.preset || fallbackId,
    transport,
    preset: raw.preset || null,
    command: raw.command || preset?.command || null,
    args: Array.isArray(raw.args) ? raw.args : preset?.args ? [...preset.args] : null,
    modelFlag: raw.modelFlag || raw.model_flag || preset?.modelFlag || null,
    systemFlag: raw.systemFlag || raw.system_flag || preset?.systemFlag || null,
    promptMode: raw.promptMode || raw.prompt_mode || preset?.promptMode || "arg",
    loginCommand: raw.loginCommand || raw.login_command || preset?.loginCommand || null,
    authProbe: raw.authProbe || raw.auth_probe || preset?.authProbe || null,
    baseUrl,
    baseUrlEnv,
    apiKeyEnv,
    requiresKey,
    modelEnv,
    model: raw.model || "",
    maxTokensParam: raw.max_tokens_param || raw.maxTokensParam || null,
    headers: raw.headers && typeof raw.headers === "object" ? raw.headers : {},
  };
}

function normalizeProfile(name, raw) {
  if (!raw || typeof raw !== "object") return null;
  const rawList = Array.isArray(raw.backends) ? raw.backends : [raw];
  const backends = rawList
    .map((b, i) => normalizeBackend(b, `${name}-${i + 1}`))
    .filter(Boolean);
  return {
    name,
    description: raw.description || "",
    backends,
  };
}

export function loadConfig(options = {}) {
  const env = options.env || process.env;
  const cwd = options.cwd || process.cwd();
  const candidates = [
    options.configPath,
    env.QA_COORDINATOR_CONFIG,
    env.QA_COORDINATOR_MODELS,
    resolve(cwd, "models.json"),
    resolve(pluginRoot, "models.json"),
    resolve(homedir(), ".config/qa-coordinator/models.json"),
  ].filter(Boolean);

  let loadedPath = null;
  let userConfig = null;
  for (const p of candidates) {
    if (existsSync(p)) {
      loadedPath = p;
      userConfig = JSON.parse(readFileSync(p, "utf8"));
      break;
    }
  }

  const limits = {
    ...DEFAULT_CONFIG.limits,
    ...(userConfig?.limits || {}),
  };

  const mergedProfiles = {};
  for (const [name, def] of Object.entries(DEFAULT_CONFIG.profiles)) {
    mergedProfiles[name] = normalizeProfile(name, def);
  }

  if (userConfig && typeof userConfig === "object") {
    const profileSource = userConfig.profiles && typeof userConfig.profiles === "object"
      ? userConfig.profiles
      : userConfig;
    for (const [name, def] of Object.entries(profileSource)) {
      if (name === "limits" || name === "profiles" || name.startsWith("$") || name.startsWith("_")) continue;
      const norm = normalizeProfile(name, def);
      if (norm && norm.backends.length > 0) {
        mergedProfiles[name] = norm;
      }
    }
  }

  return {
    path: loadedPath,
    source: loadedPath ? "file" : "built-in-defaults",
    config: { limits, profiles: mergedProfiles },
  };
}

function resolveModel(backend, overrideModel, env = process.env) {
  return overrideModel || (backend.modelEnv && env[backend.modelEnv]) || backend.model || "";
}

function resolveBaseUrl(backend, env = process.env) {
  const raw = (backend.baseUrlEnv && env[backend.baseUrlEnv]) || backend.baseUrl || "";
  return raw.replace(/\/+$/, "");
}

function probeCliAuth(commandPath, authProbe) {
  if (!Array.isArray(authProbe) || authProbe.length === 0) return null;
  try {
    const r = spawnSync(commandPath, authProbe, {
      encoding: "utf8",
      timeout: 2500,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (r.error) return { checked: false, loggedIn: null };
    return { checked: true, loggedIn: r.status === 0 };
  } catch {
    return { checked: false, loggedIn: null };
  }
}

export function probeBackend(backend, options = {}) {
  const env = options.env || process.env;
  const checkAuth = options.checkAuth !== false;
  const model = resolveModel(backend, null, env) || null;

  if (backend.transport === "cli") {
    const binPath = findBinary(backend.command, env);
    if (!binPath) {
      return {
        id: backend.id,
        transport: "cli",
        preset: backend.preset,
        command: backend.command,
        ready: false,
        reason: `binary "${backend.command}" not found in PATH`,
        setup: backend.loginCommand || `install "${backend.command}" and sign in`,
        model,
      };
    }
    const auth = checkAuth && backend.authProbe ? probeCliAuth(binPath, backend.authProbe) : null;
    if (auth?.checked && auth.loggedIn === false) {
      return {
        id: backend.id,
        transport: "cli",
        preset: backend.preset,
        command: backend.command,
        binary: binPath,
        ready: false,
        auth_checked: true,
        reason: `CLI "${backend.command}" installed but not signed in`,
        setup: backend.loginCommand || `sign in to ${backend.command}`,
        model,
      };
    }
    return {
      id: backend.id,
      transport: "cli",
      preset: backend.preset,
      command: backend.command,
      binary: binPath,
      ready: true,
      auth_checked: Boolean(auth?.checked),
      setup: backend.loginCommand || null,
      model,
    };
  }

  const baseUrl = resolveBaseUrl(backend, env);
  const keyPresent = backend.apiKeyEnv ? Boolean(env[backend.apiKeyEnv]) : false;
  const needsKey = backend.requiresKey !== false;

  if (!baseUrl) {
    return {
      id: backend.id,
      transport: backend.transport,
      ready: false,
      reason: "base_url is not configured",
      setup: `set base_url or ${backend.baseUrlEnv || "config base_url"}`,
      model,
    };
  }
  if (needsKey && !keyPresent) {
    return {
      id: backend.id,
      transport: backend.transport,
      base_url: baseUrl,
      api_key_env: backend.apiKeyEnv || null,
      key_present: false,
      ready: false,
      reason: `${backend.apiKeyEnv || "API key"} is not set`,
      setup: backend.apiKeyEnv ? `export ${backend.apiKeyEnv}=...` : "set api_key_env in models.json",
      model,
    };
  }
  if (!model) {
    return {
      id: backend.id,
      transport: backend.transport,
      base_url: baseUrl,
      api_key_env: backend.apiKeyEnv || null,
      key_present: keyPresent,
      requires_key: needsKey,
      ready: false,
      reason: `no model configured (set "model" or ${backend.modelEnv || "model"})`,
      setup: backend.modelEnv ? `export ${backend.modelEnv}=<model-id>` : `set "model" in models.json`,
      model: null,
    };
  }

  return {
    id: backend.id,
    transport: backend.transport,
    base_url: baseUrl,
    api_key_env: backend.apiKeyEnv || null,
    key_present: keyPresent,
    requires_key: needsKey,
    ready: true,
    model,
  };
}

export function status(options = {}) {
  const { path, source, config } = loadConfig(options);
  const profiles = {};
  for (const [name, profile] of Object.entries(config.profiles)) {
    const backends = profile.backends.map((b) => probeBackend(b, options));
    const active = backends.find((b) => b.ready) || null;
    profiles[name] = {
      ready: Boolean(active),
      active_backend: active ? active.id : null,
      active_transport: active ? active.transport : null,
      description: profile.description,
      backends,
    };
  }
  return {
    config_path: path,
    config_source: source,
    profiles,
  };
}

const MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function loadImages(images = []) {
  return images.map((p) => {
    const type = MIME_TYPES[extname(p).toLowerCase()];
    if (!type) throw new Error(`unsupported image type: ${p}`);
    return { path: p, type, data: readFileSync(p).toString("base64") };
  });
}

function buildCliInvocation(backend, { prompt, system, model }) {
  let effectivePrompt = prompt;
  const usesSystemFlag = Boolean(system && backend.systemFlag);
  if (system && !usesSystemFlag && !(backend.args || []).some((a) => a.includes("{{system}}"))) {
    effectivePrompt = `<system>\n${system}\n</system>\n\n${prompt}`;
  }

  const templateArgs = backend.args ? [...backend.args] : [];
  let substitutedPrompt = false;
  const expandedArgs = [];

  for (const rawArg of templateArgs) {
    if (rawArg === "{{model}}") {
      if (model) expandedArgs.push(model);
      continue;
    }
    if (rawArg.includes("{{prompt}}")) {
      substitutedPrompt = true;
      expandedArgs.push(rawArg.replaceAll("{{prompt}}", effectivePrompt));
      continue;
    }
    if (rawArg.includes("{{system}}")) {
      if (system) expandedArgs.push(rawArg.replaceAll("{{system}}", system));
      continue;
    }
    expandedArgs.push(rawArg.replaceAll("{{model}}", model || ""));
  }

  // Insert model flag before trailing prompt/stdin token when using presets.
  const prefixArgs = [];
  if (model && backend.modelFlag && !templateArgs.some((a) => a.includes("{{model}}"))) {
    prefixArgs.push(backend.modelFlag, model);
  }
  if (usesSystemFlag) {
    prefixArgs.push(backend.systemFlag, system);
  }

  let finalArgs;
  if (backend.preset === "codex" || backend.preset === "opencode") {
    // Subcommand comes first ("exec" / "run"), then flags, then rest.
    finalArgs = [expandedArgs[0], ...prefixArgs, ...expandedArgs.slice(1)];
  } else {
    finalArgs = [...prefixArgs, ...expandedArgs];
  }

  let stdinData = null;
  if (backend.promptMode === "stdin") {
    stdinData = effectivePrompt;
  } else if (!substitutedPrompt) {
    finalArgs.push(effectivePrompt);
  }

  return { command: backend.command, args: finalArgs, stdinData };
}

function runCliBackend(backend, { prompt, system, model, timeoutMs, cwd, env }) {
  const binPath = findBinary(backend.command, env);
  if (!binPath) {
    throw new Error(`CLI binary "${backend.command}" not found in PATH (setup: ${backend.loginCommand || "install CLI"})`);
  }

  const { args, stdinData } = buildCliInvocation(backend, { prompt, system, model });

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(binPath, args, {
      cwd: cwd || process.cwd(),
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
      }, 2000).unref();
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(new Error(`failed to spawn "${backend.command}": ${err.message}`));
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (timedOut) {
        return rejectPromise(new Error(`CLI "${backend.command}" timed out after ${Math.round(timeoutMs / 1000)}s`));
      }
      if (code !== 0) {
        const snippet = (stderr || stdout).trim().slice(0, 400);
        return rejectPromise(
          new Error(`CLI "${backend.command}" exited with code ${code}${signal ? ` (signal ${signal})` : ""}${snippet ? `: ${snippet}` : ""}`),
        );
      }
      const text = stdout.trim();
      if (!text) {
        return rejectPromise(new Error(`CLI "${backend.command}" returned empty output`));
      }
      resolvePromise({
        text,
        model: model || `${backend.preset || backend.command}-default`,
        usage: {},
      });
    });

    if (stdinData !== null) {
      child.stdin.end(stdinData);
    } else {
      child.stdin.end();
    }
  });
}

async function runOpenAiCompatibleBackend(backend, { prompt, system, model, images, maxOut, timeoutMs, env }) {
  const baseUrl = resolveBaseUrl(backend, env);
  if (!baseUrl) throw new Error(`backend "${backend.id}" has no base_url`);
  const key = backend.apiKeyEnv ? env[backend.apiKeyEnv] : "";
  if (backend.requiresKey !== false && !key) {
    throw new Error(`${backend.apiKeyEnv || "API key"} is not set`);
  }
  if (!model) {
    throw new Error(`no model configured for "${backend.id}" (set "model" or ${backend.modelEnv || "model"})`);
  }

  const pics = loadImages(images);
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  if (pics.length > 0) {
    messages.push({
      role: "user",
      content: [
        { type: "text", text: prompt },
        ...pics.map((i) => ({ type: "image_url", image_url: { url: `data:${i.type};base64,${i.data}` } })),
      ],
    });
  } else {
    messages.push({ role: "user", content: prompt });
  }

  const maxTokensParam = backend.maxTokensParam || (baseUrl.includes("api.openai.com") ? "max_completion_tokens" : "max_tokens");
  const payload = { model, messages, [maxTokensParam]: maxOut };

  const headers = {
    "Content-Type": "application/json",
    ...backend.headers,
  };
  if (key) headers.Authorization = `Bearer ${key}`;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const url = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const authHint = [401, 403].includes(res.status) ? " (check the API key)" : "";
      throw new Error(`${backend.id} returned HTTP ${res.status}${authHint}`);
    }
    const rawContent = body?.choices?.[0]?.message?.content;
    const text = Array.isArray(rawContent)
      ? rawContent.map((c) => (typeof c === "string" ? c : c?.text || "")).join("")
      : rawContent;
    if (typeof text !== "string" || !text.trim()) {
      throw new Error(`${backend.id} returned empty response`);
    }
    const u = body?.usage || {};
    return {
      text: text.trim(),
      model: body?.model || model,
      usage: { input: u.prompt_tokens, output: u.completion_tokens },
    };
  } catch (e) {
    if (e?.name === "AbortError") throw new Error(`${backend.id} timed out after ${Math.round(timeoutMs / 1000)}s`);
    if (e instanceof TypeError) throw new Error(`${backend.id} request failed (network)`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function runGeminiApiBackend(backend, { prompt, system, model, images, maxOut, timeoutMs, env }) {
  const baseUrl = resolveBaseUrl(backend, env);
  if (!baseUrl) throw new Error(`backend "${backend.id}" has no base_url`);
  const key = backend.apiKeyEnv ? env[backend.apiKeyEnv] : "";
  if (!key) throw new Error(`${backend.apiKeyEnv || "GEMINI_API_KEY"} is not set`);
  if (!model) throw new Error(`no model configured for "${backend.id}"`);

  const pics = loadImages(images);
  const parts = [{ text: prompt }, ...pics.map((i) => ({ inline_data: { mime_type: i.type, data: i.data } }))];
  const payload = {
    contents: [{ role: "user", parts }],
    generationConfig: { maxOutputTokens: maxOut },
  };
  if (system) {
    payload.systemInstruction = { parts: [{ text: system }] };
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const authHint = [401, 403].includes(res.status) ? " (check the API key)" : "";
      throw new Error(`${backend.id} returned HTTP ${res.status}${authHint}`);
    }
    const text = (body?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    if (!text) throw new Error(`${backend.id} returned empty response`);
    const u = body?.usageMetadata || {};
    return {
      text,
      model,
      usage: { input: u.promptTokenCount, output: u.candidatesTokenCount },
    };
  } catch (e) {
    if (e?.name === "AbortError") throw new Error(`${backend.id} timed out after ${Math.round(timeoutMs / 1000)}s`);
    if (e instanceof TypeError) throw new Error(`${backend.id} request failed (network)`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function askProfile(profileName, prompt, options = {}) {
  const env = options.env || process.env;
  const { config } = loadConfig({ configPath: options.configPath, env, cwd: options.cwd });
  const profile = config.profiles[profileName];
  if (!profile || profile.backends.length === 0) {
    const known = Object.keys(config.profiles).join(", ");
    throw new Error(`unknown profile "${profileName}"; available profiles: ${known}`);
  }

  const limits = config.limits || {};
  const timeoutMs = options.timeoutMs || (limits.timeout_seconds || 300) * 1000;
  const maxOut = options.maxOutputTokens || limits.max_output_tokens || 8000;
  const images = Array.isArray(options.images) ? options.images : [];
  const errors = [];

  for (const backend of profile.backends) {
    const model = resolveModel(backend, options.model, env);
    try {
      let result;
      if (backend.transport === "cli") {
        if (images.length > 0 && backend.preset !== "antigravity" && backend.preset !== "gemini-cli") {
          throw new Error(`CLI backend "${backend.id}" does not accept inline image attachments`);
        }
        result = await runCliBackend(backend, {
          prompt,
          system: options.system,
          model,
          timeoutMs,
          cwd: options.cwd,
          env,
        });
      } else if (backend.transport === "openai-compatible") {
        result = await runOpenAiCompatibleBackend(backend, {
          prompt,
          system: options.system,
          model,
          images,
          maxOut,
          timeoutMs,
          env,
        });
      } else if (backend.transport === "gemini-api") {
        result = await runGeminiApiBackend(backend, {
          prompt,
          system: options.system,
          model,
          images,
          maxOut,
          timeoutMs,
          env,
        });
      } else {
        throw new Error(`unsupported transport "${backend.transport}"`);
      }

      return {
        profile: profileName,
        backend: backend.id,
        transport: backend.transport,
        model: result.model,
        usage: result.usage,
        text: result.text,
        fallback_errors: errors,
      };
    } catch (err) {
      errors.push({ backend: backend.id, transport: backend.transport, error: err.message });
    }
  }

  const summary = errors.map((e) => `[${e.backend}/${e.transport}] ${e.error}`).join("; ");
  throw new Error(`all backends failed for profile "${profileName}": ${summary}`);
}
