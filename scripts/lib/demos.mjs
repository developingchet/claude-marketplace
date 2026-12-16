import { spawnSync } from "node:child_process";
import { validatePluginName } from "./catalog.mjs";

// Parse only the documented demo table, never arbitrary links from a README.
export function demoLinks(readme, plugins) {
  const section = readme.split(/^## See the plugins in action\s*$/m)[1]?.split(/^## /m)[0];
  if (!section) throw new Error("Missing demo section");
  const remaining = new Map(plugins.map(plugin => [plugin.name, plugin.source.repo]));
  const links = [];
  for (const line of section.split(/\r?\n/)) {
    if (!line.startsWith("|") || line === "| Plugin | Demo |" || line === "| --- | --- |") continue;
    const row = /^\| ([^|]+) \| (.+) \|$/.exec(line);
    if (!row) throw new Error("Invalid demo table row");
    const id = /^`([^`]+)`(?: \([^`|]+\))?$/.exec(row[1]);
    const name = validatePluginName(id ? id[1] : row[1].toLowerCase().replaceAll(" ", "-"));
    const repo = remaining.get(name);
    if (!repo) throw new Error("Unknown or duplicate demo for " + name);
    remaining.delete(name);
    if (/^No demo — \S.+$/.test(row[2])) continue;
    const match = /^\[[^\]]+\]\((https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/blob\/(main|[0-9a-f]{40})\/demos\/scenarios\/([\w-]+\.md))\)$/.exec(row[2]);
    if (!match || match[2] !== repo) throw new Error("Invalid demo repository, ref or path for " + name);
    links.push({ name, url: match[1], root: "https://raw.githubusercontent.com/" + repo + "/" + match[3] + "/demos/", file: match[4] });
  }
  if (remaining.size) throw new Error("Missing demo or exemption for " + [...remaining.keys()].join(", "));
  return links;
}

export function animatedGif(bytes) {
  if (!/^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6)) || bytes.length < 14 ||
      !bytes.readUInt16LE(6) || !bytes.readUInt16LE(8)) return false;
  const width = bytes.readUInt16LE(6);
  const height = bytes.readUInt16LE(8);
  if (width * height > 16 * 1024 * 1024) return false;
  const table = flags => flags & 128 ? 3 * (2 << (flags & 7)) : 0;
  let i = 13 + table(bytes[10]);
  let frames = 0;
  while (i < bytes.length) {
    const kind = bytes[i++];
    if (kind === 0x3b) return frames >= 2 && i === bytes.length;
    if (kind === 0x21) i++;
    else if (kind === 0x2c) {
      if (i + 10 > bytes.length || !bytes.readUInt16LE(i + 4) || !bytes.readUInt16LE(i + 6)) return false;
      if (!(bytes[10] & 128 || bytes[i + 8] & 128)) return false;
      if (bytes.readUInt16LE(i) + bytes.readUInt16LE(i + 4) > width ||
          bytes.readUInt16LE(i + 2) + bytes.readUInt16LE(i + 6) > height) return false;
      i += 9 + table(bytes[i + 8]);
      if (!(bytes[i] >= 2 && bytes[i] <= 8 && bytes[i + 1] > 0)) return false;
      i++;
      frames++;
    } else return false;
    while (i < bytes.length && bytes[i]) i += bytes[i] + 1;
    i++;
  }
  return false;
}

async function download(url, limit) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok || !response.body) throw new Error("HTTP " + response.status + " for " + url);
  let length = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > limit) throw new Error("Demo asset exceeds size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Decode only the bounded in-memory asset. Do not pass repository credentials to the child.
export function decodeGif(bytes) {
  const result = spawnSync("ffmpeg", [
    "-nostdin", "-v", "error", "-xerror", "-threads", "1", "-protocol_whitelist", "pipe",
    "-f", "gif", "-i", "pipe:0", "-f", "null", "-",
  ], {
    input: bytes, timeout: 30000, maxBuffer: 65536, windowsHide: true,
    env: { PATH: process.env.PATH, ...(process.platform === "win32" && { SystemRoot: process.env.SystemRoot }) },
  });
  if (result.error) throw new Error("Could not run ffmpeg: " + result.error.message);
  if (result.status !== 0 || result.stderr.length) throw new Error("GIF decoding failed");
}

export async function checkDemo(link, get = download, decode) {
  await get(link.url, 4 * 1024 * 1024);
  const page = (await get(link.root + "scenarios/" + link.file, 256 * 1024)).toString("utf8");
  const image = /!\[[^\]\n]+\]\(\.\.\/([\w-]+\.gif)\)/.exec(page);
  if (!image) throw new Error("Walkthrough lacks a captioned relative GIF for " + link.name);
  const gif = await get(link.root + image[1], 20 * 1024 * 1024);
  if (!animatedGif(gif)) throw new Error("Invalid or unanimated GIF for " + link.name);
  if (decode) await decode(gif);
}

export function validateCompatibility(readme, plugins) {
  const section = readme.split(/^## Compatibility and first check\s*$/m)[1]?.split(/^## /m)[0];
  if (!section) throw new Error("Missing compatibility table");
  const missing = new Set(plugins.map(plugin => plugin.name));
  for (const line of section.split(/\r?\n/)) {
    if (!line.startsWith("|") || line.startsWith("| Plugin |") || line.startsWith("| --- |")) continue;
    const row = /^\| `([^`|]+)` \| \d+\.\d+\.\d+ \| ([^|]+) \| ([^|]+) \|$/.exec(line);
    if (!row || !row[2].trim() || !row[3].trim() || !missing.delete(validatePluginName(row[1]))) throw new Error("Invalid or duplicate compatibility row " + line);
  }
  if (missing.size) throw new Error("Missing compatibility row for " + [...missing].join(", "));
}
