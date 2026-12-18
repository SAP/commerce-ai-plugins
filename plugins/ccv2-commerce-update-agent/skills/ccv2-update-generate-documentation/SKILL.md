---
name: ccv2-update-generate-documentation
description: "Use to generate or incrementally update UPDATE_REPORT.md and the final PDF. Invokable after any phase — reads existing report, fills only sections whose data is available, preserves the rest. On phase=\"final\": writes target versions to manifest.json (commerceSuiteVersion + IEP), moves removed OOTB extensions to _removedExtensions, and produces PDF."
allowed-tools: Read Write Bash
metadata:
  version: "1.0"
---

# Generate Documentation

## Overview

Generates and incrementally refreshes the update documentation. On every invocation:

1. Reads the existing `UPDATE_REPORT.md` if it exists.
2. Merges in whatever is available in `allResults` for the current phase (transformation stats, build iterations, runtime health, etc.).
3. Sections whose data is not yet available are shown as `⏳ Pending` — they are placeholders, not omitted.
4. Rewrites `UPDATE_REPORT.md` atomically.
5. Produces `UPDATE_REPORT.pdf` only when `phase === "final"` (skipping the PDF cost on every phase update).

This makes `UPDATE_REPORT.md` a **live report** the user can open at any point during a long update to see current progress — not just an end-of-run artifact.

## When to Use

Use after any phase completes. The orchestrator calls this skill inside `runPhaseWithMetrics` so the report updates automatically as each phase finishes.

Also use with `phase="final"` at the end of the run to produce the polished PDF and stamp overall status.

## Input

- **phase** (required): the stage that just completed. One of: `read-release-notes`, `analyze-codebase`, `analyze-review`, `transform`, `remaining-transformations`, `customize`, `build`, `alltests`, `updatesystem`, `runtime-validation`, `document`, `checkpoint`, `final`. Determines which sections of the report are updated and which stay as `⏳ Pending`. When `phase="final"`, all sections are finalized and the PDF is produced.
- **allResults**: Combined JSON of all skill results collected up to this point. Partial is fine — the skill only writes sections whose corresponding results are present.
  - transformationPlan (ccv2-update-analyze-commerce-codebase)
  - transformation results (per-release doc-derived categories, dependencies, extensions)
  - buildResults (ccv2-update-build-sap-commerce) - **must include iteration history**
  - fixResults (ccv2-update-fix-build-errors) - **must include per-iteration fixes**
  - runtimeResults (ccv2-update-orchestrator:runtime-validation inline HTTP reachability checks) - optional, include when available
  - phaseResults.customize (ccv2-update-orchestrator ant customize step) — `{ status, reason, sources, binaryWarnings, confirmedIncompatible }`; folded into "Summary per Release → Others" (customize execution status) and the "Deployment Checklist & Rollback" section. Absent when the ant customize step has not yet run — the folded content reads ⏳ pending / NOT_APPLICABLE.
- **runId**: Current update run ID (from `.claude/RUN_ID`)
- **commerceRoot**: Path to SAP Commerce root (for restore command examples)
- **manifestPath** (optional): Absolute path to the customer's `manifest.json`, already resolved by the orchestrator pre-flight. When provided, used directly on `phase="final"` — no candidate search. When absent, the write-back falls back to checking `${commerceRoot}/manifest.json` then `${commerceRoot}/core-customize/manifest.json`.
- **sourceVersion**: Pre-update commerce suite version (used in the dynamic report H1 title + Report Metadata).
- **targetVersion**: Confirmed target commerce suite version. On `phase="final"`, written back into the customer `manifest.json` → `commerceSuiteVersion`.
- **pluginVersion** (optional): Version of the CommerceUpdateAgent plugin that ran this update (read from `.claude-plugin/plugin.json` in Step 1 of `ccv2-update-start`). Rendered in Report Metadata as `| **Plugin version** | {pluginVersion} |`. Falls back to `n/a` when absent.
- **llmModel** (optional): Claude model ID that executed the run (read from `process.env.CLAUDE_MODEL` by the orchestrator). Rendered in Report Metadata as `| **LLM model** | ... |`. Falls back to `unknown` when absent.
- **targetIepVersion** (optional): Confirmed target Integration Extension Pack version. On `phase="final"`, written back into `manifest.json` → the `extensionPacks[]` entry whose `name` contains `integrations`. Empty/absent ⇒ the IEP field is left untouched (never invented).
- **transformationPlan.deprecatedExtensions**: The doc-driven set of OOTB extensions an in-range release's docs mark removed/deprecated (same set phase-ccv2-update-analyze-commerce-codebase-5 uses to comment `localextensions.xml`). On `phase="final"`, any `manifest.json` → `useExtensions[]` entry whose name is in this set is moved into a top-level `_removedExtensions[]` audit block. Custom extensions are never in this set, so they are left completely alone.

### Required Data for Metrics

Each skill must provide:
```json
{
  "skillName": "ccv2-update-transform-dynamic",
  "filesModified": 145,
  "changesApplied": 1234,
  "filesList": ["path/to/File1.java", "path/to/File2.java"],
  "status": "success"
}
```

Build results must include iteration history:
```json
{
  "iterations": [
    { "iteration": 1, "errorsBefore": 456, "errorsFixed": 200, "errorsAfter": 256, "duration": "2m 15s" },
    { "iteration": 2, "errorsBefore": 256, "errorsFixed": 180, "errorsAfter": 76, "duration": "1m 45s" },
    { "iteration": 3, "errorsBefore": 76, "errorsFixed": 76, "errorsAfter": 0, "duration": "1m 30s" }
  ],
  "totalIterations": 3,
  "initialErrors": 456,
  "finalErrors": 0,
  "totalDuration": "5m 30s"
}
```

Smoke test results (when available):
```json
{
  "smokeTestsGenerated": 17,
  "smokeTestClasses": [
    { "class": "<SmokeTestClassName>", "tests": 8, "area": "<category A from the release's docs>" },
    { "class": "<SmokeTestClassName>", "tests": 5, "area": "<category B from the release's docs>" },
    { "class": "EndpointHealthSmokeTest", "tests": 4, "area": "HTTP endpoint health" }
  ],
  "endpointResults": {
    "hac": "302",
    "occ": "302",
    "<customExtension>": "200"
  },
  "commit": "commit_sha"
}
```

## Output

```json
{
  "markdownPath": "update-artifacts/UPDATE_REPORT.md",
  "pdfPath": "update-artifacts/UPDATE_REPORT.pdf",
  "summary": {
    "totalPages": 25,
    "sections": 12
  },
  "manifestUpdate": {
    "manifestPath": "core-customize/manifest.json",
    "status": "updated",
    "commerceSuiteVersion": { "from": "2211.35", "to": "2211.jdk21.15" },
    "iep": { "from": "2211.33", "to": "2211.14" },
    "removedExtensions": [
      { "name": "oldsapext", "reason": "no longer available in 2211.jdk21.15" }
    ]
  }
}
```

`manifestUpdate` is present only on `phase="final"`. `status` is one of:
- `updated` — the file changed on disk (version bump and/or an extension moved to `_removedExtensions`); the orchestrator commits it.
- `already-current` — versions already matched the targets AND no removed extension was still present in `useExtensions`; nothing written.
- `skipped-no-change` — no target values to apply (e.g. `targetVersion` absent) and no removed extensions to move.
- `skipped-no-manifest` — no `manifest.json` found under `commerceRoot`.

`iep` is `null` when the project has no IEP, no `targetIepVersion` was passed, or no `extensionPacks` entry matched.

`removedExtensions` lists the OOTB entries moved out of `useExtensions` into the `_removedExtensions` audit block this pass (empty `[]` when none matched — e.g. a project whose `useExtensions` names no removed extension, or a plan with an empty `deprecatedExtensions`). Custom extensions are never in `plan.deprecatedExtensions`, so they never appear here and are never moved.

## Quick Reference

Sections, in the fixed order emitted (matches `reports/_TEMPLATE.md`):

| # | Section | Content |
|---|---------|---------|
| 1 | Report Metadata | Project, run ID, branch, versions, IEP, JDK, DB, overall status |
| 2 | Executive Summary | Verdict + gate table (build/updatesystem/alltests/runtime), what works, deferred, not-verified, headline risk |
| 3 | Phase Status | Per-phase status (⏳ until each phase runs) |
| 4 | Scope & Codebase Analysis | Custom extensions, files in scope, starting state, overall risk |
| 5 | Summary per Release | Per-release mandated changes + applied summary + commit; `### Others` (build/updatesystem/runtime fixes by area) |
| 6 | Build, System Update & Runtime Results | `### Build` iterations · `### System Update` · `### Runtime Smoke Test` (endpoints + browser gate) |
| 7 | Solr | solrUpgrade decision (single matching case) |
| 8 | Deactivated / Disabled Functionality (risk list) | Neutralized subsystems: item/reason/re-enable/risk |
| 9 | Manual Review & Follow-Up | Flagged items bucketed High/Medium/Low |
| 10 | Deployment Checklist & Rollback | Manifest versions, CCv2 blockers, pre-deployment checklist, rollback |
| 11 | Commit Log | Run-ID-prefixed commits on the branch |


## Implementation

<!-- Load when executing the incremental update algorithm, manifest write-back, or PDF generation -->
<!-- Reference: references/implementation.md -->

See `references/implementation.md` for: incremental update algorithm, sectionMap phase-readiness predicates, atomic write procedure, manifest version write-back logic, and manifest removed-extension move.

## Report Template and Section Renderers

<!-- Load when rendering any report section, or to see the full report structure -->
<!-- Reference: references/report-sections.md -->

See `references/report-sections.md` for: all 12 H2 section renderers (Report Metadata through Commit Log), Formatting Guidelines, and Common Mistakes.

## Gotchas

- **`update-artifacts/` path is `commerceRoot`-relative.** Always build the path as `${commerceRoot}/update-artifacts/UPDATE_REPORT.md`. Do not assume the working directory is `commerceRoot`.
- **All `manualReviewItems` must appear.** The `Manual Review & Follow-Up` section renders ALL items from the global `allResults.manualReviewItems.items[]` aggregate, not a filtered subset. Never silently drop an item because it seems low-priority.
- **PDF is produced ONLY on `phase="final"`.** Running pandoc/wkhtmltopdf on intermediate phase calls is expensive and unnecessary. The final call is the only one that produces `UPDATE_REPORT.pdf`.
- **Write atomically** (write to `.tmp` then rename). If the skill writes `UPDATE_REPORT.md` directly and crashes mid-write, the user loses the previous state. Always write the temp file first and rename.
- **Manifest write-back runs ONLY on `phase="final"`.** Stamping `manifest.json` with target versions before ccv2-update-build-sap-commerce and the ant updatesystem step succeed would record unverified versions. The final pass is the single authorized write.
- **Never invent `targetIepVersion`.** If `targetIepVersion` is absent from the input or empty, leave the `extensionPacks` IEP entry untouched. Never substitute a guessed or fallback version.
- **Only OOTB extensions move to `_removedExtensions`.** The `plan.deprecatedExtensions` set contains only SAP-provided OOTB extensions. Custom extensions can never be in this set and must never be moved. An exact name match is required — no fuzzy matching.

For the full output schema, load `references/output-schema.md`. For the report template and section renderers, load `references/report-sections.md`. For success criteria, load `references/completion.md`.

<!-- Load references/output-schema.md when preparing to return results or checking the output JSON contract -->
<!-- Load references/report-sections.md when rendering any report section or the full report template -->
<!-- Load references/completion.md when checking success criteria or the manifest write-back rules -->

## Success Criteria

- ✅ update-artifacts/UPDATE_REPORT.md generated
- ✅ update-artifacts/UPDATE_REPORT.pdf generated (if pandoc available)
- ✅ **Structure matches `reports/_TEMPLATE.md`:** dynamic H1 (`SAP Commerce Update Report {source} → {target}`) + exactly these 12 H2 sections, in order — Report Metadata, Executive Summary, Phase Status, Scope & Codebase Analysis, Summary per Release, Build/System Update & Runtime Results, Solr, Tomcat, Deactivated / Disabled Functionality (risk list), Manual Review & Follow-Up, Deployment Checklist & Rollback, Commit Log
- ✅ **Report Metadata complete:** project, run ID, branch, source/target, upgrade type, IEP, JDK, DB, overall status, plugin version
- ✅ **Phase Status complete:** one row per phase with status; unfinished phases show ⏳
- ✅ **Summary per Release complete:** per-release mandated-change + applied summary (NO file-level granularity) + `### Others` folding build/updatesystem/runtime/customize fixes
- ✅ **Build/System Update & Runtime complete:** `### Build` iterations, `### System Update`, `### Runtime Smoke Test` (endpoints + browser gate + ant-tests status)
- ✅ Single assembly path: only `orderedSections.map(renderSection)` emits sections (no stale hardcoded block)
- ✅ Executive summary concise (verdict + gate table, <1 page)
- ✅ Manual review items prioritized (High/Medium/Low)
- ✅ Deployment checklist actionable
- ✅ Professional formatting
- ✅ **Manifest version write-back (phase="final"):** `manifest.json` → `commerceSuiteVersion` set to `targetVersion`, and the `integrations` `extensionPacks` entry set to `targetIepVersion` when both the value and the entry exist; idempotent and non-fatal; `manifestUpdate` returned for the orchestrator to commit; surfaced in "Deployment Checklist & Rollback → Manifest versions"
- ✅ **Manifest removed-extension move (phase="final"):** every `useExtensions` entry whose name is in the doc-driven `plan.deprecatedExtensions` set is moved into `_removedExtensions` (name + reason + source); custom extensions are never touched; idempotent; reported in `manifestUpdate.removedExtensions`
