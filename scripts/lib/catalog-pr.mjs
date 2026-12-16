import { buildReadmeBlock, extractReadmeBlock, validateCatalogStructure } from "./catalog.mjs";

// Only an open same-repository PR with one bot commit and generated changes is disposable.
export function botCatalogPr(pr, repo) {
  const bot = user => user?.type === "Bot" && user.login === "github-actions[bot]";
  return pr?.state === "open" && pr.base?.ref === "main" && pr.head?.ref === "catalog/update" &&
    pr.base.repo?.full_name === repo && pr.head.repo?.full_name === repo && bot(pr.user) &&
    pr.title === "chore(catalog): refresh plugin catalog" && /^[a-f0-9]{40}$/.test(pr.head.sha);
}

export function generatedOnly(pr, commits, files) {
  if (commits.length !== 1 || !files.length || pr.changed_files !== files.length) return false;
  const [commit] = commits;
  return commit.sha === pr.head.sha && commit.parents?.length === 1 &&
    [commit.author, commit.committer].every(user => user?.login === "github-actions[bot]" && user.type === "Bot") &&
    files.every(file => file.status === "modified" && [".claude-plugin/marketplace.json", "README.md"].includes(file.filename));
}

export function cleanSync(result) {
  return result?.changed === false &&
    ["warnings", "added", "removed", "updated"].every(key => Array.isArray(result[key]) && result[key].length === 0);
}

export function reconcileCatalogPr(result, repo, main, api) {
  if (!cleanSync(result)) return [];
  const closed = [];
  const contents = (file, ref) => Buffer.from(api("contents/" + file + "?ref=" + ref).content, "base64").toString("utf8");
  const stripTable = text => text.replace(/\r\n?/g, "\n").replace(extractReadmeBlock(text), "");
  for (const pr of api("pulls?state=open&base=main&head=" + repo.split("/")[0] + ":catalog/update")) {
    if (!botCatalogPr(pr, repo)) continue;
    const path = "pulls/" + pr.number;
    const current = api(path);
    const commits = api(path + "/commits");
    if (!botCatalogPr(current, repo) || current.head.sha !== pr.head.sha || current.base.sha !== main || !generatedOnly(current, commits, api(path + "/files"))) continue;
    const head = current.head.sha;
    const catalog = JSON.parse(contents(".claude-plugin/marketplace.json", head));
    validateCatalogStructure(catalog);
    const readme = contents("README.md", head);
    if (extractReadmeBlock(readme) !== buildReadmeBlock(catalog.plugins) ||
        stripTable(readme) !== stripTable(contents("README.md", commits[0].parents[0].sha))) continue;
    const latest = api(path);
    if (!botCatalogPr(latest, repo) || latest.head.sha !== head || latest.base.sha !== main) continue;
    api(path, "-X", "PATCH", "-f", "state=closed");
    closed.push(pr.number);
  }
  return closed;
}
