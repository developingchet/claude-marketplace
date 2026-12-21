import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proposeCatalog } from "../scripts/lib/publish.mjs";
import { BOT_EMAIL, BOT_LOGIN, CATALOG_BRANCH, CATALOG_TITLE } from "../scripts/lib/catalog-pr.mjs";

const REPO = "owner/catalog";
const BOT = { type: "Bot", login: BOT_LOGIN };
const OWNER = { type: "User", login: "owner" };

const catalogText = (version) => `{ "version": "${version}" }\n`;
const readmeText = (version, hand = "By hand.") =>
  `<!-- plugin-catalog:start -->\n${version}\n<!-- plugin-catalog:end -->\n${hand}\n`;

// A bare origin, the checkout the sync runs in and the clone a maintainer works in.
// `gh` is replaced by a record of pull requests kept in memory.
async function repository(t) {
  const directory = await mkdtemp(join(tmpdir(), "catalog-propose-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = join(directory, "gitconfig");
  await writeFile(config, "[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" };
  const gitIn = (cwd) => (...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

  const origin = join(directory, "origin.git");
  const maintainer = join(directory, "maintainer");
  const runner = join(directory, "runner");
  gitIn(directory)("init", "--quiet", "--bare", origin);
  gitIn(directory)("clone", "--quiet", origin, maintainer);
  const owner = gitIn(maintainer);
  owner("config", "user.name", "Owner");
  owner("config", "user.email", "owner@example.com");

  const write = async (root, version, hand) => {
    await mkdir(join(root, ".claude-plugin"), { recursive: true });
    await writeFile(join(root, ".claude-plugin/marketplace.json"), catalogText(version));
    await writeFile(join(root, "README.md"), readmeText(version, hand));
  };
  const commit = async (version, message, hand) => {
    await write(maintainer, version, hand);
    owner("add", "-A");
    owner("commit", "--quiet", "-m", message);
  };
  await commit("v1", "initial");
  owner("push", "--quiet", "origin", "HEAD:main");

  const pulls = [];
  const calls = [];
  const closedBy = new Map();
  const remote = gitIn(origin);
  const tip = () => {
    const listed = remote("for-each-ref", "--format=%(objectname)", `refs/heads/${CATALOG_BRANCH}`);
    return listed.trim();
  };
  const gh = (...args) => {
    calls.push(args.slice(0, 2).join(" "));
    if (args[0] === "api" && args[1].startsWith(`repos/${REPO}/pulls?`)) return JSON.stringify(pulls);
    if (args[0] === "api") {
      const number = Number(args[1].split("/").at(-1));
      return JSON.stringify({ closed_by: closedBy.get(number) });
    }
    if (args[1] === "create") {
      const sides = { repo: { full_name: REPO } };
      const number = pulls.length + 1;
      pulls.push({
        number,
        state: "open",
        user: BOT,
        head: { ...sides, ref: CATALOG_BRANCH, sha: tip() },
        base: { ...sides, ref: "main" },
      });
      remote("update-ref", `refs/pull/${number}/head`, tip());
    }
    return "";
  };

  let run = 0;
  // One run of the publish job over a fresh checkout of main.
  const propose = async (version) => {
    run += 1;
    const checkout = `${runner}-${run}`;
    gitIn(directory)("clone", "--quiet", origin, checkout);
    await write(checkout, version);
    const commitMessageFile = join(directory, "commit.txt");
    await writeFile(commitMessageFile, `${CATALOG_TITLE}\n`);
    for (const pr of pulls.filter((item) => item.state === "open")) {
      pr.head.sha = tip();
      remote("update-ref", `refs/pull/${pr.number}/head`, tip());
    }
    const result = await proposeCatalog({
      root: checkout,
      repo: REPO,
      summaryFile: join(directory, "summary.md"),
      commitMessageFile,
      git: gitIn(checkout),
      gh,
    });
    for (const pr of pulls.filter((item) => item.state === "open")) {
      pr.head.sha = tip();
      remote("update-ref", `refs/pull/${pr.number}/head`, tip());
    }
    return result;
  };

  const commitToBranch = async (version, hand, catalog = catalogText(version)) => {
    owner("fetch", "--quiet", "origin");
    owner("switch", "--quiet", "-C", CATALOG_BRANCH, `origin/${CATALOG_BRANCH}`);
    await write(maintainer, version, hand);
    await writeFile(join(maintainer, ".claude-plugin/marketplace.json"), catalog);
    owner("add", "-A");
    owner("commit", "--quiet", "-m", "edit by hand");
    owner("push", "--quiet", "origin", `HEAD:${CATALOG_BRANCH}`);
    for (const pr of pulls.filter((item) => item.state === "open")) pr.head.sha = tip();
  };
  const squashMerge = async (number) => {
    owner("fetch", "--quiet", "origin");
    owner("switch", "--quiet", "-C", "main", "origin/main");
    owner("merge", "--quiet", "--squash", `origin/${CATALOG_BRANCH}`);
    owner("commit", "--quiet", "-m", "squash");
    owner("push", "--quiet", "origin", "main");
    Object.assign(pulls[number - 1], { state: "closed", merged_at: "2026-01-02T00:00:00Z" });
  };
  const close = (number, actor) => {
    Object.assign(pulls[number - 1], { state: "closed", merged_at: null, closed_at: `2026-01-0${number}T00:00:00Z` });
    closedBy.set(number, actor);
  };
  const show = (name) => remote("show", `${CATALOG_BRANCH}:${name}`);
  const identities = () => remote("log", "-1", "--format=%ae %ce", CATALOG_BRANCH).trim();
  return { propose, commitToBranch, squashMerge, close, tip, show, identities, pulls, calls };
}

test("a catalog change is pushed by the bot and opened as a pull request", async (t) => {
  const { propose, tip, show, identities, calls } = await repository(t);
  assert.deepEqual(await propose("v2"), { outcome: "opened" });
  assert.equal(identities(), `${BOT_EMAIL} ${BOT_EMAIL}`);
  assert.equal(show(".claude-plugin/marketplace.json"), catalogText("v2"));
  assert.equal(calls.includes("pr create"), true);
  const first = tip();
  assert.deepEqual(await propose("v2"), { outcome: "updated", pull: 1 });
  assert.equal(tip(), first);
  assert.deepEqual(await propose("v3"), { outcome: "updated", pull: 1 });
  assert.equal(show(".claude-plugin/marketplace.json"), catalogText("v3"));
});

test("a branch with maintainer commits and the current catalog is left alone", async (t) => {
  const { propose, commitToBranch, tip, calls } = await repository(t);
  await propose("v2");
  await commitToBranch("v2", "Demo row added by hand.");
  const theirs = tip();
  calls.length = 0;
  assert.deepEqual(await propose("v2"), { outcome: "maintained", pull: 1 });
  assert.equal(tip(), theirs);
  assert.equal(calls.some((call) => call.startsWith("pr ")), false);
});

test("a branch with maintainer commits and an older catalog is left alone without failing", async (t) => {
  const { propose, commitToBranch, tip } = await repository(t);
  await propose("v2");
  await commitToBranch("v2", "Demo row added by hand.");
  const theirs = tip();
  assert.deepEqual(await propose("v3"), { outcome: "blocked", pull: 1 });
  assert.equal(tip(), theirs);
});

test("a renames entry added by hand still holds the current catalog", async (t) => {
  const { propose, commitToBranch, tip } = await repository(t);
  await propose("v2");
  await commitToBranch("v2", undefined, '{ "version": "v2", "renames": { "old": null } }\n');
  const theirs = tip();
  assert.deepEqual(await propose("v2"), { outcome: "maintained", pull: 1 });
  assert.equal(tip(), theirs);
  assert.deepEqual(await propose("v3"), { outcome: "blocked", pull: 1 });
});

test("a branch left after a squash merge is replaced", async (t) => {
  const { propose, commitToBranch, squashMerge, show } = await repository(t);
  await propose("v2");
  await commitToBranch("v2", "Demo row added by hand.");
  await squashMerge(1);
  assert.deepEqual(await propose("v3"), { outcome: "opened" });
  assert.equal(show(".claude-plugin/marketplace.json"), catalogText("v3"));
});

test("commits pushed after a merge keep the branch from being replaced", async (t) => {
  const { propose, commitToBranch, squashMerge, tip } = await repository(t);
  await propose("v2");
  await squashMerge(1);
  await commitToBranch("v2", "More by hand.");
  const theirs = tip();
  assert.deepEqual(await propose("v3"), { outcome: "blocked", pull: undefined });
  assert.equal(tip(), theirs);
});

test("a declined catalog is not proposed again until it changes", async (t) => {
  const { propose, close, tip, pulls } = await repository(t);
  await propose("v2");
  close(1, OWNER);
  const declined = tip();
  assert.deepEqual(await propose("v2"), { outcome: "declined", pull: 1 });
  assert.equal(tip(), declined);
  assert.equal(pulls.length, 1);
  assert.deepEqual(await propose("v3"), { outcome: "opened" });
  assert.equal(pulls.length, 2);
});

test("a declined pull request holding maintainer commits keeps its branch", async (t) => {
  const { propose, commitToBranch, close, tip, pulls } = await repository(t);
  await propose("v2");
  await commitToBranch("v2", "Demo row added by hand.");
  close(1, OWNER);
  const theirs = tip();
  assert.deepEqual(await propose("v2"), { outcome: "blocked", pull: undefined });
  assert.equal(tip(), theirs);
  assert.equal(pulls.length, 1);
});

test("a pull request the sync superseded does not count as declined", async (t) => {
  const { propose, close, pulls } = await repository(t);
  await propose("v2");
  close(1, BOT);
  assert.deepEqual(await propose("v2"), { outcome: "opened" });
  assert.equal(pulls.length, 2);
});

test("a superseded pull request does not hide an earlier declined one", async (t) => {
  const { propose, close, pulls } = await repository(t);
  await propose("v2");
  close(1, OWNER);
  await propose("v3");
  close(2, BOT);
  assert.deepEqual(await propose("v2"), { outcome: "declined", pull: 1 });
  assert.equal(pulls.length, 2);
});

test("closing a pull request opened by hand declines its catalog", async (t) => {
  const { propose, close, pulls } = await repository(t);
  await propose("v2");
  pulls[0].user = OWNER;
  close(1, OWNER);
  assert.deepEqual(await propose("v2"), { outcome: "declined", pull: 1 });
});

test("a pull request opened by hand is not retitled", async (t) => {
  const { propose, pulls, calls } = await repository(t);
  await propose("v2");
  pulls[0].user = OWNER;
  calls.length = 0;
  assert.deepEqual(await propose("v2"), { outcome: "updated", pull: 1 });
  assert.equal(calls.includes("pr edit"), false);
});
