---
name: ccv2-update-reviewer
description: Central review authority for SAP Commerce Update. Reviews release notes and update analysis, approves/modifies the transformation plan before execution starts, validates each work skill's output against the plan, approves runtime fix proposals before implementation. Invoked by work skills on their own output (review-in-subagent pattern) — NOT by the orchestrator directly.
allowed-tools: Bash Read Write Skill
metadata:
  version: "1.0"
---

# Update Reviewer

## Overview

The Update Reviewer is the **central quality authority** for SAP Commerce JDK 21 updates. It is invoked by each work skill (`ccv2-update-analyze-commerce-codebase`, `ccv2-update-transform-dynamic`, `ccv2-update-apply-guardrail-transformations`, `ccv2-update-fix-build-errors`, `ccv2-update-fix-updatesystem-errors`, the runtime-analysis subagent (`runtime-smoke-test-analysis`, an orchestrator inline prompt), `ccv2-update-fix-runtime-errors`) on its own output **before** that skill returns control to the orchestrator. See **"CRITICAL: Update Reviewer Integration (review-in-subagent)"** in the orchestrator SKILL.md for the pattern.

Capabilities:

1. **Pre-Execution Review**: Reviews release notes, update analysis, and transformation plan BEFORE any transformations run (called by `ccv2-update-analyze-commerce-codebase` when the plan is first produced)
2. **Plan Approval**: Suggests modifications, additions, or removals to the transformation plan
3. **Checkpoint Validation**: Each work skill reviews its own output before returning to the orchestrator
4. **Runtime Fix Approval**: Reviews proposed runtime fixes BEFORE they are implemented (called by the runtime-analysis subagent, `runtime-smoke-test-analysis`)
5. **Quality Gate**: Only after reviewer approval can a work skill return a success verdict to the orchestrator

This ensures consistent quality control and prevents drift from the update requirements.

## When to Use

**This skill is NOT invoked by the orchestrator.** The orchestrator reads `reviewResult` from each work skill's return value and acts on `approved` / `canProceedWithImplementation`.

**Each work skill invokes this skill once, at the end of its own run, on its own output:**

| Work skill | Invoked with | Timing |
|---|---|---|
| `ccv2-update-analyze-commerce-codebase` | `reviewType: plan_approval` | After `transformation-plan.json` is written |
| `ccv2-update-transform-dynamic` (per release) | `reviewType: work_validation`, `releaseFilter: <relTag>` | After the per-release doc-driven edits are applied (before the wrapper commits) |
| `ccv2-update-apply-guardrail-transformations` | `reviewType: work_validation` | After the `ccv2-update-apply-guardrail-transformations` catch-all sweep |
| `ccv2-update-fix-build-errors` | `reviewType: work_validation` | After the iteration's fix commit |
| `ccv2-update-fix-updatesystem-errors` | `reviewType: work_validation` | After the iteration's fix commit |
| `runtime-smoke-test-analysis` (runtime-analysis subagent,inline prompt, no SKILL.md) | `reviewType: runtime_fix_approval` | BEFORE the fix is applied — on the proposal |
| `ccv2-update-fix-runtime-errors` | `reviewType: work_validation` | After the fix implementation commit |

**Ledger responsibility**: every work skill that invokes this reviewer MUST append one JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with the call's outcome. See the orchestrator SKILL.md **"CRITICAL: Reviewer Ledger"** section for the exact field schema. The reviewer itself does not write the ledger — the caller does.

**Enforcement**:
- `grep -c "Use skill: ccv2-update-reviewer" skills/ccv2-update-orchestrator/SKILL.md` must return exactly 2 (the two documentary bullets in that file). The orchestrator's runtime-analysis inline prompt (Step 6, role `runtime-smoke-test-analysis`) lives in `skills/ccv2-update-orchestrator/references/phase-implementation.md` (1 hit there), so it does not add to the SKILL.md count. A SKILL.md count > 2 means a direct `Agent()` spawn was added — pattern violated. (Mirrors `orchestrator/SKILL.md` "Enforcement".)
- The distinct work-skill directories that invoke this reviewer must be exactly the 6 in the table above. After the progressive-disclosure refactor each caller lives in that skill's `SKILL.md` **or** its `references/*.md`, so dedup by skill directory and exclude the orchestrator and this reviewer:
  ```bash
  grep -rl "Use skill: ccv2-update-reviewer" skills/ \
    | grep -vE 'ccv2-update-orchestrator/|ccv2-update-reviewer/' \
    | sed -E 's#(skills/[^/]+)/.*#\1#' | sort -u
  ```
  must list exactly those 6 skill directories (the runtime-analysis caller, `runtime-smoke-test-analysis`, is an inline prompt in orchestrator `references/phase-implementation.md`, so it does not add a hit here).

## Input

### For Plan Review (invoked by ccv2-update-analyze-commerce-codebase after it produces the plan)
```json
{
  "reviewType": "plan_approval",
  "updateAnalysisPath": "update-artifacts/UPDATE_ANALYSIS.md",
  "transformationPlanPath": "update-artifacts/transformation-plan.json",
  "sourceVersion": "2211.35",
  "targetVersion": "2211.jdk21.7",
  "updateType": "MAJOR"
}
```

### For Work Validation (invoked by the work skill on its own output after a transform step)
```json
{
  "reviewType": "work_validation",
  "releaseFilter": "2211-jdk21.4",
  "subagentName": "ccv2-update-transform-dynamic",
  "workReport": {
    "filesModified": 234,
    "changesApplied": [...],
    "errors": [],
    "gitCommits": ["abc123", "def456"]
  },
  "transformationPlanPath": "update-artifacts/transformation-plan.json"
}
```

> **Scoping — `releaseFilter` vs `subagentName`:** `ccv2-update-transform-dynamic` is release-driven, so the orchestrator calls work_validation once per release with `releaseFilter` set to the release tag (`2211-jdk21.N`). When `releaseFilter` is present, the reviewer computes the expected changes from **only** the plan items whose `release === releaseFilter || release === "all"` — it must NOT flag later releases' not-yet-applied changes as missing. `subagentName` is then optional/informational.
>
> The legacy `subagentName`-only path (no `releaseFilter`) is still supported for any caller that self-reports per skill: expected changes come from `getExpectedChangesForSubagent(plan, subagentName)` across the whole plan.

### For Runtime Fix Approval (called by the runtime-analysis subagent, `runtime-smoke-test-analysis`, BEFORE implementing)
```json
{
  "reviewType": "runtime_fix_approval",
  "iteration": 3,
  "proposal": {
    "errorsFound": [
      {
        "error": "ClassNotFoundException: javax.servlet.http.HttpServletRequest",
        "location": "CustomFilter.java:45",
        "rootCause": "Import transformation missed this file - still using javax.servlet",
        "relatedUpdateSection": "Section 1: javax→jakarta transformation"
      }
    ],
    "proposedFixes": [
      {
        "description": "Transform remaining javax.servlet imports to jakarta.servlet",
        "files": ["CustomFilter.java", "AnotherFilter.java"],
        "changes": "Replace import javax.servlet.* with import jakarta.servlet.*",
        "rationale": "These files were in a non-standard location and missed by ccv2-update-analyze-commerce-codebase",
        "risk": "LOW",
        "rollbackPlan": "git revert <commit>"
      }
    ],
    "alternativeApproaches": [
      "Could suppress the error with a compatibility shim, but this would leave update incomplete"
    ]
  },
  "codebasePath": "/path/to/custom"
}
```

## Output

Top-level shape differs by `reviewType`. See `references/output-schema.md` for the full per-reviewType output shapes, provenance gate notes, Solr gate notes, and the optional `journalEntry` block.

**Summary of top-level fields:**
- `approved` (boolean) — primary gate: the calling skill MUST NOT return to the orchestrator unless `true`. **Derived, never hardcoded** — each reviewType computes it from its result.
- `canReturnToOrchestrator` (work_validation alias for `approved`)
- `canProceedWithImplementation` (runtime_fix_approval alias for `approved`)
- `canProceedWithoutReview` (plan_approval alias for `approved`)
- `requiresManualReview` (plan_approval) — `true` when the reviewer auto-removed plan items or flagged high-risk security changes; signals the orchestrator to get human sign-off rather than auto-proceed. Mirrors `requiresManualIntervention` on runtime_fix_approval.

> If you need the full output schemas or Solr gate semantics, read `references/output-schema.md`.

## Gotchas

1. **Doc-gating awareness**: Detection is doc-driven via the analyzer's phase-5.6 coverage sweep → `customCodeIssues[]`. The only residual doc-gate is extension removal (`plan.docSignals.deprecatedExt`): a deprecated-extension requirement absent from the plan is NOT a gap when `plan.docSignals.deprecatedExt === null` (no in-range release mandates removal). All other expected changes flow through `customCodeIssues[]` / `dependencyChanges[]` — never flag their absence under a legacy typed bucket.

2. **Reporting-only arrays are not expected changes**: `binaryFindings[]`, `envInventory[]`, `duplicateFindings[]`, `projectSpecificApplication[]`, and `manualReviewItems[]` describe findings, not edits. Never validate them against the work report.

3. **ENV customize / ENV Solr are REPORT_ONLY**: Any applied edit whose file path falls under an `ENVIRONMENT_SPECIFIC_SOLR` or `env-customize` source root is a violation — those sources are never transformed.

4. **Provenance gate is hard**: Every applied change from `ccv2-update-transform-dynamic` must carry non-empty `docHref` AND `docSection`. Missing provenance → FAIL, not a warning.

5. **Solr `manifestEdit` is owned by `ccv2-update-transform-dynamic`**: `ccv2-update-apply-guardrail-transformations` does NOT fallback-apply `manifestEdit`. Gate (iv) catches a missing `kind:"manifest"` entry and triggers per-release retry.

6. **`ant initialize` is forbidden absolutely**: If a runtime-analysis subagent (`runtime-smoke-test-analysis`) fix proposal or root-cause analysis suggests initializing the database, REJECT it unconditionally. Direct DB changes are also forbidden — all data changes must go through a patch extension.

7. **Environment prerequisites are allowlisted + human-approved, not keyword-skipped**: The arm64 Tanuki `xattr`/`chmod` pre-flight is handled **in the orchestrator's own turn via `AskUserQuestion`, before the `ant updatesystem` step**, behind an **exact-literal allowlist** and an explicit human approval gate. It is **state-aware** — the orchestrator probes actual wrapper state first (`xattr -p com.apple.quarantine` / `test -x`) and only prompts when a wrapper is genuinely quarantined or non-executable; a clean wrapper is a silent no-op (no prompt, no ledger line). Every offered command is audited to the reviewer ledger (`reviewType: "env_prereq_approval"`). Never skip analysis just because a proposal mentions `xattr`/`chmod`/quarantine/Tanuki/Gatekeeper/arm64. If a proposal **exactly matches** an allowlisted literal, note it belongs to the orchestrator pre-flight; if it does **not** match (extra args, other paths, chained/substituted commands, any other permission/attribute change), review it, require human approval, and REJECT workarounds. See `references/validation-rules.md` § Environment Prerequisites.

8. **Binary artifacts are never edited**: `.jar` and `.class` files must never appear in `provenance[]` with an edit `kind`. Flag as a violation.

9. **`baseline-copy` kind is forbidden**: Target-baseline comparison (B3) is informational only. `kind:"baseline-copy"` in provenance[] is a Solr gate violation.

10. **Reviewer does NOT write the ledger**: The calling skill appends one JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl`. The reviewer only returns the result.

11. **Plan review can REJECT — `approved` is a real gate**: `reviewPlan` returns `approved: false` (with `requiresManualReview: true`) when it auto-removed plan items (`reviewResult: REJECTED`) or detected high-risk security changes (OAuth2/SAML/`WebSecurityConfigurerAdapter`/filter-chain/datasource → `reviewResult: APPROVED_WITH_WARNINGS`). These used to be warnings-only and always approved — that was the SDI-4 "always approve" defect. A `false` does NOT fatally abort the run: the orchestrator routes it to an operator `AskUserQuestion` sign-off (see orchestrator `phase-implementation.md` § analysis-review) and only aborts on decline. Pure additions/modifications still auto-approve.

> If you need the full phase-ccv2-update-reviewer-1/2/3 implementation with helper functions, read `references/implementation.md`.
> For branch comparison exclusions, per-category validation rules, git commit requirements, error handling table, and the orchestrator integration contract, read `references/validation-rules.md`.
