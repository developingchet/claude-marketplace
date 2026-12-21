import { execFileSync } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import process from "node:process";
import { sanitizeText } from "./lib/catalog.mjs";
import { CATALOG_BRANCH } from "./lib/catalog-pr.mjs";
import { ARTIFACT_FILES, acceptArtifact, digestArtifact, proposeCatalog } from "./lib/publish.mjs";

const USAGE = [
  "Usage: publish-catalog.mjs digest <artifact-directory>",
  "       publish-catalog.mjs accept <artifact-directory>",
  "       publish-catalog.mjs propose <summary-file> <commit-message-file>",
].join("\n");

// The digest of each artifact file travels between jobs as a job output, and reaches
// `accept` in an environment variable.
const digestName = (key) => `${key.toUpperCase()}_SHA256`;

const run = (command) => (...args) =>
  execFileSync(command, args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });

async function report(file, text) {
  if (file) await appendFile(file, text, "utf8");
}

async function digest(directory) {
  const lines = Object.entries(await digestArtifact(directory)).map(
    ([key, value]) => `${key}_sha256=${value}\n`,
  );
  await report(process.env.GITHUB_OUTPUT, lines.join(""));
  process.stdout.write(lines.join(""));
}

async function accept(directory) {
  const digests = Object.fromEntries(
    [...ARTIFACT_FILES.values()].map(({ key }) => [key, process.env[digestName(key)]]),
  );
  const { changed } = await acceptArtifact(directory, process.cwd(), digests);
  await report(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
  console.log(changed ? "The catalog has changes to propose." : "No catalog changes.");
}

async function propose(summaryFile, commitMessageFile) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY is not set");
  const changes = await readFile(summaryFile, "utf8");
  const summary = (text) => report(process.env.GITHUB_STEP_SUMMARY, text);
  let result;
  try {
    result = await proposeCatalog({
      root: process.cwd(),
      repo,
      summaryFile,
      commitMessageFile,
      git: run("git"),
      gh: run("gh"),
    });
  } catch (error) {
    if (error.message.includes("gh pr create")) {
      await summary(
        "## Catalog pull request could not be opened\n\n" +
          "Enable **Settings → Actions → General → Workflow permissions → Allow GitHub Actions " +
          "to create and approve pull requests**, then rerun this workflow.\n\n" +
          "The branch is pushed. Open it from:\n\n" +
          `https://github.com/${repo}/compare/main...${CATALOG_BRANCH}\n\n${changes}`,
      );
    }
    throw error;
  }

  const { outcome, pull } = result;
  if (outcome === "maintained") {
    const message =
      `${CATALOG_BRANCH} holds commits that are not the sync's, so it was left alone. ` +
      `Pull request #${pull} already contains the current generated catalog.`;
    await summary(`## Catalog branch left alone\n\n${message}\n`);
    console.log(message);
  } else if (outcome === "blocked") {
    const reason = pull
      ? `pull request #${pull} lacks the current generated catalog`
      : "it has no open pull request";
    const next = pull
      ? `Merge pull request #${pull}, or close it and delete the branch.`
      : "Delete the branch, or open a pull request for it and merge it.";
    const message =
      `${CATALOG_BRANCH} holds commits that are not the sync's and ${reason}, so it was left ` +
      `alone. ${next} A later run proposes what is left.`;
    await summary(`## Catalog branch left alone\n\n${message}\n\n${changes}`);
    console.log(`::warning::${message}`);
  } else if (outcome === "declined") {
    const message =
      `Pull request #${pull} proposed this catalog and was closed without merging, ` +
      "so it is not opened again. Reopen it to take the change after all.";
    await summary(`## Catalog change declined\n\n${message}\n\n${changes}`);
    console.log(message);
  } else if (outcome === "opened") {
    console.log("Opened the catalog pull request.");
  } else {
    console.log(`Catalog pull request #${pull} is up to date.`);
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const commands = { digest, accept, propose };
  if (!Object.hasOwn(commands, command) || args.length !== commands[command].length) {
    throw new Error(USAGE);
  }
  await commands[command](...args);
}

main().catch((error) => {
  console.error(`::error::${sanitizeText(error.message, 1000).replace(/%/g, "%25")}`);
  process.exitCode = 1;
});
