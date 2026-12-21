# Success Criteria

Load this when verifying that the documentation skill completed correctly.

## Checklist

- update-artifacts/UPDATE_REPORT.md generated
- update-artifacts/UPDATE_REPORT.pdf generated (if pandoc available, phase="final" only)
- Structure matches `reports/_TEMPLATE.md`: dynamic H1 (`SAP Commerce Update Report {source} -> {target}`) + exactly these 12 H2 sections, in order: Report Metadata, Executive Summary, Phase Status, Scope & Codebase Analysis, Summary per Release, Build/System Update & Runtime Results, Solr, Tomcat, Deactivated / Disabled Functionality (risk list), Manual Review & Follow-Up, Deployment Checklist & Rollback, Commit Log
- Report Metadata complete: project, run ID, branch, source/target, upgrade type, IEP, JDK, DB, overall status, plugin version
- Phase Status complete: one row per phase with status; unfinished phases show pending
- Summary per Release complete: per-release mandated-change + applied summary (NO file-level granularity) + `### Others` folding build/updatesystem/runtime/customize fixes
- Build/System Update & Runtime complete: `### Build` iterations, `### System Update`, `### Runtime Smoke Test` (endpoints + browser gate + ant-tests status)
- Single assembly path: only `orderedSections.map(renderSection)` emits sections (no stale hardcoded block)
- Executive summary concise (verdict + gate table, under 1 page)
- Manual review items prioritized (High/Medium/Low)
- Deployment checklist actionable
- Professional formatting
- Manifest version write-back (phase="final"): `manifest.json` -> `commerceSuiteVersion` set to `targetVersion`, and the `integrations` `extensionPacks` entry set to `targetIepVersion` when both the value and the entry exist; idempotent and non-fatal; `manifestUpdate` returned for the orchestrator to commit; surfaced in "Deployment Checklist & Rollback -> Manifest versions"
- Manifest removed-extension move (phase="final"): every `useExtensions` entry whose name is in the doc-driven `plan.deprecatedExtensions` set is moved into `_removedExtensions` (name + reason + source); custom extensions are never touched; idempotent; reported in `manifestUpdate.removedExtensions`
