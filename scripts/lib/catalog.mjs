export const MARKETPLACE_NAME = "chet-plugins";
export const OWNER = "developingchet";
export const OWNER_URL = `https://github.com/${OWNER}`;
export const DEFAULT_DESCRIPTION = "Claude Code plugins by developingchet.";
export const CATALOG_PATH = ".claude-plugin/marketplace.json";
export const README_PATH = "README.md";
export const README_START = "<!-- plugin-catalog:start -->";
export const README_END = "<!-- plugin-catalog:end -->";

export const MAX_DESCRIPTION = 500;
export const MAX_DISPLAY_NAME = 100;
export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 32;

const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/;
const REPO_NAME_RE = /^[A-Za-z0-9._-]+$/;
const LICENSE_RE = /^[A-Za-z0-9.+() -]{1,64}$/;
const TAG_RE = /^[a-z0-9._-]{1,32}$/;

// Control characters other than tab and line breaks, plus code points a reader of the
// catalog cannot see: format characters (bidirectional overrides, zero width joiners,
// tags, soft hyphen), private use, unassigned, lone surrogates and default ignorables.
const UNSAFE_TEXT_SOURCE =
  "[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f" +
  "\\p{Cf}\\p{Co}\\p{Cn}\\p{Cs}\\p{Default_Ignorable_Code_Point}]";
const UNSAFE_TEXT_RE = new RegExp(UNSAFE_TEXT_SOURCE, "u");
const UNSAFE_TEXT_GLOBAL_RE = new RegExp(UNSAFE_TEXT_SOURCE, "gu");
const LINE_BREAK_RE = new RegExp(
  `[${[0x000d, 0x000a, 0x2028, 0x2029].map((code) => String.fromCodePoint(code)).join("")}]`,
);

const ENTRY_FIELDS = new Set([
  "name",
  "displayName",
  "description",
  "source",
  "author",
  "homepage",
  "repository",
  "license",
  "tags",
]);

const TOP_LEVEL_FIELDS = new Set(["name", "description", "owner", "plugins", "renames"]);

function assertPlainObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object`);
  }
}

function assertCleanText(value, label) {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string`);
  }
  if (UNSAFE_TEXT_RE.test(value)) {
    throw new Error(`${label} contains control, invisible or formatting characters`);
  }
  if (LINE_BREAK_RE.test(value)) {
    throw new Error(`${label} contains a line break`);
  }
  if (value.includes(README_START) || value.includes(README_END)) {
    throw new Error(`${label} contains a catalog marker`);
  }
}

export function sanitizeText(value, maxLength) {
  if (typeof value !== "string") return "";
  const text = value
    .normalize("NFC")
    .replace(UNSAFE_TEXT_GLOBAL_RE, "")
    .replace(/\s+/g, " ")
    .trim();
  const characters = Array.from(text);
  return characters.length > maxLength
    ? characters.slice(0, maxLength).join("").trimEnd()
    : text;
}

export function sanitizeDisplayName(value, fallback) {
  return sanitizeText(value, MAX_DISPLAY_NAME) || fallback;
}

export function sanitizeDescription(value) {
  return sanitizeText(value, MAX_DESCRIPTION);
}

export function sanitizeTags(keywords) {
  if (!Array.isArray(keywords)) return [];
  const seen = new Set();
  for (const raw of keywords) {
    if (typeof raw !== "string") continue;
    const tag = sanitizeText(raw, MAX_TAG_LENGTH)
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/[^a-z0-9._-]/g, "")
      .replace(/^[-.]+|[-.]+$/g, "");
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    if (seen.size >= MAX_TAGS) break;
  }
  return [...seen];
}

export function sanitizeLicense(value) {
  const text = sanitizeText(value, 64);
  return text.length > 0 && LICENSE_RE.test(text) ? text : undefined;
}

export function validatePluginName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 128) {
    throw new Error(`Invalid plugin name: ${JSON.stringify(name)}`);
  }
  if (!PLUGIN_NAME_RE.test(name) || name === "." || name.includes("..")) {
    throw new Error(
      `Plugin name must use lowercase letters, digits, ".", "_", or "-", start with a letter or digit, and must not contain "..": ${JSON.stringify(name)}`,
    );
  }
  return name;
}

export function validateRepoName(repo) {
  if (typeof repo !== "string" || repo.length === 0 || repo.length > 100) {
    throw new Error(`Invalid repository name: ${JSON.stringify(repo)}`);
  }
  if (!REPO_NAME_RE.test(repo) || repo === "." || repo === ".." || repo.includes("..")) {
    throw new Error(
      `Repository name must use letters, digits, ".", "_", or "-" and must not contain "..": ${JSON.stringify(repo)}`,
    );
  }
  return repo;
}

export function repoUrl(repo) {
  return `${OWNER_URL}/${validateRepoName(repo)}`;
}

function assertNoCatalogMarker(value, label) {
  if (value.includes(README_START) || value.includes(README_END)) {
    throw new Error(`${label} contains a catalog marker`);
  }
}

export function normalizeManifest(manifest, repo) {
  assertPlainObject(manifest, `Plugin manifest for ${repo}`);
  const name = validatePluginName(manifest.name);
  const validatedRepo = validateRepoName(repo);
  const displayName = sanitizeDisplayName(manifest.displayName, name);
  const description = sanitizeDescription(manifest.description);
  const license = sanitizeLicense(manifest.license);
  assertNoCatalogMarker(displayName, `Plugin ${name} displayName`);
  assertNoCatalogMarker(description, `Plugin ${name} description`);
  if (!description) throw new Error(`Plugin ${name} has no description`);
  if (!license) throw new Error(`Plugin ${name} has no valid license`);

  const entry = {
    name,
    displayName,
    description,
    source: { source: "github", repo: `${OWNER}/${validatedRepo}` },
    author: { name: OWNER },
    homepage: repoUrl(validatedRepo),
    repository: repoUrl(validatedRepo),
    license,
  };
  const tags = sanitizeTags(manifest.keywords);
  if (tags.length > 0) entry.tags = tags;
  return entry;
}

export function sortEntries(entries) {
  return [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function validateRenames(renames, pluginNames) {
  if (renames === undefined) return;
  assertPlainObject(renames, "marketplace renames");
  const names = new Set(pluginNames);
  for (const [oldName, target] of Object.entries(renames)) {
    validatePluginName(oldName);
    if (names.has(oldName)) {
      throw new Error(`renames key "${oldName}" is also an active plugin name`);
    }
    if (target !== null && typeof target !== "string") {
      throw new Error(`renames["${oldName}"] must be a string or null`);
    }
    if (target !== null) validatePluginName(target);
  }
  for (const oldName of Object.keys(renames)) {
    let current = renames[oldName];
    const seen = new Set();
    for (let step = 0; step < 100; step += 1) {
      if (current === null) break;
      if (seen.has(current)) {
        throw new Error(`renames chain from "${oldName}" cycles`);
      }
      seen.add(current);
      if (!Object.hasOwn(renames, current)) {
        if (!names.has(current)) {
          throw new Error(
            `renames["${oldName}"] resolves to "${current}", which is not an active plugin`,
          );
        }
        break;
      }
      current = renames[current];
    }
    if (current !== null && !names.has(current)) {
      throw new Error(`renames["${oldName}"] does not resolve to null or an active plugin`);
    }
  }
}

export function validateCatalogStructure(catalog) {
  assertPlainObject(catalog, "marketplace.json");
  for (const key of Object.keys(catalog)) {
    if (!TOP_LEVEL_FIELDS.has(key)) {
      throw new Error(`marketplace.json has an unsupported top-level field "${key}"`);
    }
  }
  if (catalog.name !== MARKETPLACE_NAME) {
    throw new Error(`marketplace name must be "${MARKETPLACE_NAME}"`);
  }
  if (catalog.description !== undefined) {
    assertCleanText(catalog.description, "marketplace description");
    if (Array.from(catalog.description).length > MAX_DESCRIPTION) {
      throw new Error(`marketplace description must be at most ${MAX_DESCRIPTION} characters`);
    }
  }
  assertPlainObject(catalog.owner, "marketplace owner");
  for (const key of Object.keys(catalog.owner)) {
    if (!["name", "url", "email"].includes(key)) {
      throw new Error(`marketplace owner has an unsupported field "${key}"`);
    }
  }
  if (catalog.owner.name !== OWNER) {
    throw new Error(`marketplace owner.name must be "${OWNER}"`);
  }
  if (catalog.owner.url !== undefined && catalog.owner.url !== OWNER_URL) {
    throw new Error(`marketplace owner.url must be "${OWNER_URL}"`);
  }
  if (catalog.owner.email !== undefined && typeof catalog.owner.email !== "string") {
    throw new Error("marketplace owner.email must be a string");
  }
  if (!Array.isArray(catalog.plugins)) {
    throw new Error("marketplace plugins must be an array");
  }

  const names = new Set();
  const repos = new Set();
  for (const entry of catalog.plugins) {
    assertPlainObject(entry, "plugin entry");
    for (const key of Object.keys(entry)) {
      if (!ENTRY_FIELDS.has(key)) {
        throw new Error(`plugin "${entry.name ?? "?"}" has an unsupported field "${key}"`);
      }
    }
    validatePluginName(entry.name);
    if (names.has(entry.name)) {
      throw new Error(`duplicate plugin name "${entry.name}"`);
    }
    names.add(entry.name);

    assertPlainObject(entry.source, `plugin "${entry.name}" source`);
    if ("ref" in entry.source || "sha" in entry.source) {
      throw new Error(`plugin "${entry.name}" must not pin source.ref or source.sha`);
    }
    for (const key of Object.keys(entry.source)) {
      if (key !== "source" && key !== "repo") {
        throw new Error(`plugin "${entry.name}" source has an unsupported field "${key}"`);
      }
    }
    if (entry.source.source !== "github") {
      throw new Error(`plugin "${entry.name}" must use a github source`);
    }
    if (typeof entry.source.repo !== "string" || !entry.source.repo.startsWith(`${OWNER}/`)) {
      throw new Error(`plugin "${entry.name}" source.repo must start with "${OWNER}/"`);
    }
    const repo = entry.source.repo.slice(OWNER.length + 1);
    validateRepoName(repo);
    const repoKey = repo.toLowerCase();
    if (repos.has(repoKey)) {
      throw new Error(`duplicate source repository "${entry.source.repo}"`);
    }
    repos.add(repoKey);

    if (entry.displayName !== undefined) {
      assertCleanText(entry.displayName, `plugin "${entry.name}" displayName`);
      if (entry.displayName.trim() === "") {
        throw new Error(`plugin "${entry.name}" displayName must not be empty`);
      }
      if (Array.from(entry.displayName).length > MAX_DISPLAY_NAME) {
        throw new Error(`plugin "${entry.name}" displayName is too long`);
      }
    }
    if (entry.author !== undefined) {
      assertPlainObject(entry.author, `plugin "${entry.name}" author`);
      for (const key of Object.keys(entry.author)) {
        if (!["name", "email", "url"].includes(key)) {
          throw new Error(`plugin "${entry.name}" author has an unsupported field "${key}"`);
        }
      }
      if (entry.author.name !== OWNER) {
        throw new Error(`plugin "${entry.name}" author.name must be "${OWNER}"`);
      }
      if (typeof entry.author.email !== "undefined" && typeof entry.author.email !== "string") {
        throw new Error(`plugin "${entry.name}" author.email must be a string`);
      }
      if (typeof entry.author.url !== "undefined" && typeof entry.author.url !== "string") {
        throw new Error(`plugin "${entry.name}" author.url must be a string`);
      }
    }
    if (typeof entry.description !== "string" || entry.description.length === 0) {
      throw new Error(`plugin "${entry.name}" description must be a non-empty string`);
    }
    assertCleanText(entry.description, `plugin "${entry.name}" description`);
    if (Array.from(entry.description).length > MAX_DESCRIPTION) {
      throw new Error(`plugin "${entry.name}" description is too long`);
    }
    if (entry.homepage !== undefined && entry.homepage !== repoUrl(repo)) {
      throw new Error(`plugin "${entry.name}" homepage must be "${repoUrl(repo)}"`);
    }
    if (entry.repository !== undefined && entry.repository !== repoUrl(repo)) {
      throw new Error(`plugin "${entry.name}" repository must be "${repoUrl(repo)}"`);
    }
    if (typeof entry.license !== "string" || !LICENSE_RE.test(entry.license)) {
      throw new Error(`plugin "${entry.name}" license must be a valid SPDX-like identifier`);
    }
    if (entry.tags !== undefined) {
      if (!Array.isArray(entry.tags)) {
        throw new Error(`plugin "${entry.name}" tags must be an array`);
      }
      if (entry.tags.length > MAX_TAGS) {
        throw new Error(`plugin "${entry.name}" has too many tags`);
      }
      for (const tag of entry.tags) {
        if (typeof tag !== "string" || !TAG_RE.test(tag)) {
          throw new Error(`plugin "${entry.name}" has an invalid tag ${JSON.stringify(tag)}`);
        }
      }
      if (new Set(entry.tags).size !== entry.tags.length) {
        throw new Error(`plugin "${entry.name}" has duplicate tags`);
      }
    }
  }

  validateRenames(catalog.renames, names);

  const sortedNames = sortEntries(catalog.plugins).map((entry) => entry.name);
  const actualNames = catalog.plugins.map((entry) => entry.name);
  if (JSON.stringify(sortedNames) !== JSON.stringify(actualNames)) {
    throw new Error("marketplace plugins must be sorted by name");
  }
  return catalog;
}

export function buildCatalog(existingCatalog, entries) {
  const catalog = {
    name: MARKETPLACE_NAME,
    description: sanitizeDescription(existingCatalog.description) || DEFAULT_DESCRIPTION,
    owner: { name: OWNER, url: OWNER_URL },
  };
  if (
    existingCatalog.renames !== undefined &&
    Object.keys(existingCatalog.renames).length > 0
  ) {
    catalog.renames = { ...existingCatalog.renames };
  }
  catalog.plugins = sortEntries(entries);
  validateCatalogStructure(catalog);
  return catalog;
}

export function serializeCatalog(catalog) {
  return `${JSON.stringify(catalog, null, 2)}\n`;
}

export function parseJson(text, source) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${source}: invalid JSON: ${error.message}`);
  }
}

export function escapeMarkdown(value) {
  return value
    .replace(new RegExp(LINE_BREAK_RE.source, "g"), " ")
    .replace(/&/g, "&amp;")
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "\\|")
    .replace(/`/g, "\\`")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/~/g, "\\~");
}

export function buildReadmeBlock(entries) {
  const lines = ["| Plugin | Description | Repository |", "| --- | --- | --- |"];
  for (const entry of sortEntries(entries)) {
    const repo = entry.source.repo;
    const url = `https://github.com/${repo}`;
    const description = entry.description ? escapeMarkdown(entry.description) : "—";
    const label =
      entry.displayName && entry.displayName !== entry.name
        ? `**${escapeMarkdown(entry.name)}** (${escapeMarkdown(entry.displayName)})`
        : `**${escapeMarkdown(entry.name)}**`;
    lines.push(
      `| ${label} | ${description} | [${escapeMarkdown(repo)}](${url}) |`,
    );
  }
  return lines.join("\n");
}

function markerIndexes(readme, marker) {
  const first = readme.indexOf(marker);
  if (first === -1) return [];
  const second = readme.indexOf(marker, first + marker.length);
  return second === -1 ? [first] : [first, second];
}

export function extractReadmeBlock(readme) {
  const normalized = readme.replace(/\r\n?/g, "\n");
  if (markerIndexes(normalized, README_START).length !== 1) {
    throw new Error(`README.md must contain exactly one ${README_START} marker`);
  }
  if (markerIndexes(normalized, README_END).length !== 1) {
    throw new Error(`README.md must contain exactly one ${README_END} marker`);
  }
  const start = normalized.indexOf(README_START);
  const end = normalized.indexOf(README_END);
  if (end < start) {
    throw new Error("README.md catalog end marker appears before its start marker");
  }
  return normalized.slice(start + README_START.length, end).trim();
}

export function replaceReadmeBlock(readme, block) {
  const normalized = readme.replace(/\r\n?/g, "\n");
  extractReadmeBlock(normalized);
  const start = normalized.indexOf(README_START);
  const end = normalized.indexOf(README_END);
  return `${normalized.slice(0, start + README_START.length)}\n${block}\n${normalized.slice(end)}`;
}

export function diffEntries(oldEntries, newEntries) {
  const oldByName = new Map(oldEntries.map((entry) => [entry.name, entry]));
  const newByName = new Map(newEntries.map((entry) => [entry.name, entry]));
  const added = [...newByName.keys()].filter((name) => !oldByName.has(name)).sort();
  const removed = [...oldByName.keys()].filter((name) => !newByName.has(name)).sort();
  const updated = [];
  for (const [name, next] of newByName) {
    const previous = oldByName.get(name);
    if (!previous || stableStringify(previous) === stableStringify(next)) continue;
    const fields = [...new Set([...Object.keys(previous), ...Object.keys(next)])]
      .filter((key) => stableStringify(previous[key]) !== stableStringify(next[key]))
      .sort();
    updated.push({ name, fields });
  }
  updated.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { added, removed, updated };
}

function formatList(names) {
  return names.length === 0 ? "none" : names.join(", ");
}

function formatUpdates(updates) {
  return updates.length === 0
    ? "none"
    : updates.map((update) => `${update.name} (${update.fields.join(", ")})`).join(", ");
}

function formatListMarkdown(names) {
  return names.length === 0 ? "none" : names.map(escapeMarkdown).join(", ");
}

function formatUpdatesMarkdown(updates) {
  return updates.length === 0
    ? "none"
    : updates
        .map(
          (update) =>
            `${escapeMarkdown(update.name)} (${update.fields.map(escapeMarkdown).join(", ")})`,
        )
        .join(", ");
}

export function buildSummaryMarkdown(changes, warnings = [], notes = []) {
  const lines = [
    "## Catalog changes",
    "",
    `Added: ${formatListMarkdown(changes.added)}`,
    `Removed: ${formatListMarkdown(changes.removed)}`,
    `Updated: ${formatUpdatesMarkdown(changes.updated)}`,
  ];
  if (notes.length > 0) {
    lines.push("", ...notes.map((note) => `- ${escapeMarkdown(sanitizeText(note, 300))}`));
  }
  const cleanWarnings = warnings
    .map((warning) => escapeMarkdown(sanitizeText(warning, 300)))
    .filter(Boolean);
  if (cleanWarnings.length > 0) {
    lines.push("", "### Warnings", ...cleanWarnings.map((warning) => `- ${warning}`));
  }
  lines.push(
    "",
    "Validation: unit tests, offline catalog checks, and `claude plugin validate . --strict`.",
  );
  if (changes.added.length || changes.removed.length) {
    lines.push("", "### Manual README checks before merge", "");
    for (const [action, names] of [["Add", changes.added], ["Remove", changes.removed]]) {
      for (const name of names) {
        lines.push("- [ ] " + action + " the demo, requirements and compatibility rows for " + escapeMarkdown(name) + ".");
      }
    }
    lines.push(
      "- [ ] Run `npm test`, `npm run validate` and `node scripts/validate-catalog.mjs --decode-gifs --strict`.",
      "- [ ] Confirm the full Validate catalog workflow passes on the final PR commit.",
    );
  }
  if (changes.removed.length > 0) {
    lines.push(
      "",
      "Before merging a removal, decide whether to add a `renames` entry mapping the old name to `null`.",
    );
  }
  return `${lines.join("\n")}\n`;
}

export function buildCommitMessage(changes, notes = []) {
  return [
    "chore(catalog): refresh plugin catalog",
    "",
    ...notes,
    ...(notes.length > 0 ? [""] : []),
    `Added: ${formatList(changes.added)}`,
    `Removed: ${formatList(changes.removed)}`,
    `Updated: ${formatUpdates(changes.updated)}`,
    "",
  ].join("\n");
}

export function planSync({ existingCatalog, repos, manifests, allowMassRemoval = false }) {
  validateCatalogStructure(existingCatalog);
  if (!Array.isArray(repos)) throw new Error("repos must be an array");
  if (!(manifests instanceof Map)) throw new Error("manifests must be a Map");

  const existingEntries = existingCatalog.plugins;
  const existingByRepo = new Map(
    existingEntries.map((entry) => [
      entry.source.repo.slice(OWNER.length + 1).toLowerCase(),
      entry,
    ]),
  );
  const catalogedRepos = new Set(existingByRepo.keys());
  const discovered = new Map();
  const discoveredByRepo = new Map();
  const seenRepos = new Set();
  const warnings = [];

  for (const repo of repos) {
    if (!repo || typeof repo.name !== "string") {
      throw new Error("repository listing contained an entry without a name");
    }
    const repoKey = repo.name.toLowerCase();
    if (repoKey === "claude-marketplace") continue;
    validateRepoName(repo.name);
    if (seenRepos.has(repoKey)) {
      throw new Error(`repository "${repo.name}" appeared twice in the listing`);
    }
    seenRepos.add(repoKey);

    const result = manifests.get(repo.name);
    if (!result) {
      throw new Error(`no manifest result was fetched for repository "${repo.name}"`);
    }
    if (!result.found) {
      if (catalogedRepos.has(repoKey)) {
        warnings.push(`Cataloged plugin in ${repo.name} has no .claude-plugin/plugin.json; removing it.`);
      }
      continue;
    }
    if (result.error) {
      if (catalogedRepos.has(repoKey)) {
        throw new Error(`Cataloged plugin repository ${repo.name} has an invalid manifest: ${result.error}`);
      }
      warnings.push(`Skipped ${repo.name}: ${result.error}`);
      continue;
    }

    let entry;
    try {
      entry = normalizeManifest(result.manifest, repo.name);
    } catch (error) {
      if (catalogedRepos.has(repoKey)) {
        throw new Error(`Cataloged plugin repository ${repo.name} has an invalid manifest: ${error.message}`);
      }
      warnings.push(`Skipped ${repo.name}: ${error.message}`);
      continue;
    }

    if (discovered.has(entry.name)) {
      throw new Error(
        `Duplicate plugin name "${entry.name}" in ${discovered.get(entry.name).repo} and ${repo.name}`,
      );
    }
    discovered.set(entry.name, { entry, repo: repo.name });
    discoveredByRepo.set(repoKey, entry);
  }

  for (const [repoKey, oldEntry] of existingByRepo) {
    const next = discoveredByRepo.get(repoKey);
    if (next && next.name !== oldEntry.name) {
      throw new Error(
        `Plugin name changed in ${oldEntry.source.repo} from "${oldEntry.name}" to "${next.name}"; update the catalog and add a renames mapping manually.`,
      );
    }
  }

  const entries = sortEntries([...discovered.values()].map(({ entry }) => entry));
  const changes = diffEntries(existingEntries, entries);
  if (!allowMassRemoval && existingEntries.length > 0) {
    if (entries.length === 0 || changes.removed.length > existingEntries.length / 2) {
      throw new Error(
        `Refusing to remove ${changes.removed.length} of ${existingEntries.length} plugins without --allow-mass-removal`,
      );
    }
  }

  const catalog = buildCatalog(existingCatalog, entries);
  return { catalog, entries, changes, warnings };
}
