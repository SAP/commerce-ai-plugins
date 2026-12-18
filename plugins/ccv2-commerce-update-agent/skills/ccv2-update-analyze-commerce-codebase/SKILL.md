---
name: ccv2-update-analyze-commerce-codebase
description: Use when starting SAP Commerce Update, need to scan customer custom code (/bin/custom) and emit the transformation plan. Detection is fully doc-driven via the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep — reads each in-range release's raw update_releases Markdown docs, derives scan patterns at runtime, and routes every doc-mandated change into customCodeIssues[] stamped with the release the docs named plus sectionTitle + fileClass. No hardcoded version-category scan tables. Also inventories custom extensions, Solr sources, Tomcat sources, and dependency bumps from pom.xml/build.gradle.
allowed-tools: Bash Read Write Skill Agent
metadata:
  version: "1.0"
---

# Analyze Commerce Codebase

## Overview

Analyzes SAP Commerce customer custom code and generates a comprehensive transformation plan. Detection is **fully doc-driven**: the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep reads each in-range release's raw `update_releases` Markdown docs, derives scan patterns at runtime, and emits every doc-mandated change into `customCodeIssues[]`. There are no hardcoded version-category tables — a release's docs are the sole source of truth for what to detect. Each emitted item carries the release the doc named plus `sectionTitle` + `fileClass`. `updateType` is retained as an observation but gates nothing.

- **Cross-JDK range** (e.g. `2211.45 → 2211-jdk21.3`): the cutover release's docs mandate the namespace/framework/Tomcat shift, so the sweep surfaces those items into `customCodeIssues[]` stamped with that release.
- **Within-JDK range** (e.g. `2211-jdk21.1 → 2211-jdk21.6`): no in-range release re-mandates the framework shift, so the sweep surfaces only what those specific minors' docs mandate (dependency bumps, config keys, removed extensions).

**Safety net:** `ccv2-update-transform-dynamic` re-derives every rule from the docs at apply time, so a detection false-negative under-reports in the plan but never causes an under-transformation.

## When to Use

Use when:
- Starting SAP Commerce Update workflow (after ccv2-update-read-release-notes has run)
- Need inventory of changes required for update
- Before applying automated transformations
- Risk assessment needed for update project

Do NOT use for:
- Analyzing SAP platform code (only analyze /bin/custom)
- Non-SAP Commerce projects

## Input

- **codebasePath**: Path to customer's `/bin/custom` directory
- **commerceRoot**: Project root (parent of `core-customize/`); where `update-artifacts/` lives. Not derivable from `codebasePath` (which points at `bin/custom`).
- **customizeSources** *(optional array)*: Deterministically-discovered customization sources (three types). When omitted/empty, only `bin/custom` is scanned.
- **solrSources** *(optional array)*: Deterministically-discovered Solr configuration sources with canonical deduplication already applied by the orchestrator.
- **tomcatSources** *(optional array)*: Deterministically-discovered Tomcat configuration sources with canonical deduplication already applied by the orchestrator. Path-based only — there is NO manifest-driven Tomcat source.
- **platformHome** *(optional string)*: Absolute path to the resolved target `bin/platform`. phase-ccv2-update-analyze-commerce-codebase-4.7 uses it to locate `resources/configtemplates/{develop,production}/tomcat`.
- **sourceSolrFromManifest** *(optional string)*: Raw `manifest.solrVersion` — highest-priority evidence for source Solr server version.
- **manifestPath** *(optional string)*: Resolved absolute path to the project's `manifest.json`. phase-ccv2-update-analyze-commerce-codebase-2.6 propagates it verbatim into `solrUpgrade.manifestEdit.manifestPath`.
- **solrTransitionDocs** *(optional array)*: Explicit SAP Solr upgrade documents discovered by `ccv2-update-read-release-notes` across the release range.
- **sourceVersion**: Current version (e.g., "2211.35" or "2211-jdk21.2")
- **targetVersion**: Target version (e.g., "2211.jdk21.7")
- **updateType**: `MAJOR` or `MINOR` (provided by ccv2-update-read-release-notes)
- **releasesInRange**: Ordered list of in-range releases resolved by ccv2-update-read-release-notes. Used for release attribution (phase-ccv2-update-analyze-commerce-codebase-5.5) and persisted to `summary.releasesInRange`.

See `references/output-schema.md` for full input sub-field schemas.

## Output

JSON transformation plan written to `update-artifacts/transformation-plan.json` (SHARED cross-release file) plus one `transformation-plan-<relTag>.json` per in-range release (per-release slice consumed by the phase-3a transform-dynamic subagent). Key top-level fields of the shared plan: `updateType`, `docSignals` (`{ deprecatedExt }` only), `summary` (with `coverageLedger`, `buildOrder`, `extensionDependencies`, `customizeSources`, `tomcatSources`), `dependencyChanges`, `deprecatedExtensions`, `customCodeIssues` (primary detection channel — each item stamped `{release, sectionTitle, fileClass}`), `resolvedVersions`, `docsPerRelease`, `solrUpgrade`, `binaryFindings`, `tomcatTemplateComparison`, `tomcatUpgrade`, `duplicateFindings`, `envInventory`, `projectSpecificApplication`, `manualReviewItems`.

See `references/output-schema.md` for the complete JSON schema with all field definitions and examples.

## Quick Reference

| Analysis Phase | Tool | Pattern/Command |
|----------------|------|-----------------|
| Find extensions (Signal A) | Glob | `**/extensioninfo.xml` |
| Find extensions (Signal B) | Read | `localextensions.xml` — entries pointing into `bin/custom/` |
| Find extensions (Signal C) | Bash | dirs under `bin/custom/` with a `src/**/*.java` subtree |
| In-scope list (Signal D) | — | All `bin/custom` extensions in scope |
| Doc-mandated identifiers (code changes) | phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep | Reads raw `update_releases/*.md` for the in-range releases, derives per-release scan patterns at runtime from the docs (not from hardcoded tables), greps them against custom code |
| Check dependencies | Read | `pom.xml`, `build.gradle` (versions resolved from the per-release docs; no hardcoded library list) |
| Find custom Tomcat config | Bash | `find <commerceRoot> -maxdepth 8 -name "server.xml" -path "*/tomcat/conf/server.xml" -not -path "*/update-artifacts/*"` |

## Gotchas

- **Detection is never gated on `updateType`**. A change is detected iff an in-range release's raw docs mandate it (phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep) — a within-JDK range correctly surfaces only what its minors' docs mandate, with no mode switch.
- **Never hardcode `release: "2211-jdk21.1"`**. Attribute each item to the release whose docs named it (the sweep stamps `release` from the doc it swept). That literal only happens to be correct for one JDK17→21 cutover.
- **`segmentsOf()` is a canonical shared copy.** The `segmentsOf` function in `references/implementation.md` phase-ccv2-update-analyze-commerce-codebase-5.6 is byte-identical to the copy in `ccv2-update-transform-dynamic`. If you change one, change both — the ccv2-update-reviewer asserts their identity (and `validation/assert-segmentsof-identity.sh` enforces it).
- **ENV_CUSTOMIZE / ENVIRONMENT_SPECIFIC_SOLR / ENV_TOMCAT are ALWAYS report-only.** Produce `envInventory[]` and `manualReviewItems[]` entries only. Never add them to change arrays or transform them.
- **Tomcat SSL is detected by the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep, not a dedicated SSL scanner.** A `server.xml` hit is tagged `fileClass: "tomcat-config"` and carries the doc's `sectionTitle`; downstream (transform-dynamic Step 4.7) filters SSL work by `sectionTitle` regex OR `fileClass === 'tomcat-config'`. No phase emits a `tomcat-ssl-connector` category tag anymore. phase-ccv2-update-analyze-commerce-codebase-4.6 (Tomcat inventory) lists files but never reads their contents.
- **Binary artifacts go to `binaryFindings[]`** — never to change arrays. `.jar`/`.class` under any customize, Solr, or Tomcat source gets `action: "PRESERVED"`, `compatibility: "UNKNOWN"`.
- **`manifestEdit.required` is ONLY set when the decision case genuinely requires a version change** — never because the key is absent or because `latest > current`.
- **Self-review is mandatory.** After writing `transformation-plan.json`, spawn ccv2-update-reviewer as a separate Task before returning. You cannot judge your own plan. See `references/self-review.md`.
- **Provenance scope:** every item in `customCodeIssues[]` / `dependencyChanges[]` / `deprecatedExtensions[]` MUST carry a `release` attribution (the sweep attaches it from the doc swept; dependency bumps from the release whose prose states the bump).
- **`resolvedVersions` is the version source for ccv2-update-transform-dynamic.** Populate it accurately from `UPDATE_ANALYSIS.md` § "Resolved Target Versions" — it is the single source of truth for version values throughout the update.
- **`docsPerRelease` must be persisted to the plan.** ccv2-update-transform-dynamic reads it at apply time to locate the raw docs it derives rules from.
- **Per-release slices carry ONLY release-specific arrays.** Each `transformation-plan-<relTag>.json` contains `{ release, dependencyChanges, deprecatedExtensions, customCodeIssues }` filtered to `release === relTag || 'all'` — cross-release fields (resolvedVersions, summary, solrUpgrade, docsPerRelease, binaryFindings, …) live ONLY in the shared file.

## References

Load these files on demand — not unconditionally:

- `references/output-schema.md` — Load when you need the complete Output JSON schema or full Input sub-field definitions. Contains the annotated JSON template and Return value shape.
- `references/implementation.md` — Load when starting execution: contains phase-ccv2-update-analyze-commerce-codebase-0 through -5.9 (doc loading, extension discovery, dependency extraction, the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep that is the single detection channel, solr/tomcat analysis, plan assembly, and the shared + per-release plan file emit).
- `references/customize-solr-tomcat.md` — Load when processing customize sources, Solr upgrade evidence, or Tomcat configuration sources: contains the Customize Migration, Solr Upgrade Evidence, Tomcat Configuration Migration, and Example Usage sections.
- `references/self-review.md` — Load before the mandatory self-review step: contains the exact Task spawn template, ledger field schema, Common Mistakes, and Success Criteria.
