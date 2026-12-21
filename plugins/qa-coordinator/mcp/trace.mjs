// Append-only JSONL traces confined to the project .qa-runs directory.

import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

async function providers() {
  return import("./providers.mjs");
}

const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const O_NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const O_NONBLOCK = constants.O_NONBLOCK ?? 0;

export function assertRunId(runId) {
  if (typeof runId !== "string" || !RUN_ID_RE.test(runId.trim())) {
    throw new Error(`run_id must be a short identifier of letters, digits, '.', '_' or '-': ${runId}`);
  }
  return runId.trim();
}

export async function qaRunsRoot(env = process.env) {
  const { projectDirectory } = await providers();
  return join(projectDirectory(env), ".qa-runs");
}

export async function runLedgerDir(runId, env = process.env) {
  const { confinePath, projectDirectory } = await providers();
  const id = assertRunId(runId);
  const dir = join(projectDirectory(env), ".qa-runs", id);
  return confinePath(dir, [projectDirectory(env)], { base: projectDirectory(env), env, label: "run directory" });
}

function lstatOrNull(path) {
  try {
    return lstatSync(path);
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return null;
    throw err;
  }
}

export async function appendConfinedLine(target, line, roots, options = {}) {
  const { confinePath } = await providers();
  const env = options.env || process.env;
  const label = options.label || "trace path";
  mkdirSync(dirname(target), { recursive: true });
  const confined = confinePath(target, roots, { ...options, env, label, noFollowLeaf: true, refuseHardLinks: true });
  const leaf = lstatOrNull(confined);
  if (leaf?.isDirectory()) throw new Error(`${label} is a directory: ${target}`);
  if (leaf && !leaf.isFile()) throw new Error(`${label} is not a regular file: ${target}`);
  const fd = openSync(confined, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | O_NOFOLLOW | O_NONBLOCK, 0o666);
  try {
    const opened = fstatSync(fd);
    const again = confinePath(target, roots, { ...options, env, label, noFollowLeaf: true, refuseHardLinks: true });
    const current = again === confined ? lstatSync(again) : null;
    if (!current || current.dev !== opened.dev || current.ino !== opened.ino) {
      throw new Error(`${label} changed while it was opened, nothing written: ${target}`);
    }
    if (!opened.isFile()) throw new Error(`${label} is not a regular file: ${target}`);
    if (opened.nlink > 1) throw new Error(`${label} is a hard link (${opened.nlink} names for one file), refused: ${target}`);
    const payload = line.endsWith("\n") ? line : `${line}\n`;
    writeSync(fd, payload);
  } finally {
    closeSync(fd);
  }
  return confined;
}

export async function appendTrace(record, options = {}) {
  const env = options.env || process.env;
  const runId = options.runId;
  if (!runId) return null;
  const { projectDirectory } = await providers();
  const dir = await runLedgerDir(runId, env);
  const path = join(dir, "trace.jsonl");
  const payload = {
    ts: record.ts || new Date().toISOString(),
    run_id: assertRunId(runId),
    profile: record.profile ?? null,
    backend: record.backend ?? null,
    model: record.model ?? null,
    auth_mode: record.auth_mode ?? null,
    duration_ms: record.duration_ms ?? null,
    status: record.status ?? null,
    error_code: record.error_code ?? null,
    usage: record.usage && typeof record.usage === "object" ? record.usage : {},
  };
  return appendConfinedLine(path, JSON.stringify(payload), [projectDirectory(env)], {
    env,
    base: projectDirectory(env),
    label: "trace path",
  });
}
