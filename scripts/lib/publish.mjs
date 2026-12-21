import { createHash } from "node:crypto";
import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CATALOG_PATH,
  README_PATH,
  extractReadmeBlock,
  parseJson,
  replaceReadmeBlock,
} from "./catalog.mjs";
import { BOT_EMAIL, BOT_LOGIN, CATALOG_BRANCH, CATALOG_TITLE, botUser } from "./catalog-pr.mjs";

// The files the job that holds a write token takes from the job that generated them,
// with the name of each one's digest and the largest size read. A pull request body
// holds at most 65536 characters.
export const ARTIFACT_FILES = new Map([
  [CATALOG_PATH, { key: "catalog", limit: 256 * 1024 }],
  [README_PATH, { key: "readme", limit: 256 * 1024 }],
  ["summary.md", { key: "summary", limit: 64 * 1024 }],
  ["commit.txt", { key: "commit", limit: 64 * 1024 }],
  ["result.json", { key: "result", limit: 256 * 1024 }],
]);

const normalizeLines = (text) => text.replace(/\r\n?/g, "\n");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function readArtifact(directory) {
  if (!(await lstat(directory)).isDirectory()) {
    throw new Error("The catalog artifact is not a directory");
  }
  const files = new Map();
  const folders = new Set(
    [...ARTIFACT_FILES.keys()].filter((name) => name.includes("/")).map((name) => name.split("/")[0]),
  );
  const walk = async (prefix) => {
    for (const name of await readdir(join(directory, prefix))) {
      const relative = prefix ? `${prefix}/${name}` : name;
      const info = await lstat(join(directory, relative));
      if (info.isDirectory() && folders.has(relative)) {
        await walk(relative);
        continue;
      }
      const limit = ARTIFACT_FILES.get(relative)?.limit;
      if (limit === undefined || !info.isFile()) {
        throw new Error(`Unexpected entry in the catalog artifact: ${relative}`);
      }
      if (info.size > limit) {
        throw new Error(`${relative} in the catalog artifact exceeds ${limit} bytes`);
      }
      files.set(relative, await readFile(join(directory, relative)));
    }
  };
  await walk("");
  for (const name of ARTIFACT_FILES.keys()) {
    if (!files.has(name)) throw new Error(`The catalog artifact has no ${name}`);
  }
  return files;
}

export async function digestArtifact(directory) {
  const files = await readArtifact(directory);
  return Object.fromEntries(
    [...ARTIFACT_FILES].map(([name, { key }]) => [key, sha256(files.get(name))]),
  );
}

// Copies the generated files into the checkout when the sync found a change to propose.
// `digests` holds what the generating job measured; nothing is used unless every file
// still matches.
export async function acceptArtifact(directory, root, digests) {
  const files = await readArtifact(directory);
  for (const [name, { key }] of ARTIFACT_FILES) {
    if (sha256(files.get(name)) !== digests[key]) {
      throw new Error(`${name} in the catalog artifact does not match the generated file's digest`);
    }
  }
  const text = (name) => files.get(name).toString("utf8");
  const result = parseJson(text("result.json"), "result.json");
  if (typeof result?.changed !== "boolean") {
    throw new Error("result.json does not say whether the catalog changed");
  }
  if (!result.changed) return { changed: false };

  const read = async (name) => normalizeLines(await readFile(join(root, name), "utf8"));
  const current = { catalog: await read(CATALOG_PATH), readme: await read(README_PATH) };
  const next = {
    catalog: normalizeLines(text(CATALOG_PATH)),
    readme: normalizeLines(text(README_PATH)),
  };
  if (next.catalog === current.catalog && next.readme === current.readme) {
    return { changed: false };
  }
  if (replaceReadmeBlock(next.readme, "") !== replaceReadmeBlock(current.readme, "")) {
    throw new Error("The generated README changes text outside the catalog table, or main moved during the sync");
  }

  await writeFile(join(root, CATALOG_PATH), next.catalog, "utf8");
  await writeFile(join(root, README_PATH), next.readme, "utf8");
  return { changed: true };
}

// Pushes the checkout's generated files to the catalog branch and opens or updates its
// pull request. A branch holding anyone else's unmerged commits is left as it is, and a
// catalog that was turned down is not proposed again. `git` and `gh` run the command
// with the given arguments, return its output and throw when it fails.
export async function proposeCatalog({ root, repo, summaryFile, commitMessageFile, git, gh }) {
  const read = async (name) => normalizeLines(await readFile(join(root, name), "utf8"));
  const catalog = await read(CATALOG_PATH);
  const readme = await read(README_PATH);
  const table = extractReadmeBlock(readme);
  const show = (ref, name) => normalizeLines(git("show", `${ref}:${name}`));
  // The hand-written parts, `renames` in the catalog and the README outside its table,
  // do not count.
  const withoutRenames = (text) => JSON.stringify({ ...parseJson(text, CATALOG_PATH), renames: undefined });
  const holdsCatalog = (ref) => {
    if (withoutRenames(show(ref, CATALOG_PATH)) !== withoutRenames(catalog)) return false;
    const text = show(ref, README_PATH);
    return text === readme || extractReadmeBlock(text) === table;
  };
  const fetchRef = (ref) => {
    git("fetch", "--quiet", "--no-tags", "origin", ref);
    return git("rev-parse", "FETCH_HEAD").trim();
  };

  const head = `${repo.split("/")[0]}:${CATALOG_BRANCH}`;
  const pulls = JSON.parse(
    gh("api", `repos/${repo}/pulls?state=all&base=main&head=${head}&sort=created&direction=desc&per_page=100`),
  ).filter((pr) => pr.head?.repo?.full_name === repo && pr.head.ref === CATALOG_BRANCH && pr.base?.ref === "main");
  const open = pulls.find((pr) => pr.state === "open");

  const exists = git("ls-remote", "origin", `refs/heads/${CATALOG_BRANCH}`).trim() !== "";
  const tip = exists ? fetchRef(`refs/heads/${CATALOG_BRANCH}`) : "";
  // A squash or rebase merge leaves the branch's commits outside main.
  const merged = pulls.some((pr) => pr.merged_at && pr.head.sha === tip);
  const unmerged = tip && !merged
    ? git("log", "--format=%ae%n%ce", `HEAD..${tip}`).split("\n").filter(Boolean)
    : [];

  if (unmerged.some((email) => email !== BOT_EMAIL)) {
    return { outcome: open && holdsCatalog(tip) ? "maintained" : "blocked", pull: open?.number };
  }

  if (!open) {
    // The sync closes its own superseded pull requests, which turns nothing down.
    const closedByBot = (pr) =>
      JSON.parse(gh("api", `repos/${repo}/issues/${pr.number}`)).closed_by?.login === BOT_LOGIN;
    const declined = pulls
      .filter((pr) => pr.state === "closed" && !pr.merged_at)
      .sort((a, b) => b.closed_at.localeCompare(a.closed_at))
      .find((pr) => !closedByBot(pr));
    if (declined && holdsCatalog(fetchRef(`refs/pull/${declined.number}/head`))) {
      return { outcome: "declined", pull: declined.number };
    }
  }

  const pushed = unmerged.length > 0 && show(tip, CATALOG_PATH) === catalog && show(tip, README_PATH) === readme;
  if (!pushed) {
    git("switch", "--quiet", "-C", CATALOG_BRANCH);
    git("add", "--", CATALOG_PATH, README_PATH);
    git("-c", `user.name=${BOT_LOGIN}`, "-c", `user.email=${BOT_EMAIL}`, "commit", "--quiet", "-F", commitMessageFile);
    // An empty expected value requires the branch not to exist yet.
    const lease = `--force-with-lease=refs/heads/${CATALOG_BRANCH}:${tip}`;
    git("push", "--quiet", lease, "origin", `HEAD:refs/heads/${CATALOG_BRANCH}`);
  }

  const body = ["--title", CATALOG_TITLE, "--body-file", summaryFile];
  if (!open) {
    gh("pr", "create", "--repo", repo, "--base", "main", "--head", CATALOG_BRANCH, ...body);
    return { outcome: "opened" };
  }
  // A pull request opened by hand keeps its own title and description.
  if (botUser(open.user)) gh("pr", "edit", String(open.number), "--repo", repo, ...body);
  return { outcome: "updated", pull: open.number };
}
