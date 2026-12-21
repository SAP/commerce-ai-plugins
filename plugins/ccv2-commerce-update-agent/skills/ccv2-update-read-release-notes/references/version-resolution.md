# Read Release Notes — Version Resolution

## Resolved Versions Assembly

```javascript
// Resolve each artifact via walk-back. Record provenance for the metadata file.
const resolvedProvenance = {};
const resolveOne = (key) => {
  const r = resolveArtifactVersion(artifactSpecs[key], intermediateVersions, loadedDocs, versionIndex);
  if (r) { resolvedProvenance[key] = { minor: r.sourceMinor, channel: r.sourceChannel }; return r.version; }
  return null;
};

const resolvedVersions = {
  // Core libraries — resolved via walk-back (prose > TPC)
  springFramework:      resolveOne('springFramework'),
  springSecurity:       resolveOne('springSecurity'),
  tomcat:               resolveOne('tomcat'),
  jakartaAnnotationApi: resolveOne('jakartaAnnotationApi'),

  // Jakarta APIs that SAP does not document explicitly for Commerce Platform.
  // Emit null — downstream skills either infer from Tomcat major or leave the
  // customer's BOM-inherited value untouched. Do NOT invent values.
  jakartaServletApi:    null,
  jakartaPersistenceApi:null,
  jakartaValidationApi: null,

  // Solr — constructed by IIFE (see "Solr Source/Target Construction" section)
  solr: await (async () => { /* ... see Solr IIFE section ... */ })(),

  // Additional libraries mentioned in the target-minor's upgrade guide prose
  tika:                 resolveOne('tika'),
  chartJs:              resolveOne('chartJs'),
};

// Resolve the Solr IIFE promise before any downstream code reads the compound structure.
resolvedVersions.solr = await resolvedVersions.solr;

// Record Solr provenance separately.
if (resolvedVersions.solr) {
  if (resolvedVersions.solr.target && resolvedVersions.solr.target.provenance) {
    resolvedProvenance['solr.target'] = resolvedVersions.solr.target.provenance;
  }
  if (resolvedVersions.solr.source && resolvedVersions.solr.source.provenance) {
    resolvedProvenance['solr.source'] = resolvedVersions.solr.source.provenance;
  }
}
```

After the Solr IIFE, run the Tomcat B1 resolution:

```javascript
const _tomcatTargetVersion = sanitizeVersion(resolvedVersions.tomcat);
const _tomcatSource = await resolveTomcatSource();
const _tomcatSourceVersion = _tomcatSource.version === 'UNKNOWN' ? 'UNKNOWN' : sanitizeVersion(_tomcatSource.version);
let _releaseNotesHint = null;
const _rn = await readPlatformTomcatReleaseNotes();
if (_rn) _releaseNotesHint = { version: sanitizeVersion(_rn.version), file: _rn.file };

// Detect target-side conflict between prose and RELEASE-NOTES
let _tomcatStatus;
let _tomcatConflict = null;
if (_releaseNotesHint && _releaseNotesHint.version && _tomcatTargetVersion != null
    && _releaseNotesHint.version !== _tomcatTargetVersion) {
  _tomcatConflict = { side: 'target', prose: _tomcatTargetVersion, releaseNotes: _releaseNotesHint.version };
  warnings.push(`resolvedVersions.tomcatResolution: target prose ${_tomcatTargetVersion} conflicts with platform RELEASE-NOTES ${_releaseNotesHint.version}; status UNRESOLVED (prose preserved as authoritative)`);
}
// Status derivation (first match wins):
if (_tomcatConflict != null) {                               _tomcatStatus = 'UNRESOLVED';
} else if (_tomcatTargetVersion == null) {                   _tomcatStatus = 'UNKNOWN';
} else if (_tomcatSourceVersion === 'UNKNOWN' || _tomcatSourceVersion == null) { _tomcatStatus = 'UNKNOWN';
} else if (_tomcatSourceVersion === _tomcatTargetVersion) {  _tomcatStatus = 'NO_CHANGE';
} else {                                                     _tomcatStatus = 'RESOLVED';
}
resolvedVersions.tomcatResolution = {
  source: _tomcatSourceVersion, target: _tomcatTargetVersion, status: _tomcatStatus, channel: 'prose',
  provenance: { source: _tomcatSource.provenance, target: resolvedProvenance['tomcat'] || null },
  releaseNotesHint: _releaseNotesHint, conflict: _tomcatConflict,
};
if (_tomcatSource.provenance) resolvedProvenance['tomcat.source'] = _tomcatSource.provenance;
if (resolvedProvenance['tomcat']) {
  resolvedProvenance['tomcat.target'] = {
    ...resolvedProvenance['tomcat'], channel: 'prose',
    ...(_releaseNotesHint ? { releaseNotesHint: { file: _releaseNotesHint.file } } : {}),
  };
}
```

## Solr Sanitization

After all version resolution, sanitize the solr compound structure:

```javascript
if (resolvedVersions.solr) {
  for (const half of ['source', 'target']) {
    const bucket = resolvedVersions.solr[half];
    if (!bucket) continue;
    for (const role of ['latest', 'default', 'deprecated']) {
      const cleaned = sanitizeVersion(bucket[role]);
      if (bucket[role] != null && cleaned == null) {
        warnings.push(`resolvedVersions.solr.${half}.${role}: raw value ${JSON.stringify(bucket[role])} failed sanitization; emitting null`);
      }
      bucket[role] = cleaned;
    }
  }
  // Refresh transitional legacy aliases to the sanitized target values.
  resolvedVersions.solr.latest     = resolvedVersions.solr.target ? resolvedVersions.solr.target.latest     : null;
  resolvedVersions.solr.default    = resolvedVersions.solr.target ? resolvedVersions.solr.target.default    : null;
  resolvedVersions.solr.deprecated = resolvedVersions.solr.target ? resolvedVersions.solr.target.deprecated : null;
}
```

Also run `sanitizeVersion` for `solrTransitionDocs` discovery:

```javascript
// Pass sourceIntermediateVersionsForTransitionDocs so the extractor also iterates source-side releases.
const sourceIntermediateVersionsForTransitionDocs = [
  ...sourceOnlyMinors.map(s => s.key),
  ...intermediateVersions,
];
const solrTransitionDocs = extractSolrTransitionDocs(
  loadedDocs,
  sourceIntermediateVersionsForTransitionDocs,
  versionIndex,
  docsPerRelease,
  releasesInRange
);
```

## Overview

All version resolution is **prose-only** in the Markdown source. There is no per-minor TPC matrix — the `third-party-compatibility.md` is a single base-2211 snapshot. For each artifact, walk **backwards** through the intermediate minors from `targetMinor` down to `0`. First hit wins.

**CRITICAL**: Different artifacts commonly resolve at **different minors**. Resolve each artifact independently. Never round UP to a newer minor's guide. If nothing in `[0..target]` mentions an artifact, emit `null` (never a guessed version).

## Per-Artifact Walk-Back Resolver

```javascript
function resolveArtifactVersion(artifactSpec, intermediateVersions, loadedDocs, versionIndex) {
  // intermediateVersions is ordered oldest → newest; walk it backwards.
  for (let i = intermediateVersions.length - 1; i >= 0; i--) {
    const v = intermediateVersions[i];
    const minorKey = v.replace(/^2211-/, '');
    const entry = versionIndex[minorKey];
    if (!entry) continue;

    // Channel 1 — prose in the upgrade guide for this minor
    if (entry.upgrade_guide_href) {
      const guideDoc = loadedDocs.get(entry.upgrade_guide_href);
      if (guideDoc) {
        const proseMatch = artifactSpec.prosePatterns
          .map(rx => (guideDoc.content || '').match(rx))
          .find(m => m);
        if (proseMatch) {
          return { version: proseMatch[1], sourceMinor: minorKey, sourceChannel: 'prose' };
        }
      }
    }

    // Channel 2 — TPC matrix (inert: tpc_href is always null in Markdown source)
    if (entry.tpc_href && artifactSpec.tpcExtract) {
      const tpcDoc = loadedDocs.get(entry.tpc_href);
      if (tpcDoc) {
        const v2 = artifactSpec.tpcExtract(tpcDoc.content || '');
        if (v2) return { version: v2, sourceMinor: minorKey, sourceChannel: 'tpc' };
      }
    }
  }
  return null;
}
```

## Artifact Prose Patterns

```javascript
const artifactSpecs = {
  springFramework: {
    prosePatterns: [
      /Spring Framework has been upgraded (?:from [\d.]+ )?to ([\d.]+)/i,
      /Spring Framework (?:has been |was )?(?:updated|upgraded) to (?:version )?([\d.]+)/i,
    ],
    tpcExtract: null,
  },
  springSecurity: {
    prosePatterns: [
      /Spring Security has been upgraded (?:from [\d.]+ )?to ([\d.]+)/i,
      /Spring Security (?:has been |was )?(?:updated|upgraded) to (?:version )?([\d.]+)/i,
    ],
    tpcExtract: null,
  },
  tomcat: {
    prosePatterns: [
      /Apache Tomcat has been (?:upgraded|updated) to (?:version )?([\d.]+)/i,
      /Tomcat (?:has been |was )?(?:updated|upgraded) (?:from [\d.]+ )?to (?:version )?([\d.]+)/i,
    ],
    tpcExtract: null,
  },
  jakartaAnnotationApi: {
    prosePatterns: [
      /jakarta\.annotation[:\s-]*api[:\s]*([\d.]+)/i,
    ],
    tpcExtract: null,
  },
  tika: {
    prosePatterns: [
      /\bTika\b.*?(?:has been |was )?(?:updated|upgraded) (?:from [\d.]+ )?to (?:version )?([\d.]+)/i,
    ],
    tpcExtract: null,
  },
  chartJs: {
    prosePatterns: [
      /Chart\.?js.*?(?:has been |was )?(?:updated|upgraded) (?:from [\d.]+ )?to (?:version )?([\d.]+)/i,
    ],
    tpcExtract: null,
  },
};
```

## Solr Version Resolution

Solr is resolved from PROSE in the Markdown source (no per-minor TPC Solr matrix). Two directions:
- **Target**: walk BACK from the target minor (first hit wins)
- **Source**: walk FORWARD from the source minor (first hit wins)

```javascript
function extractSolrVersions(loadedDocs, intermediateVersions, versionIndex, direction = 'back', docsPerRelease = {}) {
  const start = direction === 'back' ? intermediateVersions.length - 1 : 0;
  const end   = direction === 'back' ? -1 : intermediateVersions.length;
  const step  = direction === 'back' ? -1 : 1;
  const UPGRADING_RE   = /\b(?:Upgrading|Advancing|Migrating)\s+(?:to\s+)?Solr\s+(\d+(?:\.\d+)+)/i;
  const UPDATED_RE     = /\bSolr\s+(?:has\s+been\s+)?(?:updated|upgraded)\s+to\s+(?:version\s+)?(\d+(?:\.\d+)+)/i;
  const UNSUPPORTED_RE = /\bSolr\s+(\d+(?:\.\d+)+)\s+is\s+no\s+longer\s+supported\b/i;
  const LATEST_RE      = /\blatest\b[^.\n]*?\bSolr\s+(\d+(?:\.\d+)+)|\bSolr\s+(\d+(?:\.\d+)+)[^.\n]*?\blatest\b/i;
  for (let i = start; i !== end; i += step) {
    const v = intermediateVersions[i];
    const minorKey = v.replace(/^2211-/, '');
    // GENERATION-SOURCE-LAYOUT: maps a minor to its on-disk source-doc key. The jdk17 source
    // guides physically live under `2211.N` and the jdk21 ones under `2211-jdk21.N` in the
    // bundled 2211 generation — this is the doc bundle's real layout, not a transformation rule.
    const relKey = /^jdk17\./.test(minorKey) ? `2211.${minorKey.replace(/^jdk17\./, '')}` : `2211-jdk21.${minorKey.replace(/^jdk21\./, '')}`; // GENERATION-SOURCE-LAYOUT (bundle doc-key layout, not a rule)
    const hrefs = new Set([...(docsPerRelease[relKey] || [])]);
    const gi = versionIndex[minorKey];
    if (gi && gi.upgrade_guide_href) hrefs.add(gi.upgrade_guide_href);
    const out = { latest: null, default: null, deprecated: null, provenance: null };
    let hitHref = null;
    for (const href of hrefs) {
      const doc = loadedDocs.get(href);
      if (!doc || !doc.content) continue;
      const text = doc.content;
      const up = text.match(UPGRADING_RE) || text.match(UPDATED_RE);
      const un = text.match(UNSUPPORTED_RE);
      const la = text.match(LATEST_RE);
      if (up && !out.default)     { out.default    = up[1]; hitHref = hitHref || href; }
      if (un && !out.deprecated)  { out.deprecated = un[1]; hitHref = hitHref || href; }
      if (la && !out.latest)      { out.latest     = la[1] || la[2]; hitHref = hitHref || href; }
    }
    if (out.latest || out.default || out.deprecated) {
      out.provenance = { minor: minorKey, channel: 'prose', docHref: hitHref };
      return out;
    }
  }
  return { latest: null, default: null, deprecated: null, provenance: null };
}
```

## Solr Source/Target Construction

The Solr IIFE constructs the source and target walk ranges and calls `extractSolrVersions` for each:

```javascript
solr: await (async () => {
  let sourceIntermediateVersions = intermediateVersions;
  if (updateType === 'MINOR' && targetFam === 'JDK21') {
    const sourceMinor = extractMinor(sourceVersion);
    const sourceTag = `${String(targetVersion).replace(/\.\d+$/, '')}.${sourceMinor}`;
    if (!intermediateVersions.includes(sourceTag)) {
      sourceIntermediateVersions = [sourceTag, ...intermediateVersions];
    }
    // M1 — on-demand load of the source minor's upgrade GUIDE.
    // phase-ccv2-update-read-release-notes-3.2 only loads docs for releasesInRange = [sourceMinor+1..targetMinor],
    // so the source minor's guide is normally absent from loadedDocs.
    const sourceKey = sourceTag.replace(/^2211-/, '');  // "jdk21.N"
    const sourceEntry = versionIndex[sourceKey];
    if (sourceEntry?.upgrade_guide_href && !loadedDocs.has(sourceEntry.upgrade_guide_href)) {
      try {
        const txt = await read({ file_path: `${releaseNotesPath}/${sourceEntry.upgrade_guide_href}` });
        loadedDocs.set(sourceEntry.upgrade_guide_href, { href: sourceEntry.upgrade_guide_href, category: 'version_upgrade_guide', minor: sourceKey, content: txt, chunked: false });
      } catch { /* guide not on disk — forward walk will skip this minor and continue. */ }
    }
  } else if (updateType === 'MAJOR' && sourceFam === 'JDK17' && targetFam === 'JDK21') {
    // Build source-only search range: every JDK17 minor >= sourceMinor (keyed as "jdk17.N"),
    // followed by the existing JDK21 range. The global `intermediateVersions` stays unchanged.
    const srcMinor = extractMinor(sourceVersion);
    const jdk17Minors = Object.keys(versionIndex)
      .filter(k => /^jdk17\.\d+$/.test(k))
      .map(k => parseInt(k.replace(/^jdk17\./, ''), 10))
      .filter(n => Number.isFinite(n) && n >= srcMinor)
      .sort((a, b) => a - b);
    const jdk17Range = jdk17Minors.map(n => `jdk17.${n}`);
    sourceIntermediateVersions = [...jdk17Range, ...intermediateVersions];
    // Load the JDK17 source GUIDES into loadedDocs so extractSolrVersions can read their Solr prose.
    for (const key of jdk17Range) {
      const entry = versionIndex[key];
      if (!entry || !entry.upgrade_guide_href) continue;
      if (loadedDocs.has(entry.upgrade_guide_href)) continue;
      try {
        // Use releaseNotesPath — do NOT use bare CLAUDE_PLUGIN_ROOT (ReferenceError).
        const txt = await read({ file_path: `${releaseNotesPath}/${entry.upgrade_guide_href}` });
        loadedDocs.set(entry.upgrade_guide_href, { href: entry.upgrade_guide_href, category: 'version_upgrade_guide', minor: key, content: txt, chunked: false });
      } catch { /* missing-doc tolerated — forward walk simply skips */ }
    }
  }
  const target = extractSolrVersions(loadedDocs, intermediateVersions,       versionIndex, 'back',    docsPerRelease);
  const source = extractSolrVersions(loadedDocs, sourceIntermediateVersions, versionIndex, 'forward', docsPerRelease);
  if (!source.provenance) warnings.push('resolvedVersions.solr.source: no source Commerce TPC reachable in bundled docs — source TPC will be null');
  return {
    // transitional aliases (do not consume for new logic)
    latest:     target.latest,
    default:    target.default,
    deprecated: target.deprecated,
    source,
    target
  };
})(),
```

**Key invariant**: The global `intermediateVersions` is NEVER modified — only `sourceIntermediateVersions` gets the prepended source minor or JDK17 range. This preserves ccv2-update-transform-dynamic release iteration and target backward walk behavior.

## Tomcat Source/Target Resolution (B1)

`resolvedVersions.tomcat` (bare TARGET string) stays unchanged. This block adds a sibling compound `resolvedVersions.tomcatResolution` with source + target + status + evidence.

**Source Tomcat CANNOT be read from the on-disk platform** — the platform was already swapped to the target. The only authoritative source channel is prose walk-back over the SOURCE Commerce family's per-minor upgrade guides, starting from the customer's actual source release.

**Walk-back details**: At each minor, scan that minor's own upgrade guide **PLUS** the tree-derived descendant docs (jdk17DescendantHrefsByMinor[minor]). This is how 2211.21's Tomcat 9.0.86 is resolved — the owning guide has a typo ("has be upgraded") that no prose pattern matches, but its tree descendant `upgrading-to-tomcat-9.md` states "Tomcat has been upgraded to 9.0.86" and binds to .21.

**Status derivation**:
- `RESOLVED` — both source and target known, different, no conflict
- `NO_CHANGE` — both source and target known, identical
- `UNKNOWN` — source OR target cannot be reliably resolved
- `UNRESOLVED` — conflicting authoritative/corroborating evidence

The on-disk `bin/platform/tomcat/RELEASE-NOTES` is a **corroboration hint only** (informational, for TARGET post-swap; never overrides prose).

## Version Sanitization

All library values must be bare, machine-parseable version strings (`"6.2.19"`, `"10.1.44"`). Downstream skills inject these directly into `<version>` tags in pom.xml/build.gradle.

```javascript
function sanitizeVersion(v) {
  if (v == null) return null;
  const trimmed = String(v).trim().replace(/^v/i, '');
  const first = trimmed.split(/[\s(\[]/)[0];
  return /^\d+(\.\d+){1,3}([._-][A-Za-z0-9]+)?$/.test(first) ? first : null;
}

// Apply to all library keys; failures → null + warning
const strictKeys = [
  'jakartaServletApi', 'jakartaAnnotationApi', 'jakartaPersistenceApi', 'jakartaValidationApi',
  'springFramework', 'springSecurity', 'tomcat', 'tika', 'chartJs',
];
for (const key of strictKeys) {
  const cleaned = sanitizeVersion(resolvedVersions[key]);
  if (resolvedVersions[key] != null && cleaned == null) {
    warnings.push(`resolvedVersions.${key}: raw value ${JSON.stringify(resolvedVersions[key])} failed sanitization; emitting null`);
  }
  resolvedVersions[key] = cleaned;
}
```

Solr compound structure is sanitized per-role under `solr.source.*` and `solr.target.*`; transitional legacy aliases are refreshed after sanitization.

## Solr Transition Document Extractor

```javascript
function extractSolrTransitionDocs(loadedDocs, intermediateVersions, versionIndex, docsPerRelease, releasesInRange) {
  const results = [];
  const TITLE_RE  = /^#\s+([^\n]+)/m;
  const SOLR_UPGRADING_RE   = /\bUpgrading\s+(?:to\s+)?Solr\s+(\d+(?:\.\d+)+)/i;
  const SOLR_UPDATED_RE     = /\bSolr\s+(?:has\s+been\s+)?(?:updated|upgraded)\s+to\s+(\d+(?:\.\d+)+)/i;
  const SOLR_UNSUPPORTED_RE = /\bSolr\s+(\d+(?:\.\d+)+)\s+is\s+no\s+longer\s+supported\b/i;
  const MANDATORY_RE        = /\b(?:you\s+must\s+upgrade|required\s+to\s+(?:upgrade|migrate)|mandatory\s+(?:upgrade|migration))\b/i;
  const REINDEX_RE          = /\bre[- ]?index(?:ing)?\b/i;
  // ... (see full implementation in SKILL.md lines 962-1050 of original)
  // Match on TITLE first; body-only matches are not treated as transition docs.
  // Dedup by docHref; JDK17 commerceRelease keys re-stamped to first JDK21 release.
}
```

Full extractor implementation:

```javascript
function extractSolrTransitionDocs(loadedDocs, intermediateVersions, versionIndex, docsPerRelease, releasesInRange) {
  const results = [];
  const TITLE_RE  = /^#\s+([^\n]+)/m;
  const SOLR_UPGRADING_RE   = /\bUpgrading\s+(?:to\s+)?Solr\s+(\d+(?:\.\d+)+)/i;
  const SOLR_UPDATED_RE     = /\bSolr\s+(?:has\s+been\s+)?(?:updated|upgraded)\s+to\s+(\d+(?:\.\d+)+)/i;
  const SOLR_UNSUPPORTED_RE = /\bSolr\s+(\d+(?:\.\d+)+)\s+is\s+no\s+longer\s+supported\b/i;
  const MANDATORY_RE        = /\b(?:you\s+must\s+upgrade|required\s+to\s+(?:upgrade|migrate)|mandatory\s+(?:upgrade|migration))\b/i;
  const REINDEX_RE          = /\bre[- ]?index(?:ing)?\b/i;
  // Pre-compute the JDK21 fallback relTag used when an iteration key is a JDK17 container key.
  const firstJdk21Minor = (releasesInRange && releasesInRange.length > 0) ? releasesInRange[0] : null;
  const JDK21_RELTAG_RE = /^2211-jdk21\.\d+$/;
  let orderIdx = 0;
  for (const relTag of (intermediateVersions || [])) {
    const minor = relTag.replace(/^2211-/, '');
    const hrefs = (docsPerRelease && docsPerRelease[relTag]) || [];
    for (const href of hrefs) {
      const doc = loadedDocs.get(href);
      if (!doc) continue;
      const xml = doc.content || '';
      const titleMatch = xml.match(TITLE_RE);
      const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
      // Match on title first; if title doesn't declare Solr, don't treat body matches as transition docs.
      const titleHit = title.match(SOLR_UPGRADING_RE) || title.match(SOLR_UPDATED_RE) || title.match(SOLR_UNSUPPORTED_RE);
      if (!titleHit) continue;
      const targetSolrVersion = titleHit[1];
      const unsupportedMatch = xml.match(SOLR_UNSUPPORTED_RE);
      const explicitlyRequired = MANDATORY_RE.test(xml);
      const sectionMatch = xml.match(/^#{2,6}\s+([^\n]+)/m);
      const docSection = sectionMatch ? sectionMatch[1].replace(/<[^>]+>/g, '').trim() : title;
      let reindexRequired = null;
      let reindexWording = null;
      const postreqMatch = xml.match(/<postreq[^>]*>([\s\S]*?)<\/postreq>/i);
      if (postreqMatch && REINDEX_RE.test(postreqMatch[1])) {
        reindexRequired = /\bnot\s+necessary\b|\bno(?:t)?\s+required\b/i.test(postreqMatch[1]) ? false : true;
        reindexWording  = postreqMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      } else if (REINDEX_RE.test(xml)) {
        const idx = xml.search(REINDEX_RE);
        const snippet = xml.slice(Math.max(0, idx - 80), Math.min(xml.length, idx + 160))
          .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        reindexRequired = /\bnot\s+necessary\b|\bno(?:t)?\s+required\b/i.test(snippet) ? false : true;
        reindexWording  = snippet;
      }
      // Normalize commerceRelease: re-stamp JDK17 container keys to first JDK21 release.
      const sourceContainerRelease = relTag;
      const isJdk21Key = JDK21_RELTAG_RE.test(relTag);
      const normalizedOwner = isJdk21Key
        ? relTag
        // GENERATION-SOURCE-LAYOUT: re-stamp a JDK17-source container's evidence onto the
        // first in-range jdk21 minor. The jdk21 family prefix here is the bundled 2211
        // generation's source-doc layout, not a transformation rule.
        : (firstJdk21Minor != null ? `2211-jdk21.${firstJdk21Minor}` : relTag); // GENERATION-SOURCE-LAYOUT (bundle doc-key layout, not a rule)
      results.push({
        targetSolrVersion,
        commerceRelease: normalizedOwner,
        sourceContainerRelease,
        docHref: href,
        docTitle: title,
        docSection,
        mandatoryEvidence: {
          noLongerSupported: !!unsupportedMatch,
          unsupportedVersion: unsupportedMatch ? unsupportedMatch[1] : null,
          explicitlyRequired
        },
        reindex: { required: reindexRequired, wording: reindexWording },
        order: orderIdx++,
        channel: 'upgrade-task'
      });
    }
  }
  // Deduplicate by (docHref) — the same transition doc may be reachable from multiple release containers.
  const seen = new Map();
  for (const r of results) {
    const prev = seen.get(r.docHref);
    if (!prev || prev.order > r.order) seen.set(r.docHref, r);
  }
  return [...seen.values()].sort((a, b) => a.order - b.order);
}
```

## Tomcat B1 — Source/Target Resolution

```javascript
resolvedVersions.tomcatResolution = {
  source: _tomcatSourceVersion,                 // bare string or 'UNKNOWN'
  target: _tomcatTargetVersion,                 // bare string or null
  status: _tomcatStatus,                        // RESOLVED | UNKNOWN | NO_CHANGE | UNRESOLVED
  channel: 'prose',
  provenance: {
    source: _tomcatSource.provenance,           // { release, docHref, docSection, channel } | null
    target: resolvedProvenance['tomcat'] || null, // { minor, channel } from resolveOne('tomcat')
  },
  releaseNotesHint: _releaseNotesHint,          // { version, file } | null — informational TARGET corroboration only
  conflict: _tomcatConflict,                    // populated only when status === 'UNRESOLVED'
};
```

Status derivation rules (first match wins):
1. `UNRESOLVED` — prose target vs. on-disk RELEASE-NOTES disagree (both non-null, values differ)
2. `UNKNOWN` — target is null (unresolvable)
3. `UNKNOWN` — source is 'UNKNOWN' or null (target known but source unresolvable)
4. `NO_CHANGE` — both source and target known and identical
5. `RESOLVED` — both source and target known, different, no conflict

Full `resolveTomcatSource()` implementation:

```javascript
async function resolveTomcatSource() {
  const srcMinor = extractMinor(sourceVersion);
  let sourceRangeAsc = [];      // oldest → newest, keyed like versionIndex (jdk17.N / jdk21.N)
  let isMajorSource = false;
  if (updateType === 'MAJOR' && sourceFam === 'JDK17' && targetFam === 'JDK21') {
    // Walk back from the customer's actual source minor — exclude minors ABOVE the source.
    isMajorSource = true;
    const jdk17Minors = Object.keys(versionIndex)
      .filter(k => /^jdk17\.\d+$/.test(k))
      .map(k => parseInt(k.replace(/^jdk17\./, ''), 10))
      .filter(n => Number.isFinite(n) && n <= srcMinor)
      .sort((a, b) => a - b);
    sourceRangeAsc = jdk17Minors.map(n => `jdk17.${n}`);
  } else if (sourceFam === 'JDK21') {
    // MINOR upgrade: prepend the source minor and walk back over JDK21 guides.
    const allJdk21 = Object.keys(versionIndex)
      .filter(k => /^jdk21\.\d+$/.test(k))
      .map(k => parseInt(k.replace(/^jdk21\./, ''), 10))
      .filter(n => Number.isFinite(n) && n <= srcMinor)
      .sort((a, b) => a - b);
    sourceRangeAsc = allJdk21.map(n => `jdk21.${n}`);
  } else {
    return { version: 'UNKNOWN', provenance: null };
  }

  // Per-minor candidate docs: the minor's own upgrade guide PLUS (for JDK17 source)
  // the tree-derived descendant hrefs owned by that release node. Dedup.
  const candidateHrefs = (key, minorInt) => {
    const hrefs = [];
    const entry = versionIndex[key];
    if (entry && entry.upgrade_guide_href) hrefs.push(entry.upgrade_guide_href);
    if (isMajorSource) {
      for (const h of (jdk17DescendantHrefsByMinor[minorInt] || [])) {
        if (!hrefs.includes(h)) hrefs.push(h);
      }
    }
    return hrefs;
  };

  // On-demand load any candidate doc not yet in loadedDocs.
  for (let i = 0; i < sourceRangeAsc.length; i++) {
    const key = sourceRangeAsc[i];
    const minorInt = parseInt(key.replace(/^jdk(?:17|21)\./, ''), 10);
    for (const href of candidateHrefs(key, minorInt)) {
      if (loadedDocs.has(href)) continue;
      try {
        const txt = await read({ file_path: `${releaseNotesPath}/${href}` });
        loadedDocs.set(href, { href, category: 'version_upgrade_guide', minor: key, content: txt, chunked: false });
      } catch { /* missing-doc tolerated — walk simply skips this href */ }
    }
  }

  // Walk-back (newest source minor → oldest). First prose hit across candidate docs wins.
  for (let i = sourceRangeAsc.length - 1; i >= 0; i--) {
    const key = sourceRangeAsc[i];
    const minorInt = parseInt(key.replace(/^jdk(?:17|21)\./, ''), 10);
    for (const href of candidateHrefs(key, minorInt)) {
      const doc = loadedDocs.get(href);
      if (!doc) continue;
      const proseMatch = artifactSpecs.tomcat.prosePatterns
        .map(rx => (doc.content || '').match(rx))
        .find(m => m);
      if (proseMatch) {
        return {
          version: proseMatch[1],
          provenance: { release: key, docHref: href, docSection: 'Changes to Third-Party Libraries', channel: 'prose' },
        };
      }
    }
  }
  return { version: 'UNKNOWN', provenance: null };
}
```

**Why tree-descended docs matter for source Tomcat**: The 2211.21 guide has a typo ("has be upgraded") that no prose pattern matches, but its tree descendant `upgrading-to-tomcat-9.md` states "Tomcat has been upgraded to 9.0.86" and binds to .21. Without scanning descendants, source Tomcat would be UNKNOWN for customers on 2211.21.

## Platform RELEASE-NOTES Hint (Target Corroboration Only)

```javascript
async function readPlatformTomcatReleaseNotes() {
  // Layout-agnostic discovery; read-only. Returns { version, file } or null.
  try {
    const file = (await bash({
      command: `find "${codebasePath}" -maxdepth 8 -path "*/bin/platform/tomcat/RELEASE-NOTES" -not -path "*/update-backups/*" 2>/dev/null | head -1`,
    })).stdout.trim();
    if (!file) return null;
    const txt = await read({ file_path: file });
    const m = String(txt).match(/Apache Tomcat Version\s+([\d.]+)/i);
    return m ? { version: m[1], file } : null;
  } catch { return null; }
}
```

This is read AFTER the platform is already swapped to the target, so it corroborates the TARGET version only — it is informational, stored as `releaseNotesHint`, and never overrides the authoritative prose value.
