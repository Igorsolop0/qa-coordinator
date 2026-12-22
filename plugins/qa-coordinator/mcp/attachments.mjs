// Files that ask_model reads from disk into a prompt, so that the caller never retypes them, and
// the check of the file:line citations in the answer. Reading is confined like every other path.

import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { confinePath, projectDirectory, readConfinedFile, runDirectory } from "./providers.mjs";

export const MAX_PROMPT_BYTES = 400 * 1024;
const MAX_CITATIONS = 200;
const MAX_UNVERIFIED = 20;

// Folders and names that usually hold keys, tokens or signed-in browser sessions.
const SECRET_FOLDERS = new Set([".git", ".ssh", ".aws", ".gnupg", ".kube", ".auth"]);
const SECRET_NAME = /^(\.env.*|.*\.env|.*\.(pem|key|p12|pfx|jks|keystore|ppk)|id_(rsa|dsa|ecdsa|ed25519).*|\.npmrc|\.netrc|\.pypirc|\.git-credentials|keys\.json|(credentials|secrets?)(\.(json|ya?ml|toml|ini|txt|csv))?|storage[-_.]?state.*\.json)$/i;
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

function realOrResolved(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function inside(root, path) {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel.split(sep).join("/") : null;
}

// The name a file has in the prompt: relative, so that no home directory leaves the machine.
function labelOf(path, env) {
  const inProject = inside(realOrResolved(projectDirectory(env)), path);
  const label = inProject ?? `run/${inside(realOrResolved(runDirectory(env)), path) ?? basename(path)}`;
  return label.replace(/[\u0000-\u001f]/g, "?");
}

function looksSecret(label) {
  const parts = label.split("/");
  return SECRET_NAME.test(parts.at(-1)) || parts.slice(0, -1).some((part) => SECRET_FOLDERS.has(part.toLowerCase()));
}

function lineCount(text) {
  if (!text) return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

function readAttachment(target, kind, room, { env, base }) {
  if (typeof target !== "string" || !target.trim()) throw new Error(`${kind} must be a non-empty string`);
  const roots = [projectDirectory(env), runDirectory(env)];
  const path = confinePath(target, roots, { base, env, label: kind });
  // Both the name asked for and the file behind it, so that a link cannot rename a secret.
  if (looksSecret(labelOf(resolve(base, target), env)) || looksSecret(labelOf(path, env))) {
    throw new Error(`${kind} looks like a secret or key file and is never sent: ${target}`);
  }
  let info;
  try {
    info = lstatSync(path);
  } catch {
    throw new Error(`${kind} does not exist: ${target}`);
  }
  if (!info.isFile()) throw new Error(`${kind} is not a regular file: ${target}`);
  const tooBig = () => new Error(`${kind} ${target} takes the prompt over ${MAX_PROMPT_BYTES} bytes; attach fewer files, or split the review by file group`);
  if (info.size > room) throw tooBig();
  const { data } = readConfinedFile(path, roots, { env, label: kind });
  if (data.length > room) throw tooBig();
  if (data.includes(0)) throw new Error(`${kind} is a binary file (send screenshots as images): ${target}`);
  const text = data.toString("utf8");
  if (PRIVATE_KEY.test(text)) throw new Error(`${kind} holds a private key and is never sent: ${target}`);
  return { label: labelOf(path, env), path, text, bytes: data.length };
}

// Returns the prompt to send: `prompt` or the content of `promptPath`, then each file under a
// header with its path. Relative paths resolve against base.
export function assemblePrompt({ prompt, promptPath, files }, { env = process.env, base } = {}) {
  if (files !== undefined && files !== null && !Array.isArray(files)) throw new Error("files must be an array of paths");
  const options = { env, base: base || projectDirectory(env) };
  let room = MAX_PROMPT_BYTES;
  let text = prompt;
  if (promptPath) {
    const read = readAttachment(promptPath, "prompt_path", room, options);
    text = read.text;
    room -= read.bytes;
    if (!text.trim()) throw new Error(`prompt_path is empty: ${promptPath}`);
  } else {
    room -= Buffer.byteLength(text);
  }
  const attached = [];
  for (const target of files || []) {
    const read = readAttachment(target, "files path", room, options);
    const block = `\n\n=== FILE: ${read.label} ===\n${read.text}${read.text.endsWith("\n") ? "" : "\n"}=== END FILE: ${read.label} ===`;
    room -= Buffer.byteLength(block);
    if (room < 0) throw new Error(`files path ${target} takes the prompt over ${MAX_PROMPT_BYTES} bytes; attach fewer files, or split the review by file group`);
    text += block;
    attached.push({ label: read.label, path: read.path, lines: lineCount(read.text) });
  }
  return { prompt: text, attached };
}

const EXTENSIONS = "tsx?|jsx?|mjs|cjs|mts|cts|jsonc?|mdx?|ya?ml|py|java|kt|rb|go|rs|cs|php|swift|vue|svelte|astro|html|s?css|sql|sh|txt|toml|xml|gradle|feature|graphql|proto|ini|cfg|conf|diff|patch|c|h|cpp";
const CITATION = new RegExp(`([\\w@~+$./()\\[\\]-]{0,300}[\\w)\\]]\\.(?:${EXTENSIONS}))(?::|#L)(\\d+)(?:-L?(\\d+))?`, "g");

function citationsIn(answer) {
  const found = new Map();
  for (const match of answer.matchAll(CITATION)) {
    if (/:\/\/\S*$/.test(answer.slice(Math.max(0, match.index - 200), match.index))) continue;
    let path = match[1];
    // "(a.spec.ts:3)" is prose around a path; "(group)/page.tsx" is a path.
    while (/^[(\[]/.test(path) && path.split(/[(\[]/).length > path.split(/[)\]]/).length) path = path.slice(1);
    if (path.startsWith("//")) continue;
    const first = Number(match[2]);
    const last = Number(match[3] || match[2]);
    found.set(`${path}:${match[2]}${match[3] ? `-${match[3]}` : ""}`, { path, first, last });
    if (found.size >= MAX_CITATIONS) break;
  }
  return found;
}

// The line count of a file the citation may mean, or null. Nothing outside the roots is opened.
function linesAt(path, base, { env }) {
  const roots = [projectDirectory(env), runDirectory(env)];
  try {
    const confined = confinePath(path, roots, { base, env });
    if (!statSync(confined).isFile() || statSync(confined).size > 4 * MAX_PROMPT_BYTES) return null;
    return lineCount(readConfinedFile(confined, roots, { env }).data.toString("utf8"));
  } catch {
    return null;
  }
}

// The file:line citations of an answer that match no attached file and no file under cwd or the
// project root. A reviewer that cites what does not exist is guessing.
export function unverifiedCitations(answer, { env = process.env, cwd, attached = [] } = {}) {
  const unverified = [];
  for (const [citation, { path, first, last }] of citationsIn(String(answer))) {
    const short = path.replace(/^\.\//, "");
    const counts = attached
      .filter((file) => file.label === short || file.label.endsWith(`/${short}`))
      .map((file) => file.lines);
    for (const base of new Set([cwd || projectDirectory(env), projectDirectory(env)])) {
      counts.push(linesAt(path, base, { env }));
    }
    const existing = counts.filter((count) => count !== null);
    if (existing.some((count) => first >= 1 && last >= first && last <= count)) continue;
    unverified.push({
      citation,
      reason: existing.length ? `no such line: the file has ${Math.max(...existing)} lines` : "no such file",
    });
    if (unverified.length >= MAX_UNVERIFIED) break;
  }
  return unverified;
}
