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

## Local checks

```sh
npm test
npm run validate
claude plugin validate . --strict
```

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
