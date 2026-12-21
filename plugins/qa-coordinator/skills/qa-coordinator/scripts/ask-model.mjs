#!/usr/bin/env node
// Standalone CLI wrapper around mcp/providers.mjs (supports any configured profile).
// Usage:
//   node ask-model.mjs <profile> <prompt.md> <out.md> [image.png|jpg|webp ...]
//   node ask-model.mjs --check            show which profiles/backends are ready (never prints keys)
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { askProfile, loadConfig, status } from "../../../mcp/providers.mjs";

export { askProfile as ask, loadConfig, status };

const fail = (msg, code = 1) => { console.error(`ask-model: ${msg}`); process.exit(code); };

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
  const [profile, promptPath, outPath, ...images] = process.argv.slice(2);
  if (profile === "--check") {
    console.log(JSON.stringify(await status(), null, 2));
    process.exit(0);
  }
  if (!profile || !promptPath || !outPath) {
    fail("usage: ask-model.mjs <profile> <prompt.md> <out.md> [images...] | --check", 2);
  }
  try {
    const started = Date.now();
    const r = await askProfile(profile, readFileSync(promptPath, "utf8"), { images });
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(outPath, r.text.endsWith("\n") ? r.text : r.text + "\n");
    console.log(`ok ${outPath} | ${r.profile} (${r.backend}/${r.transport}) ${r.model} | in ${r.usage.input ?? "?"} out ${r.usage.output ?? "?"} | ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } catch (e) {
    fail(e.message);
  }
}
