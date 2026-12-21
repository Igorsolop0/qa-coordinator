// Hybrid multi-model provider router for qa-coordinator v0.2.0 (zero external dependencies).
// Transports:
//   1. "cli"               — invokes official local CLI binaries in a read-only / plan mode
//   2. "openai-compatible" — standard /chat/completions HTTP adapter
//   3. "gemini-api"        — native Google AI Studio REST endpoint (:generateContent)

import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { closeSync, lstatSync, openSync, readlinkSync, statSync, writeFileSync } from "node:fs";
import { basename, parse, sep } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(here, "..");

const MAX_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
const AUTH_PROBE_TIMEOUT_MS = 2500;
const OLLAMA_PROBE_TIMEOUT_MS = 2000;
const PROJECT_OVERRIDE_NAME = "qa-coordinator.project.json";

const FORBIDDEN_PROJECT_KEYS = new Set([
  "command",
  "args",
  "authProbe",
  "auth_probe",
  "base_url",
  "baseUrl",
  "base_url_env",
  "baseUrlEnv",
  "api_key_env",
  "apiKeyEnv",
  "transport",
  "backend",
  "preset",
  "headers",
  "promptMode",
  "prompt_mode",
]);

const BASE_CHILD_ENV = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "TMPDIR",
  "TMP",
  "TEMP",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
];

export const CLI_PRESETS = {
  codex: {
    command: "codex",
    args: ["exec", "--ephemeral", "--sandbox", "read-only", "--skip-git-repo-check", "-"],
    modelFlag: "-m",
    promptMode: "stdin",
    loginCommand: "codex login",
    authProbe: ["login", "status"],
    family: "openai",
    supportsImages: false,
    notes: "ChatGPT Plus / Pro subscription via official OpenAI Codex CLI in a read-only sandbox",
  },
  antigravity: {
    command: "agy",
    // No -p: when stdin is not a TTY, agy reads the prompt from stdin.
    args: ["--mode", "plan", "--sandbox", "--disable-slash-commands", "--output-format", "text"],
    modelFlag: "--model",
    promptMode: "stdin",
    loginCommand: "agy login",
    authProbe: ["login", "--status"],
    family: "google",
    supportsImages: false,
    notes: "Google account subscription via Antigravity CLI in plan mode with the sandbox enabled",
  },
  "gemini-cli": {
    command: "gemini",
    // Headless --approval-mode plan auto-exits plan mode into YOLO, so default
    // (deny tools that need approval) is the read-only choice for reviewers.
    args: ["--approval-mode", "default"],
    modelFlag: "--model",
    promptMode: "stdin",
    loginCommand: "gemini auth login",
    authProbe: ["auth", "status"],
    family: "google",
    supportsImages: false,
    notes: "Gemini CLI fallback. Headless plan mode is not read-only; default approval denies mutating tools.",
  },
  claude: {
    command: "claude",
    // Do not pass --bare: it disables subscription login. Empty --tools disables built-in tools;
    // the other flags keep the project's MCP servers, hooks, settings and commands out of the reviewer.
    args: [
      "-p",
      "--permission-mode",
      "plan",
      "--tools",
      "",
      "--strict-mcp-config",
      "--setting-sources",
      "user",
      "--disable-slash-commands",
      "--output-format",
      "text",
    ],
    modelFlag: "--model",
    promptMode: "stdin",
    loginCommand: "claude auth login",
    authProbe: ["auth", "status"],
    family: "anthropic",
    supportsImages: false,
    notes: "Claude Pro / Max subscription via Claude Code CLI in plan mode with tools disabled",
  },
  opencode: {
    command: "opencode",
    args: ["run", "--archived", "--agent", "plan"],
    modelFlag: "--model",
    promptMode: "stdin",
    imageFlag: "--file",
    loginCommand: "opencode auth login",
    authProbe: ["auth", "list", "--format", "json"],
    authProbeKind: "opencode-list",
    family: "opencode",
    supportsImages: true,
    notes: "OpenCode CLI plan agent. File edits are denied; images attach with --file.",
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
      family: "openai",
      backends: [
        { id: "codex-cli", transport: "cli", preset: "codex", model_env: "QA_CODEX_MODEL", model: "", family: "openai" },
        {
          id: "openai-api",
          transport: "openai-compatible",
          base_url: "https://api.openai.com/v1",
          base_url_env: "OPENAI_BASE_URL",
          api_key_env: "OPENAI_API_KEY",
          model_env: "QA_GPT_MODEL",
          model: "gpt-6.2-sol",
          max_tokens_param: "max_completion_tokens",
          family: "openai",
        },
      ],
    },
    gemini: {
      description: "Independent bias reader & visual checker (Antigravity CLI subscription -> Gemini CLI -> Gemini API)",
      family: "google",
      backends: [
        { id: "antigravity-cli", transport: "cli", preset: "antigravity", model_env: "QA_ANTIGRAVITY_MODEL", model: "", family: "google" },
        { id: "gemini-cli", transport: "cli", preset: "gemini-cli", model_env: "QA_GEMINI_CLI_MODEL", model: "", family: "google" },
        {
          id: "gemini-api",
          transport: "gemini-api",
          base_url: "https://generativelanguage.googleapis.com/v1beta",
          base_url_env: "GEMINI_BASE_URL",
          api_key_env: "GEMINI_API_KEY",
          model_env: "QA_GEMINI_MODEL",
          model: "gemini-3.5-pro",
          family: "google",
        },
      ],
    },
    claude: {
      description: "Claude Pro/Max subscription via official Claude Code CLI",
      family: "anthropic",
      backends: [
        { id: "claude-cli", transport: "cli", preset: "claude", model_env: "QA_CLAUDE_MODEL", model: "", family: "anthropic" },
      ],
    },
    deepseek: {
      description: "DeepSeek OpenAI-compatible API (DeepSeek-V4.1-Flash / V4-Pro)",
      family: "deepseek",
      backends: [
        {
          id: "deepseek-api",
          transport: "openai-compatible",
          base_url: "https://api.deepseek.com",
          base_url_env: "DEEPSEEK_BASE_URL",
          api_key_env: "DEEPSEEK_API_KEY",
          model_env: "QA_DEEPSEEK_MODEL",
          model: "deepseek-flash",
          family: "deepseek",
        },
      ],
    },
    glm: {
      description: "Z.AI / Zhipu GLM OpenAI-compatible API",
      family: "zhipu",
      backends: [
        {
          id: "glm-api",
          transport: "openai-compatible",
          base_url: "https://api.z.ai/api/paas/v4",
          base_url_env: "ZAI_BASE_URL",
          api_key_env: "ZAI_API_KEY",
          model_env: "QA_GLM_MODEL",
          model: "glm-5.4",
          family: "zhipu",
        },
      ],
    },
    openrouter: {
      description: "OpenRouter OpenAI-compatible gateway",
      family: "openrouter",
      backends: [
        {
          id: "openrouter-api",
          transport: "openai-compatible",
          base_url: "https://openrouter.ai/api/v1",
          base_url_env: "OPENROUTER_BASE_URL",
          api_key_env: "OPENROUTER_API_KEY",
          model_env: "QA_OPENROUTER_MODEL",
          model: "",
          family: "openrouter",
        },
      ],
    },
    xai: {
      description: "xAI Grok OpenAI-compatible API",
      family: "xai",
      backends: [
        {
          id: "xai-api",
          transport: "openai-compatible",
          base_url: "https://api.x.ai/v1",
          base_url_env: "XAI_BASE_URL",
          api_key_env: "XAI_API_KEY",
          model_env: "QA_XAI_MODEL",
          model: "grok-4.7",
          family: "xai",
        },
      ],
    },
    opencode: {
      description: "OpenCode CLI (multi-provider local auth)",
      family: "opencode",
      backends: [
        { id: "opencode-cli", transport: "cli", preset: "opencode", model_env: "QA_OPENCODE_MODEL", model: "", family: "opencode" },
      ],
    },
    ollama: {
      description: "Local Ollama server (OpenAI-compatible, no API key required)",
      family: "local",
      backends: [
        {
          id: "ollama-local",
          transport: "openai-compatible",
          base_url: "http://127.0.0.1:11434/v1",
          base_url_env: "OLLAMA_BASE_URL",
          requiresKey: false,
          model_env: "QA_OLLAMA_MODEL",
          model: "qwen2.5-coder:14b",
          family: "local",
          probe: "ollama",
        },
      ],
    },
  },
};

export function envValue(env, name) {
  if (!name) return "";
  const raw = env?.[name];
  if (raw == null) return "";
  const value = String(raw).trim();
  if (!value || /^\$\{.+\}$/.test(value)) return "";
  return value;
}

export function deriveFamily(model, fallback = "") {
  const id = String(model || "").toLowerCase();
  if (!id) return fallback;
  if (/(^|[/_:.-])(gpt|o[1-9]|openai|codex)/.test(id)) return "openai";
  if (/(^|[/_:.-])(claude|anthropic)/.test(id)) return "anthropic";
  if (/(^|[/_:.-])(gemini|google)/.test(id)) return "google";
  if (id.includes("deepseek")) return "deepseek";
  if (/(^|[/_:.-])(glm|zhipu|zai)/.test(id)) return "zhipu";
  if (/(^|[/_:.-])(grok|xai)/.test(id)) return "xai";
  if (/(^|[/_:.-])(qwen|llama|mistral|ollama)/.test(id)) return "local";
  return fallback;
}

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
  const pathEnv = envValue(env, "PATH") || env.PATH || "";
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

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`invalid JSON in ${path}: ${err.message}`);
  }
}

function assertSafeProjectOverride(value, path, trail = "") {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertSafeProjectOverride(item, path, `${trail}[${i}]`));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_PROJECT_KEYS.has(key)) {
      throw new Error(`${path} cannot set ${trail ? `${trail}.` : ""}${key}; project overrides may only select profiles and model IDs`);
    }
    assertSafeProjectOverride(child, path, trail ? `${trail}.${key}` : key);
  }
}

function normalizeBackend(raw, fallbackId = "default", profileFamily = "") {
  if (!raw || typeof raw !== "object") return null;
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
  const model = raw.model || "";
  const family = raw.family || preset?.family || deriveFamily(model, profileFamily) || profileFamily || null;

  return {
    id: raw.id || raw.preset || fallbackId,
    transport,
    preset: raw.preset || null,
    command: raw.command || preset?.command || null,
    args: Array.isArray(raw.args) ? raw.args : preset?.args ? [...preset.args] : null,
    modelFlag: raw.modelFlag || raw.model_flag || preset?.modelFlag || null,
    systemFlag: raw.systemFlag || raw.system_flag || preset?.systemFlag || null,
    promptMode: raw.promptMode || raw.prompt_mode || preset?.promptMode || "stdin",
    loginCommand: raw.loginCommand || raw.login_command || preset?.loginCommand || null,
    authProbe: raw.authProbe || raw.auth_probe || preset?.authProbe || null,
    authProbeKind: raw.authProbeKind || raw.auth_probe_kind || preset?.authProbeKind || "exit",
    imageFlag: raw.imageFlag || raw.image_flag || preset?.imageFlag || null,
    supportsImages: raw.supportsImages ?? raw.supports_images ?? preset?.supportsImages ?? transport !== "cli",
    baseUrl,
    baseUrlEnv,
    apiKeyEnv,
    requiresKey,
    modelEnv,
    model,
    family,
    probe: raw.probe || (raw.id === "ollama-local" || /11434/.test(baseUrl) ? "ollama" : null),
    maxTokensParam: raw.max_tokens_param || raw.maxTokensParam || null,
    headers: raw.headers && typeof raw.headers === "object" ? raw.headers : {},
  };
}

function normalizeProfile(name, raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.enabled === false) {
    return { name, description: raw.description || "", family: raw.family || null, enabled: false, backends: [] };
  }
  const rawList = Array.isArray(raw.backends) ? raw.backends : [raw];
  const family = raw.family || null;
  const backends = rawList
    .map((b, i) => normalizeBackend(b, `${name}-${i + 1}`, family || ""))
    .filter(Boolean);
  return {
    name,
    description: raw.description || "",
    family: family || backends.find((b) => b.family)?.family || null,
    enabled: backends.length > 0,
    backends,
  };
}

function applyProjectOverride(profiles, override) {
  if (!override || typeof override !== "object") return;
  const source = override.profiles && typeof override.profiles === "object" ? override.profiles : override;
  const reserved = new Set(["limits", "profiles", "allowed_families", "sensitive_terms", "test_dir"]);
  for (const [name, spec] of Object.entries(source)) {
    if (reserved.has(name) || name.startsWith("$") || name.startsWith("_")) continue;
    if (!spec || typeof spec !== "object" || !Object.hasOwn(profiles, name)) continue;
    if (spec.enabled === false) {
      profiles[name] = { ...profiles[name], enabled: false, backends: [] };
      continue;
    }
    if (typeof spec.model === "string" && spec.model.trim()) {
      profiles[name] = {
        ...profiles[name],
        backends: profiles[name].backends.map((b) => ({
          ...b,
          model: spec.model.trim(),
          family: deriveFamily(spec.model, b.family),
        })),
      };
    }
    if (spec.backends && typeof spec.backends === "object" && !Array.isArray(spec.backends)) {
      profiles[name] = {
        ...profiles[name],
        backends: profiles[name].backends.map((b) => {
          const next = Object.hasOwn(spec.backends, b.id) ? spec.backends[b.id] : null;
          if (!next || typeof next !== "object" || typeof next.model !== "string" || !next.model.trim()) return b;
          return { ...b, model: next.model.trim(), family: deriveFamily(next.model, b.family) };
        }),
      };
    }
  }
}

export function userConfigPath(env = process.env) {
  const home = envValue(env, "HOME") || homedir();
  return resolve(home, ".config/qa-coordinator/models.json");
}

export function runDirectory(env = process.env) {
  const configured = envValue(env, "QA_COORDINATOR_RUN_DIR");
  if (configured) return resolve(configured);
  const home = envValue(env, "HOME") || homedir();
  return resolve(home, ".qa-coordinator-runs");
}

const START_CWD = process.cwd();

// The project root comes from QA_COORDINATOR_PROJECT_DIR or the directory the process started in.
// Never pass a tool argument as startCwd.
export function projectDirectory(env = process.env, startCwd = START_CWD) {
  const configured = envValue(env, "QA_COORDINATOR_PROJECT_DIR");
  return resolve(startCwd || START_CWD, configured || ".");
}

const MAX_SYMLINK_HOPS = 40;
const SEPARATORS = process.platform === "win32" ? /[\\/]+/ : /\/+/;
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;

function pathComponents(path) {
  return path.split(SEPARATORS).filter(Boolean);
}

// Resolves every symlink in the path, dangling ones included; components that do not exist yet
// are kept as they are.
function existingRealpath(target) {
  const start = resolve(target);
  let current = parse(start).root;
  const pending = pathComponents(start.slice(current.length));
  let hops = 0;
  while (pending.length) {
    const name = pending.shift();
    if (name === ".") continue;
    if (name === "..") {
      current = dirname(current);
      continue;
    }
    const next = join(current, name);
    let info = null;
    try {
      info = lstatSync(next);
    } catch (err) {
      if (err?.code !== "ENOENT" && err?.code !== "ENOTDIR") throw err;
    }
    if (!info?.isSymbolicLink()) {
      current = next;
      continue;
    }
    if (++hops > MAX_SYMLINK_HOPS) throw new Error(`too many symbolic links in ${target}`);
    const link = readlinkSync(next);
    const linkRoot = parse(link).root;
    if (linkRoot) current = linkRoot;
    pending.unshift(...pathComponents(link.slice(linkRoot.length)));
  }
  return current;
}

function expandHome(target, env) {
  if (target !== "~" && !target.startsWith("~/") && !(process.platform === "win32" && target.startsWith("~\\"))) {
    return target;
  }
  const home = envValue(env, "HOME") || homedir();
  return target === "~" ? home : join(home, target.slice(2));
}

function isInside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

// Returns the real path of target when it lies inside one of the roots. Relative targets resolve
// against options.base (default: the first root); a leading ~/ is the home directory. With
// options.noFollowLeaf an existing symlink as the last component is rejected.
export function confinePath(target, roots, options = {}) {
  const label = options.label || "path";
  if (typeof target !== "string" || !target.trim()) {
    throw new Error(`${label} is required`);
  }
  const env = options.env || process.env;
  const allowed = (roots || []).filter(Boolean);
  const base = options.base || allowed[0] || START_CWD;
  const absolute = resolve(base, expandHome(target, env));
  const resolved = existingRealpath(absolute);
  if (!allowed.some((root) => isInside(existingRealpath(root), resolved))) {
    throw new Error(`${label} is outside the allowed ${options.scope || "project or run directory"}: ${target}`);
  }
  if (options.noFollowLeaf) {
    const leaf = join(existingRealpath(dirname(absolute)), basename(absolute));
    let leafInfo = null;
    try {
      leafInfo = lstatSync(leaf);
    } catch {}
    if (leafInfo?.isSymbolicLink()) throw new Error(`${label} is a symbolic link: ${target}`);
  }
  return resolved;
}

export function confineWorkingDirectory(cwd, env = process.env) {
  const root = projectDirectory(env);
  const resolved = confinePath(cwd, [root, runDirectory(env)], { base: root, env, label: "cwd" });
  let info = null;
  try {
    info = statSync(resolved);
  } catch {}
  if (!info?.isDirectory()) throw new Error(`cwd is not a directory: ${cwd}`);
  return resolved;
}

const OUTPUT_SCOPE = { label: "output path", scope: "run directory", noFollowLeaf: true };

export function resolveRunOutputPath(target, env = process.env) {
  const runDir = runDirectory(env);
  return confinePath(target, [runDir], { ...OUTPUT_SCOPE, base: runDir, env });
}

export function writeRunOutput(target, text, env = process.env) {
  const runDir = runDirectory(env);
  const first = resolveRunOutputPath(target, env);
  mkdirSync(dirname(first), { recursive: true });
  const confined = confinePath(first, [runDir], { ...OUTPUT_SCOPE, env });
  const fd = openSync(confined, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | O_NOFOLLOW, 0o666);
  try {
    writeFileSync(fd, text.endsWith("\n") ? text : `${text}\n`);
  } finally {
    closeSync(fd);
  }
  return confined;
}

export function loadConfig(options = {}) {
  const env = options.env || process.env;
  const projectDir = resolve(options.projectDir || options.cwd || projectDirectory(env));
  const explicit = options.configPath || envValue(env, "QA_COORDINATOR_CONFIG") || null;
  const homeConfig = userConfigPath(env);

  let loadedPath = null;
  let userConfig = null;
  if (explicit && existsSync(explicit)) {
    loadedPath = explicit;
    userConfig = readJsonFile(explicit);
  } else if (!explicit && existsSync(homeConfig)) {
    loadedPath = homeConfig;
    userConfig = readJsonFile(homeConfig);
  }

  const limits = {
    ...DEFAULT_CONFIG.limits,
    ...(userConfig?.limits || {}),
  };

  const replaceDefaults = Boolean(userConfig?.replace_defaults || userConfig?.replaceDefaults);
  const mergedProfiles = {};
  if (!replaceDefaults) {
    for (const [name, def] of Object.entries(DEFAULT_CONFIG.profiles)) {
      mergedProfiles[name] = normalizeProfile(name, def);
    }
  }

  if (userConfig && typeof userConfig === "object") {
    const profileSource = userConfig.profiles && typeof userConfig.profiles === "object"
      ? userConfig.profiles
      : userConfig;
    const reserved = new Set(["limits", "profiles", "replace_defaults", "replaceDefaults", "allowed_families", "sensitive_terms", "test_dir", "__proto__"]);
    for (const [name, def] of Object.entries(profileSource)) {
      if (reserved.has(name) || name.startsWith("$") || name.startsWith("_")) continue;
      const norm = normalizeProfile(name, def);
      if (!norm) continue;
      if (!norm.enabled) {
        delete mergedProfiles[name];
        continue;
      }
      mergedProfiles[name] = norm;
    }
  }

  const projectPath = resolve(projectDir, PROJECT_OVERRIDE_NAME);
  const policy = { allowed_families: null, sensitive_terms: null, test_dir: null };
  if (existsSync(projectPath)) {
    const project = readJsonFile(projectPath);
    if (!project || typeof project !== "object" || Array.isArray(project)) {
      throw new Error(`${projectPath} must contain a JSON object`);
    }
    assertSafeProjectOverride(project, projectPath);
    const stringList = (key) => {
      if (!Object.hasOwn(project, key)) return null;
      const value = project[key];
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
        throw new Error(`${projectPath}: "${key}" must be an array of non-empty strings`);
      }
      return value.map((item) => item.trim());
    };
    policy.allowed_families = stringList("allowed_families")?.map((family) => family.toLowerCase()) ?? null;
    policy.sensitive_terms = stringList("sensitive_terms");
    if (Object.hasOwn(project, "test_dir")) {
      const value = project.test_dir;
      const message = `${projectPath}: "test_dir" must be a relative path inside the project root`;
      if (typeof value !== "string" || isAbsolute(value.trim())) throw new Error(message);
      try {
        confinePath(resolve(projectDir, value.trim()), [projectDir]);
      } catch {
        throw new Error(message);
      }
      policy.test_dir = value.trim();
    }
    applyProjectOverride(mergedProfiles, project);
    for (const [name, profile] of Object.entries(mergedProfiles)) {
      if (!profile.enabled || profile.backends.length === 0) delete mergedProfiles[name];
    }
  }

  return {
    path: loadedPath,
    source: loadedPath ? "file" : "built-in-defaults",
    project_path: existsSync(projectPath) ? projectPath : null,
    config: { limits, profiles: mergedProfiles, policy },
  };
}

function resolveModel(backend, overrideModel, env = process.env) {
  const fromEnv = backend.modelEnv ? envValue(env, backend.modelEnv) : "";
  const configured = fromEnv || backend.model || "";
  if (!overrideModel) return configured;
  if (!configured) return overrideModel;
  const overrideFamily = deriveFamily(overrideModel, "");
  const backendFamily = backend.family || deriveFamily(configured, "");
  if (overrideFamily && backendFamily && overrideFamily !== backendFamily && backend.family !== "openrouter" && backend.family !== "opencode") {
    return configured;
  }
  return overrideModel;
}

function resolveBaseUrl(backend, env = process.env) {
  const raw = (backend.baseUrlEnv && envValue(env, backend.baseUrlEnv)) || backend.baseUrl || "";
  return raw.replace(/\/+$/, "");
}

function scrubbedEnv(env, backend) {
  const out = {};
  for (const key of BASE_CHILD_ENV) {
    if (env[key] != null && env[key] !== "") out[key] = env[key];
  }
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith("LC_") && value) out[key] = value;
  }
  if (backend?.preset === "gemini-cli" || backend?.command === "gemini") {
    for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_GENAI_USE_VERTEXAI"]) {
      const value = envValue(env, key);
      if (value) out[key] = value;
    }
  }
  if (!out.PATH) out.PATH = env.PATH || "";
  if (!out.HOME) out.HOME = envValue(env, "HOME") || homedir();
  return out;
}

function redactSecrets(text, env = process.env) {
  let out = String(text || "");
  const secrets = [];
  for (const [key, value] of Object.entries(env || {})) {
    if (!value || String(value).length < 8) continue;
    if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(key)) secrets.push(String(value));
  }
  secrets.sort((a, b) => b.length - a.length);
  for (const secret of secrets) out = out.split(secret).join("[redacted]");
  out = out.replace(/\b(sk|rk|xai|ghp|github_pat)-[A-Za-z0-9_\-]{8,}\b/g, "[redacted]");
  out = out.replace(/\bBearer\s+[A-Za-z0-9._\-+=\/]{8,}/gi, "Bearer [redacted]");
  return out;
}

function spawnCaptured(commandPath, args, { env, timeoutMs }) {
  return new Promise((resolvePromise) => {
    const child = spawn(commandPath, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch {}
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout = capAppend(stdout, chunk, MAX_STDERR_BYTES); });
    child.stderr.on("data", (chunk) => { stderr = capAppend(stderr, chunk, MAX_STDERR_BYTES); });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(result);
    };
    child.on("error", (err) => finish({ error: err, status: null, stdout, stderr }));
    child.on("close", (code) => finish({ error: null, status: code, stdout, stderr }));
  });
}

function capAppend(current, chunk, max) {
  if (current.length >= max) return current;
  const next = current + chunk;
  return next.length > max ? next.slice(0, max) : next;
}

function opencodeLoggedIn(stdout) {
  const text = String(stdout || "").trim();
  if (!text) return false;
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed.length > 0;
    if (parsed && typeof parsed === "object") {
      const lists = [parsed.credentials, parsed.integrations, parsed.accounts, parsed.providers].filter(Array.isArray);
      if (lists.length) return lists.some((list) => list.length > 0);
      if (typeof parsed.count === "number") return parsed.count > 0;
    }
  } catch {
    // Fall through to text heuristics.
  }
  if (/\b0 credentials\b/i.test(text) || /no authenticated/i.test(text)) return false;
  return /\b(stored|environment|oauth|api key)\b/i.test(text);
}

async function probeCliAuth(commandPath, backend, env) {
  if (!Array.isArray(backend.authProbe) || backend.authProbe.length === 0) return null;
  const result = await spawnCaptured(commandPath, backend.authProbe, {
    env: scrubbedEnv(env, backend),
    timeoutMs: AUTH_PROBE_TIMEOUT_MS,
  });
  if (result.error) return { checked: false, loggedIn: null };
  if (backend.authProbeKind === "opencode-list") {
    return { checked: true, loggedIn: result.status === 0 && opencodeLoggedIn(result.stdout) };
  }
  return { checked: true, loggedIn: result.status === 0 };
}

function ollamaTagsUrl(baseUrl) {
  const trimmed = baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
  return `${trimmed}/api/tags`;
}

async function probeOllama(backend, env, model) {
  const baseUrl = resolveBaseUrl(backend, env);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), OLLAMA_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(ollamaTagsUrl(baseUrl), { signal: ctl.signal });
    if (!res.ok) {
      return { ready: false, reason: `Ollama probe returned HTTP ${res.status}` };
    }
    const body = await res.json().catch(() => null);
    const names = (body?.models || []).map((m) => m.name || m.model).filter(Boolean);
    const pulled = names.some((name) => name === model || name.startsWith(`${model}:`));
    if (!pulled) {
      return { ready: false, reason: `Ollama model "${model}" is not pulled`, models: names };
    }
    return { ready: true, models: names };
  } catch (err) {
    const reason = err?.name === "AbortError" ? "Ollama probe timed out" : "Ollama server is not reachable";
    return { ready: false, reason };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeBackend(backend, options = {}) {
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
        family: backend.family,
        ready: false,
        reason: `binary "${backend.command}" not found in PATH`,
        setup: backend.loginCommand || `install "${backend.command}" and sign in`,
        model,
      };
    }
    const auth = checkAuth && backend.authProbe ? await probeCliAuth(binPath, backend, env) : null;
    if (auth?.checked && auth.loggedIn === false) {
      return {
        id: backend.id,
        transport: "cli",
        preset: backend.preset,
        command: backend.command,
        family: backend.family,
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
      family: backend.family,
      binary: binPath,
      ready: true,
      auth_checked: Boolean(auth?.checked),
      setup: backend.loginCommand || null,
      model,
    };
  }

  const baseUrl = resolveBaseUrl(backend, env);
  const keyPresent = backend.apiKeyEnv ? Boolean(envValue(env, backend.apiKeyEnv)) : false;
  const needsKey = backend.requiresKey !== false;

  if (!baseUrl) {
    return {
      id: backend.id,
      transport: backend.transport,
      family: backend.family,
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
      family: backend.family,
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
      family: backend.family,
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

  if (backend.probe === "ollama" && checkAuth) {
    const probe = await probeOllama(backend, env, model);
    if (!probe.ready) {
      return {
        id: backend.id,
        transport: backend.transport,
        family: backend.family,
        base_url: baseUrl,
        api_key_env: backend.apiKeyEnv || null,
        key_present: keyPresent,
        requires_key: needsKey,
        ready: false,
        reason: probe.reason,
        setup: `start Ollama and run: ollama pull ${model}`,
        model,
      };
    }
  }

  return {
    id: backend.id,
    transport: backend.transport,
    family: deriveFamily(model, backend.family),
    base_url: baseUrl,
    api_key_env: backend.apiKeyEnv || null,
    key_present: keyPresent,
    requires_key: needsKey,
    ready: true,
    model,
  };
}

export async function status(options = {}) {
  const { path, source, project_path, config } = loadConfig(options);
  const allowed = config.policy.allowed_families;
  const profiles = {};
  for (const [name, profile] of Object.entries(config.profiles)) {
    const backends = [];
    for (const backend of profile.backends) {
      const probe = await probeBackend(backend, options);
      const family = String(probe.family || "").toLowerCase();
      if (allowed && !allowed.includes(family)) {
        backends.push({
          ...probe,
          ready: false,
          family_allowed: false,
          ready_if_allowed: probe.ready,
          reason: family
            ? `family "${probe.family}" is not allowed by ${PROJECT_OVERRIDE_NAME}`
            : `profile "${name}" has no model family, so ${PROJECT_OVERRIDE_NAME} cannot allow it`,
          setup: family
            ? `add "${family}" to allowed_families in ${PROJECT_OVERRIDE_NAME}`
            : `set "family" on profile "${name}" in models.json`,
        });
      } else {
        backends.push(probe);
      }
    }
    const active = backends.find((b) => b.ready) || null;
    let reason = null;
    if (!active) {
      const blocked = backends.find((b) => b.family_allowed === false && b.ready_if_allowed)
        || (backends.length > 0 && backends.every((b) => b.family_allowed === false) ? backends[0] : null);
      reason = blocked ? blocked.reason : backends.find((b) => b.reason)?.reason || null;
    }
    profiles[name] = {
      ready: Boolean(active),
      active_backend: active ? active.id : null,
      active_transport: active ? active.transport : null,
      family: active?.family || profile.family || null,
      description: profile.description,
      reason,
      backends,
    };
  }
  return {
    config_path: path,
    config_source: source,
    project_path,
    policy: config.policy,
    profiles,
  };
}

const MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

function allowedImageRoots(options = {}) {
  const env = options.env || process.env;
  return [projectDirectory(env), runDirectory(env)];
}

function loadImages(images = [], options = {}) {
  if (!images.length) return [];
  const env = options.env || process.env;
  const roots = allowedImageRoots({ env });
  const base = options.cwd ? confineWorkingDirectory(options.cwd, env) : projectDirectory(env);
  return images.map((p) => {
    const confined = confinePath(p, roots, { base, env, label: "image path" });
    const type = MIME_TYPES[extname(confined).toLowerCase()];
    if (!type) throw new Error(`unsupported image type: ${p}`);
    const fd = openSync(confined, constants.O_RDONLY | O_NOFOLLOW);
    try {
      return { path: confined, type, data: readFileSync(fd).toString("base64") };
    } finally {
      closeSync(fd);
    }
  });
}

export function buildCliInvocation(backend, { prompt, system, model, images = [] }) {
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

  const prefixArgs = [];
  if (model && backend.modelFlag && !templateArgs.some((a) => a.includes("{{model}}"))) {
    prefixArgs.push(backend.modelFlag, model);
  }
  if (usesSystemFlag) {
    prefixArgs.push(backend.systemFlag, system);
  }
  if (images.length && backend.imageFlag) {
    for (const image of images) prefixArgs.push(backend.imageFlag, image);
  }

  let finalArgs;
  if (backend.preset === "codex" || backend.preset === "opencode" || expandedArgs[0] === "exec" || expandedArgs[0] === "run") {
    finalArgs = expandedArgs.length ? [expandedArgs[0], ...prefixArgs, ...expandedArgs.slice(1)] : [...prefixArgs];
  } else {
    finalArgs = [...prefixArgs, ...expandedArgs];
  }

  let stdinData = null;
  if (backend.promptMode === "stdin") {
    stdinData = effectivePrompt;
  } else if (!substitutedPrompt) {
    finalArgs.push("--", effectivePrompt);
  }

  return { command: backend.command, args: finalArgs, stdinData };
}

function runCliBackend(backend, { prompt, system, model, timeoutMs, cwd, env, images = [] }) {
  const binPath = findBinary(backend.command, env);
  if (!binPath) {
    throw new Error(`CLI binary "${backend.command}" not found in PATH (setup: ${backend.loginCommand || "install CLI"})`);
  }

  const { args, stdinData } = buildCliInvocation(backend, { prompt, system, model, images });
  const childEnv = scrubbedEnv(env, backend);

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(binPath, args, {
      cwd: cwd || process.cwd(),
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let overflow = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
      }, 2000).unref();
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (stdout.length + chunk.length > MAX_STDOUT_BYTES) {
        overflow = true;
        child.kill("SIGTERM");
        return;
      }
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr = capAppend(stderr, chunk, MAX_STDERR_BYTES);
    });

    child.stdin.on("error", (err) => {
      if (err?.code === "EPIPE" || err?.code === "EOF") return;
    });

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
      if (overflow) {
        return rejectPromise(new Error(`CLI "${backend.command}" exceeded the stdout buffer cap`));
      }
      if (code !== 0) {
        const snippet = redactSecrets((stderr || stdout).trim(), env).slice(0, 400);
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

async function runOpenAiCompatibleBackend(backend, { prompt, system, model, images, maxOut, timeoutMs, env, cwd }) {
  const baseUrl = resolveBaseUrl(backend, env);
  if (!baseUrl) throw new Error(`backend "${backend.id}" has no base_url`);
  const key = backend.apiKeyEnv ? envValue(env, backend.apiKeyEnv) : "";
  if (backend.requiresKey !== false && !key) {
    throw new Error(`${backend.apiKeyEnv || "API key"} is not set`);
  }
  if (!model) {
    throw new Error(`no model configured for "${backend.id}" (set "model" or ${backend.modelEnv || "model"})`);
  }

  const pics = loadImages(images, { env, cwd });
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

async function runGeminiApiBackend(backend, { prompt, system, model, images, maxOut, timeoutMs, env, cwd }) {
  const baseUrl = resolveBaseUrl(backend, env);
  if (!baseUrl) throw new Error(`backend "${backend.id}" has no base_url`);
  const key = backend.apiKeyEnv ? envValue(env, backend.apiKeyEnv) : "";
  if (!key) throw new Error(`${backend.apiKeyEnv || "GEMINI_API_KEY"} is not set`);
  if (!model) throw new Error(`no model configured for "${backend.id}"`);

  const pics = loadImages(images, { env, cwd });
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
    const text = (body?.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought)
      .map((p) => p.text || "")
      .join("")
      .trim();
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
  const { config } = loadConfig({ configPath: options.configPath, env, projectDir: options.projectDir || projectDirectory(env) });
  const configured = Object.hasOwn(config.profiles, profileName) ? config.profiles[profileName] : null;
  if (!configured || configured.backends.length === 0) {
    const known = Object.keys(config.profiles).join(", ");
    throw new Error(`unknown profile "${profileName}"; available profiles: ${known}`);
  }

  const allowed = config.policy.allowed_families;
  const blocked = [];
  if (allowed) {
    for (const backend of configured.backends) {
      const routed = backend.transport === "cli" ? backend.family : deriveFamily(resolveModel(backend, null, env), backend.family);
      const called = deriveFamily(resolveModel(backend, options.model, env), backend.family);
      const denied = [routed, called].find((family) => !allowed.includes(String(family || "").toLowerCase()));
      if (denied !== undefined) blocked.push({ backend, family: denied });
    }
    for (const entry of blocked) {
      entry.reason = entry.family
        ? `family "${entry.family}" is not allowed by ${PROJECT_OVERRIDE_NAME}`
        : `backend "${entry.backend.id}" has no model family, so ${PROJECT_OVERRIDE_NAME} cannot allow it`;
    }
    if (blocked.length === configured.backends.length) {
      throw new Error(`profile "${profileName}" is not ready: ${blocked[0].reason}`);
    }
  }
  const profile = { ...configured, backends: configured.backends.filter((b) => !blocked.some((x) => x.backend === b)) };

  const limits = config.limits || {};
  const timeoutMs = options.timeoutMs || (limits.timeout_seconds || 300) * 1000;
  const maxOut = options.maxOutputTokens || limits.max_output_tokens || 8000;
  const images = Array.isArray(options.images) ? options.images : [];
  const errors = blocked.map(({ backend, reason }) => ({
    backend: backend.id,
    transport: backend.transport,
    error: reason,
    code: "FAMILY_NOT_ALLOWED",
  }));

  for (const backend of profile.backends) {
    const model = resolveModel(backend, options.model, env);
    try {
      let result;
      if (backend.transport === "cli") {
        if (images.length > 0 && !backend.supportsImages && !backend.imageFlag) {
          const err = new Error(`CLI backend "${backend.id}" does not accept image attachments`);
          err.code = "UNSUPPORTED_IMAGES";
          throw err;
        }
        const confinedImages = images.length ? loadImages(images, { env, cwd: options.cwd }).map((i) => i.path) : [];
        result = await runCliBackend(backend, {
          prompt,
          system: options.system,
          model,
          timeoutMs,
          cwd: options.cwd,
          env,
          images: confinedImages,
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
          cwd: options.cwd,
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
          cwd: options.cwd,
        });
      } else {
        throw new Error(`unsupported transport "${backend.transport}"`);
      }

      return {
        profile: profileName,
        backend: backend.id,
        transport: backend.transport,
        family: deriveFamily(result.model, backend.family),
        model: result.model,
        usage: result.usage,
        text: result.text,
        fallback_errors: errors,
      };
    } catch (err) {
      errors.push({ backend: backend.id, transport: backend.transport, error: err.message, code: err.code || null });
    }
  }

  const summary = errors.map((e) => `[${e.backend}/${e.transport}] ${e.error}`).join("; ");
  throw new Error(`all backends failed for profile "${profileName}": ${summary}`);
}

export { pluginRoot, PROJECT_OVERRIDE_NAME };
