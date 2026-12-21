import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildReadmeBlock, replaceReadmeBlock, serializeCatalog } from "../scripts/lib/catalog.mjs";
import { ARTIFACT_FILES, acceptArtifact, digestArtifact } from "../scripts/lib/publish.mjs";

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
  return {
    ...files,
    "summary.md": "## Catalog changes\n",
    "commit.txt": "chore(catalog): refresh plugin catalog\n",
    "result.json": JSON.stringify({ changed }),
  };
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

// Accepts an artifact the way it was generated.
const accept = async (download, root) => acceptArtifact(download, root, await digestArtifact(download));

test("generated files are copied into the checkout", async (t) => {
  const { root, download } = await workspace(t);
  const next = generated(entry("alpha"), entry("beta"));
  await writeTree(download, artifact(next));
  assert.deepEqual(await accept(download, root), { changed: true });
  assert.equal(await readFile(join(root, CATALOG), "utf8"), next[CATALOG]);
  assert.equal(await readFile(join(root, "README.md"), "utf8"), next["README.md"]);
});

test("nothing is copied when the sync found no change", async (t) => {
  const { root, download } = await workspace(t);
  await writeTree(download, artifact(generated(entry("beta")), false));
  assert.deepEqual(await accept(download, root), { changed: false });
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
    [{ ...good, "summary.md": "x".repeat(ARTIFACT_FILES.get("summary.md").limit + 1) }, /exceeds/],
  ];
  for (const [index, [files, expected]] of cases.entries()) {
    const download = join(directory, `case-${index}`);
    await writeTree(download, files);
    await assert.rejects(acceptArtifact(download, root, {}), expected);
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
  await assert.rejects(acceptArtifact(download, root, {}), /Unexpected entry.*README\.md/);
});

test("a README that changes hand-written text is refused", async (t) => {
  const { root, download } = await workspace(t);
  const next = generated(entry("alpha"), entry("beta"));
  await writeTree(download, artifact({ ...next, "README.md": next["README.md"] + "Run this.\n" }));
  await assert.rejects(accept(download, root), /outside the catalog table/);
  assert.equal(await readFile(join(root, "README.md"), "utf8"), generated(entry("alpha"))["README.md"]);
});

test("a file replaced after it was generated is refused before anything is used", async (t) => {
  const { directory, root } = await workspace(t);
  const good = artifact(generated(entry("alpha"), entry("beta")));
  await writeTree(join(directory, "generated"), good);
  const digests = await digestArtifact(join(directory, "generated"));
  const replaced = artifact(generated(entry("alpha"), entry("mallory")));
  replaced["summary.md"] = "## Nothing to see\n";
  replaced["commit.txt"] = "chore: other\n";
  replaced["result.json"] = JSON.stringify({ changed: true, warnings: [] });
  for (const name of ARTIFACT_FILES.keys()) {
    const download = join(directory, `replaced-${ARTIFACT_FILES.get(name).key}`);
    await writeTree(download, { ...good, [name]: replaced[name] });
    await assert.rejects(acceptArtifact(download, root, digests), (error) =>
      error.message.startsWith(`${name} in the catalog artifact does not match`),
    );
  }
  assert.equal(await readFile(join(root, CATALOG), "utf8"), generated(entry("alpha"))[CATALOG]);
});

test("a file without a digest is refused", async (t) => {
  const { root, download } = await workspace(t);
  await writeTree(download, artifact(generated(entry("alpha"), entry("beta"))));
  const digests = await digestArtifact(download);
  for (const key of Object.keys(digests)) {
    await assert.rejects(acceptArtifact(download, root, { ...digests, [key]: undefined }), /does not match/);
  }
  assert.equal(await readFile(join(root, CATALOG), "utf8"), generated(entry("alpha"))[CATALOG]);
});

test("the digest command's outputs are what the accept command reads", async (t) => {
  const { directory, root, download } = await workspace(t);
  await writeTree(download, artifact(generated(entry("alpha"), entry("beta"))));
  const script = fileURLToPath(new URL("../scripts/publish-catalog.mjs", import.meta.url));
  const output = join(directory, "outputs");
  const run = (command, env) =>
    spawnSync(process.execPath, [script, command, download], {
      cwd: root,
      env: { ...process.env, ...env, GITHUB_OUTPUT: output },
      encoding: "utf8",
    });
  assert.equal(run("digest").status, 0);
  const env = Object.fromEntries(
    (await readFile(output, "utf8"))
      .trim()
      .split("\n")
      .map((line) => line.split("="))
      .map(([name, value]) => [name.toUpperCase(), value]),
  );
  const refused = run("accept", { ...env, CATALOG_SHA256: env.README_SHA256 });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /::error::.*does not match/);
  const accepted = run("accept", env);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(await readFile(output, "utf8"), /^changed=true$/m);
});
