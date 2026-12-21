# Security policy

## Scope

This repository contains the `chet-plugins` catalog and its automation. Plugin
source code is out of scope here; each plugin repository has its own security
policy. The plugin table in [README.md](README.md) links every cataloged
repository, and its **Security** tab holds that policy.

A catalog entry does not execute plugin code. Installing a plugin runs code from
that plugin's repository with the user's Claude Code permissions. Review a
plugin before installing it.

## Supported versions

The current `main` branch is supported. The catalog is continuously updated from
the plugin repositories; there are no maintained release branches.

## Report a vulnerability

Use GitHub's private vulnerability reporting for this repository:

https://github.com/developingchet/claude-marketplace/security/advisories/new

Do not open a public issue for a security report.

Include:

- the affected catalog entry or workflow;
- the repository or URL involved;
- the impact and the conditions needed to trigger it;
- reproduction steps or a minimal proof of concept;
- any suggested fix or mitigation.

Reports about a plugin's code, behavior, or dependencies belong in that plugin's
repository, not here.

Reports are handled on a best-effort basis, with no response-time guarantee.
Confirmed issues are fixed on `main` and described in the private advisory;
public disclosure follows the advisory's coordinated release.

## Automation model

The sync workflow treats repository metadata as untrusted input. It reads
`.claude-plugin/plugin.json` over the GitHub API, validates and sanitizes the
fields it uses, and never runs code from a discovered repository. Pull requests
it opens are never merged automatically.

The sync runs as three jobs:

- `generate` can only read the repository and installs no package. It writes the
  catalog files, records a SHA-256 digest of each as a job output and uploads
  them as an artifact.
- `validate` can only read the repository. It is the one job that installs
  Claude Code, and nothing it produces is published.
- `publish` can push a branch and open a pull request, and installs no package.
  It refuses the downloaded files unless each matches its digest from
  `generate` and there are no others, checks that the README changes only
  inside the generated table and validates the catalog again.
