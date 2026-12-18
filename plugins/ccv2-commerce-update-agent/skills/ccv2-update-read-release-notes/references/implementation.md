# Read Release Notes — Implementation

## phase-ccv2-update-read-release-notes-1: Version Detection

Read `manifest.json` from the customer project root to auto-detect the source version.

```javascript
// Use manifestPath from orchestrator pre-flight when available; fall back to two-candidate search.
let resolvedManifestPath = input.manifestPath || null;
if (!resolvedManifestPath) {
  for (const cand of [`${codebasePath}/manifest.json`, `${codebasePath}/core-customize/manifest.json`]) {
    const exists = (await bash({ command: `[ -f "${cand}" ] && echo yes || echo no` })).stdout.trim();
    if (exists === 'yes') { resolvedManifestPath = cand; break; }
  }
}
if (!resolvedManifestPath) {
  return { error: "Cannot find manifest.json. Provide manifestPath parameter or ensure manifest.json exists at <codebasePath>/manifest.json or <codebasePath>/core-customize/manifest.json." };
}
const manifest = await read({ file_path: resolvedManifestPath });
const manifestJson = JSON.parse(manifest);
const sourceVersion = input.sourceVersion || manifestJson.commerceSuiteVersion;

if (!sourceVersion) {
  return { error: "Cannot detect source version. Provide sourceVersion parameter or ensure manifest.json contains commerceSuiteVersion." };
}
```

> Note: `manifest.json` here is the **customer project's** SAP Commerce manifest (declares `commerceSuiteVersion`). It is unrelated to the documentation index `index.md` loaded in phase-ccv2-update-read-release-notes-3.0.

**Version format examples:**
- JDK 17: `"2211.35"`, `"2211.48"`
- JDK 21: `"2211-jdk21.2"`, `"2211-jdk21.7"`

## phase-ccv2-update-read-release-notes-2: Update Classification

Determine the JDK family for source and target versions, then classify the update type.

```javascript
// build.number uses dot form ("2211.jdk21.15"); manifest/docs use hyphen form
// ("2211-jdk21.15"). Normalize to hyphen form before parsing so downstream splits
// don't produce NaN.
function normalizeVersion(v) {
  if (!v) return v;
  return v.replace(/\.jdk21\./, '-jdk21.');
}

function detectJDKFamily(version) {
  if (version.includes('-jdk21')) return 'JDK21';
  if (/^2211\.\d+$/.test(version)) return 'JDK17';
  return 'UNKNOWN';
}

function extractMinor(version) {
  if (version.includes('-jdk21')) return parseInt(version.split('-jdk21.')[1]);
  return parseInt(version.split('.')[1]);
}

// Normalize both versions up-front so all downstream logic sees hyphen form.
sourceVersion = normalizeVersion(sourceVersion);
targetVersion = normalizeVersion(targetVersion);

const sourceFam = detectJDKFamily(sourceVersion);
const targetFam = detectJDKFamily(targetVersion);

if (sourceFam === 'JDK17' && targetFam === 'JDK21') {
  updateType = 'MAJOR';
} else if (sourceFam === targetFam) {
  const sourceMinor = extractMinor(sourceVersion);
  const targetMinor = extractMinor(targetVersion);
  if (targetMinor > sourceMinor) {
    updateType = 'MINOR';
  } else {
    return { error: "Target version must be higher than source version" };
  }
} else {
  return { error: `Unsupported update path: ${sourceFam} → ${targetFam}` };
}

// --- Range construction: ONE computation, derived from the resolved versions ---
// The in-range minors are a pure function of the source/target families and minors —
// NOT an updateType mode switch. `updateType` above is an OBSERVATION label only.
//   - Range START: a within-JDK upgrade (source already on the target family) starts at
//     sourceMinor+1 (the baseline is the customer's current minor). A cross-JDK upgrade
//     (source on the older family) has no target-family minor baseline, so it starts at 1.
//   - Range END: the target minor.
//   - Base PREFIX: derived from the target version, so no SAP generation is hardcoded
//     (2211-jdk21, 2311-jdk21, 2411-jdk25, …).
const targetMinor = extractMinor(targetVersion);
const rangeStart  = (sourceFam === targetFam) ? extractMinor(sourceVersion) + 1 : 1;
// releaseBase is the target version with its trailing ".<minor>" stripped (e.g.
// "2211-jdk21.15" → "2211-jdk21"). Fail closed on an unexpected shape.
const _bm = String(targetVersion).match(/^(.+)\.\d+$/);
if (!_bm) return { error: `Cannot derive release base from target version "${targetVersion}" — expected "<base>.<minor>"` };
const releaseBase = _bm[1];
intermediateVersions = [];
for (let i = rangeStart; i <= targetMinor; i++) {
  intermediateVersions.push(`${releaseBase}.${i}`);
}
```

## phase-ccv2-update-read-release-notes-3.0: Load index.md and Build the Release Map

Read `index.md` and parse it as an **indentation-nested Markdown bullet list** to build `releases[]` — one entry per jdk21 minor. **Anchor on each release node (a bullet whose link text matches `Update Release 2211-jdk21.N`) and take the docs nested beneath it (deeper indentation) until the next bullet at the same-or-shallower indent.** `index.md`'s labels are **clean** (no concatenation corruption), so the minor is a direct `2211-jdk21.(\d+)` match — no seam-split hack. Per-release content is the release node's own doc + its `upgrading-to-N.md` guide + the one-level sub-docs those link. **Shared single-snapshot files** (`library-changes.md`, `third-party-compatibility.md`, `spring-framework-changes.md`, `fixed-issues.md`, …) are NOT per-release — they carry one base-2211 snapshot each (their internal "release" columns are absent/repurposed/constant), so they load once into a cross-cutting bucket and are never attributed to a single minor.

```javascript
if (!process.env.CLAUDE_PLUGIN_ROOT) {
  return { error: "CLAUDE_PLUGIN_ROOT not set — cannot locate update_releases/index.md." };
}
const releaseNotesPath = `${process.env.CLAUDE_PLUGIN_ROOT}/update_releases`;

let indexMd;
try {
  indexMd = await read(`${releaseNotesPath}/index.md`);
} catch (e) {
  return { error: `update_releases/index.md missing or unreadable: ${e.message}` };
}

// --- helpers -------------------------------------------------------------
// Clean labels — direct match, no seam-split hack (unlike the old metadata.xml export).
function jdk21Minor(label) {
  const m = (label || '').match(/2211[-.]jdk21\.(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}
function jdk17Minor(label) {
  // JDK17 release label: "Update Release 2211.N" (no jdk21). Guard against matching jdk21.
  if (/jdk21/i.test(label || '')) return null;
  const m = (label || '').match(/2211\.(\d+)/);
  return m ? parseInt(m[1], 10) : null;
}

// Shared single-snapshot docs — one file each on disk, NOT per-release sliceable.
const SHARED_SNAPSHOT_RE = /^(fixed-issues|library-changes|third-party-compatibility|spring-framework-changes|api-data-model-and-spring-framework-changes|deprecation-status-changes|security-related-notes|implementing-a-fixed-issue|installer-recipe-changes|type-comparer-report-of-[a-z-]+)\.md$/i;
const isSharedSnapshot = (href) => SHARED_SNAPSHOT_RE.test((href || '').replace(/^.*\//, '').split('#')[0]);

const RELEASE_RE = /^Update Release 2211[-.]jdk21\.(\d+)\b/i;         // JDK21 release node (gate on text, NOT depth)
const GUIDE_RE   = /^Upgrading to 2211[-.]jdk21\.(\d+)\b/i;           // the per-minor upgrade guide
const RELEASE17_RE = /^Update Release 2211\.(\d+)\b/i;               // JDK17 release node (no jdk21)

// --- parse index.md into a bullet tree by indentation --------------------
// Each list item: `^( *)-   (?:[linkText](href) | bareText)`. depth = leadingSpaces/4.
const LINE_RE = /^( *)-\s+(?:\[([^\]]+)\]\(([^)]+)\)|(.+))$/;
const roots = [];
const stack = [];   // entries: { depth, node }
for (const line of indexMd.split('\n')) {
  const lm = line.match(LINE_RE);
  if (!lm) continue;                       // non-bullet (prose, blank, wrapped title) → ignore
  const depth = Math.floor(lm[1].length / 4);
  const label = (lm[2] || lm[4] || '').replace(/\\([()[\]])/g, '$1').trim();
  const href  = lm[3] ? lm[3].split('#')[0].trim() : null;   // strip #anchor; keep ../ for now
  const node  = { depth, label, href, children: [] };
  while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
  (stack.length ? stack[stack.length - 1].node.children : roots).push(node);
  stack.push({ depth, node });
}

// --- derive releasesByMinor by anchoring on release nodes ----------------
const releasesByMinor = {};               // minor(int) → { minor, docs: { category → [href,...] } }
const sharedSnapshotDocs = new Set();      // basenames (cross-cutting; loaded once)

function basename(href) { return (href || '').replace(/^.*\//, ''); }

function addDoc(minor, category, href) {
  if (!href) return;
  const bn = basename(href);
  if (isSharedSnapshot(bn)) { sharedSnapshotDocs.add(bn); return; }  // snapshot → bucket, not per-release
  const rel = (releasesByMinor[minor] ||= { minor, docs: {} });
  const arr = (rel.docs[category] ||= []);
  if (!arr.includes(bn)) arr.push(bn);
}

function addChildren(node, minor, category) {
  for (const c of node.children) {
    if (isSharedSnapshot(c.href)) { if (c.href) sharedSnapshotDocs.add(basename(c.href)); continue; }
    addDoc(minor, category, c.href);
  }
}

(function walk(nodes) {
  for (const n of nodes) {
    if (RELEASE_RE.test(n.label)) {
      const minor = jdk21Minor(n.label);
      if (minor != null) {
        addDoc(minor, 'release_note', n.href);
        for (const cat of n.children) {
          if (GUIDE_RE.test(cat.label)) {
            addDoc(minor, 'version_upgrade_guide', cat.href);
            addChildren(cat, minor, 'guide_subdoc');
          } else if (!isSharedSnapshot(cat.href)) {
            addDoc(minor, 'other', cat.href);
            addChildren(cat, minor, 'other');
          } else if (cat.href) {
            sharedSnapshotDocs.add(basename(cat.href));
          }
        }
      }
    }
    if (n.children.length) walk(n.children);
  }
})(roots);

const releases = Object.values(releasesByMinor).sort((a, b) => a.minor - b.minor);
if (releases.length === 0) {
  return { error: "index.md contained no jdk21 release nodes (Update Release 2211-jdk21.N)." };
}

// --- JDK17 release walker (source-side TPC/Solr) -------------------------
const jdk17GuideByMinor = {};             // minor(int) → guide href (first seen wins)
const jdk17DescendantHrefsByMinor = {};   // minor(int) → [href, ...] (deduped)
(function walk17(nodes) {
  for (const n of nodes) {
    if (RELEASE17_RE.test(n.label)) {
      const minor = jdk17Minor(n.label);
      if (minor != null) {
        const seen = (jdk17DescendantHrefsByMinor[minor] ||= []);
        const seenSet = new Set(seen);
        (function descend(ns) {
          for (const c of ns) {
            if (c.href) {
              const bn = basename(c.href);
              if (/^Upgrading to 2211\.\d/i.test(c.label || '') && jdk17GuideByMinor[minor] == null) {
                jdk17GuideByMinor[minor] = bn;
              }
              if (!seenSet.has(bn)) { seenSet.add(bn); seen.push(bn); }
            }
            if (c.children.length) descend(c.children);
          }
        })(n.children);
      }
    }
    if (n.children.length) walk17(n.children);
  }
})(roots);
```

## phase-ccv2-update-read-release-notes-3.1: Select the Release Range

Intersect the `intermediateVersions` range (computed in phase-ccv2-update-read-release-notes-2) with the releases actually present in `index.md`. Minors in range but absent from the docs are surfaced (they'll appear at the confirmation gate).

```javascript
// Base prefix derived from the resolved target (e.g. "2211-jdk21.15" → "2211-jdk21"),
// so release-tag construction below carries no hardcoded SAP generation.
const releaseBase = String(targetVersion).replace(/\.\d+$/, '');
const wantMinors = intermediateVersions.map(v => parseInt(String(v).replace(/^.*\./, ''), 10));
const presentMinors = new Set(releases.map(r => r.minor));

const releasesInRange = [];        // minors we will actually read
const releasesMissingFromDocs = []; // minors in range with no upgrade guide in the bundle
for (const minor of wantMinors) {
  if (presentMinors.has(minor)) releasesInRange.push(minor);
  else releasesMissingFromDocs.push(minor);
}
for (const minor of releasesMissingFromDocs) {
  warnings.push(`Release ${releaseBase}.${minor} is in the upgrade range but has no release node in index.md — skipped.`);
}

// versionIndex["jdk21.N"] = { upgrade_guide_href, tpc_href, library_href, api_spring_href, docs }
// tpc_href/library_href/api_spring_href are null — no per-minor TPC in Markdown (shared snapshot only).
const versionIndex = {};
for (const r of releases) {
  const d = r.docs;
  const first = (cat) => (d[cat] && d[cat][0]) || null;
  versionIndex[`jdk21.${r.minor}`] = {
    upgrade_guide_href: first('version_upgrade_guide'),
    tpc_href: null,
    library_href: null,
    api_spring_href: null,
    docs: d,
  };
}

// Register JDK17 release GUIDES under distinct keys ("jdk17.N") for MAJOR source-side
// version/Solr forward walk.
for (const minorStr of Object.keys(jdk17GuideByMinor)) {
  const minor = parseInt(minorStr, 10);
  if (!Number.isFinite(minor)) continue;
  versionIndex[`jdk17.${minor}`] = {
    upgrade_guide_href: jdk17GuideByMinor[minor],
    tpc_href: null,
    library_href: null,
    api_spring_href: null,
    docs: { version_upgrade_guide: [jdk17GuideByMinor[minor]] },
  };
}
```

## phase-ccv2-update-read-release-notes-3.2: Read Selected Document Files (per release)

For each in-range release, read **every** doc `index.md` associates with it — the release note, the `upgrading-to-N.md` guide, and the one-level sub-docs the guide links. **Shared single-snapshot** docs are loaded **once** into a cross-cutting bucket. `loadedDocs` is keyed by `href` (a `.md` basename).

**Oversized docs are read in chunks.** The `read()` tool caps at ~25K tokens (~100K chars). `loadDoc` detects truncation and pages through the file with `offset`/`limit`, concatenating windows so the whole doc reaches synthesis.

```javascript
const loadedDocs = new Map();   // href → { href, category, minor, content, chunked }
const metadataReleasesUsed = []; // minors actually read
const docsPerRelease = {};      // "2211-jdk21.N" → [href, ...]

const LOADABLE_CATEGORIES = [
  'release_note',
  'version_upgrade_guide',
  'guide_subdoc',
  'other',
];

async function loadDoc(href, category, minor) {
  if (!href || loadedDocs.has(href)) return;
  const LINES_PER_CHUNK = 1500;
  const MAX_CHUNKS = 40; // ~60K lines hard ceiling
  try {
    let first = await read({ file_path: `${releaseNotesPath}/${href}` });
    const wasTruncated = /exceeds maximum allowed tokens|content truncated|File content .* exceeds/i.test(first);
    if (!wasTruncated) {
      loadedDocs.set(href, { href, category, minor, content: first, chunked: false });
      return;
    }
    let content = '';
    let offset = 1;
    let chunks = 0;
    while (chunks < MAX_CHUNKS) {
      let part;
      try {
        part = await read({ file_path: `${releaseNotesPath}/${href}`, offset, limit: LINES_PER_CHUNK });
      } catch (e) { break; }
      if (!part || !part.trim()) break;
      content += part;
      const linesRead = (part.match(/\n/g) || []).length;
      if (linesRead < LINES_PER_CHUNK) break;
      offset += LINES_PER_CHUNK;
      chunks++;
    }
    if (chunks >= MAX_CHUNKS) {
      warnings.push(`doc ${href} (jdk21.${minor}, ${category}) exceeded ${MAX_CHUNKS} chunks — read may be partial.`);
    }
    loadedDocs.set(href, { href, category, minor, content: content || first, chunked: true });
  } catch (e) {
    // Fall back to windowed reads if the tool refused a whole-file read.
    try {
      let content = '';
      let offset = 1, chunks = 0;
      while (chunks < MAX_CHUNKS) {
        let part;
        try { part = await read({ file_path: `${releaseNotesPath}/${href}`, offset, limit: LINES_PER_CHUNK }); }
        catch (e2) { break; }
        if (!part || !part.trim()) break;
        content += part;
        const linesRead = (part.match(/\n/g) || []).length;
        if (linesRead < LINES_PER_CHUNK) break;
        offset += LINES_PER_CHUNK; chunks++;
      }
      if (content) {
        loadedDocs.set(href, { href, category, minor, content, chunked: true });
        return;
      }
    } catch (_) { /* fall through to warning */ }
    warnings.push(`doc ${href} (jdk21.${minor}, ${category}) could not be read: ${e.message} — skipped`);
  }
}

const releaseBase = String(targetVersion).replace(/\.\d+$/, '');  // generation-neutral tag base
for (const minor of releasesInRange) {
  const r = releasesByMinor[minor];
  const key = `${releaseBase}.${minor}`;
  docsPerRelease[key] = [];
  for (const cat of LOADABLE_CATEGORIES) {
    const hrefs = (r.docs && r.docs[cat]) || [];
    for (const href of hrefs) {
      await loadDoc(href, cat, minor);
      if (loadedDocs.has(href) && !docsPerRelease[key].includes(href)) {
        docsPerRelease[key].push(href);
      }
    }
  }
  metadataReleasesUsed.push(minor);
}
```

After loading the main range, extend `docsPerRelease` to source-side releases for extractSolrTransitionDocs:

```javascript
// Source-only extension for MINOR upgrades (actual source minor jdk21.N)
// and MAJOR upgrades (all JDK17 minors >= sourceMinor).
const releaseBase = String(targetVersion).replace(/\.\d+$/, '');  // generation-neutral tag base
const sourceOnlyMinors = (() => {
  const out = [];
  if (updateType === 'MINOR' && targetFam === 'JDK21') {
    const srcMinor = extractMinor(sourceVersion);
    if (!releasesInRange.includes(srcMinor)) {
      out.push({ fam: 'jdk21', minor: srcMinor, key: `${releaseBase}.${srcMinor}` });
    }
  } else if (updateType === 'MAJOR' && sourceFam === 'JDK17' && targetFam === 'JDK21') {
    const srcMinor = extractMinor(sourceVersion);
    for (const minorStr of Object.keys(jdk17DescendantHrefsByMinor)) {
      const n = parseInt(minorStr, 10);
      if (Number.isFinite(n) && n >= srcMinor) {
        out.push({ fam: 'jdk17', minor: n, key: `2211.${n}` });
      }
    }
    out.sort((a, b) => a.minor - b.minor);
  }
  return out;
})();

for (const s of sourceOnlyMinors) {
  if (docsPerRelease[s.key]) continue;   // already populated by main loop (defensive)
  docsPerRelease[s.key] = [];
  if (s.fam === 'jdk21') {
    // Reuse the same releasesByMinor map populated by the JDK21 release walker.
    const r = releasesByMinor[s.minor];
    if (!r) continue;
    for (const cat of LOADABLE_CATEGORIES) {
      const hrefs = (r.docs && r.docs[cat]) || [];
      for (const href of hrefs) {
        await loadDoc(href, cat, s.minor);
        if (loadedDocs.has(href) && !docsPerRelease[s.key].includes(href)) {
          docsPerRelease[s.key].push(href);
        }
      }
    }
  } else {  // jdk17
    // Iterate jdk17DescendantHrefsByMinor; load each href under the generic 'other' category.
    const hrefs = jdk17DescendantHrefsByMinor[s.minor] || [];
    for (const href of hrefs) {
      if (!loadedDocs.has(href)) {
        await loadDoc(href, 'other', `jdk17.${s.minor}`);
      }
      if (loadedDocs.has(href) && !docsPerRelease[s.key].includes(href)) {
        docsPerRelease[s.key].push(href);
      }
    }
  }
}

// Load the shared single-snapshot docs ONCE (cross-cutting, no release key).
// library-changes / third-party-compatibility / spring-framework-changes / fixed-issues / etc.
// carry one base-2211 snapshot each and are NOT per-release. They are loaded so the phase-ccv2-update-read-release-notes-4
// cross-cutting synthesis, the coverage sweep, and the Solr-transition scan can still reach
// them, but they are deliberately attributed to NO minor (never pushed into docsPerRelease[key]).
const sharedSnapshotHrefs = [];
for (const bn of sharedSnapshotDocs) {
  await loadDoc(bn, 'shared_snapshot', null);
  if (loadedDocs.has(bn)) sharedSnapshotHrefs.push(bn);
}
```

### One-Level Link Expansion

`index.md` lists only a subset of on-disk Markdown docs. Follow `[text](x.md)` links inside already-loaded docs ONE level deep — strip `../dir/` → basename, resolve against `update_releases/`, load if it exists and isn't already loaded, attribute to the same release.

```javascript
let xrefExpandedDocs = 0;
const releaseBase = String(targetVersion).replace(/\.\d+$/, '');  // generation-neutral tag base
const LINK_RE = /\[[^\]]+\]\(([^)\s]+?\.md)(?:#[^)]*)?\)/gi;
for (const minor of releasesInRange) {
  const key = `${releaseBase}.${minor}`;
  const seedHrefs = [...docsPerRelease[key]];
  const targets = new Set();
  for (const href of seedHrefs) {
    const doc = loadedDocs.get(href);
    if (!doc || !doc.content) continue;
    let mx;
    LINK_RE.lastIndex = 0;
    while ((mx = LINK_RE.exec(doc.content))) {
      const bn = mx[1].replace(/^.*\//, '');
      if (!isSharedSnapshot(bn)) targets.add(bn);
    }
  }
  for (const tgt of targets) {
    if (loadedDocs.has(tgt) && docsPerRelease[key].includes(tgt)) continue;
    const exists = await fileExists(`${releaseNotesPath}/${tgt}`);
    if (!exists) continue;
    if (!loadedDocs.has(tgt)) {
      await loadDoc(tgt, 'link_expanded', minor);
      if (loadedDocs.has(tgt)) xrefExpandedDocs++;
    }
    if (loadedDocs.has(tgt) && !docsPerRelease[key].includes(tgt)) {
      docsPerRelease[key].push(tgt);
    }
  }
}
```

**`fileExists(path)` helper:**
```bash
[ -f "<path>" ] && echo yes || echo no
```

## phase-ccv2-update-read-release-notes-5: File Output

```javascript
await bash({ command: `mkdir -p "${codebasePath}/update-artifacts"` });

await write({
  file_path: `${codebasePath}/update-artifacts/UPDATE_ANALYSIS.md`,
  content: updateAnalysis
});

await write({
  file_path: `${codebasePath}/update-artifacts/version-update-metadata.json`,
  content: JSON.stringify({
    sourceVersion,
    targetVersion,
    updateType,
    jdkFrom,
    jdkTo,
    intermediateVersions,
    releasesInRange,
    releasesMissingFromDocs,
    metadataReleasesUsed,
    docsPerRelease,
    xrefExpandedDocs,
    openRewriteRecipes,
    resolvedVersions,     // bare version strings, walk-back resolved; includes tomcatResolution compound
    resolvedProvenance,   // per-artifact: which minor and channel produced the value
    solrTransitionDocs,   // explicit SAP Solr upgrade topics
    sectionsUpdated: 22,
    lastUpdated: new Date().toISOString(),
    warnings
  }, null, 2)
});
```
