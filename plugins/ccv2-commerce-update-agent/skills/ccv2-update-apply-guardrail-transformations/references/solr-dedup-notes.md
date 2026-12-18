# Solr dedup design history — manifestEdit ownership

## Contract — manifestEdit ownership (Model A, BLOCKER-2 clarification, Patch #6)

`plan.solrUpgrade.manifestEdit` is applied **EXCLUSIVELY** by
`ccv2-update-transform-dynamic` Step 4.6 during the per-release transform loop, gated on
`ownerIsThisRelease`. The `ccv2-update-apply-guardrail-transformations` skill does **NOT** fallback-apply
`manifestEdit` — duplicating the manifest-edit implementation across two
skills was explicitly rejected in review cycles.

Under failure recovery (`ccv2-update-transform-dynamic` Step 4.6 raises or fails to apply),
`ccv2-update-reviewer` gate (iv) catches the missing `kind:"manifest"` provenance entry and triggers
per-release retry (up to 3 attempts). Permanent failure after retries is a
manual-review outcome, not a ccv2-update-apply-guardrail-transformations responsibility.

## BLOCKER-1 / Patch #6 background

BLOCKER-1 (patch #6) extended `planIsEmpty` so `ccv2-update-transform-dynamic` is
always invoked when the owner release has a pending `manifestEdit`.
Previously, a Solr-only slice could be skipped by the pre-filter, causing
`manifestEdit` to be silently lost — that path is closed by Patch #6.

## ccv2-update-transform-dynamic results provenance shape

The orchestrator pushes:
```javascript
transformResults.push({ release: relTag, result: lastResult, reviewResult, attempts })
```

The per-release work report (including its `provenance` array) is nested
under `.result`, not at the top level. A top-level `r.provenance` read would
always be undefined → the Set would always be empty → the "sole authority"
catch-all dedup would be non-functional. Always read `r.result?.provenance`.
