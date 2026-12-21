# Contributing

This repository is a catalog. Plugin source, releases, issues, documentation,
and versioning stay in each plugin's own repository. The catalog is generated
from the plugin manifests, so most contributions belong in a plugin repository
or in the generator.

## Add a plugin to the catalog

1. Publish the plugin in its own public repository under `developingchet`.
2. Add `.claude-plugin/plugin.json` at the repository root. Its `name` must be
   unique, lowercase kebab-case, and match the install name. The manifest also
   needs a `description` and a `license`; `keywords` are optional.
3. Run the **Sync catalog** workflow manually, or wait for the daily run.
4. Review the pull request the workflow opens. Do not merge it automatically;
   check the source repository, name, description, and license first.

A repository is eligible only when it is public, is not a fork, is not archived,
and has a root `.claude-plugin/plugin.json`. Plugins in subdirectories, plugins
without a manifest, and marketplace-only repositories are out of scope.

## Catalog pull requests

The sync keeps one pull request, from the `catalog/update` branch.

**Adding commits.** Commit hand-written changes, such as the demo rows below, to
`catalog/update` itself. Once the branch holds a commit that is not the sync's,
the sync stops rewriting the branch and the pull request. If the catalog then
changes, the run ends with a warning and the job summary shows what is missing:
merge the pull request, or close it and delete the branch, and a later run
proposes what is left. A branch left behind after a merge needs no cleanup.

**Declining.** Close the pull request without merging it, and delete the branch
if you committed to it. The sync does not open the same catalog again. It opens a
new pull request when the generated catalog differs from the declined one, so
declining does not exclude a repository for good. To take a declined change
after all, reopen its pull request.

## Local checks

```sh
npm test
npm run validate
claude plugin validate . --strict
```

CI installs Claude Code with `npm ci` from `.github/ci/`. To move to another
release, change the version in `.github/ci/package.json`, run
`npm install --prefix .github/ci --package-lock-only --ignore-scripts`, and
update the version named in the README.

`npm run validate:online` also checks the upstream repositories and plugin
manifests. It needs `GITHUB_TOKEN`.

## Generated files

Do not edit `.claude-plugin/marketplace.json` or the table between the
`plugin-catalog:start` and `plugin-catalog:end` markers in `README.md`. The sync
workflow rewrites both. Manual edits are overwritten, and CI fails when the
generated README block is stale.

## Pull requests

- Keep catalog changes separate from plugin changes.
- Describe why a catalog entry should change, and name the affected repository.
- Do not include credentials, tokens, or private repository data.
- Do not add a `version`, `ref`, or `sha` pin to a catalog entry.
- Do not enable auto-merge for catalog PRs.

## Security

Do not report vulnerabilities in a public issue. Follow `SECURITY.md`. Report a
plugin vulnerability through that plugin repository's own security policy.

## Conduct

Be respectful and specific. Report conduct concerns to the maintainer through
GitHub; do not use the security reporting channel for conduct issues.

## Demo and catalog maintenance

When a plugin joins or leaves the catalog, update its demo, requirements and
compatibility rows on the [catalog pull request](#catalog-pull-requests) before
merging. Start each demo and compatibility row with
the exact plugin ID in backticks. The demo ID can also have a display label
after it, as in `` `tool.v2` (Tool) ``. Keep one demo row per plugin. Link the owning repository's
`main` or a full commit ID and use a captioned relative GIF in the walkthrough.
Use `No demo — reason` for an intentional exemption. Refresh deliberate pins when
publishing new recordings. Run `npm run validate:online` to check the public pages
and GIF structure. Use `node scripts/validate-catalog.mjs --decode-gifs --strict`
with FFmpeg on PATH to decode the public GIFs as PR CI does. The checks accept
GIFs up to 20 MiB and 16 megapixels per canvas. They run no plugin code.

A no-change sync closes a superseded same-repository catalog PR only after checking
bot identity, branch, base, commit history and generated files. Other PRs need manual review.

## Plugin release checks

Before recommending a release, record the revision, operating system and Claude Code
version alongside each result. Keep simulated tests separate from live observations.

- Run the repository's offline suite and strict plugin validation.
- Exercise a fresh install, upgrade and uninstall in a disposable profile. Confirm user edits survive.
- Verify the documented first action and check the corresponding status or receipt.
- Record account or platform requirements for any test that could not run.
- Check public walkthroughs, captions and links. Keep illustrative sequences labeled.
- Verify the changelog, package versions and release checksums before tagging.
