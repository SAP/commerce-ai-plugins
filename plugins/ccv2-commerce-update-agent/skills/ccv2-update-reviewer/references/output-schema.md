# Output Schema

### For Plan Review

`approved` is **derived**, not hardcoded: it is `false` whenever the reviewer auto-removed plan items (`removals[]`) or detected high-risk security changes (`highRiskWarnings[]`). A `false` means the orchestrator must obtain human sign-off before proceeding (it does NOT auto-abort). A plan that only received additions/modifications auto-approves.

```json
{
  "approved": false,
  "reviewResult": "APPROVED_WITH_WARNINGS",
  "requiresManualReview": true,
  "canProceedWithoutReview": false,
  "modifications": [
    {
      "type": "addition",
      "category": "configurationChanges",
      "item": {},
      "reason": "Missing Tomcat 10 multipart config change from Section 13"
    }
  ],
  "removals": [],
  "warnings": [
    "High-risk: Security configuration in /custom/myext/src/OAuth2Config.java"
  ],
  "highRiskWarnings": [
    "High-risk: Security configuration in /custom/myext/src/OAuth2Config.java"
  ],
  "approvalNotes": "Plan approved with 1 addition. High-risk security change requires sign-off.",
  "reviewedAt": "2026-03-30T10:15:00Z"
}
```

Field semantics:
- `approved` — `!requiresManualReview`. Primary gate the orchestrator blocks on.
- `reviewResult` — `APPROVED | APPROVED_WITH_WARNINGS | REJECTED`. `REJECTED` when `removals[]` is non-empty (destructive); `APPROVED_WITH_WARNINGS` when only high-risk warnings gate; `APPROVED` otherwise.
- `requiresManualReview` — `true` when removals or high-risk warnings exist → orchestrator routes to human sign-off (parity with `reviewRuntimeFix.requiresManualIntervention`).
- `canProceedWithoutReview` — plan_approval alias for `approved` (parity with `canReturnToOrchestrator` / `canProceedWithImplementation`).
- `highRiskWarnings` — the `/^High-risk:/` subset of `warnings[]` that triggered sign-off.

A fully clean plan returns `approved: true`, `reviewResult: "APPROVED"`, `requiresManualReview: false`, empty `removals`/`highRiskWarnings`.

### For Work Validation
```json
{
  "approved": true,
  "validationResult": "PASS",
  "discrepancies": [],
  "missingChanges": [],
  "unexpectedChanges": [],
  "provenanceViolations": [],
  "solrViolations": [],
  "solrStatus": "APPLIED",
  "gitCommitsVerified": true,
  "notes": "All 2211-jdk21.4 transformations applied correctly. 234 files modified as expected.",
  "canReturnToOrchestrator": true
}
```

> **Provenance gate (ccv2-update-transform-dynamic):** `ccv2-update-transform-dynamic` is doc-derived, so its work report carries `provenance[] = [{ file, oldPattern, newPattern, kind, docHref, docSection }]`. Work validation **fails** if any applied change lacks a non-empty `docHref` AND `docSection`, or if the step reported applied changes with no `provenance[]` at all. A rule with no citation must never have been applied — the offending entries are returned in `provenanceViolations[]`.

> **Segmenter-parity note (plan approval):** the Markdown `segmentsOf` in `ccv2-update-transform-dynamic` Step 2 is the canonical content extractor; `ccv2-update-analyze-commerce-codebase`'s coverage sweep carries a copy that must stay **byte-identical** (same `MD_TOKEN_RE` branches and tag dispatch). If a plan review surfaces a coverage-sweep result that disagrees with what `ccv2-update-transform-dynamic` derived from the same doc, suspect drift between the two copies and flag it for manual check — the two must emit the same `{tag,text}` segments.

> **Solr gate:** independently of the general provenance gate, every Solr-adjacent applied edit is checked against these invariants: (i) no file under an `ENVIRONMENT_SPECIFIC_SOLR` canonical path appears in `provenance[]`; (ii) no `.jar`/`.class` is edited; (iii) `baseline-copy` as a `kind` is forbidden (target-baseline comparison is informational only); (iv) when `solrUpgrade.manifestEdit.required === true` and the current release owns the directive, the work report carries a `kind:"manifest"` entry on `manifest.json`; (v) a `SUPPORTED_PRESERVE` decision forbids `versionChangeRequired === true`; (vi) `reindex.required === true` requires a corresponding `manualReviewItems[]` TODO (reindex is never executed). Failures land in `solrViolations[]` and block the step. The reviewer also assigns `solrUpgrade.status` ∈ `{APPLIED, APPLIED_WITH_WARNINGS, UNCHANGED, MANUAL_REVIEW, PARTIAL, FAILED}` based on the aggregated outcome AND **persists the mutated plan back to `transformation-plan.json`** (F-02) so downstream consumers of `allResults.transformationPlan.solrUpgrade.status` observe the authoritative reviewed status. Status calculation semantics are unchanged by F-02 — only persistence was added.

### For Runtime Fix Approval (ccv2-update-orchestrator:runtime-validation)
```json
{
  "approved": true,
  "reviewResult": "APPROVED",
  "feedback": "Root cause analysis is correct. Proposed fix addresses the actual update gap.",
  "modifications": [],
  "warnings": [
    "Check for similar missed files in other non-standard directories"
  ],
  "approvedFixes": [
    {
      "description": "Transform remaining javax.servlet imports",
      "files": ["CustomFilter.java", "AnotherFilter.java"],
      "approved": true
    }
  ],
  "rejectedFixes": [],
  "requiresManualIntervention": false,
  "canProceedWithImplementation": true
}
```

### For Runtime Fix Approval
```json
{
  "approved": true,
  "reviewResult": "APPROVED",
  ...
}
```

**Possible reviewResult values:**
- `APPROVED` - Fix is correct, proceed with implementation
- `APPROVED_WITH_MODIFICATIONS` - Fix approved but with changes (see modifications array)
- `REJECTED` - Fix is incorrect or addresses symptom not root cause
- `NEEDS_MORE_ANALYSIS` - Root cause not properly identified, need more investigation
- `MANUAL_INTERVENTION_REQUIRED` - Issue too complex for automated fix

### Optional `journalEntry` (all reviewType outputs)

Every reviewer output MAY include an optional `journalEntry` block that the orchestrator writes into the run's `RUN_JOURNAL_*.md`. The reviewer's chain-of-thought is especially valuable — what it approved, what it rejected, and why.

```json
{
  "journalEntry": {
    "summary": "Reviewed <reviewType> for <subagentName or skill>: <verdict>. <one-line rationale>.",
    "documentationConsulted": [
      "UPDATE_ANALYSIS.md §<sections cross-referenced>",
      "transformation-plan.json",
      "<subagent's work report>",
      "<git commits verified>"
    ],
    "decisions": [
      "Accepted <N> transformations without modification.",
      "Requested modifications to <N> items — reason: <e.g. missed edge case, wrong scope>.",
      "Rejected <N> items — reason: <e.g. addresses symptom not root cause, workaround, out of plan>."
    ],
    "problems": [
      {
        "error": "<what the reviewer flagged>",
        "rootCause": "<why the subagent's work fell short>",
        "fix": "<what the reviewer required — feedback returned to subagent for rework>"
      }
    ]
  }
}
```

For plan_approval, phrase decisions around plan modifications/additions/removals. For work_validation, phrase around missingChanges/discrepancies. For runtime_fix_approval, phrase around approvedFixes/rejectedFixes and root-cause verification. For punchout testing validation, phrase around punchout retry logic and zip-vs-fallback correctness.
