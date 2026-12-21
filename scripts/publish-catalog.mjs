import { appendFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { sanitizeText } from "./lib/catalog.mjs";
import { acceptArtifact } from "./lib/publish.mjs";

async function accept(directory, commitMessageFile) {
  const { changed, commitMessage } = await acceptArtifact(directory, process.cwd());
  if (changed) await writeFile(commitMessageFile, commitMessage, "utf8");
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`, "utf8");
  }
  console.log(changed ? "The catalog has changes to propose." : "No catalog changes.");
}

async function main() {
  const [command, directory, commitMessageFile] = process.argv.slice(2);
  if (command !== "accept" || !directory || !commitMessageFile) {
    throw new Error("Usage: publish-catalog.mjs accept <artifact-directory> <commit-message-file>");
  }
  await accept(directory, commitMessageFile);
}

main().catch((error) => {
  console.error(`::error::${sanitizeText(error.message, 1000).replace(/%/g, "%25")}`);
  process.exitCode = 1;
});
