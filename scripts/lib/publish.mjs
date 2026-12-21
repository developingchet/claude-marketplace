import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CATALOG_PATH,
  README_PATH,
  buildCommitMessage,
  diffEntries,
  parseJson,
  replaceReadmeBlock,
  validateCatalogStructure,
} from "./catalog.mjs";

// The files the job that holds a write token takes from the job that generated them,
// with the largest size it reads. A pull request body holds at most 65536 characters.
export const ARTIFACT_LIMITS = new Map([
  [CATALOG_PATH, 256 * 1024],
  [README_PATH, 256 * 1024],
  ["summary.md", 64 * 1024],
  ["result.json", 256 * 1024],
]);

const normalizeLines = (text) => text.replace(/\r\n?/g, "\n");

export async function readArtifact(directory) {
  if (!(await lstat(directory)).isDirectory()) {
    throw new Error("The catalog artifact is not a directory");
  }
  const files = new Map();
  const folders = new Set(
    [...ARTIFACT_LIMITS.keys()].filter((name) => name.includes("/")).map((name) => name.split("/")[0]),
  );
  const walk = async (prefix) => {
    for (const name of await readdir(join(directory, prefix))) {
      const relative = prefix ? `${prefix}/${name}` : name;
      const info = await lstat(join(directory, relative));
      if (info.isDirectory() && folders.has(relative)) {
        await walk(relative);
        continue;
      }
      const limit = ARTIFACT_LIMITS.get(relative);
      if (limit === undefined || !info.isFile()) {
        throw new Error(`Unexpected entry in the catalog artifact: ${relative}`);
      }
      if (info.size > limit) {
        throw new Error(`${relative} in the catalog artifact exceeds ${limit} bytes`);
      }
      files.set(relative, await readFile(join(directory, relative), "utf8"));
    }
  };
  await walk("");
  for (const name of ARTIFACT_LIMITS.keys()) {
    if (!files.has(name)) throw new Error(`The catalog artifact has no ${name}`);
  }
  return files;
}

// Copies the generated files into the checkout when the sync found a change to propose.
export async function acceptArtifact(directory, root) {
  const files = await readArtifact(directory);
  const result = parseJson(files.get("result.json"), "result.json");
  if (typeof result?.changed !== "boolean") {
    throw new Error("result.json does not say whether the catalog changed");
  }
  if (!result.changed) return { changed: false };

  const read = async (name) => normalizeLines(await readFile(join(root, name), "utf8"));
  const current = { catalog: await read(CATALOG_PATH), readme: await read(README_PATH) };
  const next = {
    catalog: normalizeLines(files.get(CATALOG_PATH)),
    readme: normalizeLines(files.get(README_PATH)),
  };
  if (next.catalog === current.catalog && next.readme === current.readme) {
    return { changed: false };
  }
  if (replaceReadmeBlock(next.readme, "") !== replaceReadmeBlock(current.readme, "")) {
    throw new Error("The generated README changes text outside the catalog table, or main moved during the sync");
  }

  const before = validateCatalogStructure(parseJson(current.catalog, CATALOG_PATH));
  const after = validateCatalogStructure(parseJson(next.catalog, CATALOG_PATH));
  const notes =
    next.catalog === current.catalog ? ["The generated README table was refreshed."] : [];
  const commitMessage = buildCommitMessage(diffEntries(before.plugins, after.plugins), notes);

  await writeFile(join(root, CATALOG_PATH), next.catalog, "utf8");
  await writeFile(join(root, README_PATH), next.readme, "utf8");
  return { changed: true, commitMessage };
}
