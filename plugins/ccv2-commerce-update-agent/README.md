# SAP Commerce Update Agent

This is an AI plugin for **SAP Commerce Cloud**. It updates the SAP Commerce Cloud **custom
code** across any supported release range — a major update (JDK 17 → JDK 21) or a minor
update (JDK 21.X → JDK 21.Y) — reading the official SAP release notes, applying the required
changes release by release, building, running `ant updatesystem`, booting the server, validating
endpoints, and writing a report. The same flow runs for every range; what changes is only which
releases the docs mandate.

It updates **customer custom code only**. It never touches SAP platform code
(`bin/platform/`, `bin/modules/`) and never runs `ant initialize`. The only permitted database target is `ant updatesystem`.

## Capabilities

- **Release-notes driven** — reads the in-range SAP release docs and derives the exact
  set of changes (namespace/API renames, dependency, config, and XML updates) from the
  docs themselves rather than hardcoding them, so any-to-any ranges work the same way.
- **Release-by-release transform** — applies each release's changes as one commit,
  prefixed `[Commerce Update run-<id>]` for selective rollback.
- **Build & fix loops** — runs `ant clean all` and `ant updatesystem`, auto-fixing build
  and update-system errors.
- **Runtime validation** — boots the server and checks HAC, Backoffice, Solr, SmartEdit,
  and storefront endpoints via curl plus, when Chrome is available, a real-browser gate.
- **Reporting** — writes `UPDATE_REPORT.md` with a "Manual Review Required" section
  listing everything that needs human attention.

## Harness & model

Tested with:

- **Harness:** Claude Code
- **Model:** `claude-opus-4-8` at maximum reasoning effort

## Install

See [Download and Installation](../../README.md#download-and-installation) in the main
README. This plugin installs as `ccv2-commerce-update-agent@sap-commerce-ai-plugins`.

## Skills

Your AI coding agent uses these automatically when relevant. The entry point can also be
invoked directly as `/ccv2-update-start`, or by asking in plain English
("start the commerce update").

| Skill | What it does |
|-------|--------------|
| `ccv2-update-start` *(entry point)* | Prepares the workspace, runs pre-flight checks (project + version detection, backup, git branch), then invokes the orchestrator |
| `ccv2-update-orchestrator` | Coordinates every skill; delegates all work to subagents |
| `ccv2-update-reviewer` | Quality gate — approves the plan and validates each subagent's work |
| `ccv2-update-read-release-notes` | Loads the SAP release docs and resolves the release range |
| `ccv2-update-analyze-commerce-codebase` | Scans the code against each release's mandated changes; writes the transformation plan |
| `ccv2-update-transform-dynamic` | Doc-derived engine that applies each release's old→new rules with provenance |
| `ccv2-update-apply-guardrail-transformations` | Catch-all for items the dynamic engine didn't cover |
| `ccv2-update-build-sap-commerce` | Runs `ant clean all` and categorizes errors |
| `ccv2-update-fix-build-errors` | Auto-fixes compilation errors in dependency order |
| `ccv2-update-fix-updatesystem-errors` | Auto-fixes `ant updatesystem` errors |
| `ccv2-update-fix-runtime-errors` | Auto-fixes runtime smoke-test failures |
| `ccv2-update-generate-documentation` | Writes `UPDATE_REPORT.md` |
| `ccv2-update-browser-validate-endpoints` | Renders each webapp in real Chrome via the `chrome-devtools` MCP; falls back to curl when Chrome is unavailable |

The skills run in order; two pause for human input — version confirmation
and runtime fix approvals.

## Requirements & setup

> [!WARNING]
> **This plugin processes your code with an external AI model.** It reads and modifies
> the source code, `config`, and build/console logs using an AI model running
> in Claude Code. 
>
> **Secrets may be exposed.** Your code and config can contain credentials, API keys, or
> DB passwords (e.g. in `local.properties` / `project.properties`), and logs can contain
> tokens. This plugin applies **no redaction pass** — such values may be processed by the
> model and may land in committed run artifacts and the generated report.
>
> **Before running:** confirm your organisation permits AI-assisted tooling on this
> codebase, and review/scrub sensitive data where you can. **After running:** rotate any
> credentials that may have been exposed to the model.

To run an update you need:

- Claude Code CLI installed
- The target JDK with `JAVA_HOME` set, and Ant on `PATH` (the target JDK major comes from the
  target version's upgrade guide — JDK 21 for a `2211-jdk21.X` range)
- ~5 GB free disk space
- (Optional) Chrome, for the real-browser endpoint gate

> [!TIP]
> Please make sure that you have the latest version of the plugin before running an
> update, so you pick up the newest skills and fixes.

> [!IMPORTANT]
> **Prepared codebase.** The plugin does **not** download platform binaries — it updates
> custom code against an already-swapped target platform. Before the first run you must set
> up a working SOURCE baseline and then swap in the TARGET platform binaries.
>
> The swap must cover the **full** platform, not just the Commerce Suite: the IEP
> (Integration Extension Pack), any third-party extensions, and all libraries must also be
> updated to their TARGET versions. Leaving any of these at their SOURCE version produces
> an inconsistent baseline and unreliable results.

**Running the update.** From the customer project root (the directory containing
`bin/custom/`, `bin/platform/`, `bin/modules/`):

```bash
cd <commerce-project>
claude --enable-auto-mode
```

Then invoke `/ccv2-update-start` (or ask in plain English). It auto-detects the target
version and creates a run branch under `commerceupdate/<MM-DD-HH-MM>`. If a session is
interrupted, just say `continue` — state lives in git commits and `.claude/run-history/`.
When the run finishes, read `UPDATE_REPORT.md` → **"Manual Review Required"** first.

See **[USER_GUIDELINE.md](USER_GUIDELINE.md)** for the field guide to supervising a run —
recognising when the agent is blocked, which prompts are real decision gates, and what to
do about the manual-review items that remain after a "green" finish.

## Ownership & support

Owned by **SAP Commerce Cloud**.
