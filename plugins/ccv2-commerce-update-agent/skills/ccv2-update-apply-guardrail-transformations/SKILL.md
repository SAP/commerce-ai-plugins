---
name: ccv2-update-apply-guardrail-transformations
description: Use after the ccv2-update-transform-dynamic transformation stage completes to catch any unhandled plan items. Reads transformation-plan.json + ccv2-update-transform-dynamic results + UPDATE_ANALYSIS.md, computes the delta of unhandled changes, applies them using Claude's reasoning over dynamically-fetched release notes, and flags items requiring manual review. Handles customCodeIssues, new API changes from future versions, and edge cases not covered by specialized skills.
allowed-tools: Bash Read Write Edit Skill Agent
metadata:
  version: "1.0"
---

# Apply Guardrail Transformations

## Overview

Adaptive guardrail skill that runs AFTER the per-release transform loop (`ccv2-update-transform-dynamic`) and BEFORE the build (`ccv2-update-build-sap-commerce`). `ccv2-update-transform-dynamic` walks the resolved release range and applies each release's slice of the plan; this skill is the final sweep afterward for anything not consumed per-release — particularly `customCodeIssues[]`, cross-cutting `release: "all"` leftovers, and new change categories introduced in future SAP Commerce versions.

**File input: the SHARED `transformation-plan.json` (cross-release view).** The per-release plan files (`transformation-plan-<relTag>.json`) are consumed by the Phase 3a `ccv2-update-transform-dynamic` subagents only and are NOT read here — this skill needs the aggregated view to compute the delta of unhandled changes across all releases.

Your job is simple: (1) apply all remaining transformations not handled by specialized skills, (2) commit to git, (3) self-review via `ccv2-update-reviewer`, (4) return `{ workReport, reviewResult }`. The orchestrator inspects `reviewResult.approved`; if issues are flagged, you may be called again with feedback.

## When to Use

Use when:
- After the ccv2-update-transform-dynamic transformation stage completes, before the ccv2-update-build-sap-commerce build iteration
- For both MAJOR and MINOR update types
- When `transformation-plan.json` contains `customCodeIssues` or items not covered by specialized skills

Do NOT use for:
- Replacing specialized skills (they handle high-volume patterns better)
- Build error fixing (handled by `ccv2-update-fix-build-errors` during the build stage)
- SAP platform code (only `/bin/custom`)
- Running before ccv2-update-transform-dynamic (specialized skills must run first)

## Input

- **codebasePath**: Path to customer custom code (`/bin/custom`)
- **commerceRoot**: SAP Commerce root (reads `transformation-plan.json`; git ops)
- **transformationPlan**: The transformation plan JSON (passed inline)
- **transformResults**: Per-release results from ccv2-update-transform-dynamic (Solr provenance dedup)
- **updateType**: `MAJOR` or `MINOR`

See `references/output-schema.md` for the full Input field list.

## Output

Returns `{ workReport, reviewResult }`. `workReport` reports `filesModified`, `changesApplied`, `errors`, `gitCommits`, `summary`, `unhandledItems[]`, `manualReviewItems[]`. See `references/output-schema.md` for the complete JSON shape, the mandatory git-commit snippet, and the Return Format.

## Critical Rules

### Extension Handling Rule
When handling `localextensions.xml` changes, ALWAYS comment out removed extensions (never delete). Use an XML comment containing "removed":

```xml
<!-- Before -->
<extension name="someDeprecatedExt"/>
<!-- After -->
<!-- removed: <extension name="someDeprecatedExt"/> -->
```

### Customize Source Rule (source-root filter)
Enforce these hard rules **before applying any change** to a plan item tagged `sourceRoot`:

| `sourceRoot` value | Origin | Action |
|--------------------|--------|--------|
| `custom` (or missing) | `bin/custom/**` | ✅ Apply as usual. |
| `config-customize` | `STANDARD_CONFIG_CUSTOMIZE` (`${CONFIG_DIR}/customize`) | ✅ Apply as usual — transformed IN PLACE. |
| `customize` | `CUSTOMIZE_OVERLAY` (`_CUSTOMIZE_`) | ✅ Apply as usual — transformed IN PLACE. Do NOT copy anywhere; do NOT run `ant customize`. |
| `env-customize` | `ENV_CUSTOMIZE` (`env/<env>/customize`) | ⛔ **NEVER apply.** Record in `unhandledItems[]` with reason `"env-customize items are REPORT_ONLY and must never be transformed"`. |

```javascript
const REPORT_ONLY_ROOTS = new Set(['env-customize']);
const isTransformable = (item) => !REPORT_ONLY_ROOTS.has(item.sourceRoot);
```

Never attempt to edit `binaryFindings[]`, `envInventory[]`, `duplicateFindings[]`, `projectSpecificApplication[]`, or `manualReviewItems[]` — those are reporting-only arrays, consumed by `ccv2-update-generate-documentation`, not this skill.

### Solr Source Rule
Two of the three Solr source types are transformable, one is strictly report-only, and the `manifestEdit` is owned exclusively by `ccv2-update-transform-dynamic`. Before applying any `solrUpgrade.migrationInstructions[]` item, load `references/solr-dedup.md` for the rule table, the ccv2-update-transform-dynamic-provenance dedup Set (sole authority), and the mandatory `solrPreApplyGuard` idempotency check.

## Gotchas

- ENV_CUSTOMIZE items in the plan are a bug in analyzer output — NEVER apply them; record in `unhandledItems[]` with the mandated reason.
- ENVIRONMENT_SPECIFIC_SOLR sources are REPORT_ONLY — any plan item resolving to an env Solr path goes to `unhandledItems[]`, never applied.
- The `manifestEdit` for Solr is owned exclusively by `ccv2-update-transform-dynamic` Step 4.6. This skill does NOT apply it as a fallback. See `references/solr-dedup-notes.md` for the design rationale.
- The `solrPreApplyGuard` idempotency check is mandatory before every Solr apply — `oldPattern not found` means ccv2-update-transform-dynamic already applied it; do not duplicate.
- Never edit `binaryFindings[]`, `envInventory[]`, `duplicateFindings[]`, `projectSpecificApplication[]`, or `manualReviewItems[]` — these are reporting-only arrays.
- This is the catch-all sweep AFTER the per-release loop — check git log first to avoid re-applying changes already committed by `ccv2-update-transform-dynamic`.
- Every `manualReviewItems` entry needs a unique kebab-case `id`: `remaining-{category}-{filename-slug}` (e.g. `remaining-custom-code-myservice`) — required for orchestrator dedup.

## Success Criteria

- All `customCodeIssues[]` either resolved or flagged for manual review
- Unknown plan categories processed or flagged; no silently dropped plan items
- No Solr instruction applied to an `ENVIRONMENT_SPECIFIC_SOLR` file; no Solr instruction applied twice (ccv2-update-transform-dynamic provenance dedup + `solrPreApplyGuard`)
- Zero regressions to ccv2-update-transform-dynamic specialized-skill changes
- Git commit created with a descriptive message
- Self-review completed via `ccv2-update-reviewer` (see `references/self-review.md`)

## References

Load these on demand — not unconditionally:

- `references/solr-dedup.md` — Load before applying any `solrUpgrade.migrationInstructions[]` item: the Solr Source Rule table, the ccv2-update-transform-dynamic-provenance dedup Set, and the `solrPreApplyGuard` idempotency check.
- `references/solr-dedup-notes.md` — Load for the design history behind the `manifestEdit`-ownership constraint (BLOCKER-1/BLOCKER-2, Patch #6) and the `transformResults` provenance shape.
- `references/self-review.md` — Load before the mandatory self-review step: the exact Task-spawn template, ledger field schema, and "how to tell you did it right".
- `references/output-schema.md` — Load when you need the full Input list, Output JSON, the mandatory git-commit snippet, or the Return Format.
