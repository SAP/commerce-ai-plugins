## Report Metadata

| Field | Value |
|---|---|
| **Project** | {project_name} |
| **Run ID** | {run_id} |
| **Git branch** | `{branch}` (base: `{base_branch}`) |
| **Report date** | {current_date} |
| **Source version** | {source_version} |
| **Target version** | {target_version} |
| **Upgrade type** | {MAJOR\|MINOR} |
| **Integration Extension Pack** | {iep_from} → {iep_to} (or _n/a_) |
| **JDK used for build** | {sapmachine_version} |
| **Database** | {db_engine + name, pre-existing / initialized} |
| **Overall status** | {✅ Success \| ⚠️ Manual Review Required \| ❌ Failed at Phase X} |
| **Plugin version** | {pluginVersion \| n/a} |
| **LLM model** | {allResults.llmModel} |

> `ant initialize` was **never** run — the existing database was preserved throughout.

---

## Executive Summary

<!-- SOURCE: phase="final" verdict + build/updateSystem/antTests/runtime results. ~1 page. Verdict first. -->

{2–4 sentence plain-language outcome: what was upgraded, did it build/boot, headline risk.}

| Gate | Result |
|---|---|
| Build (`ant clean all`) | {✅ SUCCESS, 0 errors \| ❌} |
| System update (`ant updatesystem`) | {✅ SUCCESS \| ⏭️ not run — reason \| ❌} |
| Ant tests (`ant alltests`) | {✅ \| ⏭️ skipped — reason} |
| Runtime smoke test | {✅ PASS \| ⚠️ partial — N contexts down \| ❌} |

**What works:** {verified-good outcomes}
**Deferred / disabled:** {pointer to "Deactivated / Disabled Functionality"; name the high-risk items}
**Not verified (out of scope this run):** {tests not run, SSO not smoke-tested, page render not exercised, etc.}
**Headline risk:** {low/medium/high + the single most important caveat}

---

## Phase Status

<!-- SOURCE: orchestrator CHECKPOINT.json (per-phase results). Rows for unfinished phases show ⏳. -->

| Description | Status |
|---|---|
| Read release notes / resolve release range | {✅} |
| Version confirmation gate (human) | {✅ Confirmed} |
| Analyze codebase → transformation plan | {✅} |
| Reviewer plan approval | {✅ APPROVED \| APPROVED_WITH_CONDITIONS} |
| Transform (per-release loop) | {✅ + committed} |
| Guardrail transformations (catch-all) | {✅ \| ⚠️ Partial} |
| `ant customize` (standard) | {✅ \| ⏭️ No-op / NOT_APPLICABLE} |
| Build (`ant clean all`) | {✅ SUCCESS} |
| `ant alltests` | {✅ \| ⏭️ skipped} |
| System update (`ant updatesystem`) | {✅ \| ⏭️ OUTSTANDING — reason} |
| Runtime smoke test + browser gate | {✅ \| ⚠️ \| ⏭️} |
| Documentation (this report) | ✅ |
| Final checkpoint | {✅} |

---

## Scope & Codebase Analysis

<!-- SOURCE: ccv2-update-analyze-commerce-codebase summary{} -->

- **Custom extensions:** {N} under `{bin/custom path}` — {list or "see appendix"}.
- **Files in scope:** {totalJavaFiles} Java, {totalXMLFiles} XML, {totalFiles} total.
- **Starting state:** {PARTIALLY_MIGRATED (K target-namespace imports already present) / clean source baseline}.

---

## Summary per Release

<!-- SOURCE: aggregatePhase3a() byKind{} + ccv2-update-transform-dynamic workReport (per release) + fix-build/fix-updatesystem/fix-runtime.
     CHANGE / DOCUMENTATION level only — summarize what each release mandated and what was done.
     DO NOT list individual files. Cite the driving doc section where it adds meaning. -->

| Release | What the release mandated (docs) | Changes applied (summary) | Commit |
|---|---|---|---|
| {2211-jdk21.N} | {e.g. javax→jakarta namespace; JSTL taglib URIs} | {e.g. jakarta namespace cutover; JSTL dep bumped} | `{sha}` |
| {2211-jdk21.M} | {e.g. Tomcat 10.1 SSL connector; Spring 6 API} | {e.g. server.xml SSLHostConfig; @Required removed} | `{sha}` |

### Others

Changes surfaced by the platform swap / runtime that no single release doc predicted. Summarized by area, not by file. Includes standard `ant customize` execution status (`phaseResults.customize.status`).

| Area | Summary of fixes |
|---|---|
| Build fixes | {e.g. commons lang→lang3 / collections→collections4; Spring 6 Assert messages; jakarta.ws.rs; dropped-lib re-adds} |
| System update (`updatesystem`) | {e.g. missing-locale seed extension; media-id collision cleared; type-system fixes} |
| Server start / runtime | {e.g. SS6 mvcHandlerMappingIntrospector; EhCache 2→3; PathPatternParser fallback; SSL TLS protocol} |
| Customize (`ant customize`) | {customize_status_badge} — {customize_reason}; UNKNOWN binaries preserved unchanged require manual validation |

---

## Build, System Update & Runtime Results

### Build
<!-- SOURCE: ccv2-update-build-sap-commerce (success/duration/categorizedErrors) + ccv2-update-fix-build-errors (errorsFixed/fixesByCategory) -->

`ant clean all` → **{✅ BUILD SUCCESSFUL \| ❌}** after **{N} iterations** ({duration}).

| Iter | Errors before | Fixed | After |
|---|---|---|---|
| 1 | {n} | {n} | {n} |
| … | | | |
| Final | {n} | {n} | **0** |

### System Update
<!-- SOURCE: ccv2-update-build-sap-commerce updateSystem* + ccv2-update-fix-updatesystem-errors (UPDATESYSTEM_FIX_LOG.md) -->

`ant updatesystem -Dtenant=master` → **{✅ BUILD SUCCESSFUL ({duration}) \| ⏭️ OUTSTANDING — reason \| ❌}**.
- **Blockers resolved:** {list w/ fix commit, or "none"}.
- **Non-fatal warnings:** {orphaned types, deserialization warns, facet-sort migration, or "none"}.

### Runtime Smoke Test
<!-- SOURCE: ccv2-update-build-sap-commerce hacStatus/backofficeStatus, ccv2-update-browser-validate-endpoints results[], ccv2-update-fix-runtime-errors, antTestsResults -->

Verdict: **{✅ PASS \| ⚠️ PARTIAL \| ❌}** — boot {duration}, {N} context/servlet failures.

| Endpoint | curl status | Browser verdict | Notes |
|---|---|---|---|
| /hac | {200/302} | {PASS/FAIL/n/a} | {} |
| /backoffice | {} | {} | {} |
| {storefront} | {} | {} | {} |
| Solr (port {}) | {} | n/a | {} |

Browser gate (chrome-devtools MCP): {available — authoritative \| degraded to curl: reason}. A rendered HTTP ≥ 500, a same-origin XHR/fetch 500, or an error-level console message FAILs the service even if curl returned 200/302. **Still failing:** {contexts + one-line reason → see Manual Review, or "none"}.

**Ant tests (`ant alltests`):** {✅ all passed / ⚠️ {failed} failed, {errors} errors / ⏭️ skipped — reason}. {failing-class list when failed > 0}.

---

## Solr

```
Current:         {solrUpgrade.sourceSolrVersion}
Target baseline: {solrUpgrade.targetSolrVersion}
Status:          {solrUpgrade.status}
```

---

## Tomcat

```
Source Tomcat: {tomcatUpgrade.sourceTomcatVersion}
Target Tomcat: {tomcatUpgrade.targetTomcatVersion}
```

---

## Deactivated / Disabled Functionality (risk list)

<!-- SOURCE: ccv2-update-transform-dynamic manualReview[], fix-* fixesNotApplied[], analyze manualReviewItems[].
     Every neutralized/disabled subsystem, SAME columns. -->

| # | Item | Reason | Re-enable path | Risk |
|---|---|---|---|---|
| 1 | {subsystem/extension} | {why disabled} | {what unblocks it} | {HIGH/MED/LOW} |

Disabled call boundaries tagged `TODO [Commerce Update]` in source ({N} tags), or "no code was neutralized this run".

---

## Manual Review & Follow-Up

<!-- SOURCE: allResults.manualReviewItems.items[] — the deduped aggregate (aggregateManualReviewItems).
     For each bucket, filter items[] by item.priority, treating missing/unknown as medium:
     High ('high'), Medium ('medium' or unset), Low ('low'). {count} is that bucket's length.
     Render _None_ when empty; otherwise one bullet per item:
     - **{item.file || item.error || item.source}** — {item.reason}{item.suggestion ? ` → ${item.suggestion}` : ''} _({item.id || item._phase})_ -->

### High Priority ({count})
{high_priority_items}

### Medium Priority ({count})
{medium_priority_items}

### Low Priority ({count})
{low_priority_items}

---

## Deployment Checklist & Rollback

<!-- SOURCE: ccv2-update-generate-documentation manifest write-back (manifestUpdate{}) + analyze/env TODOs. -->

### Manifest versions
- `commerceSuiteVersion`: {manifest_suite_from} → **{manifest_suite_to}** {manifest_status_badge}
- Integration Extension Pack: {manifest_iep_from} → **{manifest_iep_to}** (or _n/a — no IEP_)
- Removed OOTB extensions (moved to `_removedExtensions`): {manifest_removed_extensions or "none"}

> The agent writes these back into `manifest.json` automatically on the final pass (after
> build + updatesystem succeed). `{manifest_status_badge}` is one of ✅ updated · ⚪ already
> current · ⏭️ skipped. Only OOTB extensions a release's docs mark removed are moved; custom
> extensions are never touched.

### CCv2 blockers
<!-- Platform/module edits that are NOT git-tracked custom code — overwritten on re-extraction. -->
- {[CCv2 BLOCKER] item, or "none"}

### Pre-deployment checklist
- [ ] Resolve all High-priority Manual Review items
- [ ] Resolve environmental blockers per target environment
- [ ] Run full test suite / `ant alltests`
- [ ] Back up database

### Rollback
{rollback_steps}

---

## Commit Log

<!-- SOURCE: git branch, grouped by phase. All commits carry the run-ID prefix. -->

{N} commits on `{branch}` with prefix `[Commerce Update run-{run_id}]`:

```
{sha}  {message}
...
```
```

### Section Renderers

There is **one** assembly path — the incremental engine above
(`orderedSections.map(renderSection)`). Do not add a second, hardcoded assembly
block; `renderReadySection(name, allResults)` dispatches to one renderer per
section name in `orderedSections`, and any section whose `sectionMap` predicate
is false renders the `⏳ Pending` placeholder automatically.

The dynamic H1 + status line come from `renderStatus`:

```javascript
function renderStatus(input) {
  const { phase, sourceVersion, targetVersion, allResults } = input;
  const title = `# SAP Commerce Update Report ${sourceVersion} → ${targetVersion}`;

  let badge;
  if (phase !== 'final') {
    badge = `🔄 In Progress — ${phaseLabel(phase)}`;
  } else {
    const buildOk  = allResults?.buildResults?.finalErrors === 0;
    const review   = (allResults?.manualReviewItems?.total ?? 0) > 0;
    badge = !buildOk ? '❌ Failed' : (review ? '⚠️ Manual Review Required' : '✅ Success');
  }
  return `${title}\n\n> **Status**: ${badge}\n>\n> This report is updated incrementally after every phase; ⏳ Pending sections fill in as later phases complete.`;
}
```

`renderReadySection` dispatches by section name. Each renderer consumes only the
`allResults` keys named in that section's `<!-- SOURCE -->` hint in the template
above, and returns the section already formatted (heading included). Guidance per
renderer:

- **Report Metadata** — `runId`, `sourceVersion`, `targetVersion`, `branch`, IEP, JDK, DB, overall status, `pluginVersion`, `llmModel` → the metadata table. Always include the "`ant initialize` was never run" line. Render `pluginVersion` as `n/a` when absent.
- **Executive Summary** (`phase === 'final'`) — the verdict sentence + the 4-row gate table from `buildResults`, `updateSystemResults`, `antTestsResults`, `runtimeResults`.
- **Phase Status** — one row per phase from `CHECKPOINT.json` phaseResults; a phase with no result yet shows `⏳`.
- **Scope & Codebase Analysis** — `transformationPlan.summary` (customExtensions, totalJavaFiles/totalXMLFiles/totalFiles). Use `extractCustomExtension()` (below) when listing extensions from file paths.
- **Summary per Release** — `aggregatePhase3a().byKind` + per-release `ccv2-update-transform-dynamic` workReport for the release table; the `### Others` table folds build / updatesystem / runtime fix summaries and `phaseResults.customize.status`.
- **Build, System Update & Runtime Results** — `### Build` from `buildResults` + `ccv2-update-fix-build-errors` iterations; `### System Update` from `updateSystemResults`; `### Runtime Smoke Test` from `hacStatus`/`backofficeStatus`, `ccv2-update-browser-validate-endpoints results[]`, and `antTestsResults` (status + failing-class list, folded from the old `generateAntTestResults`).
- **Solr** — render `sourceSolrVersion`, `targetSolrVersion`, and `status` from `solrUpgrade`.
- **Tomcat** — render `sourceTomcatVersion` and `targetTomcatVersion` from `transformationPlan.tomcatUpgrade`.
- **Deactivated / Disabled Functionality (risk list)** — items from `manualReviewItems` / `fixesNotApplied` that disabled a subsystem; the `TODO [Commerce Update]` tag count.
- **Manual Review & Follow-Up** — bucket `manualReviewItems.items[]` by `priority` (missing → medium); `_None_` when a bucket is empty.
- **Deployment Checklist & Rollback** — `manifestUpdate{}` (versions + `_removedExtensions`), CCv2 blockers, the static pre-deployment checklist, and `rollback_steps`.
- **Commit Log** — `git log` on the branch filtered to the `[Commerce Update run-<runId>]` prefix.

```javascript
// Reused by the Scope renderer when listing custom extensions from file paths.
function extractCustomExtension(filePath) {
  // .../bin/custom/<vendor>/<ext>/... or .../bin/custom/<ext>/... (layout-agnostic)
  const match = filePath.match(/bin\/custom\/[^/]+\/([^/]+)/);
  return match ? match[1] : 'other';
}
```

### Convert to PDF

```bash
# Using pandoc
pandoc update-artifacts/UPDATE_REPORT.md \
  -o update-artifacts/UPDATE_REPORT.pdf \
  --pdf-engine=xelatex \
  --toc \
  --toc-depth=2 \
  -V geometry:margin=1in \
  -V fontsize=11pt

# Or using wkhtmltopdf
wkhtmltopdf update-artifacts/UPDATE_REPORT.md update-artifacts/UPDATE_REPORT.pdf
```

## Formatting Guidelines

1. **Tables**: Use for structured data
2. **Code blocks**: For code examples
3. **Checkboxes**: For action items
4. **Emoji indicators**: ✅ Success, ⚠️ Warning, ❌ Error
5. **Page breaks**: Between major sections (PDF)
6. **TOC**: Auto-generated from headings
7. **Professional tone**: Executive-readable

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Too technical for executives | Keep summary under 2 pages, high-level |
| Missing actionable items | Include specific next steps |
| No prioritization | Sort manual review by severity |
| Generic deployment steps | Make checklist project-specific |
| Missing rollback plan | Always include recovery steps |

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
- ✅ **Report Metadata complete:** project, run ID, branch, source/target, upgrade type, IEP, JDK, DB, overall status, plugin version, LLM model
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
