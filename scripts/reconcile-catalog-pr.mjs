import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { reconcileCatalogPr, cleanSync } from "./lib/catalog-pr.mjs";

const result = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (!cleanSync(result)) {
  console.log("Discovery was incomplete or changed. Leaving open PRs alone.");
  process.exit(0);
}
const repo = process.env.GITHUB_REPOSITORY;
const api = (suffix, ...args) => JSON.parse(execFileSync("gh", ["api", "repos/" + repo + "/" + suffix, ...args],
  { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }));
const main = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

for (const number of reconcileCatalogPr(result, repo, main, api)) {
  console.log("Closed superseded catalog PR #" + number);
}
