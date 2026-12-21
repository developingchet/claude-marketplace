import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildReadmeBlock, replaceReadmeBlock, serializeCatalog } from "../scripts/lib/catalog.mjs";
import { ARTIFACT_LIMITS, acceptArtifact } from "../scripts/lib/publish.mjs";

const CATALOG = ".claude-plugin/marketplace.json";

function entry(name, description = `${name} description`) {
  return {
    name,
    displayName: name,
    description,
    source: { source: "github", repo: `developingchet/${name}` },
    author: { name: "developingchet" },
    homepage: `https://github.com/developingchet/${name}`,
    repository: `https://github.com/developingchet/${name}`,
    license: "MIT",
  };
}

// The two generated files for a catalog holding these plugins.
function generated(...plugins) {
  const catalog = {
    name: "chet-plugins",
    description: "Plugins.",
    owner: { name: "developingchet", url: "https://github.com/developingchet" },
    plugins,
  };
  const readme = "# Title\n\n<!-- plugin-catalog:start -->\n<!-- plugin-catalog:end -->\n\nBy hand.\n";
  return {
    [CATALOG]: serializeCatalog(catalog),
    "README.md": replaceReadmeBlock(readme, buildReadmeBlock(plugins)),
  };
}

function artifact(files, changed = true) {
  return { ...files, "summary.md": "## Catalog changes\n", "result.json": JSON.stringify({ changed }) };
}

async function writeTree(root, files) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), text, "utf8");
  }
}

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), "catalog-publish-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, "checkout");
  const download = join(directory, "download");
  await writeTree(root, generated(entry("alpha")));
  return { directory, root, download };
}

test("generated files are copied into the checkout with a commit message", async (t) => {
  const { root, download } = await workspace(t);
  const next = generated(entry("alpha"), entry("beta"));
  await writeTree(download, artifact(next));
  const { changed, commitMessage } = await acceptArtifact(download, root);
  assert.equal(changed, true);
  assert.match(commitMessage, /^chore\(catalog\): refresh plugin catalog\n\nAdded: beta\n/);
  assert.equal(await readFile(join(root, CATALOG), "utf8"), next[CATALOG]);
  assert.equal(await readFile(join(root, "README.md"), "utf8"), next["README.md"]);
});

test("nothing is copied when the sync found no change", async (t) => {
  const { root, download } = await workspace(t);
  await writeTree(download, artifact(generated(entry("beta")), false));
  assert.deepEqual(await acceptArtifact(download, root), { changed: false });
  assert.equal(await readFile(join(root, CATALOG), "utf8"), generated(entry("alpha"))[CATALOG]);
});

test("an artifact with an extra, missing or oversized file is refused", async (t) => {
  const { directory, root } = await workspace(t);
  const good = artifact(generated(entry("alpha"), entry("beta")));
  const cases = [
    [{ ...good, "scripts/validate-catalog.mjs": "" }, /Unexpected entry/],
    [{ ...good, ".claude-plugin/plugin.json": "{}" }, /Unexpected entry/],
    [{ ...good, "package.json": "{}" }, /Unexpected entry/],
    [Object.fromEntries(Object.entries(good).filter(([name]) => name !== "README.md")), /has no README\.md/],
    [{ ...good, "summary.md": "x".repeat(ARTIFACT_LIMITS.get("summary.md") + 1) }, /exceeds/],
  ];
  for (const [index, [files, expected]] of cases.entries()) {
    const download = join(directory, `case-${index}`);
    await writeTree(download, files);
    await assert.rejects(acceptArtifact(download, root), expected);
  }
  assert.equal(await readFile(join(root, CATALOG), "utf8"), generated(entry("alpha"))[CATALOG]);
});

test("an artifact holding a link instead of a file is refused", async (t) => {
  const { directory, root, download } = await workspace(t);
  const files = artifact(generated(entry("alpha"), entry("beta")));
  delete files["README.md"];
  await writeTree(download, files);
  // A junction needs no privilege on Windows; other platforms ignore the type.
  await symlink(directory, join(download, "README.md"), "junction");
  await assert.rejects(acceptArtifact(download, root), /Unexpected entry.*README\.md/);
});

test("a README that changes hand-written text is refused", async (t) => {
  const { root, download } = await workspace(t);
  const next = generated(entry("alpha"), entry("beta"));
  await writeTree(download, artifact({ ...next, "README.md": next["README.md"] + "Run this.\n" }));
  await assert.rejects(acceptArtifact(download, root), /outside the catalog table/);
  assert.equal(await readFile(join(root, "README.md"), "utf8"), generated(entry("alpha"))["README.md"]);
});
