## Customize Migration

### Detected Sources

${detectedRows}

### Applied Transformations

Transformations that will be applied IN PLACE to files under transformable customize sources (\`STANDARD_CONFIG_CUSTOMIZE\` → \`sourceRoot: config-customize\`, \`CUSTOMIZE_OVERLAY\` → \`sourceRoot: customize\`). Files under \`ENV_CUSTOMIZE\` are never transformed.

${appliedRows}

### Manual Review Required

${manualRows}

### Binary Compatibility

Every \`.jar\` / \`.class\` under any customize source is **PRESERVED** unchanged. Compatibility defaults to **UNKNOWN** and stays UNKNOWN even after a successful \`ant customize\` (application does NOT confirm compatibility). \`INCOMPATIBLE_CONFIRMED\` is only set when an existing analyzer rule provides deterministic evidence.

${binaryRows}

### Duplicate Customizations

Same relative path in more than one customize source. Never merged or deleted.

${duplicateRows}

### Standard Ant Customize

Only \`STANDARD_CONFIG_CUSTOMIZE\` (\`\${CONFIG_DIR}/customize\`) is eligible for automatic execution of the SAP-standard \`ant customize\` target. \`_CUSTOMIZE_\` and \`env/<env>/customize\` are never auto-applied. Execution outcome is written to \`phaseResults.customize.status\` (one of \`CUSTOMIZE_APPLIED\`, \`CUSTOMIZE_APPLIED_WITH_WARNINGS\`, \`CUSTOMIZE_APPLY_SKIPPED\`, \`CUSTOMIZE_APPLY_FAILED\`, \`NOT_APPLICABLE\`) — see \`UPDATE_REPORT.md\` → Summary per Release → Others.

### Project-Specific Application

${projRows}
<!-- customize-migration:end -->
`;
}

async function appendCustomizeSection(plan) {
  const marker = /<!-- customize-migration:begin -->[\s\S]*?<!-- customize-migration:end -->\n?/;
  const section = renderCustomizeSection(plan);
  const existing = await read(`${commerceRoot}/update-artifacts/UPDATE_ANALYSIS.md`);
  const updated = marker.test(existing) ? existing.replace(marker, section) : `${existing}\n\n${section}`;
  await write({ file_path: `${commerceRoot}/update-artifacts/UPDATE_ANALYSIS.md`, content: updated });
}

await appendCustomizeSection(plan);
```

The idempotent marker (`customize-migration:begin`/`:end`) ensures repeated agent runs replace the block instead of appending a duplicate — matching the "Repeated agent runs must be safe" invariant.

### phase-ccv2-update-analyze-commerce-codebase-5.8: Append Solr Upgrade Evidence to UPDATE_ANALYSIS.md

Mirror the phase-ccv2-update-analyze-commerce-codebase-5.7 pattern for the Solr findings. Append a `## Solr Upgrade Evidence` block delimited by `<!-- solr-migration:begin -->` / `<!-- solr-migration:end -->` so repeated runs replace in place.

Required fields:

```markdown
<!-- solr-migration:begin -->
## Solr Upgrade Evidence

### Version decision
- Source Solr version: `{solrUpgrade.sourceSolrVersion}` ({sourceVersionSource}, confidence: {sourceVersionConfidence})
- Source provenance: {sourceVersionProvenance.docHref or manifestPath}
- Target TPC — default: `{resolvedVersions.solr.target.default}` · latest: `{resolvedVersions.solr.target.latest}` · deprecated/not valid: `{resolvedVersions.solr.target.deprecated}`
- Target provenance: {resolvedVersions.solr.target.provenance.docHref} (release {resolvedVersions.solr.target.provenance.minor}, channel {resolvedVersions.solr.target.provenance.channel})
- Decision case: `{solrUpgrade.decisionCase}` (via `{solrUpgrade.versionDecisionSource}`)
- Selected: `{solrUpgrade.selectedSolrVersion}` · optional latest available: `{solrUpgrade.optionalLatestAvailable | "n/a"}`
- Version change required: `{solrUpgrade.versionChangeRequired}`
- Rationale: {one-line explanation driven by decisionCase}

### Discovered Solr sources
| Type | Logical roles | Canonical path | Processing mode | Files |
|---|---|---|---|---|
| … one row per configurationSources[] entry … |

### Applicable SAP upgrade instructions
| Classification | Kind | Doc | Section | Release | oldPattern | newPattern | Status |
|---|---|---|---|---|---|---|---|
| DETERMINISTIC_AUTO_TRANSFORM | xml-replace | … | … | … | … | … | APPLIED | ALREADY_APPLIED | PENDING |
| MANUAL_REVIEW                | …          | … | … | … | — | — | — |
| …                            | …          | … | … | … | — | — | — |

### Target SAP Solr baseline comparison (informational)
| Classification | File | Baseline path | Customer path |
|---|---|---|---|
| CUSTOMER_ADDED              | … | — | … |
| TARGET_STANDARD_NEW         | … | … | — |
| CUSTOMER_MODIFIED_OR_DIVERGENT | … | … | … |
| UNKNOWN                     | — | — | — |

> This comparison performed NO file modification. `TARGET_STANDARD_NEW` entries are informational — they are NOT auto-copied into customer config.

### Environment-specific Solr findings
{one row per environmentTodos[] entry — path + manual-review action}

### Binary / plugin findings
{one row per binaryFindings[] entry with source === "CCV2_SOLR" | "LOCAL_RUNTIME_SOLR" — PRESERVED, UNKNOWN}

### Reindex
- Required: `{solrUpgrade.reindex.required}` {if provenance} ({provenance[0].docHref} → {provenance[0].docSection}){endif}
- Reason: {solrUpgrade.reindex.reason | "none"}

### Overall Solr upgrade status
`{solrUpgrade.status}`

### Informational evidence (NOT source Solr server version evidence)
> The following values are **NOT** Solr server version evidence. Divergence from `manifest.solrVersion` is legitimate and not flagged as an error.

- `schema.xml/@version`: {list, one line per file}
- `luceneMatchVersion`:  {list, one line per file}
- Solr client JAR:       {list, one line per file}
<!-- solr-migration:end -->
```

Same idempotent marker handling as the Customize section:

```javascript
async function appendSolrSection(plan) {
  const marker = /<!-- solr-migration:begin -->[\s\S]*?<!-- solr-migration:end -->\n?/;
  const block = renderSolrBlock(plan);
  let md = await read('UPDATE_ANALYSIS.md');
  md = marker.test(md) ? md.replace(marker, block) : (md.trimEnd() + '\n\n' + block);
  await write({ file_path: 'UPDATE_ANALYSIS.md', content: md });
}
await appendSolrSection(plan);
```

**No hits ⇒ no item.** A candidate that matches nothing in the codebase produces no plan entry — the sweep never invents work. Every in-range release gets a ledger entry recording how many of its raw docs were scanned (`docsScanned`); a release with mapped docs but `docsScanned === 0` is surfaced via `console.warn`, converting what used to be a silent drop into a flagged review item.

### phase-ccv2-update-analyze-commerce-codebase-5.9: Append Tomcat Configuration Migration section to UPDATE_ANALYSIS.md

Mirror the phase-ccv2-update-analyze-commerce-codebase-5.7/5.8 pattern for the Tomcat findings. Append a `## Tomcat Configuration Migration` block delimited by `<!-- tomcat-migration:begin -->` / `<!-- tomcat-migration:end -->` so repeated runs replace in place.

This is an **analysis-time projection**, not an execution record. Every status word here is **planning/projection language** (`DETECTED | PLANNED | TRANSFORMED | ALREADY_APPLIED | MANUAL_REVIEW | FAILED | NOT_TESTED` as *descriptive* states for what the plan expects), never a claim that B4 ran. The actual B4 (Step 4.7) execution outcome is recorded by `ccv2-update-transform-dynamic` provenance and surfaced in `UPDATE_REPORT.md`; this section never reconstructs execution success from the plan. The compound `tomcatResolution` is read verbatim from `version-update-metadata.json` — this phase **never** derives a source Tomcat version from the target install, **never** replaces `UNKNOWN`/`UNRESOLVED` with a guess, and treats a missing/legacy `tomcatResolution` conservatively (renders `UNRESOLVED` / "not resolved", never `NOT_APPLICABLE`).

The projection object is built by `buildTomcatUpgradeProjection(...)` (attached to `plan.tomcatUpgrade` in the plan literal above) and consumed verbatim here. It carries only secret-safe identity (element names, attribute NAMES, connector identity such as `Connector@port=8443`) — never keystore paths, passwords, aliases, or `${...}` values.

```javascript
// B5 — analysis-time Tomcat migration PROJECTION. Pure function of already-collected
// plan data; performs NO file I/O and NO transformation. Mirrors solrUpgrade's shape.
function buildTomcatUpgradeProjection(inp) {
  const res      = inp.tomcatResolution || null;          // compound {source,target,status,provenance,...} or null (legacy/missing)
  const sources  = Array.isArray(inp.tomcatSources) ? inp.tomcatSources : [];
  const tpc      = inp.tomcatTemplateComparison || null;  // B3 read-only comparison
  const cci      = Array.isArray(inp.customCodeIssues) ? inp.customCodeIssues : [];
  const binsAll  = Array.isArray(inp.binaryFindings) ? inp.binaryFindings : [];
  const manual   = Array.isArray(inp.manualReviewItems) ? inp.manualReviewItems : [];

  // --- Version decision (verbatim from compound resolution; conservative on absence) ---
  // Never infer source from target install; never swap UNKNOWN/UNRESOLVED for a guess.
  const sourceTomcatVersion = res && res.source && res.source !== 'UNKNOWN' ? res.source : null;
  const targetTomcatVersion = (res && res.target) || inp.scalarTomcat || null;
  // Missing/legacy compound → UNRESOLVED (NOT NotApplicable). Otherwise carry the B1 status verbatim.
  const resolutionStatus = res && res.status ? res.status : 'UNRESOLVED';

  // --- Discovered Tomcat sources (effective processingMode after B2 dedup) ---
  // STANDARD_CONFIG_TOMCAT → TRANSFORM_IN_PLACE; TOMCAT_OVERLAY → TRANSFORM_AND_REPORT
  // (never auto-deployed → deployment outstanding); ENV_TOMCAT → REPORT_ONLY.
  const discoveredSources = sources.map(s => ({
    type: s.type,
    path: s.path,
    processingMode: s.processingMode,
    fileCount: s.fileCount != null ? s.fileCount : (Array.isArray(s.inventoryFiles) ? s.inventoryFiles.length : 0),
    deploymentOutstanding: s.type === 'TOMCAT_OVERLAY',   // B4 never auto-deploys overlays
  }));

  // --- Planned automatic changes (SSL cutover) — PROJECTION only ---
  // Filter customCodeIssues[] semantically by section title and file class — NOT by a
  // hardcoded Tomcat version or a `tomcat-ssl-connector` category tag. The regex matches
  // any SAP release doc describing an SSL / connector / migration content area under the
  // Tomcat umbrella; a future doc for Tomcat 11, 12, or any renamed section still matches
  // as long as its section title uses SSL / connector / migration / rewrite / HostConfig /
  // Certificate vocabulary. Version literals are intentionally NOT part of the pattern.
  // Whether a matched item will TRANSFORM / is ALREADY_APPLIED / routes to MANUAL_REVIEW is
  // decided by B4 at apply time — the projection reports planned intent, never a success claim.
  const SSL_SECTION_RE = /\btomcat\b.*\b(ssl|connector|migration|rewrite|hostconfig|certificate)\b|\bssl\b.*\b(connector|tomcat|hostconfig|certificate)\b/i;
  const sslPlanned = cci.filter(c =>
    SSL_SECTION_RE.test(c.sectionTitle || '') ||
    c.fileClass === 'tomcat-config'
  );
  // customConfigNotes: items on tomcat-config files whose section does NOT match SSL —
  // generic server.xml inspection targets (valves, legacy attributes beyond SSL).
  const customConfigNotes = cci.filter(c =>
    c.fileClass === 'tomcat-config' && !SSL_SECTION_RE.test(c.sectionTitle || '')
  );
  const plannedSsl = sslPlanned.map(c => ({
    file: c.file,
    issue: c.issue,
    release: c.release || null,
    // Descriptive projected state. The planner only ever asserts PLANNED here; the
    // report derives TRANSFORMED/ALREADY_APPLIED/FAILED from B4 provenance, not this.
    projectedState: 'PLANNED',
  }));

  // --- Preserved / binary findings under Tomcat sources ---
  const TOMCAT_BINARY_SOURCES = ['STANDARD_CONFIG_TOMCAT', 'TOMCAT_OVERLAY', 'ENV_TOMCAT'];
  const binaries = binsAll.filter(b => TOMCAT_BINARY_SOURCES.includes(b.source));

  // --- Template comparison (B3) is informational; a difference is NOT a required action ---
  const templateStatus = tpc && tpc.status ? tpc.status : 'UNAVAILABLE';
  const templateFindings = (tpc && Array.isArray(tpc.findings)) ? tpc.findings : [];

  // --- Manual review (reuse the global channel; differentiate REQUIRED vs INFORMATIONAL) ---
  // Tomcat-relevant items: SSL/template-comparison/overlay-deployment sourced. We do NOT
  // create a second list — we point at the global manualReviewItems and classify.
  // Classify by STRUCTURED identity (source tag + config path), NOT free-text reason: a
  // Spring-Security "SSL redirect", a dependency "ssl helper library", or a frontend
  // "overlay.css" note carries 'ssl'/'overlay' in its reason but has NO Tomcat relation and
  // must not be pulled into the Tomcat section. Genuine Tomcat items carry a TOMCAT_*/ENV_TOMCAT
  // source, or a server.xml / tomcat-dir path.
  const tomcatManual = manual.filter(m =>
    m && (/^(TOMCAT_|ENV_TOMCAT)/.test(m.source || '') ||
          /(^|\/)tomcat(\/|$)|server\.xml/i.test(`${m.path || ''} ${m.file || ''}`)));

  // --- Overall projected status (conceptual label; NOT a global enum) ---
  // Derivation precedence (projection-side; the report re-derives the EXECUTION status
  // from B4 provenance + B2 modes + B3 residue — see UPDATE_REPORT.md § Tomcat):
  //  - no Tomcat sources at all & no SSL plan            → NOT_APPLICABLE
  //  - version resolution UNRESOLVED/UNKNOWN             → UNRESOLVED (never NOT_APPLICABLE)
  //  - SSL rewrite planned OR overlay deployment pending → PLANNED (work remains)
  //  - otherwise (sources present, nothing to change)    → DETECTED
  // FAILED is never a projection output — only B4 execution can produce FAILED.
  let projectedStatus;
  if (discoveredSources.length === 0 && plannedSsl.length === 0) {
    projectedStatus = 'NOT_APPLICABLE';
  } else if (resolutionStatus === 'UNRESOLVED' || resolutionStatus === 'UNKNOWN') {
    projectedStatus = 'UNRESOLVED';
  } else if (plannedSsl.length > 0 || discoveredSources.some(s => s.deploymentOutstanding)) {
    projectedStatus = 'PLANNED';
  } else {
    projectedStatus = 'DETECTED';
  }

  return {
    sourceTomcatVersion,            // bare SOURCE string or null (never guessed)
    targetTomcatVersion,            // bare TARGET string or null
    resolutionStatus,               // RESOLVED | UNKNOWN | NO_CHANGE | UNRESOLVED (verbatim B1)
    resolutionProvenance: res && res.provenance ? res.provenance : null,
    versionChangeRequired: !!(sourceTomcatVersion && targetTomcatVersion &&
                              sourceTomcatVersion !== targetTomcatVersion),
    discoveredSources,              // [{type,path,processingMode,fileCount,deploymentOutstanding}]
    plannedSsl,                     // [{file,issue,release,projectedState:'PLANNED'}]
    customConfigNotes,              // lower-severity 'tomcat-custom-config' review notes
    binaries,                       // PRESERVED, UNKNOWN compatibility
    templateComparison: { status: templateStatus, findings: templateFindings },
    manualReview: tomcatManual,     // pointers into the global channel (not a copy of secrets)
    projectedStatus,                // DETECTED | PLANNED | NOT_APPLICABLE | UNRESOLVED
  };
}
```

Required rendered fields (projection language throughout):

```markdown
<!-- tomcat-migration:begin -->
## Tomcat Configuration Migration

> Analysis-time **projection**. Status words are planned/descriptive — the authoritative
> B4 (Step 4.7) SSL execution outcome is recorded by `ccv2-update-transform-dynamic` provenance
> and surfaced in `UPDATE_REPORT.md → Tomcat`. This section reconstructs NO execution success.

### Version decision
- Source Tomcat version: `{tomcatUpgrade.sourceTomcatVersion | "not resolved"}`
- Target Tomcat version: `{tomcatUpgrade.targetTomcatVersion | "not resolved"}`
- Resolution status: `{tomcatUpgrade.resolutionStatus}` (channel: prose)
- Source provenance: {resolutionProvenance.source.docHref @ docSection, or "—"}
- Target provenance: {resolutionProvenance.target.minor, or "—"}
- Version change required: `{tomcatUpgrade.versionChangeRequired}`
> `NO_CHANGE` means identical source/target versions — it does NOT imply "no Tomcat config
> migration required". `UNRESOLVED`/`UNKNOWN` is never silently treated as NOT_APPLICABLE.

### Discovered Tomcat sources
| Type | Path | Processing mode | Files | Deployment |
|---|---|---|---|---|
| … one row per discoveredSources[] … STANDARD_CONFIG_TOMCAT → TRANSFORM_IN_PLACE; TOMCAT_OVERLAY → TRANSFORM_AND_REPORT (deployment OUTSTANDING — never auto-deployed); ENV_TOMCAT → REPORT_ONLY … |

### Planned automatic changes (Tomcat SSL cutover)
> B4 migrates ONLY the one unambiguous supported legacy `<Connector>` SSL pattern. Mixed /
> already-migrated / ambiguous cases route to Manual Review. Secret-safe: connector identity
> (port) + attribute NAMES only — never keystore paths/passwords/aliases/`${...}` values.

| File | Issue | Release | Projected state |
|---|---|---|---|
| … one row per plannedSsl[] … projectedState = PLANNED … or "_No SSL rewrite planned (connector already migrated, or cutover not in range)._" |

Lower-severity custom-config review notes: {customConfigNotes count, or "none"}.

### Preserved configuration & binaries
Every `.jar` / `.class` under any Tomcat source is **PRESERVED** unchanged (compatibility **UNKNOWN**). Customer-authored non-SSL config is never rewritten by B4.

| Path | Source | Type | Compatibility | Action |
|---|---|---|---|---|
| … one row per binaries[] … PRESERVED / UNKNOWN … or "_None._" |

### Target template comparison (B3 — informational)
- Status: `{templateComparison.status}` (COMPARED | PARTIAL | UNAVAILABLE | NO_CUSTOMER_CONFIG)
- Findings: {count by classification: TARGET_STANDARD_NEW / CUSTOMER_ADDED / CUSTOMER_MODIFIED_OR_DIVERGENT / MANUAL_REVIEW}

> This comparison performed NO file modification and authorizes NO change. An observed
> template difference is an **informational observation**, not a required customer action,
> and never triggers the B4 auto-migration.

### Manual review (Tomcat)
> Pointers into the single global `manualReviewItems[]` channel — no second list. Each item is
> either a **REQUIRED CUSTOMER ACTION** (e.g. ENV_TOMCAT follow-up, TOMCAT_OVERLAY deployment,
> unsupported/mixed SSL residue) or an **INFORMATIONAL OBSERVATION** (e.g. B3 template difference).

{one row per manualReview[] entry — source + path + reason + classification, or "_None._"}

### Overall projected status
`{tomcatUpgrade.projectedStatus}` (DETECTED | PLANNED | NOT_APPLICABLE | UNRESOLVED — projection only; FAILED is never a projection output and only the B4 execution record can report it)
<!-- tomcat-migration:end -->
```

Same idempotent marker handling as the Customize and Solr sections:

```javascript
function renderTomcatBlock(plan) {
  const t = plan.tomcatUpgrade || {};
  const row = (cells) => `| ${cells.join(' | ')} |`;
  const na = (s) => (s == null || s === '') ? 'not resolved' : s;

  const srcRows = (t.discoveredSources || []).length === 0
    ? '_No Tomcat configuration sources detected._'
    : ['| Type | Path | Processing mode | Files | Deployment |',
       '|---|---|---|---|---|',
       ...(t.discoveredSources).map(s => row([
         s.type, s.path, s.processingMode, String(s.fileCount),
         s.deploymentOutstanding ? 'OUTSTANDING (manual)' : 'n/a']))
      ].join('\n');

  const sslRows = (t.plannedSsl || []).length === 0
    ? '_No SSL rewrite planned (connector already migrated, or cutover not in range)._'
    : ['| File | Issue | Release | Projected state |',
       '|---|---|---|---|',
       ...(t.plannedSsl).map(c => row([c.file, c.issue, na(c.release), c.projectedState]))
      ].join('\n');

  const binRows = (t.binaries || []).length === 0
    ? '_None._'
    : ['| Path | Source | Type | Compatibility | Action |',
       '|---|---|---|---|---|',
       ...(t.binaries).map(b => row([b.file, b.source, b.type, b.compatibility || 'UNKNOWN', b.action || 'PRESERVED']))
      ].join('\n');

  const tplStatus = t.templateComparison?.status || 'UNAVAILABLE';
  const tplCounts = (() => {
    const f = t.templateComparison?.findings || [];
    const by = {};
    for (const x of f) by[x.classification] = (by[x.classification] || 0) + 1;
    const parts = Object.keys(by).map(k => `${k}: ${by[k]}`);
    return parts.length ? parts.join(', ') : 'none';
  })();

  const manRows = (t.manualReview || []).length === 0
    ? '_None._'
    : (t.manualReview).map(m => {
        // Classify on explicit issue semantics (required flag), not by overloading the source string.
        // REQUIRED when the item carries required:true (e.g. ENV_TOMCAT review, unsupported SSL,
        // failed rollback, overlay deployment pending); INFORMATIONAL only for unflagged B3
        // (TOMCAT_TEMPLATE_COMPARISON) template-difference observations.
        const required = (m.required === true || m.source !== 'TOMCAT_TEMPLATE_COMPARISON')
          ? 'REQUIRED CUSTOMER ACTION'
          : 'INFORMATIONAL OBSERVATION';
        return `- **${m.source || 'tomcat'}** — ${m.reason || ''}${m.path ? ` (\`${m.path}\`)` : ''} _(${required})_`;
      }).join('\n');

  const prov = t.resolutionProvenance || {};
  const srcProv = prov.source ? `${prov.source.docHref || '—'} @ ${prov.source.docSection || '—'}` : '—';
  const tgtProv = prov.target ? `${prov.target.minor || '—'}` : '—';

  return `<!-- tomcat-migration:begin -->
## Tomcat Configuration Migration

> Analysis-time **projection**. Status words are planned/descriptive — the authoritative
> B4 (Step 4.7) SSL execution outcome is recorded by \`ccv2-update-transform-dynamic\` provenance
> and surfaced in \`UPDATE_REPORT.md → Tomcat\`. This section reconstructs NO execution success.

### Version decision
- Source Tomcat version: \`${na(t.sourceTomcatVersion)}\`
- Target Tomcat version: \`${na(t.targetTomcatVersion)}\`
- Resolution status: \`${t.resolutionStatus || 'UNRESOLVED'}\` (channel: prose)
- Source provenance: ${srcProv}
- Target provenance: ${tgtProv}
- Version change required: \`${!!t.versionChangeRequired}\`

> \`NO_CHANGE\` means identical source/target versions — it does NOT imply "no Tomcat config
> migration required". \`UNRESOLVED\`/\`UNKNOWN\` is never silently treated as NOT_APPLICABLE.

### Discovered Tomcat sources

${srcRows}

### Planned automatic changes (Tomcat SSL cutover)

> B4 migrates ONLY the one unambiguous supported legacy \`<Connector>\` SSL pattern. Mixed /
> already-migrated / ambiguous cases route to Manual Review. Secret-safe: connector identity
> (port) + attribute NAMES only — never keystore paths/passwords/aliases/\`\${...}\` values.

${sslRows}

Lower-severity custom-config review notes: ${(t.customConfigNotes || []).length || 'none'}.

### Preserved configuration & binaries

Every \`.jar\` / \`.class\` under any Tomcat source is **PRESERVED** unchanged (compatibility **UNKNOWN**). Customer-authored non-SSL config is never rewritten by B4.

${binRows}

### Target template comparison (B3 — informational)

- Status: \`${tplStatus}\`
- Findings: ${tplCounts}

> This comparison performed NO file modification and authorizes NO change. An observed template
> difference is an **informational observation**, not a required customer action, and never
> triggers the B4 auto-migration.

### Manual review (Tomcat)

> Pointers into the single global \`manualReviewItems[]\` channel — no second list.

${manRows}

### Overall projected status

\`${t.projectedStatus || 'UNRESOLVED'}\` (DETECTED | PLANNED | NOT_APPLICABLE | UNRESOLVED — projection only; FAILED is never a projection output and only the B4 execution record can report it)
<!-- tomcat-migration:end -->
`;
}

async function appendTomcatSection(plan) {
  const marker = /<!-- tomcat-migration:begin -->[\s\S]*?<!-- tomcat-migration:end -->\n?/;
  const block = renderTomcatBlock(plan);
  let md = await read(`${commerceRoot}/update-artifacts/UPDATE_ANALYSIS.md`);
  md = marker.test(md) ? md.replace(marker, block) : (md.trimEnd() + '\n\n' + block);
  await write({ file_path: `${commerceRoot}/update-artifacts/UPDATE_ANALYSIS.md`, content: md });
}
await appendTomcatSection(plan);
```

The idempotent marker (`tomcat-migration:begin`/`:end`) matches the Customize/Solr sections, so repeated agent runs replace the block rather than appending a duplicate.

## Example Usage

```javascript
// Read update rules (updated by ccv2-update-read-release-notes)
const updateRules = await read(`${commerceRoot}/update-artifacts/UPDATE_ANALYSIS.md`);

// Scan for a doc-mandated identifier ONLY if an in-range release's docs surface it
// (the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep does this generically;
// this snippet is illustrative of a single greppable identifier).
const hits = await grep({
  pattern: 'import some\\.doc\\.mandated\\.package\\.',
  path: codebasePath,
  glob: '*.java',
  output_mode: 'content'
});

// Find all extensions
const extensions = await glob({
  pattern: '**/extensioninfo.xml',
  path: codebasePath
});

// Generate transformation plan. Detection is fully doc-driven (phase-ccv2-update-analyze-commerce-codebase-5.6
// coverage sweep → customCodeIssues[]) — NOT updateType-gated and NOT split into typed
// framework buckets. Every change item pushed into the arrays below MUST carry a `release`
// key — "2211-jdk21.N" or the "all" sentinel — so ccv2-update-transform-dynamic can apply
// the plan release by release.

// Merge phase-ccv2-update-analyze-commerce-codebase-4.7's LOCAL manual-review accumulator into the single global
// channel. The conventional `plan.manualReviewItems.push(...)` contributions
// (ENV customize, Solr reindex, Manifest, …) continue to append to the live
// `plan` object; here we SEED the array with the deduped tomcat items so the
// final `plan.manualReviewItems` is one channel. Dedup identity =
// (source, path/relativePath, identity, reason) — develop/production evidence
// stays distinct in findings[] without emitting two identical global TODOs.
const _mrSeen = new Set();
const seededManualReviewItems = tomcatManualReviewItems.filter(x => {
  const k = [x.source, x.relativePath || '', x.identity || '', x.reason || ''].join('|');
  if (_mrSeen.has(k)) return false;
  _mrSeen.add(k);
  return true;
});

const plan = {
  updateType,        // OBSERVATION only (range crosses JDK17→21?) — gates NO detector
  docSignals,         // { deprecatedExt: "2211-jdk21.N"|null } — the one remaining gate (extension-removal) + its attribution source
  resolvedVersions,   // parsed from UPDATE_ANALYSIS.md — consumed by ccv2-update-transform-dynamic's dependency rules and others
  // Persist docsPerRelease into the plan so plan.docsPerRelease consumers
  // (ccv2-update-transform-dynamic Step 4.6 manifest-edit owner-release check,
  // ccv2-update-reviewer manifest-edit owner-scope check) see the actual
  // per-release doc map. The in-memory value loaded at phase-ccv2-update-analyze-commerce-codebase-0 from
  // version-update-metadata.json is the single source of truth —
  // do NOT recompute, do NOT change its shape, do NOT rename.
  docsPerRelease,     // "2211-jdk21.N" → [href, ...]  (loaded at phase-ccv2-update-analyze-commerce-codebase-0)
  summary: {...},
  dependencyChanges: [...],  // phase-4 Maven/Gradle extraction — each item: { ..., release } (attributed to the bump's release)
  deprecatedExtensions: [...],  // Doc-driven (5.6 sweep) — any release; empty if no in-range release removes an extension
  customCodeIssues: [...],  // PRIMARY detection channel (5.6 sweep) — each item: { ..., release, sectionTitle, fileClass }
  binaryFindings,           // Shared accumulator: JAR/.class under ANY source (customize, Solr, Tomcat) — PRESERVED, de-duped by physical path, NOT expected source transformations
  tomcatTemplateComparison, // B3: read-only informational diff of customer Tomcat config vs target develop/production templates — never a transform; findings are secret-safe (identity + equal/differs only)
  tomcatUpgrade: buildTomcatUpgradeProjection({  // B5: analysis-time PROJECTION (planning language, never executed state) — mirror of solrUpgrade; see phase-ccv2-update-analyze-commerce-codebase-5.9
    tomcatResolution: metaTomcatResolution,      // compound {source,target,status,...} read from version-update-metadata.json (NOT re-derived)
    scalarTomcat: resolvedVersions?.tomcat,      // bare TARGET string parsed from the UPDATE_ANALYSIS.md TPC table
    tomcatSources: (summary && summary.tomcatSources) || [],
    tomcatTemplateComparison,
    customCodeIssues,          // phase-ccv2-update-analyze-commerce-codebase-5.9 filters customCodeIssues by sectionTitle/fileClass (replaces the configurationChanges filter)
    binaryFindings,
    manualReviewItems: seededManualReviewItems,
  }),
  duplicateFindings: [...], // Same relative path across multiple customize sources (identical or conflicting)
  envInventory: [...],      // Files under ENV_CUSTOMIZE sources — REPORT_ONLY, never transformed
  projectSpecificApplication: [...],  // Informational: detected custom lifecycle evidence (customize_local, buildcallbacks copy macros)
  manualReviewItems: [ ...seededManualReviewItems ], // single global channel, SEEDED with deduped phase-ccv2-update-analyze-commerce-codebase-4.7 items (source: "TOMCAT_TEMPLATE_COMPARISON"); conventional ENV-customize / Solr / Manifest contributions append to plan.manualReviewItems
};

// Save plan — SHARED (cross-release) file + one PER-RELEASE slice per in-range release.
await bash({ command: `mkdir -p "${commerceRoot}/update-artifacts"` });

// Remove orphan per-release plan files from any prior run with a different releasesInRange.
// Only transformation-plan-<relTag>.json files are cleaned; the shared file is overwritten below.
await bash({ command: `rm -f "${commerceRoot}/update-artifacts/transformation-plan-"*".json" 2>/dev/null || true; : "do not delete the shared transformation-plan.json"` });

// Write the SHARED (cross-release) plan. Consumers: ccv2-update-reviewer (plan_approval gate),
// orchestrator (binaryFindings lookup), ccv2-update-apply-guardrail-transformations (cross-release
// delta), fix-build/updatesystem/runtime (resolvedVersions + summary.buildOrder),
// ccv2-update-generate-documentation (summary + solrUpgrade + tomcatUpgrade).
await write({
  file_path: `${commerceRoot}/update-artifacts/transformation-plan.json`,
  content: JSON.stringify(plan, null, 2)
});

// Write a PER-RELEASE plan file for each in-range release. Consumer: the phase-3a
// ccv2-update-transform-dynamic subagent (one per release). This shrinks the per-subagent
// context (orchestrator passes a PATH, not inlined JSON). The slice carries ONLY this
// release's change arrays (filtered to release === relTag || 'all'); cross-release fields
// (resolvedVersions, summary, solrUpgrade, docsPerRelease, binaryFindings, …) live ONLY
// in the shared file — transform-dynamic reads them from there. This avoids duplicating
// large identical blocks across N per-release files.
const releasesForPerFile = Array.isArray(plan.summary?.releasesInRange) ? plan.summary.releasesInRange : [];
const keepByRelease = (arr, relTag) =>
  (Array.isArray(arr) ? arr : []).filter(it => it && (it.release === relTag || it.release === 'all'));

for (const relTag of releasesForPerFile) {
  const slice = {
    release: relTag,
    dependencyChanges: keepByRelease(plan.dependencyChanges, relTag),
    deprecatedExtensions: keepByRelease(plan.deprecatedExtensions, relTag),
    customCodeIssues: keepByRelease(plan.customCodeIssues, relTag),
  };
  await write({
    file_path: `${commerceRoot}/update-artifacts/transformation-plan-${relTag}.json`,
    content: JSON.stringify(slice, null, 2)
  });
}

// Return shape and the MANDATORY self-review step that must follow are
// specified in the next section: "## Mandatory Final Step: Self-Review via
// ccv2-update-reviewer". Do NOT return before completing that step.
```

