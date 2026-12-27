import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const plugin = join(dirname(fileURLToPath(import.meta.url)), "..");
const skillsDir = join(plugin, "skills");
const skills = readdirSync(skillsDir).filter((name) => existsSync(join(skillsDir, name, "SKILL.md")));

/** The top-level `key: value` lines of a SKILL.md frontmatter. Nested and block lines are skipped. */
function frontmatter(text) {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(block, "no frontmatter");
  return block[1]
    .split("\n")
    .map((line) => /^([\w-]+):(?:\s+(.*))?$/.exec(line))
    .filter(Boolean)
    .map(([, key, value]) => ({ key, value: value ?? "" }));
}

test("the plugin bundles the seven QA skills and the coordinator", () => {
  assert.deepEqual(skills.sort(), [
    "api-contract-reviewer",
    "api-contract-writer",
    "e2e-writer",
    "pw-failure-triage",
    "pw-project-bootstrap",
    "pw-test-review",
    "qa-coordinator",
    "qa-shift-left",
  ]);
});

for (const name of skills) {
  test(`${name}: the frontmatter is valid YAML for strict parsers`, () => {
    const fields = frontmatter(readFileSync(join(skillsDir, name, "SKILL.md"), "utf8"));
    assert.equal(fields.find((field) => field.key === "name")?.value, name);
    assert.ok(fields.some((field) => field.key === "description"), "no description");
    for (const { key, value } of fields) {
      if (/^["'|>[{]/.test(value)) continue;
      // Claude Code accepts a plain value with ": " in it; YAML does not, and the `skills` CLI skips the skill.
      assert.doesNotMatch(value, /: |:$| #/, `"${key}" needs quotes or a block scalar (|)`);
    }
  });
}

test("every version of the plugin is the same", () => {
  const read = (path) => JSON.parse(readFileSync(join(plugin, path), "utf8"));
  const { version } = read(".claude-plugin/plugin.json");
  const marketplace = read("../../.claude-plugin/marketplace.json");
  assert.equal(marketplace.metadata.version, version);
  assert.equal(marketplace.plugins[0].version, version);
  assert.match(readFileSync(join(plugin, "../../CHANGELOG.md"), "utf8"), new RegExp(`^## ${version.replaceAll(".", "\\.")}$`, "m"));
});
