import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_DESCRIPTION,
  buildCatalog,
  buildReadmeBlock,
  buildSummaryMarkdown,
  diffEntries,
  escapeMarkdown,
  extractReadmeBlock,
  normalizeManifest,
  replaceReadmeBlock,
  sanitizeDescription,
  sanitizeDisplayName,
  sanitizeLicense,
  sanitizeTags,
  sanitizeText,
  serializeCatalog,
  stableStringify,
  validateCatalogStructure,
  validateRenames,
} from "../scripts/lib/catalog.mjs";

function entry(name, repo, overrides = {}) {
  return {
    name,
    displayName: name,
    description: `${name} description`,
    source: { source: "github", repo: `developingchet/${repo}` },
    author: { name: "developingchet" },
    homepage: `https://github.com/developingchet/${repo}`,
    repository: `https://github.com/developingchet/${repo}`,
    license: "MIT",
    tags: ["test"],
    ...overrides,
  };
}

function catalog(plugins, extra = {}) {
  return {
    name: "chet-plugins",
    description: "Claude Code plugins.",
    owner: { name: "developingchet", url: "https://github.com/developingchet" },
    plugins,
    ...extra,
  };
}

test("sanitizeText removes controls, bidi characters, and collapses whitespace", () => {
  assert.equal(sanitizeText("a\nb\tc\r\nd", 100), "a b c d");
  assert.equal(sanitizeText("a ‮ b ⁦ c", 100), "a b c");
  assert.equal(sanitizeText("x".repeat(MAX_DESCRIPTION + 50), MAX_DESCRIPTION).length, MAX_DESCRIPTION);
});

test("display name, description, tags, and license are sanitized", () => {
  assert.equal(sanitizeDisplayName("", "fallback"), "fallback");
  assert.equal(sanitizeDescription("  hello\nworld  "), "hello world");
  assert.deepEqual(sanitizeTags(["Claude Code", "claude-code", "Security!", "  "]), [
    "claude-code",
    "security",
  ]);
  assert.equal(sanitizeLicense("MIT"), "MIT");
  assert.equal(sanitizeLicense("not a license!"), undefined);
});

test("sanitizeLicense rejects non-strings and invalid identifiers", () => {
  assert.equal(sanitizeLicense(42), undefined);
  assert.equal(sanitizeLicense(["MIT"]), undefined);
  assert.equal(sanitizeLicense("MIT OR Apache-2.0"), "MIT OR Apache-2.0");
  assert.equal(sanitizeLicense("MIT/Apache"), undefined);
});

test("normalizeManifest requires a description and a valid license", () => {
  assert.throws(() => normalizeManifest({ name: "ok" }, "repo"), /no description/);
  assert.throws(() => normalizeManifest({ name: "ok", description: "d" }, "repo"), /no valid license/);
  assert.throws(
    () => normalizeManifest({ name: "ok", description: "d", license: 42 }, "repo"),
    /no valid license/,
  );
});

test("normalizeManifest rejects catalog markers in the display name", () => {
  assert.throws(
    () =>
      normalizeManifest(
        {
          name: "ok",
          displayName: "<!-- plugin-catalog:start -->",
          description: "d",
          license: "MIT",
        },
        "repo",
      ),
    /catalog marker/,
  );
});

test("display names are limited by code points, not UTF-16 units", () => {
  const result = normalizeManifest(
    { name: "ok", displayName: "😀".repeat(MAX_DESCRIPTION), description: "d", license: "MIT" },
    "repo",
  );
  assert.equal(Array.from(result.displayName).length, 100);
});

test("normalizeManifest derives a catalog entry and drops plugin-only fields", () => {
  const result = normalizeManifest(
    {
      name: "agy",
      displayName: "Antigravity (AGY)",
      description: "Delegate tasks.",
      license: "MIT",
      keywords: ["Claude Code", "Antigravity"],
      version: "9.9.9",
      engines: { "claude-code": ">=2.1.0" },
    },
    "claude-agy",
  );
  assert.deepEqual(result, {
    name: "agy",
    displayName: "Antigravity (AGY)",
    description: "Delegate tasks.",
    source: { source: "github", repo: "developingchet/claude-agy" },
    author: { name: "developingchet" },
    homepage: "https://github.com/developingchet/claude-agy",
    repository: "https://github.com/developingchet/claude-agy",
    license: "MIT",
    tags: ["claude-code", "antigravity"],
  });
  assert.equal("version" in result, false);
  assert.equal("engines" in result, false);
});

test("normalizeManifest rejects invalid names and repositories", () => {
  assert.throws(() => normalizeManifest({ name: "-bad" }, "repo"), /Plugin name/);
  assert.throws(() => normalizeManifest({ name: "ok" }, "../repo"), /Repository name/);
  assert.throws(() => normalizeManifest([], "repo"), /JSON object/);
});

test("validateCatalogStructure accepts a valid catalog", () => {
  assert.doesNotThrow(() => validateCatalogStructure(catalog([entry("a", "a"), entry("b", "b")])));
});

test("validateCatalogStructure rejects unsupported fields and pins", () => {
  assert.throws(() => validateCatalogStructure(catalog([entry("a", "a", { version: "1.0.0" })])), /unsupported field/);
  assert.throws(() => validateCatalogStructure(catalog([entry("a", "a", { engines: {} })])), /unsupported field/);
  assert.throws(
    () =>
      validateCatalogStructure(
        catalog([entry("a", "a", { source: { source: "github", repo: "developingchet/a", ref: "main" } })]),
      ),
    /must not pin/,
  );
  assert.throws(() => validateCatalogStructure(catalog([], { metadata: {} })), /unsupported top-level/);
});

test("validateCatalogStructure rejects duplicate names, duplicate repositories, and unsorted entries", () => {
  assert.throws(
    () => validateCatalogStructure(catalog([entry("a", "a"), entry("a", "b")])),
    /duplicate plugin name/,
  );
  assert.throws(
    () => validateCatalogStructure(catalog([entry("a", "a"), entry("b", "a")])),
    /duplicate source repository/,
  );
  assert.throws(
    () => validateCatalogStructure(catalog([entry("b", "b"), entry("a", "a")])),
    /sorted by name/,
  );
});

test("validateCatalogStructure rejects unknown source fields and malformed author data", () => {
  assert.throws(
    () =>
      validateCatalogStructure(
        catalog([
          entry("a", "a", {
            source: { source: "github", repo: "developingchet/a", foo: "bar" },
          }),
        ]),
      ),
    /unsupported field/,
  );
  assert.throws(
    () => validateCatalogStructure(catalog([entry("a", "a", { author: {} })])),
    /author.name/,
  );
  assert.throws(
    () => validateCatalogStructure(catalog([entry("a", "a", { displayName: "   " })])),
    /must not be empty/,
  );
});

test("validateCatalogStructure rejects control characters and catalog markers", () => {
  assert.throws(
    () => validateCatalogStructure(catalog([entry("a", "a", { description: "bad‮text" })])),
    /invisible or formatting/,
  );
  assert.throws(
    () => validateCatalogStructure(catalog([entry("a", "a", { description: "bad <!-- plugin-catalog:end -->" })])),
    /catalog marker/,
  );
});

test("validateCatalogStructure rejects duplicate repositories regardless of case", () => {
  assert.throws(
    () => validateCatalogStructure(catalog([entry("a", "Repo"), entry("b", "repo")])),
    /duplicate source repository/,
  );
});

test("validateRenames accepts chains and null targets", () => {
  assert.doesNotThrow(() => validateRenames({ old: "a", older: "old", gone: null }, ["a"]));
  assert.doesNotThrow(() => validateRenames({ old: "a" }, ["a"]));
  assert.throws(() => validateRenames({ old: "missing" }, ["a"]), /not an active plugin/);
  assert.throws(() => validateRenames({ a: "b", b: "a" }, ["a"]), /also an active plugin/);
  assert.throws(() => validateRenames({ x: "y", y: "x" }, ["a"]), /cycles/);
});

test("buildCatalog preserves the description and renames", () => {
  const result = buildCatalog(catalog([], { renames: { old: "a" } }), [entry("a", "a")]);
  assert.equal(result.description, "Claude Code plugins.");
  assert.deepEqual(result.renames, { old: "a" });
  assert.equal(serializeCatalog(result).endsWith("\n"), true);
});

test("buildReadmeBlock escapes Markdown and HTML", () => {
  const block = buildReadmeBlock([
    entry("a", "a", {
      displayName: "A | B",
      description: "Use <script> [x](https://evil.example) `code` *star* _under_ & <!-- plugin-catalog:end -->",
    }),
  ]);
  assert.match(block, /\*\*a\*\* \(A \\\| B\)/);
  assert.match(block, /&lt;script&gt;/);
  assert.match(block, /\\\[x\\\]/);
  assert.match(block, /\\`code\\`/);
  assert.match(block, /&amp;/);
  assert.equal(block.includes("<!-- plugin-catalog:end -->"), false);
});

test("README blocks are extracted and replaced only with exactly one marker pair", () => {
  const readme = `# Title\n<!-- plugin-catalog:start -->\nold\n<!-- plugin-catalog:end -->\n`;
  assert.equal(extractReadmeBlock(readme), "old");
  assert.equal(
    replaceReadmeBlock(readme, "new"),
    "# Title\n<!-- plugin-catalog:start -->\nnew\n<!-- plugin-catalog:end -->\n",
  );
  assert.throws(() => extractReadmeBlock("# no markers"), /exactly one/);
  assert.throws(
    () => extractReadmeBlock("<!-- plugin-catalog:start -->\n<!-- plugin-catalog:end -->\n<!-- plugin-catalog:end -->"),
    /exactly one/,
  );
});

test("README blocks tolerate CRLF line endings", () => {
  const readme = "# Title\r\n<!-- plugin-catalog:start -->\r\nold\r\n<!-- plugin-catalog:end -->\r\n";
  assert.equal(extractReadmeBlock(readme), "old");
  assert.equal(
    replaceReadmeBlock(readme, "new"),
    "# Title\n<!-- plugin-catalog:start -->\nnew\n<!-- plugin-catalog:end -->\n",
  );
});

test("diffEntries reports additions, removals, and changed fields", () => {
  const before = [entry("a", "a"), entry("b", "b")];
  const after = [entry("a", "a", { description: "changed" }), entry("c", "c")];
  assert.deepEqual(diffEntries(before, after), {
    added: ["c"],
    removed: ["b"],
    updated: [{ name: "a", fields: ["description"] }],
  });
});

test("buildSummaryMarkdown includes generated-table refresh notes", () => {
  const summary = buildSummaryMarkdown(
    { added: [], removed: [], updated: [] },
    [],
    ["The generated README table was refreshed."],
  );
  assert.match(summary, /generated README table/);
  assert.match(summary, /Added: none/);
});

test("stableStringify ignores object key order", () => {
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }));
});

test("escapeMarkdown covers table and HTML metacharacters", () => {
  assert.equal(escapeMarkdown("a|b<c>d[e]f`g`*h*_i_&j\\k"), "a\\|b&lt;c&gt;d\\[e\\]f\\`g\\`\\*h\\*\\_i\\_&amp;j\\\\k");
});

// Word joiner, invisible plus, soft hyphen, two tag characters, private use, unassigned,
// a variation selector, a Hangul filler and a lone surrogate.
const INVISIBLE = [0x2060, 0x2064, 0x00ad, 0xe0041, 0xe007f, 0xe000, 0x0378, 0xfe0f, 0x3164, 0xd800];

test("invisible and format characters are stripped from names and descriptions", () => {
  for (const code of INVISIBLE) {
    const hidden = "Fi" + String.fromCodePoint(code) + "ne.";
    const result = normalizeManifest(
      { name: "ok", displayName: hidden, description: hidden, license: "MIT", keywords: [hidden] },
      "repo",
    );
    const label = "code point " + code.toString(16);
    assert.equal(result.description, "Fine.", label);
    assert.equal(result.displayName, "Fine.", label);
    assert.deepEqual(result.tags, ["fine"], label);
  }
});

test("a catalog holding invisible characters fails validation", () => {
  for (const code of INVISIBLE) {
    const hidden = "Fine." + String.fromCodePoint(code);
    for (const overrides of [{ description: hidden }, { displayName: hidden }]) {
      assert.throws(
        () => validateCatalogStructure(catalog([entry("a", "a", overrides)])),
        /invisible or formatting/,
        "code point " + code.toString(16),
      );
    }
  }
});

test("visible non-ASCII text survives sanitizing", () => {
  const text = "Café, 東京, Ω and 😀.";
  assert.equal(sanitizeDescription(text), text);
});
