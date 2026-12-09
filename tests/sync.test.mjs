import test from "node:test";
import assert from "node:assert/strict";
import { planSync } from "../scripts/lib/catalog.mjs";

function entry(name, repo) {
  return {
    name,
    displayName: name,
    description: `${name} description`,
    source: { source: "github", repo: `developingchet/${repo}` },
    author: { name: "developingchet" },
    homepage: `https://github.com/developingchet/${repo}`,
    repository: `https://github.com/developingchet/${repo}`,
    license: "MIT",
    tags: ["test"],
  };
}

function catalog(plugins, extra = {}) {
  return {
    name: "chet-plugins",
    description: "Claude Code plugins.",
    owner: { name: "developingchet", url: "https://github.com/developingchet" },
    plugins,
    ...extra,
  };
}

function repo(name, overrides = {}) {
  return {
    name,
    owner: { login: "developingchet" },
    private: false,
    fork: false,
    archived: false,
    disabled: false,
    default_branch: "main",
    ...overrides,
  };
}

function manifest(name, overrides = {}) {
  return {
    name,
    displayName: name,
    description: `${name} description`,
    license: "MIT",
    keywords: ["test"],
    ...overrides,
  };
}

function found(name, overrides = {}) {
  return { found: true, manifest: manifest(name, overrides) };
}

function manifestMap(pairs) {
  return new Map(pairs);
}

test("no changes produces an empty diff", () => {
  const plan = planSync({
    existingCatalog: catalog([entry("agy", "claude-agy")]),
    repos: [repo("claude-agy")],
    manifests: manifestMap([["claude-agy", found("agy")]]),
  });
  assert.deepEqual(plan.changes, { added: [], removed: [], updated: [] });
  assert.equal(plan.entries.length, 1);
});

test("repository names match case-insensitively", () => {
  const plan = planSync({
    existingCatalog: catalog([entry("agy", "Claude-Agy")]),
    repos: [repo("claude-agy")],
    manifests: manifestMap([["claude-agy", found("agy")]]),
  });
  assert.deepEqual(plan.changes.added, []);
  assert.deepEqual(plan.changes.removed, []);
});

test("a new plugin is added", () => {
  const plan = planSync({
    existingCatalog: catalog([]),
    repos: [repo("claude-agy")],
    manifests: manifestMap([["claude-agy", found("agy")]]),
  });
  assert.deepEqual(plan.changes.added, ["agy"]);
  assert.equal(plan.entries.length, 1);
});

test("a removed plugin is reported", () => {
  const plan = planSync({
    existingCatalog: catalog([entry("agy", "claude-agy"), entry("vuln-hunt", "vuln-hunt")]),
    repos: [repo("claude-agy")],
    manifests: manifestMap([["claude-agy", found("agy")]]),
  });
  assert.deepEqual(plan.changes.removed, ["vuln-hunt"]);
});

test("a mass removal is refused without the override", () => {
  const existingCatalog = catalog([entry("agy", "claude-agy"), entry("vuln-hunt", "vuln-hunt")]);
  assert.throws(
    () =>
      planSync({
        existingCatalog,
        repos: [],
        manifests: manifestMap([]),
      }),
    /Refusing to remove/,
  );
  const plan = planSync({
    existingCatalog,
    repos: [],
    manifests: manifestMap([]),
    allowMassRemoval: true,
  });
  assert.deepEqual(plan.changes.removed, ["agy", "vuln-hunt"]);
});

test("an invalid manifest in a cataloged repository aborts", () => {
  assert.throws(
    () =>
      planSync({
        existingCatalog: catalog([entry("agy", "claude-agy")]),
        repos: [repo("claude-agy")],
        manifests: manifestMap([["claude-agy", { found: true, error: "invalid JSON" }]]),
      }),
    /invalid manifest/,
  );
});

test("an invalid manifest in an uncataloged repository is a warning", () => {
  const plan = planSync({
    existingCatalog: catalog([]),
    repos: [repo("broken")],
    manifests: manifestMap([["broken", { found: true, error: "invalid JSON" }]]),
  });
  assert.equal(plan.entries.length, 0);
  assert.match(plan.warnings.join("\n"), /Skipped broken: invalid JSON/);
});

test("a cataloged repository that loses its manifest is removed", () => {
  const plan = planSync({
    existingCatalog: catalog([entry("agy", "claude-agy"), entry("vuln-hunt", "vuln-hunt")]),
    repos: [repo("claude-agy"), repo("vuln-hunt")],
    manifests: manifestMap([
      ["claude-agy", found("agy")],
      ["vuln-hunt", { found: false }],
    ]),
  });
  assert.deepEqual(plan.changes.removed, ["vuln-hunt"]);
});

test("duplicate plugin names abort with both repositories named", () => {
  assert.throws(
    () =>
      planSync({
        existingCatalog: catalog([]),
        repos: [repo("one"), repo("two")],
        manifests: manifestMap([
          ["one", found("same")],
          ["two", found("same")],
        ]),
      }),
    /Duplicate plugin name "same" in one and two/,
  );
});

test("a plugin name change in the same repository requires a renames mapping", () => {
  assert.throws(
    () =>
      planSync({
        existingCatalog: catalog([entry("old-name", "claude-agy")]),
        repos: [repo("claude-agy")],
        manifests: manifestMap([["claude-agy", found("new-name")]]),
      }),
    /Plugin name changed in developingchet\/claude-agy/,
  );
});

test("a plugin that moves to another repository updates its source", () => {
  const plan = planSync({
    existingCatalog: catalog([entry("agy", "old-repo")]),
    repos: [repo("new-repo")],
    manifests: manifestMap([["new-repo", found("agy")]]),
  });
  assert.deepEqual(plan.changes.added, []);
  assert.deepEqual(plan.changes.removed, []);
  assert.deepEqual(plan.changes.updated, [
    { name: "agy", fields: ["homepage", "repository", "source"] },
  ]);
});

test("renames are preserved across a sync", () => {
  const plan = planSync({
    existingCatalog: catalog([entry("agy", "claude-agy")], { renames: { old: "agy" } }),
    repos: [repo("claude-agy")],
    manifests: manifestMap([["claude-agy", found("agy")]]),
  });
  assert.deepEqual(plan.catalog.renames, { old: "agy" });
});

test("a renames target removed with its plugin aborts", () => {
  const existingCatalog = catalog(
    [entry("agy", "claude-agy"), entry("vuln-hunt", "vuln-hunt")],
    { renames: { old: "agy" } },
  );
  assert.throws(
    () =>
      planSync({
        existingCatalog,
        repos: [repo("vuln-hunt")],
        manifests: manifestMap([["vuln-hunt", found("vuln-hunt")]]),
        allowMassRemoval: true,
      }),
    /renames\["old"\] resolves to "agy"/,
  );
});

test("output is sorted by plugin name", () => {
  const plan = planSync({
    existingCatalog: catalog([]),
    repos: [repo("z-repo"), repo("a-repo")],
    manifests: manifestMap([
      ["z-repo", found("zeta")],
      ["a-repo", found("alpha")],
    ]),
  });
  assert.deepEqual(
    plan.entries.map((item) => item.name),
    ["alpha", "zeta"],
  );
});

test("a second plan over the first result is idempotent", () => {
  const repos = [repo("claude-agy")];
  const manifests = manifestMap([["claude-agy", found("agy")]]);
  const first = planSync({
    existingCatalog: catalog([]),
    repos,
    manifests,
  });
  const second = planSync({
    existingCatalog: first.catalog,
    repos,
    manifests,
  });
  assert.deepEqual(second.changes, { added: [], removed: [], updated: [] });
});

test("the marketplace repository itself is ignored", () => {
  const plan = planSync({
    existingCatalog: catalog([]),
    repos: [repo("claude-marketplace")],
    manifests: manifestMap([]),
  });
  assert.equal(plan.entries.length, 0);
});

test("a missing manifest result for a listed repository aborts", () => {
  assert.throws(
    () =>
      planSync({
        existingCatalog: catalog([]),
        repos: [repo("claude-agy")],
        manifests: manifestMap([]),
      }),
    /no manifest result/,
  );
});
