<!--
================================================================================
SAP COMMERCE UPDATE — CANONICAL REPORT TEMPLATE
================================================================================
PURPOSE
  The single structure every upgrade run report MUST follow. Readable by BOTH
  technical teams (changes, iterations, commits) and functional teams (verdict,
  risk, disabled features, next steps).

SOURCE OF TRUTH / SYNC NOTE
  This file is a HUMAN REFERENCE. Automated runs do NOT read it — the live report
  (update-artifacts/UPDATE_REPORT.md) is produced from the template embedded in
  skills/ccv2-update-generate-documentation/SKILL.md (its `orderedSections` + "### Report
  Template" block). The two are kept identical by hand: if you change the section
  set/order/headings here, make the matching edit in that skill (and vice versa).
  A guard enforces the H2 section list across both:
      validation/check-report-template-sync.sh   # exit 0 = in sync

HOW TO USE
  1. Copy to reports/<project>-<MMDDYYYY>.md (or update-artifacts/UPDATE_REPORT.md).
  2. Delete this comment block and every <!-- SOURCE/FILL --> hint.
  3. Replace each {{token}}. "SOURCE" hints name the skill + field so nothing is invented.
  4. Keep SECTION ORDER and HEADINGS verbatim. If a section has no data, keep the
     heading and mark the body ⏳ Pending (live) or n/a (final) — never delete it.
  5. Badges, exactly: ✅ pass · ⚠️ warning/partial · ❌ fail · ⏭️ skipped · ⏳ pending · n/a.
  6. Keep release summaries at the CHANGE / DOCUMENTATION level — NO file-level granularity.
================================================================================
-->

# SAP Commerce Update Report {{source_version}} → {{target_version}}

<!-- SOURCE: ccv2-update-read-release-notes (sourceVersion/targetVersion) -->

## Report Metadata

| Field | Value |
|---|---|
| **Project** | {{project_name}} |
| **Run ID** | {{run_id}} |
| **Git branch** | `{{branch}}` (base: `{{base_branch}}`) |
| **Report date** | {{YYYY-MM-DD}} |
| **Source version** | {{source_version}}  |
| **Target version** | {{target_version}}  |
| **Upgrade type** | {{MAJOR\|MINOR}} |
| **Integration Extension Pack** | {{iep_from}} → {{iep_to}} (or _n/a_) |
| **JDK used for build** | {{sapmachine_version}} |
| **Database** | {{db_engine + name, pre-existing / initialized}} |
| **Overall status** | {{✅ Success \| ⚠️ Manual Review Required \| ❌ Failed at Phase X}} |
| **Plugin version** | {{plugin_version}} |
| **LLM model** | {{claude-model-id}} |


---

## Executive Summary

<!-- FUNCTIONAL-FACING. ~1 page. Verdict first, then the gates, then what's left. -->

{{2–4 sentence plain-language outcome: what was upgraded, did it build/boot, headline risk.}}

| Gate | Result |
|---|---|
| Build (`ant clean all`) | {{✅ SUCCESS, 0 errors \| ❌}} |
| System update (`ant updatesystem`) | {{✅ SUCCESS \| ⏭️ not run — reason \| ❌}} |
| Ant tests (`ant alltests`)  | {{✅ \| ⏭️ skipped — reason}} |
| Runtime smoke test  | {{✅ PASS \| ⚠️ partial — N contexts down \| ❌}} |

**What works:** {{verified-good outcomes}}
**Deferred / disabled:** {{pointer to "Deactivated / Disabled Functionality"; name the high-risk items}}
**Not verified (out of scope this run):** {{tests not run, SSO not smoke-tested, page render not exercised, etc.}}
**Headline risk:** {{low/medium/high + the single most important caveat}}

---

## Phase Status

<!-- SOURCE: orchestrator CHECKPOINT.json (per-phase results). Fixed phase taxonomy. -->

| Description | Status |
|---|---|
| Read release notes / resolve release range | {{✅}} |
| Version confirmation gate (human) | {{✅ Confirmed}} |
| Analyze codebase → transformation plan | {{✅}} |
| Reviewer plan approval | {{✅ APPROVED \| APPROVED_WITH_CONDITIONS}} |
| Transform (per-release loop) | {{✅ + committed}} |
| Guardrail transformations (catch-all) | {{✅ \| ⚠️ Partial}} |
| `ant customize` (standard) | {{✅ \| ⏭️ No-op / NOT_APPLICABLE}} |
| Build (`ant clean all`) | {{✅ SUCCESS}} |
| `ant alltests` | {{✅ \| ⏭️ skipped}} |
| System update (`ant updatesystem`) | {{✅ \| ⏭️ OUTSTANDING — reason}} |
| Runtime smoke test + browser gate | {{✅ \| ⚠️ \| ⏭️}} |
| Documentation (this report) | ✅ |
| Final checkpoint | {{✅}} |

---

## Scope & Codebase Analysis

<!-- SOURCE: ccv2-update-analyze-commerce-codebase summary{} -->

- **Custom extensions:** {{N}} under `{{bin/custom path}}` — {{list or "see appendix"}}.
- **Files in scope:** {{totalJavaFiles}} Java, {{totalXMLFiles}} XML, {{totalFiles}} total.
- **Starting state:** {{PARTIALLY_MIGRATED (K target-namespace imports already present) / clean source baseline}}.

---

## Summary per Release

<!-- SOURCE: aggregatePhase3a() byKind{} + ccv2-update-transform-dynamic workReport (per release) + ccv2-update-fix-build-errors/ccv2-update-fix-updatesystem-errors/ccv2-update-fix-runtime-errors.
     CHANGE / DOCUMENTATION level only — summarize what each release mandated and what was done.
     DO NOT list individual files. Cite the driving doc section where it adds meaning. -->


| Release | What the release mandated (docs) | Changes applied (summary) | Commit |
|---|---|---|---|
| {{2211-jdk21.N}} | {{e.g. javax→jakarta namespace; JSTL taglib URIs}} | {{e.g. jakarta namespace cutover; JSTL dep bumped}} | `{{sha}}` |
| {{2211-jdk21.M}} | {{e.g. Tomcat 10.1 SSL connector; Spring 6 API}} | {{e.g. server.xml SSLHostConfig; @Required removed}} | `{{sha}}` |

### Others

Changes surfaced by the platform swap / runtime that no single release doc predicted. Summarized by area, not by file.

| Area | Summary of fixes |
|---|---|
| Build fixes | {{e.g. commons lang→lang3 / collections→collections4; Spring 6 Assert messages; jakarta.ws.rs; dropped-lib re-adds}} |
| System update (`updatesystem`) | {{e.g. missing-locale seed extension; media-id collision cleared; type-system fixes}} |
| Server start / runtime | {{e.g. SS6 mvcHandlerMappingIntrospector; EhCache 2→3; PathPatternParser fallback; SSL TLS protocol}} |

---

## Build, System Update & Runtime Results

### Build
<!-- SOURCE: ccv2-update-build-sap-commerce (success/duration/categorizedErrors) + ccv2-update-fix-build-errors (errorsFixed/fixesByCategory) -->

`ant clean all` → **{{✅ BUILD SUCCESSFUL \| ❌}}** after **{{N}} iterations** ({{duration}}).

| Iter | Errors before | Fixed | After |
|---|---|---|---|
| 1 | {{}} | {{}} | {{}} |
| … | | | |
| Final | {{}} | {{}} | **0** |

### System Update
<!-- SOURCE: ccv2-update-build-sap-commerce updateSystem* + ccv2-update-fix-updatesystem-errors (UPDATESYSTEM_FIX_LOG.md) -->

`ant updatesystem -Dtenant=master` → **{{✅ BUILD SUCCESSFUL ({{duration}}) \| ⏭️ OUTSTANDING — reason \| ❌}}**.
- **Blockers resolved:** {{list w/ fix commit, or "none"}}.
- **Non-fatal warnings:** {{orphaned types, deserialization warns, facet-sort migration, or "none"}}.

### Runtime Smoke Test
<!-- SOURCE: ccv2-update-build-sap-commerce hacStatus/backofficeStatus, ccv2-update-browser-validate-endpoints results[], ccv2-update-fix-runtime-errors -->

Verdict: **{{✅ PASS \| ⚠️ PARTIAL \| ❌}}** — boot {{duration}}, {{N}} context/servlet failures.

| Endpoint | curl status | Browser verdict | Notes |
|---|---|---|---|
| /hac | {{200/302}} | {{PASS/FAIL/n/a}} | {{}} |
| /backoffice | {{}} | {{}} | {{}} |
| {{storefront}} | {{}} | {{}} | {{}} |
| Solr (port {{}}) | {{}} | n/a | {{}} |

Browser gate (chrome-devtools MCP): {{available — authoritative \| degraded to curl: reason}}. A rendered HTTP ≥ 500, a same-origin XHR/fetch 500, or an error-level console message FAILs the service even if curl returned 200/302. **Still failing:** {{contexts + one-line reason → see Manual Review, or "none"}}.

---

## Solr

<!-- SOURCE: analyze solrUpgrade{}. Render ONLY the matching decisionCase. -->

Current: {{sourceSolrVersion}}
Target baseline: {{targetSolrVersion}}
Status: {{solrUpgrade.status}}

---

## Tomcat

Source: {{sourceTomcatVersion}}
Target: {{targetTomcatVersion}}

---

## Deactivated / Disabled Functionality (risk list)

<!-- FUNCTIONAL-FACING. Every neutralized/disabled subsystem, SAME 5 columns.
     SOURCE: ccv2-update-transform-dynamic manualReview[], fix-* fixesNotApplied[], analyze manualReviewItems[]. -->

| # | Item | Reason | Re-enable path | Risk |
|---|---|---|---|---|
| 1 | {{subsystem/extension}} | {{why disabled}} | {{what unblocks it}} | {{HIGH/MED/LOW}} |

Disabled call boundaries tagged `TODO [Commerce Update]` in source ({{N}} tags), or "no code was neutralized this run".

---

## Manual Review & Follow-Up

<!-- SOURCE: orchestrator aggregateManualReviewItems() → {high,medium,low,items[]}. Bucket by priority. -->

### High Priority ({{N}})
| Item | Summary | Reference |
|---|---|---|
| {{item.file/source}} | {{reason → suggestion}} | {{item.id / release / section}} |

### Medium Priority ({{N}})
_{{None}} / table as above_

### Low Priority ({{N}})
_{{None}} / table as above_

---

## Deployment Checklist & Rollback

<!-- SOURCE: ccv2-update-generate-documentation manifest write-back (manifestUpdate{}) + analyze/env TODOs. -->

### Manifest versions
- `commerceSuiteVersion`: {{from}} → **{{to}}** {{✅ updated / ⚪ already current / ⏭️ skipped}}
- Integration Extension Pack: {{from}} → **{{to}}** (or _n/a_)
- Removed OOTB extensions (moved to `_removedExtensions`): {{list or "none"}}.

### CCv2 blockers
<!-- Platform/module edits that are NOT git-tracked custom code — overwritten on re-extraction. -->
- {{[CCv2 BLOCKER] item, or "none"}}

### Pre-deployment checklist
- [ ] Resolve all High-priority Manual Review items
- [ ] Resolve environmental blockers per target environment
- [ ] Run full test suite / `ant alltests`
- [ ] Back up database

---

## Commit Log

<!-- SOURCE: git branch, grouped by phase. All commits carry the run-ID prefix. -->

{{N}} commits on `{{branch}}` with prefix `[Commerce Update run-{{run_id}}]`:

```
{{sha}}  {{message}}
...
```
