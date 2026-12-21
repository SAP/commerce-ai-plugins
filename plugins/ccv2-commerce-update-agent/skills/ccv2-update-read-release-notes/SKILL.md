---
name: ccv2-update-read-release-notes
description: Use when starting SAP Commerce update to auto-detect source version from manifest.json, load version-specific release notes from the update_releases Markdown docs (fetched on demand by ccv2-update-start, indexed by index.md, read locally), walk the release range incrementally (release by release), extract resolved target library versions dynamically from each release's own upgrade guide (no hardcoded version numbers), and generate/update a per-release UPDATE_ANALYSIS.md. Runs first, before ccv2-update-analyze-commerce-codebase. Supports major (JDK17→21) and minor (jdk21.x→jdk21.y) updates.
allowed-tools: Bash Read Write
metadata:
  version: "1.0"
---

# Read Release Notes

## Overview

Pre-analysis skill that loads SAP Commerce release notes, auto-detects the customer's current version from `manifest.json`, classifies the update type (major or minor), resolves the ordered set of JDK21 releases between source and target, and — **release by release** — extracts each release's mandated changes and the exact target library versions from that release's own SAP documentation. It generates a per-release-sectioned `UPDATE_ANALYSIS.md` for downstream transformation skills.

**Single documentation source — `index.md`:**

The SAP release-note **Markdown** files (human-named, flat) live under `${CLAUDE_PLUGIN_ROOT}/update_releases/`, indexed by `index.md`. This folder is **not bundled** with the plugin — it is fetched on demand into that path by `scripts/fetch-release-notes.sh` during `ccv2-update-start` pre-flight (fetched on first use, reused on later runs until it exceeds `release.notes.max.age.days` then auto-refreshed). By the time this skill runs the folder is already present, so all reads here are **local, deterministic, no network access**. Throughout this skill, *the bundle* / *bundled docs* means this downloaded SAP docs package, not files shipped with the plugin.

`index.md` is an **indentation-nested Markdown bullet list**; each bullet is `[label](href.md)`, nested by leading-space depth (4 spaces per level). Releases are **release nodes** — bullets whose label matches `Update Release 2211-jdk21.N` — gated on **text** (not depth, since non-release content shares the same indent level). The skill derives doc-to-release membership from the tree position and label text. Labels are **clean** (no concatenation corruption), so the minor is a direct `2211-jdk21.(\d+)` match.

The **shared single-snapshot** docs (`library-changes.md`, `third-party-compatibility.md`, `spring-framework-changes.md`, `fixed-issues.md`, …) are NOT per-release — each is one base-2211 snapshot, loaded once into a cross-cutting bucket and never attributed to a minor. Oversized docs are read in chunks so nothing is truncated.

**Incremental, release-by-release:** MAJOR upgrade (JDK17 → JDK21.N): walks all JDK21 releases `.1` through `.N`. MINOR upgrade (JDK21.X → JDK21.Y): walks `.X+1` through `.Y`. Each release contributes its own labeled block to `UPDATE_ANALYSIS.md`. This is per-release **analysis**; transform + build steps run once against the cumulative result.

**Dynamic version resolution:** Target library versions (Spring, Spring Security, Tomcat, Jakarta annotation API, Tika, Chart.js, Solr) are NEVER hardcoded. They are extracted at runtime via **per-artifact walk-back** across in-range releases: for each artifact, walk backwards from the target release to `.1`; the first release whose upgrade-guide **prose** states a value wins. The Markdown source has **no per-minor TPC matrix** — prose in the per-minor `upgrading-to-*.md` guide is the sole channel.

## When to Use

Use when:
- Starting SAP Commerce Update workflow (before ccv2-update-analyze-commerce-codebase)
- Need up-to-date update rules from the locally fetched SAP documentation
- Updating between any 2211.x versions (JDK 17 or JDK 21)
- Need to determine if update is major (JDK 17→21) or minor (within JDK 21)

Do NOT use for:
- Non-SAP Commerce projects
- When UPDATE_ANALYSIS.md is already confirmed current for the exact source→target pair

## Input

- **codebasePath**: Path to customer's SAP Commerce project root (where `manifest.json` lives)
- **targetVersion**: Target version (e.g., "2211.jdk21.7")
- **sourceVersion** (optional): Overrides auto-detection from manifest.json
- **manifestPath** (optional): Absolute path to the customer's `manifest.json`, already resolved by the orchestrator pre-flight. When provided, used directly — no candidate search. When absent, falls back to checking `${codebasePath}/manifest.json` then `${codebasePath}/core-customize/manifest.json`.

## Output

Top-level shape:

```json
{
  "success": true,
  "sourceVersion": "2211.35",
  "targetVersion": "2211-jdk21.15",
  "updateType": "MAJOR",
  "releasesInRange": [1, 2, 4, 5, 6],
  "releasesMissingFromDocs": [3],
  "resolvedVersions": {
    "springFramework": "6.2.19",
    "springSecurity": "6.3.11",
    "tomcat": "10.1.44",
    "jakartaAnnotationApi": "3.0.0",
    "jakartaServletApi": null,
    "solr": { "latest": "9.8.1", "default": "9.8.1", "deprecated": "9.4.1", "source": {...}, "target": {...} },
    "tomcatResolution": { "source": "9.0.86", "target": "10.1.44", "status": "RESOLVED", ... }
  },
  "solrTransitionDocs": [...],
  "warnings": []
}
```

For the full output schema, read `references/output-schema.md`.

## Quick Reference

| resolvedVersions field | Source | Walk direction |
|------------------------|--------|----------------|
| `springFramework` | prose in upgrading-to-N.md | walk-back (target → 0) |
| `springSecurity` | prose in upgrading-to-N.md | walk-back (target → 0) |
| `tomcat` | prose in upgrading-to-N.md | walk-back (target → 0) |
| `jakartaAnnotationApi` | prose in jdk21.1 guide | walk-back (target → 0) |
| `solr.target.*` | prose in any owned doc | walk-back (target → 0) |
| `solr.source.*` | prose in source guide | walk-forward (source → target) |
| `tomcatResolution.source` | prose in source family guides | walk-back from source minor |

## Release Notes Bundle

| Doc category | Label pattern in `index.md` | Category key | Shared snapshot? |
|---|---|---|---|
| `Update Release 2211-jdk21.N` | release node (gate on text, NOT depth) | `release_note` | No |
| `Upgrading to 2211-jdk21.N` | `version_upgrade_guide` (the guide) | `version_upgrade_guide` | No |
| sub-docs linked beneath the guide | `guide_subdoc` (loaded) | `guide_subdoc` | No |
| non-shared category docs | `other` (loaded) | `other` | No |
| `library-changes`, `third-party-compatibility`, `spring-framework-changes`, `fixed-issues`, … | shared snapshot (loaded once, cross-cutting) | `shared_snapshot` | **Yes** |

**Releases present in the bundle** are **derived at runtime** by the phase-ccv2-update-read-release-notes-3.0 depth parse over `index.md` (never hardcoded). As observed in the current bundle the set is `{1, 2, 4, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19, 20}` (minors `{3, 8, 12, 16}` have no release node — this is a snapshot for reference only; if the bundle changes, the parse reflects it automatically).

**Note on Markdown format:** No parser needed — Claude reads Markdown directly and extracts semantic content from headings, fenced code blocks, inline code, pipe tables, and `[text](x.md)` links.

## Gotchas

- All reads are LOCAL — `${CLAUDE_PLUGIN_ROOT}/update_releases/`. There is NO WebFetch, no network call, and no live SAP portal access.
- Release nodes are gated on the **text** `Update Release 2211-jdk21.N` — NOT on depth alone. "Downloading the ZIP Files" and the 2205→2211 migration group share the release indent level; a depth-only gate misclassifies them.
- Shared single-snapshot docs (`library-changes.md`, `third-party-compatibility.md`, etc.) carry one base-2211 snapshot EACH. They are loaded once into a cross-cutting bucket — NEVER pushed into `docsPerRelease[key]` and NEVER attributed to a single minor.
- `normalizeVersion` converts dot form (`2211.jdk21.15`) to hyphen form (`2211-jdk21.15`) before any parsing. Run this on BOTH source and target before all downstream splits or `extractMinor` will produce NaN.
- Source Solr walk direction is FORWARD (source → target), not walk-back. Source Tomcat walks BACK from the source minor (newest source guide wins first). Different walk directions — do not confuse.
- Missing minors in the current bundle: `{3, 8, 12, 16}`. These are skipped with a warning if in the upgrade range and recorded in `releasesMissingFromDocs`. Never error — just skip and continue.
- Extract label text cleanly from index.md bullets — the minor is a direct `2211-jdk21.(\d+)` match. Do NOT split on seams or try to parse concatenated titles (those were a DITA export artifact, not present in the Markdown source).
- `resolvedVersions.solr.target.default` is the value downstream uses for the Solr version upgrade decision — not `solr.latest`. Never substitute one for the other.

Before running, read `references/implementation.md` for phases 1–3 (version detection, classification, index parsing, doc loading).

If you need to understand the per-release synthesis or UPDATE_ANALYSIS.md structure, read `references/per-release-changes.md`.

If you need the version resolution algorithm (walk-back resolver, Solr extractor, Tomcat B1), read `references/version-resolution.md`.

If you need error handling patterns or success criteria, read `references/error-handling.md`.
