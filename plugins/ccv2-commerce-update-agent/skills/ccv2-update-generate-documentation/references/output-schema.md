# Output Schema

## JSON Output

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

`removedExtensions` lists the OOTB entries moved out of `useExtensions` into the `_removedExtensions` audit block this pass (empty `[]` when none matched). Custom extensions are never in `plan.deprecatedExtensions`, so they never appear here and are never moved.

## Report Sections (fixed order)

| # | Section | Content |
|---|---------|---------|
| 1 | Report Metadata | Project, run ID, branch, versions, IEP, JDK, DB, overall status |
| 2 | Executive Summary | Verdict + gate table (build/updatesystem/alltests/runtime), what works, deferred, not-verified, headline risk |
| 3 | Phase Status | Per-phase status (⏳ until each phase runs) |
| 4 | Scope & Codebase Analysis | Custom extensions, files in scope, starting state, overall risk |
| 5 | Summary per Release | Per-release mandated changes + applied summary + commit; `### Others` (build/updatesystem/runtime fixes by area) |
| 6 | Build, System Update & Runtime Results | `### Build` iterations · `### System Update` · `### Runtime Smoke Test` (endpoints + browser gate) |
| 7 | Solr | solrUpgrade decision (single matching case) |
| 8 | Tomcat | B5/B3/B4 Tomcat config + SSL migration + template comparison |
| 9 | Deactivated / Disabled Functionality (risk list) | Neutralized subsystems: item/reason/re-enable/risk |
| 10 | Manual Review & Follow-Up | Flagged items bucketed High/Medium/Low |
| 11 | Deployment Checklist & Rollback | Manifest versions, CCv2 blockers, pre-deployment checklist, rollback |
| 12 | Commit Log | Run-ID-prefixed commits on the branch |
