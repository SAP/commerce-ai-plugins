# Read Release Notes — Per-Release Synthesis

## phase-ccv2-update-read-release-notes-4: Generate UPDATE_ANALYSIS.md

Synthesize all loaded documents into the 22-section `UPDATE_ANALYSIS.md` structure, **plus a per-release audit block for each release in range**.

The generated analysis is **extractive** — it reflects what the bundled Markdown docs state. This skill does not supplement from prior knowledge; if a fact is not in a loaded doc, it does not appear in the analysis.

### Per-Release Blocks

Because the update is applied **release by release**, `UPDATE_ANALYSIS.md` opens with one labeled block per release in `releasesInRange` (oldest → newest), so downstream skills can attribute each planned change to the release that introduced it:

```markdown
## Per-Release Changes

> The update walks these releases in order. Changes accumulate; transforms + build run once against the cumulative result.

### Release 2211-jdk21.{N}
- **Upgrade guide:** {mandated changes extracted from this release's `upgrading-to-N.md` guide — the authoritative per-minor source}
- **Upgrade steps:** {actionable steps from the guide and the step sub-docs it links (incl. any OpenRewrite `gradlew rewriteDryRun … -Drewrite.activeRecipe=…` invocation). Write these as concrete agent actions, not human-review items.}
- **Removed modules/extensions:** {any OOTB module/extension this release's guide or `installer-recipe-changes.md` names as removed — no hardcoded list. Flag any custom extension depending on a removed module.}
- **Library changes:** {from the shared `library-changes.md` snapshot, if relevant — note it is a single base-2211 snapshot, not per-minor}
- **API / Data Model / Spring changes:** {from the shared `spring-framework-changes.md` / `api-data-model-and-spring-framework-changes.md` snapshots — single snapshots, not per-minor}
- **Third-party compatibility:** {notable version bumps — from the guide prose (the shared `third-party-compatibility.md` is a single base-2211 snapshot)}
- **Solr upgrade (if this release has a transition doc):** {for every entry in `solrTransitionDocs[]` whose `commerceRelease === "2211-jdk21.{N}"`, emit — one line per doc — the `docTitle`, the `targetSolrVersion`, the `mandatoryEvidence` summary, the schema-version assertion if present, the lib→modules rewrite snippet if present, and the `reindex.required` verdict. Pure extraction — do NOT interpret as a mandatory version change; the compatibility-first decision runs downstream in `ccv2-update-analyze-commerce-codebase` phase-ccv2-update-analyze-commerce-codebase-2.6.}
```

Iterate `releasesInRange` in order; for each, pull content only from that release's own loaded docs (`docsPerRelease["2211-jdk21.N"]`). A release in range but listed in `releasesMissingFromDocs` gets a stub block noting no bundled docs were available.

After the per-release blocks, emit the existing cross-cutting 22-section synthesis (below) built from the union of all loaded docs.

### Section Mapping (range-driven — identical for every update range)

There is ONE section mapping, not a MAJOR template and a MINOR template. Each section is
populated from **whichever in-range release docs actually contain that content** — so a
cross-JDK range naturally fills the namespace/framework/Tomcat rows (because the earliest
in-range release's guide carries that content), and a within-JDK range naturally leaves
them empty (no in-range release's docs mention them). The mapping never hardcodes a specific
release as "the cutover"; it names the *role* of the doc (earliest-in-range guide, shared
snapshot, target-minor guide) and lets the loaded content decide what appears.

| Section | Data Source (by role, not by hardcoded release) |
|---------|-------------------------------------------------|
| 1. Namespace / API cutover (if any in-range release mandates one) | earliest-in-range `version_upgrade_guide` + `spring-framework-changes.md` (shared) — empty when no in-range release's docs mandate a namespace shift |
| 2. Framework upgrade | earliest-in-range `version_upgrade_guide` + `spring-framework-changes.md` (shared bean diffs) + target-minor `version_upgrade_guide` |
| 3. Tomcat upgrade | target-minor `version_upgrade_guide` prose |
| 4. Removed Extensions | `version_upgrade_guide` / `installer-recipe-changes.md` (whichever names extensions as removed) |
| 5. Removed Classes | `library-changes.md` / `spring-framework-changes.md` (shared snapshots) |
| 6. Dependency Updates | `library-changes.md` (shared) + target-minor `version_upgrade_guide` prose |
| 7. OAuth / Security Changes | `version_upgrade_guide` (OAuth / security topics) |
| 8. Build System / Upgrade Steps | `version_upgrade_guide` (Build Tooling) + step sub-docs (OpenRewrite `rewriteDryRun` recipe invocation) |
| 9. Testing Framework | `version_upgrade_guide` (Testing topics) |
| 10-19. Additional sections | remaining `version_upgrade_guide` / `guide_subdoc` / `other` topics + shared snapshots |
| 20. Release Timeline | the per-release blocks (`releasesInRange`) |
| 21. Critical SAP Notes | SAP Note references across the loaded upgrade guides |
| 22. Validation Checklist | Synthesized from all loaded content |

A within-JDK range (no in-range release re-mandates the namespace/framework cutover) simply
produces empty rows 1-2; its real content lands in the per-release blocks and the Version
Delta summary below. Keep any existing UPDATE_ANALYSIS.md sections intact and add/update the
per-release blocks for the new in-range minors; ensure the `## Version Delta` summary is present:

```markdown
## Version Delta: {sourceVersion} → {targetVersion}

### Changes per Version

#### {releaseTag_N}
- [changes extracted from this release's upgrade guide / library / api docs]
- [breaking changes requiring custom code updates]
- [new dependencies or removed libraries]
```

**CRITICAL — Agent-executable vs. human-review distinction:**
When the documentation says "OpenRewrite has limited support for JSP/Groovy files" or "requires MANUAL updates", this does NOT mean the item goes to the human review list. It means the agent must perform the substitution directly using bash/sed instead of relying on OpenRewrite. Always write these as explicit agent actions with concrete before/after values. Only escalate an item to the human review list if the agent attempts it and cannot complete it — not because the documentation labels it "manual".

### Resolved Target Versions Section

Write this section to `update-artifacts/UPDATE_ANALYSIS.md`:

```markdown
## Resolved Target Versions

> Auto-extracted from SAP documentation for {sourceVersion} → {targetVersion}. Do not edit manually.

| Library | Target Version |
|---------|---------------|
| jakarta.servlet:jakarta.servlet-api | {jakartaServletApi} |
| jakarta.annotation:jakarta.annotation-api | {jakartaAnnotationApi} |
| jakarta.persistence:jakarta.persistence-api | {jakartaPersistenceApi} |
| jakarta.validation:jakarta.validation-api | {jakartaValidationApi} |
| org.springframework:spring-framework | {springFramework} |
| org.springframework.security:spring-security | {springSecurity} |
| org.apache.tomcat:tomcat | {tomcat} |
| search:solr-latest | {solr.target.latest} |
| search:solr-default | {solr.target.default} |
| search:solr-deprecated | {solr.target.deprecated} |
| search:solr-source-latest | {solr.source.latest} |
| search:solr-source-default | {solr.source.default} |
| search:solr-source-deprecated | {solr.source.deprecated} |
| org.apache.tika:tika | {tika} |
| chart.js | {chartJs} |
```

Emit `null` for any row where the target minor's docs don't list the artifact.

### Merge Strategy

1. Read existing `${codebasePath}/update-artifacts/UPDATE_ANALYSIS.md` via `read()`
2. Emit the per-release blocks (one per `releasesInRange`), then synthesize each cross-cutting section from the loaded documents
3. Update header metadata:
   ```markdown
   **Source:** SAP Commerce Cloud Release Notes (update_releases, indexed by index.md)
   **Releases applied (incremental):** {releasesInRange joined}
   **Releases in range missing from bundled docs:** {releasesMissingFromDocs joined, or "none"}
   **Source Version:** {sourceVersion}
   **Target Version:** {targetVersion}
   **Update Type:** {MAJOR|MINOR}
   **Last Updated:** {today's date}
   ```

### phase-ccv2-update-read-release-notes-4.1: Solr Transition Documents

Independent of the TPC Search Engines table, SAP publishes dedicated upgrade topics such as **"Upgrading to Solr 9.8"**, **"Upgrading to Solr 9.5"**, or **"Solr X.Y is no longer supported"**. These documents carry the actual *upgrade instructions* (lib→modules rewrites, schema version assertions, reindex postrequisites). `extractSolrTransitionDocs(…)` walks every loaded doc under every in-range release's `docsPerRelease[]` and emits a structured record per hit.

Downstream (phase-ccv2-update-analyze-commerce-codebase-2.6) uses these records in two separate ways:

1. **Instruction extraction** — the doc body carries deterministic before/after pairs that `ccv2-update-transform-dynamic` applies to Solr config files.
2. **Mandatory-version evidence** — a doc is treated as a mandatory version transition **only** when it either (a) contains "no longer supported" wording with a specific `unsupportedVersion` matching the resolved source Solr version, or (b) contains explicit "must upgrade" / "required to upgrade" wording. Everything else is informational and surfaces as `optionalLatestAvailable` + a recommendation, never as a forced version change.

The output is persisted under `metadata.solrTransitionDocs[]`. Deduplicated by `docHref` (earliest release wins).

For MAJOR updates (JDK 17 → JDK 21), the Solr transition doc extractor also iterates source-side JDK17 release containers. Re-stamp: records whose `commerceRelease` is a JDK17 key are re-stamped to the first JDK21 release in the range (preserve original key as `sourceContainerRelease`).
