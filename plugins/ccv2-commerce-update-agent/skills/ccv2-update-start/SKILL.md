---
name: ccv2-update-start
description: Use when the user asks to start, begin, run, or kick off an SAP Commerce update (JDK 17 → 21, JDK 21.X → 21.Y, or any supported in-range update), or types `/ccv2-update-start`. Prepares the update workspace (`.claude/run-history/`, `.gitignore` block), runs pre-flight checks (project detection, source/target version detection, baseline capture, backup, git branch), pauses for user confirmation, then delegates to the master orchestrator. The one-command entry point for the whole update.
allowed-tools: Bash Read Write Edit Skill Agent AskUserQuestion
compatibility: Requires git and a working SAP Commerce project whose source platform has already been swapped for the target. JDK 21 (JAVA_HOME), Apache Ant, and ~5 GB free disk space are needed for the downstream build/runtime skills. See the plugin README, "Requirements & setup" (full platform, IEP and third-party swap).
metadata:
  version: "1.0"
---

# SAP Commerce Update

Full automated update of SAP Commerce custom code — supports MAJOR updates (JDK 17 → JDK 21) and MINOR updates (JDK 21.X → JDK 21.Y). Prepares the update infrastructure (the `.claude/run-history/` directory and a `.gitignore` block), runs pre-flight checks (project detection, version validation, backup, git branch), then invokes the master orchestrator to run the update skills — all in one command.

**Target version is auto-detected from `hybris/bin/platform/build.number`** — do NOT pass a target as an argument. If you pass one it will be ignored with a warning.

Pass `--force` to bypass the already-updated custom code check (e.g. when OpenRewrite has already run, or for a minor JDK 21 → JDK 21 update).

Pass `--refresh-notes` to force a re-download of the SAP release notes before the run, ignoring the cache freshness window (`release.notes.max.age.days`). Use this when SAP has just published a release you need and the cached copy predates it.

## Arguments

$ARGUMENTS

Honoured flags:
- `--force` — bypass the already-updated custom-code check.
- `--refresh-notes` — force a re-fetch of the release notes (bypass the cache TTL); see Step 0.5.

Any target version passed here is ignored — the target is auto-detected from the platform binaries (see Step 4).

## Instructions to Claude

<!-- Load full pre-flight implementation when starting a run — bash scripts, helper functions, exit-code branch logic, orchestrator invocation -->
<!-- Reference: references/implementation.md -->

Before running pre-flight, read `references/implementation.md` for the complete 5-step procedure.

**Quick summary (steps in order — STOP if any fails):**
1. **Step 0**: Idempotent infrastructure scaffold — creates `.claude/run-history/`, adds `.gitignore` block (full script in `references/implementation.md`)
2. **Step 0.5**: Fetch/refresh `update_releases/` release notes corpus via `${CLAUDE_PLUGIN_ROOT}/scripts/fetch-release-notes.sh` (gated on TTL; `--refresh-notes` forces)
3. **Step 0.6**: Branch on `FETCH_EXIT` + `FETCH_RELEASE_NOTES_MARKER` — `STALE_REUSED` pauses for user; `FAILED` stops; `NEW_RELEASES` is informational
4. **Step 1**: Pre-flight bash script — detects project, platform JDK, source/target versions, backup, git branch; writes `update-artifacts/UPDATE_RUN.md` and `.claude/RUN_ID` (full script in `references/implementation.md`)
5. **Step 2**: Interpret exit code: 0+baseline-captured=STOP; 2=ask source version; 3=ask cloud/local; 0+ready=Step 3
6. **Step 3**: Show pre-flight summary, **pause for explicit user confirmation** before proceeding
7. **Step 4**: Invoke orchestrator with all values from pre-flight output
8. **Step 5**: Report final outcome to user

See `references/implementation.md` for the complete procedure (Steps 0–5 with all bash scripts, helper functions, exit-code handling, orchestrator invocation call, and final reporting).

## Gotchas

- **`--force` vs `--refresh-notes` are unrelated.** `--force` bypasses the already-updated custom-code check (for OpenRewrite / minor updates). `--refresh-notes` forces a re-download of the SAP release notes (bypasses cache TTL). Passing `--force` does NOT refresh the notes.
- **Target version is always auto-detected** from `hybris/bin/platform/build.number` on disk. Never accept a user-supplied target version without running the pre-flight first; what the user names and what is on disk can diverge after a partial platform swap.
- **`.claude/RUN_ID` is a single-line file** containing the `MM-DD-HH-MM` run ID. All downstream skills read it. It is written by the pre-flight bash script (Step 1 `[8/8]`), not by Claude. Do not regenerate it.
- **`manifest.json` guard before orchestrator.** The pre-flight exits 1 if `manifest.json` is absent. Do not skip this check and proceed anyway — many downstream skills (`ccv2-update-analyze-commerce-codebase`, `ccv2-update-transform-dynamic`) require it.
- **`.claude/pre-update-version` persists source versions.** Written on first run from `manifest.json`. On re-runs the file takes precedence over `manifest.json` (which may already reflect target versions after a partial earlier run). Never delete or overwrite this file during an update run.

For rollback procedures, read `references/rollback.md`.

<!-- Load references/rollback.md when the update fails and the user needs rollback instructions -->

Start now — execute the pre-flight bash script above.
