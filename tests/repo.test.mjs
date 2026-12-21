import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ARTIFACT_FILES } from "../scripts/lib/publish.mjs";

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

function syncJobs() {
  const text = read(".github/workflows/sync-catalog.yml");
  const [header, generate, validate, publish] = text.split(/^  (?:generate|validate|publish):$/m);
  return { text, header, generate, validate, publish };
}

test("only the sync's publish job can write, and only its validate job installs a package", () => {
  const { header, generate, validate, publish } = syncJobs();
  assert.match(header, /^permissions: \{\}$/m);
  assert.doesNotMatch(header, /: write\b/);
  for (const job of [generate, validate]) {
    assert.match(job, /^    permissions:\n      contents: read\n    [a-z]/m);
    assert.doesNotMatch(job, /: write\b/);
  }
  assert.match(publish, /^      contents: write\n      pull-requests: write$/m);
  for (const job of [generate, publish]) {
    assert.doesNotMatch(job, /(^|\s)(npm (ci|install|i|exec)|npx|claude)\s/m);
  }
  assert.doesNotMatch(validate, /upload-artifact|^    outputs:/m);
  assert.match(publish, /^    needs: \[generate, validate\]$/m);
  assert.doesNotMatch(read(".github/workflows/validate.yml"), /: write\b/);
});

test("the publish job takes the generate job's artifact and digests", () => {
  const { text, generate, validate, publish } = syncJobs();
  assert.doesNotMatch(text, /overwrite:/);
  for (const job of [validate, publish]) {
    assert.match(job, /artifact-ids: \$\{\{ needs\.generate\.outputs\.artifact_id \}\}/);
  }
  for (const { key } of ARTIFACT_FILES.values()) {
    assert.equal(generate.includes(`${key}_sha256: \${{ steps.digest.outputs.${key}_sha256 }}`), true, key);
    const env = `${key.toUpperCase()}_SHA256: \${{ needs.generate.outputs.${key}_sha256 }}`;
    assert.equal(publish.includes(env), true, key);
  }
  // Expressions reach scripts through the environment, never as script text.
  const scripts = [...text.matchAll(/^( +)(?:- )?run: (.*)\n((?:\1 .*\n|\n)*)/gm)];
  assert.equal(scripts.length > 0, true);
  for (const [, , first, rest] of scripts) assert.doesNotMatch(first + rest, /\$\{\{/);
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
