---
name: ccv2-update-transform-dynamic
description: Use when a release's transformation-plan slice needs source-code, dependency, or configuration upgrades (framework API renames, namespace/package shifts, security DSL rewrites, Maven/Gradle dependency updates, properties/XML/server.xml config changes, and any other API/config/XML change a release mandates). Derives every old→new rule at runtime from that release's raw update_releases Markdown docs — no hardcoded rule tables — using the plan's resolvedVersions as the value source, and applies them to the customer's custom code with a required documentation citation on every edit.
allowed-tools: Bash Read Write Edit Skill Agent
metadata:
  version: "1.0"
---

# Transform Dynamic (documentation-derived engine)

## Overview

This skill **derives** the old→new upgrade rules for a release **directly from that release's raw SAP release-note Markdown docs** in `update_releases/`, then applies them to the customer's custom code — source, dependencies (pom.xml/build.gradle), and configuration (properties/XML/server.xml) alike. There are no baked-in rule tables.

**Values vs. rule shapes.** The release-note docs are the authority for *which* upgrades exist (the old→new shapes). The plan's `resolvedVersions` (populated by `ccv2-update-analyze-commerce-codebase` from the docs) supplies concrete *version values* for dependency updates — e.g. a doc-derived rule "bump Spring Framework" resolves its target from `resolvedVersions.springFramework`. Never hardcode a version; never hardcode which dependency/config changed — both come from the run.

Every applied edit carries **provenance**: the exact `docHref` (the `update_releases/*.md` file) and `docSection` (the nearest Markdown heading / section lead-in) the rule was derived from. A rule that cannot cite a source doc is **not applied** — it is surfaced for manual review.

**Rule source, not rulebook.** The namespace/package mappings, framework symbol renames, and security DSL rewrites are NOT stored in this skill. They are read out of the docs each run, so the transformation is a true function of the customer's source→target release range.

## CRITICAL: This skill does NOT commit (but DOES self-review)

Unlike the older transform skills, **`ccv2-update-transform-dynamic` never runs git.** It only edits files, self-reviews what it applied, and returns `{ workReport, reviewResult }`. The **per-release wrapper subagent** (NOT the orchestrator) makes the single per-release commit after `ccv2-update-transform-dynamic` returns and after the wrapper applies its own ad-hoc edits (`localextensions.xml` deprecatedExtensions commenting, `customCodeIssues`). The orchestrator is a dispatcher — it does not commit; see orchestrator SKILL.md § "CRITICAL: No orchestrator-inline work". Do not `git add`, do not `git commit`.

**Self-review is mandatory** — see `references/self-review.md` § "Mandatory Final Step: Self-Review via ccv2-update-reviewer". The review scope is this skill's own output (doc-driven rules applied against this release's `update_releases/` docs). Ad-hoc edits (`localextensions.xml` deprecatedExtensions comments, `customCodeIssues`) are applied by the per-release wrapper AFTER this skill returns, so they are not in this skill's review scope.

## WORKFLOW: Derive → Apply (with provenance) → Self-Review → Return

1. Load this release's raw docs via `docsPerRelease[release]`.
2. Derive old→new rules from the docs' structural code tags.
3. Apply each rule to the customer's custom code, recording provenance on every edit.
4. **Self-review** via ccv2-update-reviewer (see `references/self-review.md` § "Mandatory Final Step").
5. Return `{ workReport, reviewResult }`.

## Input contract

Provided by the orchestrator work-subagent:

```
{
  codebasePath,          // path to the customer's /bin/custom directory
  commerceRoot,          // project root (parent of core-customize/); where update-artifacts/ lives
  release,               // "2211-jdk21.N" — the release whose docs drive this run
  releasePlanPath,       // path to transformation-plan-<release>.json (this release's per-release slice, read from disk)
  updateType,           // "MAJOR" | "MINOR" — OBSERVATION only; gates nothing
  tomcatSources         // (optional) B2 summary.tomcatSources[] — consumed ONLY by Step 4.7 (B4 Tomcat
                        //   SSL migration) to authorize/skip in-place writes by effective processingMode.
                        //   When absent/empty, Step 4.7 fails closed (planned SSL entries → manualReview);
                        //   no other step uses it.
}
```

The per-release slice at `releasePlanPath` carries this release's change arrays (`dependencyChanges`, `deprecatedExtensions`, `customCodeIssues`) plus the `release` tag. Cross-release fields (`resolvedVersions`, `summary`, `solrUpgrade`, `docsPerRelease`, `binaryFindings`) are NOT in the per-release file — read them from the SHARED `transformation-plan.json`. The arrays are used as **hints for which files to look at first**, but the authoritative rule set comes from the docs — a rule the docs mandate is applied even if the plan array missed the file, and every hit is re-confirmed against the docs before editing.

**Version values.** Read `resolvedVersions` from the SHARED `transformation-plan.json` (same file the orchestrator wrote). A doc-derived dependency rule that says "update Spring Framework to the target version" resolves the concrete value from `resolvedVersions.springFramework` (likewise `springSecurity`, `tomcat`, `jakartaServletApi`, `jakartaAnnotationApi`, `jakartaPersistenceApi`, `jakartaValidationApi`, and the optional `solr`/`tika`/`chartJs` keys). If a rule needs a value that is null/absent in `resolvedVersions`, do NOT invent one — surface it as a `manualReview` item. **Tomcat SSL (B4):** Step 4.7 additionally reads `resolvedVersions.tomcatResolution.status` (B1: `RESOLVED | NO_CHANGE | UNKNOWN | UNRESOLVED`) to govern auto-write permission — `UNKNOWN`/`UNRESOLVED` fail closed to `manualReview`; `NO_CHANGE` does NOT by itself authorize migration (a planned SSL `customCodeIssues` entry — `sectionTitle` matching the Tomcat-SSL regex OR `fileClass === 'tomcat-config'` — is the authority).

## Gotchas

- **Never hardcode versions or rule shapes.** Every version value must come from `resolvedVersions`. Every rule shape must come from the `update_releases/` docs. A rule without a citation is NEVER applied — it goes to `manualReview`.
- **segmentsOf() is a canonical shared copy.** The `segmentsOf` function in `references/implementation.md` Step 2 is byte-identical to the copy in `ccv2-update-analyze-commerce-codebase`. If you need to change it, change BOTH — the ccv2-update-reviewer asserts their identity.
- **This skill never commits.** The per-release wrapper subagent makes the one commit after this skill AND its own ad-hoc edits complete. Do not `git add` or `git commit`.
- **ENV_CUSTOMIZE / ENVIRONMENT_SPECIFIC_SOLR / ENV_TOMCAT are ALWAYS report-only.** Never scan, never edit any file under those source types. Only `processingMode === "TRANSFORM_IN_PLACE"` sources are written.
- **B4 Tomcat SSL is the ONLY auto-executed Tomcat transform.** No other Tomcat config is auto-applied. The analyzer's phase-5.6 coverage sweep is the SSL detector (a `server.xml` hit tagged `fileClass: 'tomcat-config'`) — Step 4.7 here consumes that planned `customCodeIssues[]` item; it never re-scans `server.xml` to decide whether migration is needed.
- **Secret safety in B4:** keystore paths, passwords, aliases, and `${...}` placeholder values MUST NEVER enter `provenance[]`, `manualReview[]`, shell arguments, or logs. Connector identity = port value only.
- **Binary artifacts:** never edit `.class` or `.jar` files. If a doc-mandated change hits a binary, comment the usage and emit a `manualReview` TODO.
- **Self-review is not optional.** You must spawn ccv2-update-reviewer as a separate Task before returning. You cannot judge your own output. See `references/self-review.md` for the exact anti-patterns to avoid.
- **`manifestEdit` ownership:** `solrUpgrade.manifestEdit` is applied EXCLUSIVELY by Step 4.6 (this skill) when `ownerIsThisRelease`. The `ccv2-update-apply-guardrail-transformations` skill does NOT fallback-apply `manifestEdit`.
- **Provenance scope for self-review:** `localextensions.xml` deprecatedExtensions commenting and `customCodeIssues` ad-hoc edits are applied by the per-release wrapper AFTER this skill returns. Do NOT ask the reviewer to flag these as missing.

## References

Load these files on demand — not unconditionally:

- `references/implementation.md` — Load when starting execution: contains Steps 0–5 (full doc-loading, segmentsOf, rule-derivation, apply, Solr 4.5, manifest 4.6, B4 Tomcat SSL 4.7 with buildSslEdit/checkWellFormed/validateSslResult).
- `references/self-review.md` — Load before the mandatory self-review step: contains the exact Task spawn template, ledger field schema, common anti-patterns, and Return Format.
