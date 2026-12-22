<p align="center">
  <img src=".github/logo.webp" width="192" alt="Four plugin symbols forming a C">
</p>

# chet-plugins

A centralized Claude Code plugin marketplace for plugins maintained by
[developingchet](https://github.com/developingchet). The marketplace is a catalog
only: every plugin stays in its own repository, with its own releases, issues,
documentation, and standalone installation path.

The GitHub repository is `developingchet/claude-marketplace`; the marketplace
identifier is `chet-plugins`. Use HTTPS for GitHub. In PowerShell, set
`$env:CLAUDE_CODE_PLUGIN_PREFER_HTTPS = '1'` before running Claude Code.
In Bash or Zsh, use the export shown below.

```sh
export CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1
claude plugin marketplace add developingchet/claude-marketplace
claude plugin install agy@chet-plugins
```

## Plugins

<!-- plugin-catalog:start -->
| Plugin | Description | Repository |
| --- | --- | --- |
| **agy** (Antigravity (AGY)) | Delegate scoped Claude Code tasks to Google's official Antigravity CLI (agy) in fail-closed Auto or read-only mode, and migrate compatible configs safely. | [developingchet/claude-agy](https://github.com/developingchet/claude-agy) |
| **heads-up-relay** (Heads-up Relay) | Adds the built-in You should know reviewer's notes to the main conversation as unverified context, without starting a turn. Needs the built-in reviewer, which is not available to every account. | [developingchet/heads-up-relay](https://github.com/developingchet/heads-up-relay) |
| **mythos-router** (Mythos Router) | Lets agents on any model start subagents on Claude Mythos: two Mythos agent types with a configurable effort level, optional routing of other subagents, and an optional check for newer Mythos releases. Needs an account with Mythos access. | [developingchet/mythos-router](https://github.com/developingchet/mythos-router) |
| **vuln-hunt** | Workflow for authorized source-code vulnerability research: Git-attested scope, read-only research agents, unit-by-unit coverage and independently verified findings. | [developingchet/vuln-hunt](https://github.com/developingchet/vuln-hunt) |
<!-- plugin-catalog:end -->

Each plugin's own repository remains the source of truth. The table above is
generated from each plugin's `.claude-plugin/plugin.json`.

## See the plugins in action

Each 23-second demo links to a captioned GIF and a text walkthrough.

| Plugin | Demo |
| --- | --- |
| `agy` | [Find a coupon bug and prove the fix](https://github.com/developingchet/claude-agy/blob/f63d51186531917629cfe429b0008dca73166ea5/demos/scenarios/02-review-to-fix.md) |
| `heads-up-relay` | [Follow a reviewer note into the current turn](https://github.com/developingchet/heads-up-relay/blob/ee77aba275d5f500a3158c9d7833841af8e8237b/demos/scenarios/01-note-relayed.md) |
| `mythos-router` | [Triage a sign-in alert with Mythos](https://github.com/developingchet/mythos-router/blob/2faf77627cd35860cfc4297644428acca5943ea4/demos/scenarios/01-delegate-to-mythos.md) |
| `vuln-hunt` | [Follow a dynamic workflow from approval to report](https://github.com/developingchet/vuln-hunt/blob/8c5f61bc27700aeaed0487610627ea7999b2ce80/demos/scenarios/01-scan-to-report.md) |

## Requirements

Choose a plugin by what you want to do. Catalog CI pins Claude Code 2.1.340.
The versions below are documented requirements. Access can also depend on your account.

| I want to | Install | Claude Code and additional requirements |
| --- | --- | --- |
| Delegate coding or get a second opinion | `agy` | Mods enabled, Node.js 22+ and a signed-in [Antigravity CLI](https://github.com/developingchet/claude-agy#before-you-install) |
| Forward reviewer notes into a conversation | `heads-up-relay` | 2.1.287+ with the built-in You should know reviewer available |
| Route subagents to Mythos | `mythos-router` | 2.1.327+ and an account with Mythos access |
| Review code I am authorized to test | `vuln-hunt` | 2.1.305+ with dynamic workflows enabled, Git, Node.js and a suitable model |

Read each plugin's README before installing. The catalog does not grant access
to any service.

## Compatibility and first check

These are the Claude Code versions pinned in the plugin repositories for validation.
The platform column describes test coverage. Account access and policy can still
limit live behavior. Check `/plugin` for installation and enablement first.

| Plugin | CI version | Platform coverage | First check and recovery |
| --- | --- | --- | --- |
| `agy` | 2.1.337 | Windows, Linux and macOS CI, plus WSL checks | Run `/agy-doctor` for dependencies and defaults, then `/agy-status` for current work and `/agy-runs` for past outcomes. |
| `heads-up-relay` | 2.1.337 | Linux and Windows CI, plus Windows interactive checks | Enable the built-in reviewer. Use `/relay-status` for activity and delivery counts. [Live delivery and recall](https://github.com/developingchet/heads-up-relay#verified-delivery-on-windows) passed on Windows with Claude Code 2.1.345, 2.1.347, 2.1.348 and 2.1.349. A later request alone confirms timing only. |
| `mythos-router` | 2.1.337 | Linux and Windows CI, plus Windows interactive checks | Use `/mythos-subagents status` for effective routing. An explicit `verify` probes the model and may consume quota. |
| `vuln-hunt` | 2.1.325 | Linux and Windows CI, manual installer on Windows | Check workflow availability and installation method. For manual installs, `-Status` compares installed files with the package. |

The public marketplace installs from each plugin's default branch. The CI pins
above describe automated checks. For live results, see the individual plugin
READMEs. Installation alone cannot confirm access to a model or reviewer.

## Install

Set `CLAUDE_CODE_PLUGIN_PREFER_HTTPS` to `1` in the shell that starts Claude Code
so marketplace and plugin downloads use HTTPS. This setting lasts for the shell
session. In PowerShell, run

```powershell
$env:CLAUDE_CODE_PLUGIN_PREFER_HTTPS = '1'
```

In Bash or Zsh, run `export CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`. Then add the
marketplace once and install the plugins you want.

```sh
claude plugin marketplace add developingchet/claude-marketplace
claude plugin install agy@chet-plugins
claude plugin install vuln-hunt@chet-plugins
claude plugin install mythos-router@chet-plugins
claude plugin install heads-up-relay@chet-plugins
```

The one-step form adds the marketplace and installs one plugin:

```sh
claude plugin install agy --marketplace developingchet/claude-marketplace
```

Inside a Claude Code session, use the same commands with `/plugin`:

```text
/plugin marketplace add developingchet/claude-marketplace
/plugin install agy@chet-plugins
```

Verify the result with `claude plugin list`. The installed plugin appears as
`agy@chet-plugins` with `Status: enabled`; `/plugin` lists the same entry.

## Updates

In a new shell, repeat the [HTTPS setup](#install) before updating.
Third-party marketplaces do not auto-update by default. Enable auto-update under
`/plugin` → **Marketplaces** → `chet-plugins`, or update explicitly:

```sh
claude plugin marketplace update chet-plugins
claude plugin update agy@chet-plugins
```

Then run `/reload-plugins` in any open session.

Each plugin pins `version` in its own `plugin.json`. Claude Code compares that
version when it updates, so a plugin repository that pushes commits without
raising its version does not deliver them to existing installs. New installs
still receive the current tree. Plugin maintainers should treat a version bump
as the release signal.

## Uninstall

```sh
claude plugin uninstall agy@chet-plugins
```

Removing the marketplace also uninstalls every plugin installed from it:

```sh
claude plugin marketplace remove chet-plugins
```

To keep using a plugin after removing this catalog, add its standalone
marketplace first (for example `claude plugin marketplace add
developingchet/claude-agy`), then remove `chet-plugins`.

## How it works

```mermaid
flowchart LR
  A["Plugin repositories<br/>developingchet/*"] -->|".claude-plugin/plugin.json"| B["Daily catalog sync"]
  B -->|"pull request"| C["chet-plugins marketplace"]
  C -->|"install"| D["Claude Code"]
```

The sync workflow lists public repositories owned by `developingchet`, reads each
`.claude-plugin/plugin.json`, and proposes catalog additions, removals, and
metadata changes as a pull request. It never merges and never copies plugin
source into this repository. It does not rewrite a catalog branch that holds
other commits, or reopen a change that was closed without merging; see
[catalog pull requests](CONTRIBUTING.md#catalog-pull-requests).

Only public repositories with a `.claude-plugin/plugin.json` at their root are
eligible. A plugin in a subdirectory, a repository without a manifest, a fork,
an archived repository, and a private repository are out of scope.

## Add a plugin

1. Publish the plugin in its own public repository under `developingchet`.
2. Add `.claude-plugin/plugin.json` at the repository root. It needs a unique
   lowercase kebab-case `name` that matches the directory, a `description`, and
   a `license`; `keywords` are optional.
3. Run the **Sync catalog** workflow manually, or wait for the daily run.
4. Review the pull request. The plugin repository is the source of truth; this
   repository only gains a catalog entry.

Do not edit `.claude-plugin/marketplace.json` or the generated table by hand.
The sync workflow rewrites both.

## Troubleshooting

**`Plugin "agy" not found in marketplace "chet-plugins"`**

Refresh the catalog with `claude plugin marketplace update chet-plugins` and use
the plugin's manifest name before `@`.

**`agy is already at the latest version`**

The plugin's `version` has not changed since your install. Check the plugin's
releases; a commit without a version bump is not a release.

**The same plugin loads from two marketplaces**

Disable or uninstall one copy. `agy@claude-agy` and `agy@chet-plugins` share the
manifest name `agy`; Claude Code loads one copy and reports the other's hooks as
left out.

**`ssh: connect to host github.com port 22` during install or update**

Repeat the [HTTPS setup](#install), restart Claude Code from that shell and
retry the command. An SSH timeout can interrupt an install or update before
Claude Code retries over HTTPS.

**A session still has the old code**

Run `/reload-plugins`, or start a new session. Updating a copied plugin
mid-session does not switch hooks, MCP servers, or LSP servers until reload.

**A repository disappeared from the catalog**

The repository became private, archived, forked, or lost its manifest. The sync
workflow opens a removal pull request; it does not silently rewrite `main`.

## Security

This repository contains catalog metadata, not plugin code. Installing a plugin
runs code from that plugin's repository with your Claude Code permissions; review
the plugin before installing it.

Report catalog or automation vulnerabilities through GitHub's private
vulnerability reporting for this repository. Report vulnerabilities in a plugin
through that plugin repository's own security policy.

## License

MIT. Each plugin is licensed in its own repository.
