import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { unverifiedCitations } from "../mcp/attachments.mjs";
import { redactSecrets, secretLine } from "../mcp/providers.mjs";

const serverPath = fileURLToPath(new URL("../mcp/server.mjs", import.meta.url));

// A reviewer CLI that keeps what it was sent and cites one line that exists and two that do not.
const REVIEWER = `#!/usr/bin/env node
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (c) => { input += c; });
process.stdin.on("end", () => {
  fs.writeFileSync(process.argv[1] + ".stdin", input);
  process.stdout.write("Weak assertion at tests/login.spec.ts:2. Also tests/invented.spec.ts:4 and login.spec.ts:99.");
});
`;

async function box(run) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-files-")));
  const project = join(top, "project");
  const runs = join(top, "runs");
  for (const dir of [join(project, "tests"), join(project, "fixtures/.auth"), runs, join(top, "outside")]) mkdirSync(dir, { recursive: true });
  const reviewer = join(top, "reviewer");
  writeFileSync(reviewer, REVIEWER);
  chmodSync(reviewer, 0o755);
  writeFileSync(join(project, "tests/login.spec.ts"), "import { test } from '@playwright/test';\nexpect(1).toBe(1);\n");
  writeFileSync(join(runs, "brief.md"), "Review these files.\n");
  writeFileSync(join(top, "models.json"), JSON.stringify({
    replace_defaults: true,
    profiles: { mock: { family: "openai", backends: [{ id: "mock-cli", transport: "cli", command: reviewer, args: [], promptMode: "stdin" }] } },
  }));
  const policy = (families) => writeFileSync(join(project, "qa-coordinator.project.json"), JSON.stringify({ allowed_families: families }));
  policy(["openai"]);
  const env = {
    PATH: `${dirname(process.execPath)}${delimiter}/usr/bin`,
    HOME: top,
    QA_COORDINATOR_RUN_DIR: runs,
    QA_COORDINATOR_PROJECT_DIR: project,
    QA_COORDINATOR_CONFIG: join(top, "models.json"),
  };
  const child = spawn(process.execPath, [serverPath], { env, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout });
  const ask = (args) => new Promise((done) => {
    lines.once("line", (line) => {
      const result = JSON.parse(line).result;
      const text = result.content[0].text;
      done(result.isError ? { error: text } : JSON.parse(text));
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_model", arguments: { profile: "mock", ...args } } })}\n`);
  });
  const sent = () => {
    try {
      return readFileSync(`${reviewer}.stdin`, "utf8");
    } catch {
      return null;
    }
  };
  try {
    await run({ top, project, runs, ask, sent, policy });
  } finally {
    child.kill();
    rmSync(top, { recursive: true, force: true });
  }
}

test("ask_model appends prompt_path and files under headers and reports invented citations", () => box(async ({ runs, ask, sent }) => {
  const out = await ask({ prompt_path: join(runs, "brief.md"), files: ["tests/login.spec.ts"] });
  assert.equal(out.error, undefined);
  assert.equal(sent(), "Review these files.\n\n\n=== FILE: tests/login.spec.ts ===\nimport { test } from '@playwright/test';\nexpect(1).toBe(1);\n=== END FILE: tests/login.spec.ts ===");
  assert.deepEqual(out.unverified_citations, [
    { citation: "tests/invented.spec.ts:4", reason: "no such file" },
    { citation: "login.spec.ts:99", reason: "no such line: the file has 2 lines" },
  ]);
  const record = JSON.parse(readFileSync(out.log_path, "utf8"));
  assert.deepEqual(record.files, ["tests/login.spec.ts"]);
  assert.match(record.prompt, /=== FILE: tests\/login\.spec\.ts ===/);
}));

test("ask_model refuses secrets, escapes, non-files and oversized prompts before anything is sent", () => box(async ({ top, project, runs, ask, sent }) => {
  writeFileSync(join(project, ".env"), "TOKEN=abc\n");
  writeFileSync(join(project, ".env.local"), "TOKEN=abc\n");
  writeFileSync(join(project, "server.pem"), "x\n");
  writeFileSync(join(project, "fixtures/.auth/user.json"), "{}\n");
  writeFileSync(join(project, "notes.txt"), "-----BEGIN RSA PRIVATE KEY-----\n");
  writeFileSync(join(project, "big.txt"), "x".repeat(401 * 1024));
  writeFileSync(join(top, "outside/data.txt"), "outside\n");
  writeFileSync(join(top, "outside/linked.txt"), "outside\n");
  symlinkSync(join(project, ".env"), join(project, "harmless.txt"));
  symlinkSync(join(top, "outside/data.txt"), join(project, "escape.txt"));
  linkSync(join(top, "outside/linked.txt"), join(project, "hard.txt"));
  assert.equal(spawnSync("/usr/bin/mkfifo", [join(project, "pipe.txt")]).status, 0);

  const refused = [
    [".env", /secret or key file/],
    [".env.local", /secret or key file/],
    ["harmless.txt", /secret or key file/],
    ["server.pem", /secret or key file/],
    ["fixtures/.auth/user.json", /secret or key file/],
    ["notes.txt", /key, token or password on line 1/],
    ["escape.txt", /outside the allowed/],
    ["../outside/data.txt", /outside the allowed/],
    ["hard.txt", /hard link/],
    ["pipe.txt", /not a regular file/],
    ["tests", /not a regular file/],
    ["missing.ts", /does not exist/],
    ["big.txt", /over 409600 bytes/],
  ];
  for (const [file, message] of refused) {
    assert.match((await ask({ prompt: "review", files: [file] })).error, message, file);
    assert.match((await ask({ prompt_path: file })).error, message, `prompt_path ${file}`);
  }
  assert.match((await ask({})).error, /exactly one of prompt and prompt_path/);
  assert.match((await ask({ prompt: "x", prompt_path: join(runs, "brief.md") })).error, /exactly one of/);
  assert.equal(sent(), null);
  assert.ok(!readdirSync(runs).includes("calls"), "a refused call leaves no record and takes no budget");
}));

test("ask_model judges secret-like names by the file type and every file by its content", () => box(async ({ project, ask, sent }) => {
  const write = (name, text) => {
    mkdirSync(dirname(join(project, name)), { recursive: true });
    writeFileSync(join(project, name), text);
  };
  const byName = [
    ".dev.vars", "prod.tfvars", ".htpasswd", "auth.json", "kubeconfig", ".env.bak", "server.pem.old", "api_token.txt", "client-secret.json", "config/env.yaml", "secrets/prod.yaml", "credentials.json.bak",
    "passwords.txt", "apikey.txt", "api-keys.json", "prodSecrets.json", "mysecrets.yaml", "cookies.json", ".pgpass", ".docker/config.json", "terraform.tfstate", ".config/gh/hosts.yml", "auth.json.txt", "keys.json.save", ".npmrc.save", "auth/user.json", "login.har",
    "keys.json.a.b", ".npmrc.x.y", ".my.cnf", ".s3cfg", "_netrc", "service-account.json",
  ];
  for (const name of byName) {
    write(name, "plain\n");
    assert.match((await ask({ prompt: "review", files: [name] })).error, /secret or key file/, name);
  }
  // Assembled here, so that no scanner reads this file as holding keys.
  const made = (...parts) => parts.join("");
  const byContent = [
    `const k = '${made("sk", "-abcdefgh12345678")}';`,
    `Authorization: Bearer ${made("abcdefgh", "12345678")}`,
    `export const t = '${made("ghp", "_abcdefghijklmnopqrstuvwxyz0123456789")}';`,
    made("github", "_pat_11ABCDEFG0abcdefghijklmn_opqrstuvwxyz"),
    made("sk", "_live_abcdefghijklmnop1234"),
    made("AKIA", "IOSFODNN7EXAMPLE"),
    made("AIza", "SyA-abcdefghijklmnopqrstuvwxyz01234"),
    made("xoxb", "-1234567890-abcdefghij"),
    made("eyJhbGciOiJIUzI1NiJ9", ".eyJzdWIiOiIxMjM0NTY3ODkwIn0", ".abcdefghijklmnop"),
    made("npm", "_abcdefghijklmnopqrstuvwxyz0123456789"),
    made("DB_PASSWORD", "=hunter2hunter2"),
    made("postgres://user", ":pass@localhost/db"),
    `Authorization: Basic ${made("dXNlcjpwYXNz", "d29yZDEyMw==")}`,
    made("-----BEGIN PGP PRIVATE", " KEY BLOCK-----"),
    `apiKey: "${made("abcdef", "1234567890")}",`,
    `const apiKey: string = "${made("abcdef", "1234567890")}";`,
    `"password": "${made("Hunt", "er2!")}"`,
    made("password: hunter2", "hunter2"),
    made("aws_secret_access_key=wJalrXUtnFEMI", "K7MDENGbPxRfiCYEXAMPLEKEY"),
    made("DB_PASS=Hunter2!", "hunter2@x"),
    made("redis://:hunter2", "hunter2@cache:6379"),
    made("SG.abcdefghijklmnop", "qrstuv.abcdefghijklmnopqrstuvwxyz0123456789"),
    made("hf", "_abcdefghijklmnopqrstuvwxyz01234567"),
  ];
  for (const [index, text] of byContent.entries()) {
    const name = `src/case-${index}.ts`;
    write(name, `// first line\n${text}\n`);
    assert.match((await ask({ prompt: "review", files: [name] })).error, /looks like a key, token or password on line 2/, text.slice(0, 12));
  }
  assert.equal(sent(), null);

  write("tokens.ts", "export const spacing = { small: 4 };\n");
  write("environment/tokens.css", ":root { --gap: 4px; }\n");
  write("tests/auth/login.spec.ts", [
    "const passwordField = \"input[name=password]\";",
    "await signIn({ password: user.password, token: await getToken() });",
    "const env = { API_KEY: process.env.API_KEY };",
    "await page.goto(\"http://localhost:3000/login\");",
    "",
  ].join("\n"));
  const clean = await ask({ prompt: "review", files: ["tokens.ts", "environment/tokens.css", "tests/auth/login.spec.ts"] });
  assert.equal(clean.error, undefined);
}));

test("a look-alike spelling of a secret file name and an oversized inline prompt are refused", () => box(async ({ project, ask, sent }) => {
  writeFileSync(join(project, "token.txt"), "plain\n");
  // U+212A (Kelvin sign) folds to "k": a case-insensitive volume opens token.txt, another has no such file.
  assert.match((await ask({ prompt: "review", files: ["to\u212Aen.txt"] })).error, /secret or key file|does not exist/);
  assert.match((await ask({ prompt: "x".repeat(401 * 1024) })).error, /prompt and system are over 409600 bytes/);
  assert.match((await ask({ prompt: "x".repeat(300 * 1024), system: "y".repeat(200 * 1024) })).error, /over 409600 bytes/);
  const pasted = ["ghp", "_abcdefghijklmnopqrstuvwxyz0123456789"].join("");
  assert.match((await ask({ prompt: `review\n${pasted}` })).error, /prompt holds what looks like a key, token or password on line 2/);
  assert.match((await ask({ prompt: "review", system: pasted })).error, /system holds what looks like/);
  assert.equal(sent(), null);
}));

test("the secret check reads a 400 KB line in well under a second", () => {
  const env = { HOME: "/nonexistent", KEYBOARD_LAYOUT: "english-us" };
  assert.equal(secretLine("layout english-us, see KEYCLOAK_URL", env), 0);
  for (const unit of ["a.", "a-", "TOKEN", "api-key", "secret-", "eyJaaaaaaaa-", "token", "pass", "token='", "x://a:", "SG.", "Basic ", "password: "]) {
    const line = unit.repeat(Math.ceil((400 * 1024) / unit.length));
    const started = performance.now();
    secretLine(line, env);
    redactSecrets(line, env);
    assert.ok(performance.now() - started < 1000, `${JSON.stringify(unit)} took ${Math.round(performance.now() - started)} ms`);
  }
});

test("allowed_families is checked before any file is read", () => box(async ({ ask, sent, policy }) => {
  policy(["google"]);
  const out = await ask({ prompt: "review", files: ["no-such-file.ts"] });
  assert.match(out.error, /family "openai" is not allowed/);
  assert.equal(sent(), null);
}));

test("the citation check reads diff prefixes and hard-linked files", () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-diff-")));
  try {
    mkdirSync(join(top, "project/src"), { recursive: true });
    writeFileSync(join(top, "project/src/x.ts"), "a\nb\n");
    linkSync(join(top, "project/src/x.ts"), join(top, "project/src/linked.ts"));
    const env = { HOME: top, QA_COORDINATOR_PROJECT_DIR: join(top, "project") };
    assert.deepEqual(unverifiedCitations("a/src/x.ts:1 b/src/x.ts:2 src/linked.ts:2", { env }), []);
    assert.deepEqual(unverifiedCitations("b/src/x.ts:3", { env }).map((c) => c.citation), ["b/src/x.ts:3"]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("the citation check accepts real lines and ignores what is not a file citation", () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "qa-coord-cite-")));
  try {
    mkdirSync(join(top, "project/app/(group)"), { recursive: true });
    writeFileSync(join(top, "project/app/(group)/page.tsx"), "a\nb\nc\n");
    const env = { HOME: top, QA_COORDINATOR_PROJECT_DIR: join(top, "project") };
    const clean = "See (app/(group)/page.tsx:1-3), ./app/(group)/page.tsx:2:14, http://localhost:3000, https://x.test/a.js:9, 12:30 and node:22.";
    assert.deepEqual(unverifiedCitations(clean, { env }), []);
    assert.deepEqual(unverifiedCitations("app/(group)/page.tsx:3-9 and ../../etc/hosts.txt:1", { env }).map((c) => c.citation), ["app/(group)/page.tsx:3-9", "../../etc/hosts.txt:1"]);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
