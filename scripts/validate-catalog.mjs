import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";
import {
  CATALOG_PATH,
  OWNER,
  README_PATH,
  buildReadmeBlock,
  extractReadmeBlock,
  normalizeManifest,
  parseJson,
  sanitizeText,
  stableStringify,
  validateCatalogStructure,
} from "./lib/catalog.mjs";
import { demoLinks, checkDemo, decodeGif, validateCompatibility } from "./lib/demos.mjs";
import { getPluginManifest, getRepo } from "./lib/github.mjs";

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    online: false,
    catalogOnly: false,
    checkDemos: false,
    decodeGifs: false,
    validatePlugins: false,
    strict: false,
    json: false,
    apiBase: process.env.GITHUB_API_URL || "https://api.github.com",
    token: process.env.GITHUB_TOKEN,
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
      case "--catalog-only":
        options.catalogOnly = true;
        break;
      case "--decode-gifs":
        options.decodeGifs = true;
        options.checkDemos = true;
        break;
      case "--check-demos":
        options.checkDemos = true;
        break;
      case "--root":
        options.root = value();
        break;
      case "--api-url":
        options.apiBase = value();
        break;
      case "--online":
        options.online = true;
        break;
      case "--validate-plugins":
        options.validatePlugins = true;
        break;
      case "--strict":
        options.strict = true;
        break;
      case "--json":
        options.json = true;
        break;
      default:
        throw new Error(`Unknown argument: ${argument}`);
    }
  }
  return options;
}

function annotation(level, message) {
  const clean = sanitizeText(message, 1000).replace(/%/g, "%25");
  console.error(`::${level}::${clean}`);
}

async function validatePluginRepo(repo, defaultBranch) {
  const directory = await mkdtemp(join(tmpdir(), "chet-plugins-validate-"));
  try {
    const safeBranch =
      typeof defaultBranch === "string" &&
      defaultBranch.length > 0 &&
      !defaultBranch.startsWith("-") &&
      !/[\s\u0000-\u001F]/.test(defaultBranch)
        ? defaultBranch
        : undefined;
    const childEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
    delete childEnv.GITHUB_TOKEN;
    delete childEnv.GH_TOKEN;
    const cloneArgs = ["clone", "--depth", "1", "--no-recurse-submodules"];
    if (safeBranch) cloneArgs.push("--branch", safeBranch);
    cloneArgs.push("--", `https://github.com/${OWNER}/${repo}.git`, directory);
    const clone = spawnSync("git", cloneArgs, {
      encoding: "utf8",
      maxBuffer: 5 * 1024 * 1024,
      env: childEnv,
    });
    if (clone.error) return `could not run git for ${repo}: ${clone.error.message}`;
    if (clone.status !== 0) {
      return `git clone failed for ${repo}: ${(clone.stderr || "").trim()}`;
    }
    const validationArgs = ["plugin", "validate", directory];
    let validation = spawnSync("claude", validationArgs, {
      encoding: "utf8",
      maxBuffer: 5 * 1024 * 1024,
      env: childEnv,
    });
    if (validation.error?.code === "ENOENT" && process.platform === "win32") {
      validation = spawnSync("claude.cmd", validationArgs, {
        encoding: "utf8",
        maxBuffer: 5 * 1024 * 1024,
        env: childEnv,
      });
    }
    if (validation.error) {
      return `could not run claude plugin validate for ${repo}: ${validation.error.message}`;
    }
    if (validation.status !== 0) {
      const output = `${validation.stdout || ""}\n${validation.stderr || ""}`.trim();
      return `claude plugin validate failed for ${repo}: ${output}`;
    }
    return null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function checkOnline(catalog, options, errors, warnings) {
  for (const entry of catalog.plugins) {
    const repo = entry.source.repo.slice(OWNER.length + 1);
    let repoData;
    try {
      repoData = await getRepo(OWNER, repo, {
        token: options.token,
        apiBase: options.apiBase,
      });
    } catch (error) {
      errors.push(`Repository ${entry.source.repo} could not be read: ${error.message}.`);
      continue;
    }
    if (!repoData) {
      errors.push(`Repository ${entry.source.repo} does not exist or is not public.`);
      continue;
    }
    if (repoData.private || repoData.fork || repoData.archived || repoData.disabled) {
      errors.push(
        `Repository ${entry.source.repo} is not eligible: private=${repoData.private}, fork=${repoData.fork}, archived=${repoData.archived}, disabled=${repoData.disabled}.`,
      );
      continue;
    }

    let manifestResult;
    try {
      manifestResult = await getPluginManifest(OWNER, repo, {
        token: options.token,
        apiBase: options.apiBase,
      });
    } catch (error) {
      errors.push(`Repository ${entry.source.repo} could not be read: ${error.message}.`);
      continue;
    }
    if (!manifestResult.found) {
      errors.push(`Repository ${entry.source.repo} has no .claude-plugin/plugin.json.`);
      continue;
    }
    if (manifestResult.error) {
      errors.push(`Repository ${entry.source.repo} has an unreadable manifest: ${manifestResult.error}.`);
      continue;
    }

    let expected;
    try {
      expected = normalizeManifest(manifestResult.manifest, repo);
    } catch (error) {
      errors.push(`Repository ${entry.source.repo} has an invalid manifest: ${error.message}.`);
      continue;
    }
    if (expected.name !== entry.name) {
      errors.push(
        `Plugin name mismatch for ${entry.source.repo}: catalog says "${entry.name}", manifest says "${expected.name}".`,
      );
      continue;
    }
    if (stableStringify(expected) !== stableStringify(entry)) {
      warnings.push(
        `Catalog metadata for "${entry.name}" differs from ${entry.source.repo}; run npm run sync.`,
      );
    }

    if (options.validatePlugins) {
      const failure = await validatePluginRepo(repo, repoData.default_branch);
      if (failure) errors.push(failure);
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.validatePlugins && !options.online) {
    throw new Error("--validate-plugins requires --online");
  }
  if (options.online && !options.token) {
    console.error(
      "::warning::GITHUB_TOKEN is not set; unauthenticated GitHub API rate limits apply.",
    );
  }

  const catalogPath = resolve(options.root, CATALOG_PATH);
  const readmePath = resolve(options.root, README_PATH);
  const catalog = parseJson(await readFile(catalogPath, "utf8"), CATALOG_PATH);
  validateCatalogStructure(catalog);

  const readme = await readFile(readmePath, "utf8");
  const block = extractReadmeBlock(readme);
  const expectedBlock = buildReadmeBlock(catalog.plugins);
  const errors = [];
  const warnings = [];

  if (block !== expectedBlock) {
    errors.push("README.md catalog block is stale; run npm run sync.");
  }

  // Sync owns the generated table only. The normal PR checks enforce hand-written demo coverage.
  const demos = options.catalogOnly && !options.online && !options.checkDemos ? [] : demoLinks(readme, catalog.plugins);
  if (!options.catalogOnly || options.online || options.checkDemos) validateCompatibility(readme, catalog.plugins);
  if (options.online || options.checkDemos) {
    for (const demo of demos) {
      try { await checkDemo(demo, undefined, options.decodeGifs ? decodeGif : undefined); }
      catch (error) { errors.push(demo.name + " demo: " + error.message); }
    }
  }

  if (options.online) {
    await checkOnline(catalog, options, errors, warnings);
  }

  const failed = errors.length > 0 || (options.strict && warnings.length > 0);
  if (options.json) {
    console.log(JSON.stringify({ ok: !failed, errors, warnings }, null, 2));
  } else {
    for (const error of errors) annotation("error", error);
    for (const warning of warnings) annotation("warning", warning);
  }

  if (failed) {
    if (!options.json) {
      console.error(`${errors.length} error(s), ${warnings.length} warning(s).`);
    }
    process.exitCode = 1;
    return;
  }
  if (!options.json) {
    console.log(`Catalog validation passed (${warnings.length} warning(s)).`);
  }
}

main().catch((error) => {
  annotation("error", error.message);
  process.exitCode = 1;
});
