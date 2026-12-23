// Files that ask_model reads from disk into a prompt, so that the caller never retypes them, and
// the check of the file:line citations in the answer. Reading is confined like every other path.

import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { confinePath, projectDirectory, readConfinedFile, runDirectory, secretLine } from "./providers.mjs";

export const MAX_PROMPT_BYTES = 400 * 1024;
const MAX_CITATIONS = 200;
const MAX_UNVERIFIED = 20;

// Folders and names that hold keys, tokens or signed-in browser sessions, whatever they contain.
const SECRET_FOLDERS = new Set([".git", ".ssh", ".aws", ".gnupg", ".kube", ".auth", ".docker", ".config", ".terraform"]);
const SECRET_NAME = /^(\.env.*|.*\.env|\.dev\.vars.*|.*\.tfvars(\.json)?|.*\.tfstate.*|\.htpasswd|\.pgpass|auth\.json|.*kubeconfig.*|\.my\.cnf|\.s3cfg|_netrc|service[-_]?account.*\.json|.*\.(pem|key|p12|pfx|jks|keystore|ppk|har)|id_(rsa|dsa|ecdsa|ed25519).*|\.npmrc|\.netrc|\.pypirc|\.git-credentials|keys\.json|storage[-_.]?state.*\.json)$/i;
const BACKUP_SUFFIX = /(\.(bak|old|orig|backup|save|sav|tmp|swp|copy)|~)+$/i;
// Words that mark a data or config file, or its folder, as holding secrets: some anywhere in the
// name, some only as a whole word. Source code is judged by its content instead: tokens.ts is
// usually design tokens.
const SECRET_WORD = /secret|credential|creds|token|passw|api[-_]?key|cookie|(^|[._-])(env|auth|sessions?)([._-]|$)/i;
const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|py|java|kt|rb|go|rs|cs|php|swift|vue|svelte|astro|s?css|html|mdx?|feature|diff|patch)$/i;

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

// The file as the disk names it: on a case-insensitive volume "to\u212Aen.txt" opens token.txt.
function onDisk(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

function looksSecret(label) {
  const parts = label.normalize("NFKC").split("/");
  const name = parts.pop().replace(BACKUP_SUFFIX, "");
  if (parts.some((part) => SECRET_FOLDERS.has(part.toLowerCase()))) return true;
  // auth.json.txt and keys.json.a.b are secret files with more suffixes; login.spec.ts is not "login.spec".
  const names = [name];
  for (let rest = name; !SOURCE_FILE.test(name) && rest.lastIndexOf(".") > 0;) {
    rest = rest.slice(0, rest.lastIndexOf("."));
    names.push(rest);
  }
  if (names.some((candidate) => SECRET_NAME.test(candidate))) return true;
  return !SOURCE_FILE.test(name) && [...parts, name].some((part) => SECRET_WORD.test(part));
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
  if ([resolve(base, target), path, onDisk(path)].some((spelling) => looksSecret(labelOf(spelling, env)))) {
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
  const { path: opened, data } = readConfinedFile(path, roots, { env, label: kind });
  if (opened !== path) throw new Error(`${kind} changed while it was read, nothing sent: ${target}`);
  if (data.length > room) throw tooBig();
  if (data.includes(0)) throw new Error(`${kind} is a binary file (send screenshots as images): ${target}`);
  const text = data.toString("utf8");
  const line = secretLine(text, env);
  if (line) throw new Error(`${kind} holds what looks like a key, token or password on line ${line} and is never sent: ${target}`);
  return { label: labelOf(path, env), path, text, bytes: data.length };
}

// Returns the prompt to send: `prompt` or the content of `promptPath`, then each file under a
// header with its path. Relative paths resolve against base.
// The limit and the secret check hold for everything that is sent: the system prompt and an inline
// prompt too, or a caller could paste what `files` refuses.
export function assemblePrompt({ prompt, promptPath, files, system }, { env = process.env, base } = {}) {
  if (files !== undefined && files !== null && !Array.isArray(files)) throw new Error("files must be an array of paths");
  const options = { env, base: base || projectDirectory(env) };
  let room = MAX_PROMPT_BYTES - Buffer.byteLength(system || "");
  for (const [name, typed] of Object.entries({ system, prompt: promptPath ? "" : prompt })) {
    const line = secretLine(typed || "", env);
    if (line) throw new Error(`${name} holds what looks like a key, token or password on line ${line} and is never sent`);
  }
  let text = prompt;
  if (promptPath) {
    const read = readAttachment(promptPath, "prompt_path", room, options);
    text = read.text;
    room -= read.bytes;
    if (!text.trim()) throw new Error(`prompt_path is empty: ${promptPath}`);
  } else {
    room -= Buffer.byteLength(text);
    if (room < 0) throw new Error(`prompt and system are over ${MAX_PROMPT_BYTES} bytes; put the brief in a file and split the review by file group`);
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
const CITATION = new RegExp(`([\\w@~+$./()\\[\\]-]{0,300}[\\w)\\]]\\.(?:${EXTENSIONS})):(\\d+)(?:-(\\d+))?`, "g");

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
// Hard links are counted: package managers make them, and no content leaves the machine here.
function linesAt(path, base, { env }) {
  try {
    const confined = confinePath(path, [projectDirectory(env), runDirectory(env)], { base, env });
    const info = statSync(confined);
    if (!info.isFile() || info.size > 4 * MAX_PROMPT_BYTES) return null;
    return lineCount(readFileSync(confined, "utf8"));
  } catch {
    return null;
  }
}

// The path:line citations (only that form) of an answer that match no attached file and no file under cwd or the
// project root. A reviewer that cites what does not exist is guessing.
export function unverifiedCitations(answer, { env = process.env, cwd, attached = [] } = {}) {
  const unverified = [];
  for (const [citation, { path, first, last }] of citationsIn(String(answer))) {
    const counts = [];
    // A reviewer of a diff cites a/path and b/path.
    for (const candidate of new Set([path, path.replace(/^[ab]\//, "")])) {
      const short = candidate.replace(/^\.\//, "");
      counts.push(...attached
        .filter((file) => file.label === short || file.label.endsWith(`/${short}`))
        .map((file) => file.lines));
      for (const base of new Set([cwd || projectDirectory(env), projectDirectory(env)])) {
        counts.push(linesAt(candidate, base, { env }));
      }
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
