#!/usr/bin/env node
// Runs the gate for new tests and prints the "Gate evidence" block of a review brief.
//
//   node gate.mjs --test '<playwright command for the new tests>' [--mutations <file.json>]
//     [--cmd 'npx playwright test'] [--env NAME=VALUE]... [--protect <path prefix>]... [--save <file>]
//
// Run from the folder that holds playwright.config.ts. --test runs once with --repeat-each=3 and
// --retries=0; only when that is green does each mutation run, through mutate.mjs. --mutations is a
// JSON array of {file, line, old, new, spec, project, grep}; --cmd, --env and --protect are passed to
// mutate.mjs, and --env also applies to --test. --save writes the block to a file inside the run
// directory, to attach to ask_model with `files`.
// --test and --cmd are split on whitespace and run without a shell, so --test takes no quotes.
// Green means exit 0, no test flaky or skipped, and the JSON report shows every test of a repeated
// project passing 3 times. Dependency (setup) projects run once: Playwright does not repeat them.
// Exit codes: 0 green and every mutation failed the test, 1 otherwise, 3 restore failed, 64 usage.
import { spawn } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { redactSecrets, resolveRunOutputPath, writeRunOutput } from "../../../mcp/providers.mjs";

const MUTATE = fileURLToPath(new URL("../../pw-test-review/scripts/mutate.mjs", import.meta.url));
const MUTATION_KEYS = ["file", "line", "old", "new", "spec", "project", "grep"];
const MAX_OUTPUT_CHARS = 2 * 1024 * 1024;

function usage(message) {
  console.error(`gate: ${message}`);
  process.exit(64);
}

let options;
let mutations = [];
let savePath = null;
try {
  options = parseArgs({
    options: {
      test: { type: "string" },
      mutations: { type: "string" },
      cmd: { type: "string" },
      env: { type: "string", multiple: true, default: [] },
      protect: { type: "string", multiple: true, default: [] },
      save: { type: "string" },
    },
  }).values;
  if (options.mutations) mutations = JSON.parse(readFileSync(options.mutations, "utf8"));
  if (options.save) savePath = resolveRunOutputPath(options.save);
} catch (err) {
  usage(err.message);
}
if (!options.test?.trim()) usage("missing --test");
if (/["']/.test(options.test)) usage("--test is split on whitespace without a shell, so it takes no quotes; name the spec file, or a tag or project without spaces");
if (!Array.isArray(mutations) || mutations.some((m) => MUTATION_KEYS.some((key) => m?.[key] === undefined))) {
  usage(`--mutations must be a JSON array of objects with ${MUTATION_KEYS.join(", ")}`);
}
// mutate.mjs answers in lines, and a value with a line break could write one of them.
if (mutations.some((m) => MUTATION_KEYS.some((key) => /[\r\n\u2028\u2029]/.test(String(m[key]))))) {
  usage("every value in --mutations must be a single line");
}
const extraEnv = {};
for (const pair of options.env) {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(pair);
  if (!match) usage("--env must be NAME=VALUE");
  extraEnv[match[1]] = match[2];
}

let child = null;
let interrupted = null;
// Forwarded, not handled here: mutate.mjs restores the file before it exits.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    interrupted = signal;
    child?.kill(signal);
  });
}

function run(command, args, env = process.env) {
  return new Promise((done) => {
    let output = "";
    const append = (chunk) => {
      output = (output + chunk).slice(-MAX_OUTPUT_CHARS);
    };
    child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", append);
    }
    child.on("error", (err) => append(`${err.message}\n`));
    child.on("close", (status) => {
      child = null;
      done({ status, output: output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "") });
    });
  });
}

const stopIfInterrupted = () => {
  if (interrupted) process.exit(130);
};

// The only pointer to the backup of a file that may still be mutated.
const restoreLines = (output) => output.split("\n").filter((line) => line.startsWith("RESTORE-FAILED"));

const runId = `gate-${Date.now().toString(36)}`;
const [command, ...testArgs] = options.test.trim().split(/\s+/);
// npm keeps flags for itself unless they follow "--".
if (command === "npm" && !testArgs.includes("--")) testArgs.push("--");
const flags = ["--retries=0", "--repeat-each=3", "--reporter=list,json", `--output=test-results/${runId}`];
// Outside test-results, which Playwright empties. The folder ignores itself in git.
const reportDir = join(".qa-mutate", runId);
// A repository can ship .qa-mutate as a link, to make this script write elsewhere.
const workDir = lstatSync(".qa-mutate", { throwIfNoEntry: false });
if (!workDir) mkdirSync(".qa-mutate");
else if (!workDir.isDirectory()) usage(".qa-mutate must be a real folder, not a link or a file; remove it");
mkdirSync(reportDir);
try {
  // wx never follows a link, dangling or not.
  writeFileSync(join(".qa-mutate", ".gitignore"), "*\n", { flag: "wx" });
} catch (err) {
  if (err.code !== "EEXIST") throw err;
}
const reportFile = resolve(reportDir, "repeat.json");

const started = Date.now();
const repeated = await run(command, [...testArgs, ...flags], { ...process.env, ...extraEnv, PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile });
stopIfInterrupted();

// What the report proves: each test of a repeated project ran and passed 3 times.
function repeatProof() {
  let report;
  try {
    report = JSON.parse(readFileSync(reportFile, "utf8"));
  } catch {
    return { proven: false, summary: "no JSON report, so the 3 runs are not proven" };
  }
  const repeated = new Set((report.config?.projects || []).filter((p) => p.repeatEach === 3).map((p) => p.name));
  const specs = (suite) => [...(suite.specs || []), ...(suite.suites || []).flatMap(specs)];
  const runs = new Map();
  const counts = { once: 0, notPassed: 0 };
  for (const spec of (report.suites || []).flatMap(specs)) {
    for (const test of spec.tests || []) {
      const passed = test.status === "expected" && test.results?.at(-1)?.status !== "skipped";
      if (!passed) counts.notPassed += 1;
      if (!repeated.has(test.projectName)) {
        counts.once += 1;
        continue;
      }
      const key = JSON.stringify([test.projectName, spec.file, spec.line, spec.column, spec.title]);
      runs.set(key, (runs.get(key) || 0) + (passed ? 1 : 0));
    }
  }
  const thrice = [...runs.values()].filter((count) => count >= 3).length;
  const proven = runs.size > 0 && thrice === runs.size && counts.notPassed === 0 && !report.errors?.length;
  return {
    proven,
    summary: `${thrice} of ${runs.size} tests passed 3 times, ${counts.once} ran once (setup), ${counts.notPassed} runs failed, flaky or skipped`,
  };
}
const proof = repeatProof();
const green = repeated.status === 0 && proof.proven;

const lines = [
  "## Gate evidence",
  "",
  `$ ${options.test.trim()} ${flags.slice(0, 2).join(" ")}`,
  `exit ${repeated.status} in ${((Date.now() - started) / 1000).toFixed(1)} s: ${proof.summary} -> ${green ? "green 3 times" : "NOT green"}`,
];
if (!green) lines.push(...repeated.output.trim().split("\n").slice(-30).map((line) => `  ${line}`));

const tally = { failed: 0, survived: 0, unproven: 0 };
let restoreFailed = false;
let ran = 0;
for (const [index, mutation] of green ? mutations.entries() : []) {
  const args = [
    ...MUTATION_KEYS.map((key) => `--${key}=${mutation[key]}`),
    `--out=${runId}-${index + 1}`,
    ...(options.cmd ? [`--cmd=${options.cmd}`] : []),
    ...options.env.map((pair) => `--env=${pair}`),
    ...options.protect.map((prefix) => `--protect=${prefix}`),
  ];
  const { status, output } = await run(process.execPath, [MUTATE, ...args]);
  if (status === 3) {
    // The block is still printed and saved, so that no earlier PASS stays as the evidence.
    restoreFailed = true;
    lines.push("", `Mutation ${index + 1}: ${mutation.file}:${mutation.line} (test ${mutation.grep}) -> restore failed`);
    lines.push(...restoreLines(output), "  RESTORE-FAILED: restore the file by hand before anything else runs");
    break;
  }
  stopIfInterrupted();
  ran += 1;
  const restored = /^RESTORED/m.test(output);
  // Only a run that ended with a result counts: a refused or no-op run (exit 2) proves nothing.
  const result = status === 0 ? /^RESULT: (\w+)/m.exec(output)?.[1] : undefined;
  const verdict = restored && result === "FAILED" ? "failed" : restored && result === "PASSED" ? "survived" : "unproven";
  tally[verdict] += 1;
  lines.push("", `Mutation ${index + 1}: ${mutation.file}:${mutation.line} (test ${mutation.grep}) -> ${verdict}`);
  lines.push(...output.trim().split("\n").filter((line) => !/^(BACKUP|MUTATED|LOG) |^RESTORE-FAILED/.test(line)).slice(0, 16).map((line) => `  ${line}`));
  // The file may still hold a mutation: nothing else may run on this tree.
  if (/^BACKUP /m.test(output) && !restored) {
    restoreFailed = true;
    lines.push(...restoreLines(output), "  RESTORE-FAILED: restore the file by hand before anything else runs");
    break;
  }
}

const passed = green && !restoreFailed && tally.failed === mutations.length;
lines.push(
  "",
  `Gate: ${passed ? (mutations.length ? "PASS" : "PASS without mutation proof (no mutations given)") : "FAIL"}. Repeat run ${green ? "green" : "not green"}. Mutations: ${tally.failed} failed the test (check that each error is the mutated assertion), ${tally.survived} survived, ${tally.unproven} unproven, ${mutations.length - ran} not run.`,
);

let block = redactSecrets(lines.join("\n"));
for (const value of Object.values(extraEnv)) {
  if (value.length >= 4) block = block.split(value).join("[redacted]");
}
console.log(block);
if (savePath) console.log(`SAVED ${writeRunOutput(savePath, block)}`);
process.exitCode = restoreFailed ? 3 : passed ? 0 : 1;
