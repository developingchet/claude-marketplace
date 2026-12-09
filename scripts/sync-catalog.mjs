import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import {
  CATALOG_PATH,
  OWNER,
  README_PATH,
  buildCommitMessage,
  buildReadmeBlock,
  buildSummaryMarkdown,
  extractReadmeBlock,
  parseJson,
  planSync,
  replaceReadmeBlock,
  sanitizeText,
  serializeCatalog,
  validateCatalogStructure,
} from "./lib/catalog.mjs";
import { getPluginManifest, listPublicRepos } from "./lib/github.mjs";

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    owner: OWNER,
    apiBase: process.env.GITHUB_API_URL || "https://api.github.com",
    token: process.env.GITHUB_TOKEN,
    dryRun: false,
    allowMassRemoval: process.env.ALLOW_MASS_REMOVAL === "true",
    resultFile: undefined,
    summaryFile: undefined,
    commitMessageFile: undefined,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`${argument} needs a value`);
      }
      index += 1;
      return next;
    };
    switch (argument) {
      case "--root":
        options.root = value();
        break;
      case "--api-url":
        options.apiBase = value();
        break;
      case "--result-file":
        options.resultFile = value();
        break;
      case "--summary-file":
        options.summaryFile = value();
        break;
      case "--commit-message-file":
        options.commitMessageFile = value();
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--allow-mass-removal":
        options.allowMassRemoval = true;
        break;
      default:
        throw new Error(`Unknown argument: ${argument}`);
    }
  }

  return options;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function writeText(filePath, text) {
  const absolute = resolve(filePath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, text, "utf8");
}

async function loadExisting(root) {
  const catalogPath = resolve(root, CATALOG_PATH);
  const readmePath = resolve(root, README_PATH);
  const catalogText = (await readFile(catalogPath, "utf8")).replace(/\r\n?/g, "\n");
  const catalog = parseJson(catalogText, CATALOG_PATH);
  validateCatalogStructure(catalog);
  const readme = (await readFile(readmePath, "utf8")).replace(/\r\n?/g, "\n");
  extractReadmeBlock(readme);
  return { catalog, catalogText, readme, catalogPath, readmePath };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const existing = await loadExisting(options.root);

  if (!options.token) {
    console.error(
      "::warning::GITHUB_TOKEN is not set; unauthenticated GitHub API rate limits apply.",
    );
  }

  const repos = await listPublicRepos(options.owner, {
    token: options.token,
    apiBase: options.apiBase,
  });
  const manifestEntries = await mapLimit(repos, 5, async (repo) => {
    if (repo.name === "claude-marketplace") return null;
    const result = await getPluginManifest(options.owner, repo.name, {
      token: options.token,
      apiBase: options.apiBase,
    });
    return [repo.name, result];
  });
  const manifests = new Map(manifestEntries.filter(Boolean));

  const plan = planSync({
    existingCatalog: existing.catalog,
    repos,
    manifests,
    allowMassRemoval: options.allowMassRemoval,
  });
  const catalogText = serializeCatalog(plan.catalog);
  const readme = replaceReadmeBlock(existing.readme, buildReadmeBlock(plan.entries));
  const catalogChanged = catalogText !== existing.catalogText;
  const readmeChanged = readme !== existing.readme;
  const changed = catalogChanged || readmeChanged;
  const notes =
    readmeChanged && !catalogChanged ? ["The generated README table was refreshed."] : [];
  const summary = changed
    ? buildSummaryMarkdown(plan.changes, plan.warnings, notes)
    : plan.warnings.length > 0
      ? buildSummaryMarkdown({ added: [], removed: [], updated: [] }, plan.warnings, [])
      : "No catalog changes.\n";

  const result = {
    changed,
    catalogChanged,
    readmeChanged,
    added: plan.changes.added,
    removed: plan.changes.removed,
    updated: plan.changes.updated,
    warnings: plan.warnings,
  };

  if (options.resultFile) {
    await writeText(options.resultFile, `${JSON.stringify(result, null, 2)}\n`);
  }
  if (options.summaryFile) {
    await writeText(options.summaryFile, summary);
  }
  if (options.commitMessageFile) {
    await writeText(options.commitMessageFile, buildCommitMessage(plan.changes, notes));
  }

  if (changed && !options.dryRun) {
    await writeText(existing.catalogPath, catalogText);
    await writeText(existing.readmePath, readme);
  }

  if (!changed) {
    console.log("No catalog changes.");
    return;
  }

  console.log(summary);
  if (options.dryRun) {
    console.log(`Dry run: would update ${CATALOG_PATH} and ${README_PATH}.`);
  }
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  main().catch((error) => {
    console.error(`::error::${sanitizeText(error.message, 1000)}`);
    process.exitCode = 1;
  });
}
