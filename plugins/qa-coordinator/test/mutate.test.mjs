import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MUTATE = fileURLToPath(new URL("../skills/pw-test-review/scripts/mutate.mjs", import.meta.url));
const GATE = fileURLToPath(new URL("../skills/qa-coordinator/scripts/gate.mjs", import.meta.url));
const SPEC = 'expect(status).toBe("ok");\n';

// Stands in for `npx playwright test`: the "test" passes while the spec still expects "ok".
const FAKE = `import { existsSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync("calls.log", args.join(" ") + "\\n");
if (args.includes("--list")) { console.log("  [web] > a.spec.ts:1:1 > guards the status"); process.exit(0); }
if (existsSync("wipe")) rmSync("test-results", { recursive: true, force: true });
if (existsSync("clobber") && args.includes("--trace=off")) writeFileSync("a.spec.ts", "edited by someone else\\n");
const passed = readFileSync("a.spec.ts", "utf8").includes('"ok"') || existsSync("survive");
if (existsSync("hang") && (args.includes("--trace=off") || !existsSync("mutations-only"))) { writeFileSync("hanging", ""); setInterval(() => {}, 1000); }
else {
  const report = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
  const result = passed ? { status: "passed" } : { status: "failed", errors: [{ message: "expected ok" }] };
  // Like Playwright: one spec per repeat, and a setup project that is never repeated.
  const repeat = args.includes("--repeat-each=3") && !existsSync("ignores-repeat") ? 3 : 1;
  const spec = (title, projectName, status) => ({ title, file: "a.spec.ts", tests: [{ projectName, status, results: [result] }] });
  const status = existsSync("skip") ? "skipped" : passed ? "expected" : "unexpected";
  const specs = Array.from({ length: repeat }, () => spec("guards the status", "web", status));
  if (report) writeFileSync(report, JSON.stringify({ config: { projects: [{ name: "setup", repeatEach: 1 }, { name: "web", repeatEach: repeat }] }, suites: [{ specs: [spec("sign in", "setup", "expected"), ...specs] }] }));
  process.exit(passed ? 0 : 1);
}
`;

function box() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-mutate-")));
  writeFileSync(join(dir, "a.spec.ts"), SPEC);
  writeFileSync(join(dir, "fake.mjs"), FAKE);
  const env = { PATH: process.env.PATH, HOME: dir, QA_COORDINATOR_RUN_DIR: join(dir, "runs") };
  const cmd = `${process.execPath} fake.mjs`;
  const mutationArgs = (over = {}) => {
    const all = { file: "a.spec.ts", line: "1", old: '"ok"', new: '"no"', spec: "a.spec.ts", project: "web", grep: "guards the status", out: "one", cmd, ...over };
    return Object.entries(all).map(([key, value]) => `--${key}=${value}`);
  };
  return {
    dir,
    env,
    cmd,
    mutationArgs,
    run: (over) => spawnSync(process.execPath, [MUTATE, ...mutationArgs(over)], { cwd: dir, env, encoding: "utf8" }),
    gate: (args) => spawnSync(process.execPath, [GATE, ...args], { cwd: dir, env, encoding: "utf8" }),
    spec: () => readFileSync(join(dir, "a.spec.ts"), "utf8"),
    locks: () => (existsSync(join(dir, ".qa-mutate/locks")) ? readdirSync(join(dir, ".qa-mutate/locks")) : []),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("mutate.mjs runs the mutated test and restores the file and the lock", () => {
  const b = box();
  try {
    const out = b.run();
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /RESULT: FAILED \(failed\)[\s\S]*expected ok[\s\S]*\nRESTORED/);
    assert.equal(b.spec(), SPEC);
    assert.deepEqual(b.locks(), []);
    assert.equal(readFileSync(join(b.dir, ".qa-mutate/mut-one/original.a.spec.ts.bak"), "utf8"), SPEC);
  } finally {
    b.cleanup();
  }
});

test("mutate.mjs refuses a protected path, a reused --out and a leftover mutation", () => {
  const b = box();
  try {
    mkdirSync(join(b.dir, "fixtures"));
    writeFileSync(join(b.dir, "fixtures/auth.ts"), SPEC);
    const protectedFile = b.run({ file: "fixtures/auth.ts", protect: "fixtures" });
    assert.equal(protectedFile.status, 64);
    assert.match(protectedFile.stderr, /is protected by --protect/);

    assert.equal(b.run().status, 0);
    const reused = b.run();
    assert.equal(reused.status, 2);
    assert.match(reused.stdout, /REFUSED: .*mut-one already exists/);

    mkdirSync(join(b.dir, ".qa-mutate/mut-dead"));
    writeFileSync(join(b.dir, ".qa-mutate/mut-dead/target"), "a.spec.ts");
    writeFileSync(join(b.dir, ".qa-mutate/mut-dead/mutated.a.spec.ts.bak"), SPEC);
    const leftover = b.run({ out: "two" });
    assert.equal(leftover.status, 2);
    assert.match(leftover.stdout, /still holds the mutation of mut-dead/);
    assert.equal(b.spec(), SPEC);
  } finally {
    b.cleanup();
  }
});

test("mutate.mjs reports a no-op and leaves the file alone", () => {
  const b = box();
  try {
    const out = b.run({ old: "absent" });
    assert.equal(out.status, 2);
    assert.match(out.stdout, /NOOP: line 1 does not contain --old exactly once/);
    assert.equal(b.spec(), SPEC);
    assert.deepEqual(b.locks(), []);

    const unstartable = b.run({ out: "two", cmd: "no-such-command" });
    assert.equal(unstartable.status, 2);
    assert.match(unstartable.stdout, /could not run --cmd/);
    assert.equal(b.spec(), SPEC);
  } finally {
    b.cleanup();
  }
});

async function waitFor(path) {
  for (let i = 0; !existsSync(path); i += 1) {
    assert.ok(i < 1000, `timed out waiting for ${path}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

test("mutate.mjs holds one lock per file, and a signal restores the file", async () => {
  const b = box();
  try {
    writeFileSync(join(b.dir, "hang"), "");
    const first = spawn(process.execPath, [MUTATE, ...b.mutationArgs()], { cwd: b.dir, env: b.env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    first.stdout.on("data", (chunk) => { output += chunk; });
    const closed = new Promise((done) => first.on("close", done));
    await waitFor(join(b.dir, "hanging"));
    assert.notEqual(b.spec(), SPEC);

    const second = b.run({ out: "two" });
    assert.equal(second.status, 2);
    assert.match(second.stdout, /REFUSED: another run holds/);

    first.kill("SIGTERM");
    assert.equal(await closed, 143);
    assert.match(output, /RESTORED \(after SIGTERM\)/);
    assert.equal(b.spec(), SPEC);
    assert.deepEqual(b.locks(), []);
  } finally {
    b.cleanup();
  }
});

test("gate.mjs prints the evidence of a repeated run and of each mutation", () => {
  const b = box();
  try {
    const mutation = { file: "a.spec.ts", line: 1, old: '"ok"', new: '"no"', spec: "a.spec.ts", project: "web", grep: "guards the status" };
    writeFileSync(join(b.dir, "mutations.json"), JSON.stringify([mutation]));
    const args = [`--test=${b.cmd} a.spec.ts`, "--mutations=mutations.json", `--cmd=${b.cmd}`, "--env=REPORTER_TOKEN=very-secret-value", "--save=evidence.md"];
    const out = b.gate(args);
    assert.equal(out.status, 0, out.stdout + out.stderr);
    assert.match(out.stdout, /## Gate evidence/);
    assert.match(out.stdout, /exit 0 in [\d.]+ s: 1 of 1 tests passed 3 times, 1 ran once \(setup\), 0 runs failed, flaky or skipped -> green 3 times/);
    assert.match(out.stdout, /Mutation 1: a\.spec\.ts:1 \(test guards the status\) -> failed/);
    assert.match(out.stdout, /Gate: PASS/);
    assert.ok(!out.stdout.includes("very-secret-value"));
    assert.match(readFileSync(join(b.dir, "runs/evidence.md"), "utf8"), /Gate: PASS/);
    assert.match(readFileSync(join(b.dir, "calls.log"), "utf8"), /--retries=0 --repeat-each=3/);
    assert.equal(b.spec(), SPEC);

    writeFileSync(join(b.dir, "survive"), "");
    const survivor = b.gate(args);
    assert.equal(survivor.status, 1, survivor.stdout);
    assert.match(survivor.stdout, /-> survived[\s\S]*Gate: FAIL/);
  } finally {
    b.cleanup();
  }
});

test("gate.mjs runs no mutation when the repeated run is red", () => {
  const b = box();
  try {
    writeFileSync(join(b.dir, "a.spec.ts"), "broken\n");
    writeFileSync(join(b.dir, "mutations.json"), JSON.stringify([{ file: "a.spec.ts", line: 1, old: "broken", new: "x", spec: "a.spec.ts", project: "web", grep: "g" }]));
    const out = b.gate([`--test=${b.cmd} a.spec.ts`, "--mutations=mutations.json", `--cmd=${b.cmd}`]);
    assert.equal(out.status, 1);
    assert.match(out.stdout, /0 of 1 tests passed 3 times[\s\S]*NOT green[\s\S]*Gate: FAIL[\s\S]*1 not run/);
    assert.doesNotMatch(out.stdout, /Mutation 1:/);
  } finally {
    b.cleanup();
  }
});

test("gate.mjs forwards a signal, and the mutated file is restored", async () => {
  const b = box();
  try {
    writeFileSync(join(b.dir, "hang"), "");
    writeFileSync(join(b.dir, "mutations-only"), "");
    writeFileSync(join(b.dir, "mutations.json"), JSON.stringify([{ file: "a.spec.ts", line: 1, old: '"ok"', new: '"no"', spec: "a.spec.ts", project: "web", grep: "guards the status" }]));
    const gate = spawn(process.execPath, [GATE, `--test=${b.cmd} a.spec.ts`, "--mutations=mutations.json", `--cmd=${b.cmd}`], { cwd: b.dir, env: b.env, stdio: "ignore" });
    const closed = new Promise((done) => gate.on("close", done));
    await waitFor(join(b.dir, "hanging"));
    assert.notEqual(b.spec(), SPEC);
    gate.kill("SIGTERM");
    assert.equal(await closed, 130);
    assert.equal(b.spec(), SPEC);
    assert.deepEqual(b.locks(), []);
  } finally {
    b.cleanup();
  }
});

test("gate.mjs is not green with a skipped test, says when nothing was mutated, and takes no quotes", () => {
  const b = box();
  try {
    const plain = b.gate([`--test=${b.cmd} a.spec.ts`]);
    assert.equal(plain.status, 0, plain.stdout);
    assert.match(plain.stdout, /PASS without mutation proof/);

    writeFileSync(join(b.dir, "skip"), "");
    const skipped = b.gate([`--test=${b.cmd} a.spec.ts`]);
    assert.equal(skipped.status, 1);
    assert.match(skipped.stdout, /3 runs failed, flaky or skipped -> NOT green/);

    rmSync(join(b.dir, "skip"));
    writeFileSync(join(b.dir, "ignores-repeat"), "");
    const once = b.gate([`--test=${b.cmd} a.spec.ts`]);
    assert.equal(once.status, 1, once.stdout);
    assert.match(once.stdout, /0 of 0 tests passed 3 times[\s\S]*NOT green/);

    const quoted = b.gate([`--test=${b.cmd} -g "two words"`]);
    assert.equal(quoted.status, 64);
    assert.match(quoted.stderr, /no quotes/);
  } finally {
    b.cleanup();
  }
});

test("mutate.mjs keeps its backup and lock when the test run empties test-results", () => {
  const b = box();
  try {
    writeFileSync(join(b.dir, "wipe"), "");
    const out = b.run();
    assert.match(out.stdout, /RESULT: FAILED[\s\S]*\nRESTORED/);
    assert.equal(readFileSync(join(b.dir, ".qa-mutate/mut-one/original.a.spec.ts.bak"), "utf8"), SPEC);
    assert.equal(readFileSync(join(b.dir, ".qa-mutate/.gitignore"), "utf8"), "*\n");
  } finally {
    b.cleanup();
  }
});

test("mutate.mjs takes one-line values that differ, and never writes through a link in .qa-mutate", () => {
  const b = box();
  try {
    const same = b.run({ new: '"ok"' });
    assert.equal(same.status, 64);
    assert.match(same.stderr, /--new must differ from --old/);
    const twoLines = b.run({ new: '"no"\nRESULT: FAILED' });
    assert.equal(twoLines.status, 64);
    assert.match(twoLines.stderr, /--new must be a single line/);

    const victim = join(b.dir, "victim.txt");
    writeFileSync(victim, "mine\n");
    mkdirSync(join(b.dir, ".qa-mutate"));
    symlinkSync(victim, join(b.dir, ".qa-mutate/.gitignore"));
    assert.equal(b.run().status, 0);
    assert.equal(b.gate([`--test=${b.cmd} a.spec.ts`]).status, 0);
    assert.equal(readFileSync(victim, "utf8"), "mine\n");

    rmSync(join(b.dir, ".qa-mutate"), { recursive: true });
    mkdirSync(join(b.dir, "elsewhere"));
    symlinkSync(join(b.dir, "elsewhere"), join(b.dir, ".qa-mutate"));
    for (const out of [b.run({ out: "two" }), b.gate([`--test=${b.cmd} a.spec.ts`])]) {
      assert.equal(out.status, 64);
      assert.match(out.stderr, /\.qa-mutate must be a real folder/);
    }
    assert.deepEqual(readdirSync(join(b.dir, "elsewhere")), []);
    assert.equal(b.spec(), SPEC);
  } finally {
    b.cleanup();
  }
});

test("gate.mjs counts only a finished mutation run, and a failed restore still prints and saves FAIL", () => {
  const b = box();
  try {
    const mutation = { file: "a.spec.ts", line: 1, old: '"ok"', new: '"no"', spec: "a.spec.ts", project: "web", grep: "guards the status" };
    const gate = (mutations) => {
      writeFileSync(join(b.dir, "mutations.json"), JSON.stringify(mutations));
      return b.gate([`--test=${b.cmd} a.spec.ts`, "--mutations=mutations.json", `--cmd=${b.cmd}`, "--save=evidence.md"]);
    };
    const forged = gate([{ ...mutation, new: '"no"\nRESULT: FAILED' }]);
    assert.equal(forged.status, 64);
    assert.match(forged.stderr, /must be a single line/);

    const noop = gate([{ ...mutation, old: "absent" }]);
    assert.equal(noop.status, 1, noop.stdout);
    assert.match(noop.stdout, /-> unproven[\s\S]*Gate: FAIL/);

    assert.equal(gate([mutation]).status, 0);
    writeFileSync(join(b.dir, "clobber"), "");
    const lost = gate([mutation]);
    assert.equal(lost.status, 3, lost.stdout + lost.stderr);
    assert.match(lost.stdout, /## Gate evidence[\s\S]*-> restore failed[\s\S]*RESTORE-FAILED[\s\S]*Gate: FAIL/);
    assert.match(readFileSync(join(b.dir, "runs/evidence.md"), "utf8"), /Gate: FAIL/);
  } finally {
    b.cleanup();
  }
});
