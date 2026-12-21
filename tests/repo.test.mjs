import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function read(relative) {
  return readFileSync(resolve(root, relative), "utf8");
}

test("the repository carries its community and automation files", () => {
  const required = [
    "README.md",
    "LICENSE",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "SUPPORT.md",
    "CODE_OF_CONDUCT.md",
    "AGENTS.md",
    ".gitattributes",
    ".gitignore",
    ".claude-plugin/marketplace.json",
    ".github/PULL_REQUEST_TEMPLATE.md",
    ".github/ISSUE_TEMPLATE/catalog.yml",
    ".github/ISSUE_TEMPLATE/feature_request.yml",
    ".github/ISSUE_TEMPLATE/config.yml",
    ".github/workflows/sync-catalog.yml",
    ".github/workflows/validate.yml",
    "package.json",
  ];
  for (const file of required) {
    assert.equal(existsSync(resolve(root, file)), true, `${file} is missing`);
  }
  assert.equal(existsSync(resolve(root, "CLAUDE.md")), false);
});

test(".gitignore keeps local Claude Code and tool state out of the repository", () => {
  const lines = read(".gitignore").split(/\r?\n/).map((line) => line.trim());
  for (const entry of [".claude/", "CLAUDE.md", "CLAUDE.local.md", ".serena/"]) {
    assert.equal(lines.includes(entry), true, `${entry} is not ignored`);
  }
});

test("the marketplace manifest identifies the catalog", () => {
  const manifest = JSON.parse(read(".claude-plugin/marketplace.json"));
  assert.equal(manifest.name, "chet-plugins");
  assert.equal(Array.isArray(manifest.plugins), true);
});

test("relative Markdown links resolve", () => {
  const files = [
    "README.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "SUPPORT.md",
    "CODE_OF_CONDUCT.md",
    "AGENTS.md",
    ".github/PULL_REQUEST_TEMPLATE.md",
  ];
  const link = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const file of files) {
    const text = read(file);
    for (const match of text.matchAll(link)) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const path = target.split("#")[0].split("?")[0];
      if (!path) continue;
      const resolved = resolve(root, dirname(file), path);
      assert.equal(existsSync(resolved), true, `${file} links to missing ${target}`);
    }
  }
});

test("issue forms declare a name, description, and body", () => {
  const dir = resolve(root, ".github/ISSUE_TEMPLATE");
  const forms = readdirSync(dir).filter((file) => file.endsWith(".yml") && file !== "config.yml");
  assert.equal(forms.length > 0, true);
  for (const file of forms) {
    const text = readFileSync(resolve(dir, file), "utf8");
    assert.match(text, /^name:\s*\S+/m, `${file} has no name`);
    assert.match(text, /^description:\s*\S+/m, `${file} has no description`);
    assert.match(text, /^body:\s*$/m, `${file} has no body`);
    assert.match(text, /- type:\s*(input|textarea|markdown|checkboxes|dropdown)/, `${file} has no fields`);
  }
});

test("workflow actions are pinned to full commit SHAs", () => {
  for (const file of [".github/workflows/sync-catalog.yml", ".github/workflows/validate.yml"]) {
    const text = read(file);
    for (const match of text.matchAll(/^\s*uses:\s*(\S+)/gm)) {
      assert.match(match[1], /@[0-9a-f]{40}$/, `${file} uses an unpinned action: ${match[1]}`);
    }
  }
});

test("only the sync's publish job can write, and it installs no package", () => {
  const sync = read(".github/workflows/sync-catalog.yml");
  assert.match(sync, /^permissions: \{\}$/m);
  const [before, publish] = sync.split(/^  publish:$/m);
  const [header, generate] = before.split(/^  generate:$/m);
  assert.doesNotMatch(header, /: write\b/);
  assert.match(generate, /^      contents: read$/m);
  assert.doesNotMatch(generate, /: write\b/);
  assert.match(publish, /^      contents: write\n      pull-requests: write$/m);
  assert.doesNotMatch(publish, /(^|\s)(npm|npx|claude)\s/m);
  assert.doesNotMatch(read(".github/workflows/validate.yml"), /: write\b/);
});

test("workflows install Claude Code only from the committed lockfile", () => {
  for (const file of [".github/workflows/sync-catalog.yml", ".github/workflows/validate.yml"]) {
    const text = read(file);
    assert.doesNotMatch(text, /\bnpx\b|\bnpm (install|i|exec)\b/, `${file} installs an unlocked package`);
    assert.match(text, /npm ci --prefix \.github\/ci /, `${file} does not use the lockfile`);
  }
  const pinned = JSON.parse(read(".github/ci/package.json")).dependencies["@anthropic-ai/claude-code"];
  assert.match(pinned, /^\d+\.\d+\.\d+$/);
  const locked = JSON.parse(read(".github/ci/package-lock.json")).packages;
  assert.equal(locked["node_modules/@anthropic-ai/claude-code"].version, pinned);
  assert.equal(read("README.md").includes(`Catalog CI pins Claude Code ${pinned}.`), true);
});
