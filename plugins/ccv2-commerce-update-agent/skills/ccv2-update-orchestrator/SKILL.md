---
name: ccv2-update-orchestrator
description: Use when starting a complete SAP Commerce update workflow — a MAJOR update (JDK 17 → JDK 21) or a MINOR update (JDK 21.X → JDK 21.Y), i.e. any supported in-range update. Executes skills sequentially - pre-analysis (release notes load + version detection), version-confirmation gate, analysis, reviewer approval, per-release transformations with reviewer validation, standard customize application, build iteration loop with auto-fix, the ant updatesystem step with auto-fix loop, runtime validation (the ccv2-update-orchestrator → runtime-validation stage) covering HAC + Backoffice + Solr + SmartEdit + storefronts via curl plus an authoritative real-Chrome browser gate (ccv2-update-browser-validate-endpoints via the chrome-devtools MCP) with ccv2-update-fix-runtime-errors and optional rebuild, documentation - coordinating all specialized skills including the ccv2-update-reviewer quality gate.
allowed-tools: Bash Read Write Agent Skill AskUserQuestion
compatibility: Requires JDK 21 with JAVA_HOME pointing to it, Apache Ant on PATH, and git. ~5 GB free disk space recommended. Optionally uses the bundled chrome-devtools MCP (needs Chrome) for the ccv2-update-browser-validate-endpoints gate; degrades to curl when unavailable.
metadata:
  version: "1.0"
---

# SAP Commerce Update Orchestrator

## Overview

Master orchestrator executing a complete SAP Commerce update — a MAJOR update from JDK 17 (2211.x) to JDK 21 (2211.jdk21.x) or a MINOR update between JDK 21 releases (2211-jdk21.X → 2211-jdk21.Y). Coordinates the 11 specialized skills listed in the Workflow Overview below, including the **ccv2-update-reviewer** as central quality authority.

## CRITICAL: Context Management Rule

**The orchestrator MUST delegate work to subagents with fresh context windows wherever possible.**

- Keep orchestrator context clean by spawning new agents for each task
- Avoid doing transformation work directly in the orchestrator
- Use `Agent()` tool for all skill invocations
- Pass only essential data between skills
- Let subagents handle all file reading, writing, and complex logic

## CRITICAL: Run ID and Git Commits

**Every update run has a unique Run ID** stored in `.claude/RUN_ID`. All commits MUST include this ID in the format: `[Commerce Update run-{RUN_ID}] {skill}: {summary}`.

Read it at start:
```bash
runId=$(head -1 .claude/RUN_ID 2>/dev/null | tr -d '\n') || 'unknown'
```

> For the full path-detection script (PLATFORM_HOME, CUSTOM_DIR, CONFIG_DIR, CUSTOMIZE_SOURCES_JSON, SOLR_SOURCES_JSON, TOMCAT_SOURCES_JSON) and the commit format, read `references/path-discovery.md`.

## CRITICAL: Path Resolution (layout-agnostic)

**Do NOT assume a `hybris/` directory exists.** SAP Commerce projects use different layouts (CCv2 composable vs classic). **Detect each directory fresh at the start of every run** via `find` — never hardcode `hybris/`. The three-source model (STANDARD_CONFIG_CUSTOMIZE / CUSTOMIZE_OVERLAY / ENV_CUSTOMIZE; LOCAL_RUNTIME_SOLR / CCV2_SOLR / ENVIRONMENT_SPECIFIC_SOLR; STANDARD_CONFIG_TOMCAT / TOMCAT_OVERLAY / ENV_TOMCAT) must be discovered using only bounded canonical paths. ENV sources are REPORT_ONLY and must never be transformed.

> Full detection script: read `references/path-discovery.md` before ccv2-update-read-release-notes runs.

## CRITICAL: Update Reviewer Integration (review-in-subagent)

**The orchestrator does NOT invoke the reviewer directly.** Each work skill self-reviews its own output before returning:

1. Work skill produces its artifact
2. Work skill spawns `ccv2-update-reviewer` as a sub-subagent on its own output
3. Work skill appends one JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl`
4. Work skill returns `{workReport, reviewResult}` to the orchestrator
5. Orchestrator inspects `reviewResult.approved` (or `canProceedWithImplementation`) and decides: continue / re-spawn / throw

**Enforcement**: `grep -c "Use skill: ccv2-update-reviewer" skills/ccv2-update-orchestrator/SKILL.md` must return exactly **2** (the two documentary bullets in this file). The actual runtime-analysis inline prompt lives in `references/phase-implementation.md` (1 hit there). Any SKILL.md count > 2 means a direct `Agent()` reviewer spawn was added — pattern violated. The orchestrator MUST NOT apply fixes inline (use mandatory subagent spawn pattern).

> For the full reviewer integration contract, no-inline-work rule, reviewer ledger field schema, run journal helpers, skill result tracking, workflow inputs, and the full When-to-Use/Input sections, read `references/reviewer-ledger-schema.md`.

## When to Use

Use when:
- Starting end-to-end SAP Commerce update
- Have customer custom code ready (`/bin/custom`)
- Need automated transformation and validation
- Require comprehensive update report

Do NOT use for:
- Individual transformation tasks (use specific skills)
- Platform code updates (only custom code)
- Non-SAP Commerce projects

## Input

- **codebasePath**: Path to `/bin/custom` directory
- **sourceVersion**: Pre-update version (REQUIRED — from `.claude/pre-update-version`)
- **targetVersion**: Target version (REQUIRED — auto-detected from `hybris/bin/platform/build.number` by `/ccv2-update-start`; must NOT be hardcoded or user-supplied)
- **commerceRoot**: Path to SAP Commerce root (for builds)
- **maxBuildIterations**: Max build-fix loops (default: 10)
- **maxUpdatesystemIterations**: Max updatesystem-fix loops for ccv2-update-orchestrator → ant updatesystem step (default: 10)
- **maxRuntimeIterations**: Max runtime-fix loops for ccv2-update-orchestrator → runtime-validation (default: 10)
- **skipTests** / **skipAntTests** / **skipUpdatesystem** / **skipRuntimeValidation** / **forceRuntimeValidation**: stage-skip flags (all default false/true per usual)

## Workflow Overview

```
ccv2-update-read-release-notes                          → UPDATE_ANALYSIS.md
ccv2-update-orchestrator:version-confirmation gate      → AskUserQuestion: confirm source/target/release range
ccv2-update-analyze-commerce-codebase                   → transformation-plan.json
ccv2-update-orchestrator:analysis-review                → plan_approval (ccv2-update-analyze-commerce-codebase spawns ccv2-update-reviewer, which judges the plan; ccv2-update-orchestrator inspects reviewResult.approved and gates)
ccv2-update-transform-dynamic                           → per-release transform + reviewer + one commit
ccv2-update-apply-guardrail-transformations             → guardrail-transformations sweep + reviewer
ccv2-update-orchestrator:ant customize step             → (gated on STANDARD_CONFIG_CUSTOMIZE) ant customize loop
ccv2-update-build-sap-commerce                          → build loop (+ ccv2-update-fix-build-errors on failure)
ccv2-update-orchestrator:ant updatesystem step          → ant updatesystem (+ ccv2-update-fix-updatesystem-errors on failure)
ccv2-update-orchestrator:ant alltests step              → (optional, skippable) ant alltests
ccv2-update-orchestrator:runtime-validation             → runtime smoke test: runtime-analysis subagent (curl) + ccv2-update-browser-validate-endpoints (render gate) + ccv2-update-fix-runtime-errors on failure
ccv2-update-generate-documentation                      → UPDATE_REPORT.md
ccv2-update-orchestrator:final checkpoint               → CHECKPOINT.json
```

> For the complete per-skill implementation (Step 0 through Step N for every skill, journal wrapping, skill result tracking, error handling, common mistakes), read `references/phase-implementation.md`.

## Gotchas

1. **`ant initialize` is ABSOLUTELY FORBIDDEN**: Never run it under any circumstances — not to fix errors, not as a fresh start. It destroys all database data irreversibly. The only permitted DB Ant target is `ant updatesystem`.

2. **Never make direct DB changes**: All data changes must go through a patch extension registered in `localextensions.xml` with `@SystemSetup(process = Process.UPDATE)` — never loose ImpEx files, never direct SQL.

3. **ENV sources are REPORT_ONLY forever**: `ENV_CUSTOMIZE`, `ENVIRONMENT_SPECIFIC_SOLR`, and `ENV_TOMCAT` sources must never be transformed, never auto-applied. Any provenance[] entry under an env canonical path is a Solr gate violation.

4. **One commit per release in the ccv2-update-transform-dynamic loop**: `ccv2-update-transform-dynamic` does NOT commit. The orchestrator makes ONE commit after all helpers finish for that release: `[Commerce Update run-<id>] Release <relTag>: <summary>`.

5. **Journal preamble BEFORE Agent() spawn**: Write the intent preamble (`appendJournalPreamble`) BEFORE every `Agent()` call. The preamble records WHY the subagent is being spawned — a retrospective entry loses the reasoning.

6. **No inline work even for "trivial" fixes**: The orchestrator is a dispatcher only. Every code-mutating action must go through a subagent spawn. Inline edits mean the reviewer-ledger line records the orchestrator's own judgment of its own work — the self-judgement anti-pattern.

7. **Version confirmation gate is mandatory**: the version-confirmation gate (AskUserQuestion to confirm source/target) must run before ANY code changes. Abort → stop cleanly, no changes.

8. **Path detection runs fresh every run**: Never persist detected paths to disk. Absolute paths go stale when the project moves and leak machine-specific paths into git.

9. **Binary files are never edited**: `.jar` and `.class` files are PRESERVED, not patched. Flag for manual review with a TODO.

10. **`grep -c "Use skill: ccv2-update-reviewer"` in this file must return exactly 2**: Two documentary bullets (the CRITICAL section above + this Gotcha). The runtime-analysis Step 6 inline prompt lives in `references/phase-implementation.md`. Adding a direct reviewer Agent() spawn to this file violates the review-in-subagent pattern.
