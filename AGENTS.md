# Repository guide

This repository is the catalog for the `chet-plugins` Claude Code marketplace. It
contains no plugin source. Each plugin remains in its own repository, and this
repository points at those repositories with `github` sources.

## Layout

- `.claude-plugin/marketplace.json` — generated catalog.
- `README.md` — user documentation and a generated plugin table.
- `scripts/sync-catalog.mjs` — discovers plugin repositories and updates the
  catalog.
- `scripts/validate-catalog.mjs` — validates the catalog offline and online.
- `scripts/publish-catalog.mjs` - checks the generated files and opens the pull
  request; `scripts/lib/publish.mjs` holds its rules.
- `scripts/lib/catalog.mjs` — catalog rules, sanitization, and planning.
- `scripts/lib/github.mjs` — GitHub API requests.
- `tests/` — Node test runner suites.
- `.github/workflows/` — catalog sync and validation.
- `.github/ci/` - the Claude Code release both workflows install, with its lockfile.

## Commands

```sh
npm test
npm run validate
npm run validate:online
npm run sync:dry-run
npm run sync
claude plugin validate . --strict
```

`npm run sync` and `npm run sync:dry-run` need `GITHUB_TOKEN`. The dry run does
not write files.

## Generated files

`.claude-plugin/marketplace.json` and the block between the
`plugin-catalog:start` and `plugin-catalog:end` markers in `README.md` are
generated. Edit the generator or the plugin's own `.claude-plugin/plugin.json`,
not the generated output. CI fails when the README block does not match the
catalog.

## Conventions

- Treat every repository and manifest field as untrusted input.
- Keep entries sorted by plugin name.
- Omit `version`, `ref`, `sha`, `engines`, `strict`, `defaultEnabled`, and
  directory-listing fields from catalog entries.
- Derive `homepage` and `repository` from the verified repository, not from
  manifest URLs.
- Run `npm test` and `npm run validate` before proposing a change.
- Do not commit `CLAUDE.md`, `CLAUDE.local.md`, `.claude/`, or `.serena/`.

## Security

The sync workflow fetches `.claude-plugin/plugin.json` as data. It must never
execute code from a discovered repository. Keep `GITHUB_TOKEN` at `contents: read`
for validation and for the sync's `generate` and `validate` jobs. Only the
sync's `publish` job holds `contents: write` and `pull-requests: write`; it
installs no package, runs only this repository's scripts and uses the downloaded
files only after matching them against the `generate` job's digests. Only the
`validate` job installs packages. Report vulnerabilities according to
`SECURITY.md`.
