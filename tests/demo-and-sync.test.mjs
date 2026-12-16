import test from "node:test";
import assert from "node:assert/strict";
import { validateCompatibility, demoLinks, animatedGif, checkDemo } from "../scripts/lib/demos.mjs";
import { readFileSync } from "node:fs";
import { buildSummaryMarkdown, buildReadmeBlock, extractReadmeBlock } from "../scripts/lib/catalog.mjs";
import { reconcileCatalogPr, botCatalogPr, generatedOnly, cleanSync } from "../scripts/lib/catalog-pr.mjs";

const plugins = [{ name: "demo", source: { repo: "owner/plugin" } }];
const row = "| Demo | [Watch](https://github.com/owner/plugin/blob/main/demos/scenarios/example.md) |";
const section = "## See the plugins in action\n";
test("demo ownership, completeness, uniqueness and documented exceptions", () => {
  assert.equal(demoLinks(section + row, plugins).length, 1);
  for (const bad of ["", row + "\n" + row, row.replace("owner", "other"), row.replace("Demo", "Absent"), row.replace("main", "../main")]) {
    assert.throws(() => demoLinks(section + bad, plugins));
  }
  assert.deepEqual(demoLinks(section + "| Demo | No demo — still in development |", plugins), []);
});

test("a walkthrough must have an animated GIF in the same repository and ref", async () => {
  const [link] = demoLinks(section + row, plugins);
  const header = "47494638396101000100800000000000ffffff";
  const frame = "2c0000000001000100000202440100";
  const gif = Buffer.from(header + frame + frame + "3b", "hex");
  assert.ok(animatedGif(gif));
  const noPalette = "47494638396101000100000000";
  assert.equal(animatedGif(Buffer.from(noPalette + frame + frame + "3b", "hex")), false);
  const outside = Buffer.from(gif);
  outside.writeUInt16LE(1, header.length / 2 + 1);
  assert.equal(animatedGif(outside), false);
  const huge = Buffer.from(gif);
  huge.writeUInt16LE(65535, 6);
  huge.writeUInt16LE(65535, 8);
  assert.equal(animatedGif(huge), false);
  assert.equal(animatedGif(gif.subarray(0, -1)), false);
  assert.equal(animatedGif(Buffer.from(header + frame + "3b", "hex")), false);
  const fetchPage = async url => url.endsWith(".gif") ? gif : Buffer.from("![Watch](../demo.gif)");
  await checkDemo(link, fetchPage);
  await assert.rejects(checkDemo(link, fetchPage, bytes => {
    assert.deepEqual(bytes, gif);
    throw new Error("decoder rejected pixels");
  }), /decoder rejected pixels/);
  await assert.rejects(checkDemo(link, async () => Buffer.from("![Watch](https://example.com/x.gif)")));
  await assert.rejects(checkDemo(link, async () => Buffer.from("![Watch](../bad.gif)")));
});

test("only a same-repo bot refresh with one generated commit is eligible for retirement", () => {
  const repo = { full_name: "owner/catalog" };
  const user = { type: "Bot", login: "github-actions[bot]" };
  const head = { repo, ref: "catalog/update", sha: "a".repeat(40) };
  const pr = { state: "open", user, head, base: { ref: "main", repo }, title: "chore(catalog): refresh plugin catalog", changed_files: 1 };
  assert.ok(botCatalogPr(pr, repo.full_name));
  for (const patch of [{ user: {} }, { head: { ...head, repo: { full_name: "fork/catalog" } } }, { base: { repo, ref: "dev" } }]) {
    assert.equal(botCatalogPr({ ...pr, ...patch }, repo.full_name), false);
  }
  const commit = { sha: head.sha, parents: [{}], author: user, committer: user };
  const files = [{ filename: "README.md", status: "modified" }];
  assert.ok(generatedOnly(pr, [commit], files));
  assert.equal(generatedOnly(pr, [{ ...commit, author: {} }], files), false);
  assert.equal(generatedOnly(pr, [commit, commit], files), false);
  assert.equal(generatedOnly(pr, [commit], [{ filename: "scripts/tool", status: "modified" }]), false);
});

test("a no-op with discovery warnings never retires a PR", () => {
  const result = { changed: false, warnings: [], added: [], removed: [], updated: [] };
  assert.equal(cleanSync(result), true);
  assert.equal(cleanSync({ ...result, warnings: ["temporary failure"] }), false);
  assert.equal(cleanSync({ ...result, changed: true }), false);
  assert.equal(cleanSync({ changed: false }), false);
});

test("a recovered plugin retires only the unchanged bot removal PR", () => {
  const catalog = JSON.parse(readFileSync(new URL("../.claude-plugin/marketplace.json", import.meta.url)));
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  catalog.plugins.pop();
  const stale = readme.replace(extractReadmeBlock(readme), buildReadmeBlock(catalog.plugins));
  const result = { changed: false, warnings: [], added: [], removed: [], updated: [] };
  const repo = { full_name: "owner/catalog" };
  const bot = { type: "Bot", login: "github-actions[bot]" };
  const main = "b".repeat(40);
  const head = { repo, ref: "catalog/update", sha: "a".repeat(40) };
  const pr = { number: 17, state: "open", user: bot, head, base: { ref: "main", repo, sha: main },
    title: "chore(catalog): refresh plugin catalog", changed_files: 2 };
  for (const scenario of ["normal", "edited", "moved", "incomplete", "changed base"]) {
    const writes = [];
    let snapshots = 0;
    const api = (route, ...args) => {
      if (args.length) { writes.push([route, ...args]); return {}; }
      if (route.startsWith("pulls?")) return [pr];
      if (route === "pulls/17") {
        snapshots++;
        if (snapshots === 2 && scenario === "moved") return { ...pr, head: { ...head, sha: main } };
        if (scenario === "changed base") return { ...pr, base: { ...pr.base, sha: head.sha } };
        return pr;
      }
      if (route.endsWith("/commits")) return [{ sha: head.sha, parents: [{ sha: main }], author: bot, committer: bot }];
      if (route.endsWith("/files")) return [".claude-plugin/marketplace.json", "README.md"].map(filename => ({ filename, status: "modified" }));
      const encoded = text => ({ content: Buffer.from(text).toString("base64") });
      if (route === "contents/.claude-plugin/marketplace.json?ref=" + head.sha) return encoded(JSON.stringify(catalog));
      if (route === "contents/README.md?ref=" + main) return encoded(readme);
      if (route === "contents/README.md?ref=" + head.sha) return encoded(scenario === "edited" ? stale + "manual edit" : stale);
      assert.fail(route);
    };
    const input = scenario === "incomplete" ? { ...result, warnings: ["missing repository"] } : result;
    const closed = reconcileCatalogPr(input, repo.full_name, main, api);
    assert.deepEqual(closed, scenario === "normal" ? [17] : []);
    assert.deepEqual(writes, scenario === "normal" ? [["pulls/17", "-X", "PATCH", "-f", "state=closed"]] : []);
  }
});

test("compatibility lists each catalog plugin once with a tested version and first check", () => {
  const heading = "## Compatibility and first check\n";
  const line = "| `demo` | 2.1.337 | Windows | Check status |\n";
  validateCompatibility(heading + line, plugins);
  for (const bad of ["", line + line, line.replace("2.1.337", "latest"), line.replace("demo", "unknown")]) {
    assert.throws(() => validateCompatibility(heading + bad, plugins));
  }
});

test("manual tables use the catalog name independently of the display label", () => {
  for (const name of ["tool.v2", "tool_v2", "tool-v2", "tool..v2", "_tool", "a".repeat(129)]) {
    const entries = [{ name, source: plugins[0].source }];
    const demos = () => demoLinks(section + row.replace("Demo", "`" + name + "` (New label)"), entries);
    const compat = () => validateCompatibility("## Compatibility and first check\n| `" + name + "` | 2.1.348 | Windows | Check status |", entries);
    if (["tool.v2", "tool_v2", "tool-v2"].includes(name)) {
      assert.equal(demos()[0].name, name);
      assert.equal(demoLinks(section + row.replace("Demo", name), entries)[0].name, name);
      compat();
    } else {
      assert.throws(demos);
      assert.throws(compat);
    }
  }
});

test("membership changes request explicit manual table updates and full validation", () => {
  const changes = { added: ["new-tool"], removed: ["old-tool"], updated: [] };
  const summary = buildSummaryMarkdown(changes);
  assert.match(summary, /Add the demo, requirements and compatibility rows for new-tool/);
  assert.match(summary, /Remove the demo, requirements and compatibility rows for old-tool/);
  assert.match(summary, /--decode-gifs/);
  assert.match(summary, /full Validate catalog workflow/);
  assert.doesNotMatch(buildSummaryMarkdown({ added: [], removed: [], updated: [] }), /Manual README checks/);
});
