## Implementation

### Step 0: Locate the raw docs (MANDATORY — do this first)

```javascript
if (!process.env.CLAUDE_PLUGIN_ROOT) {
  return { error: "CLAUDE_PLUGIN_ROOT not set — cannot locate update_releases; ccv2-update-transform-dynamic cannot derive rules." };
}
const releaseNotesPath = `${process.env.CLAUDE_PLUGIN_ROOT}/update_releases`;

// docsPerRelease ("2211-jdk21.N" → [href,...]) is written by phase-ccv2-update-read-release-notes-5
// into version-update-metadata.json. Same idiom phase-ccv2-update-analyze-commerce-codebase-0 uses.
// Artifacts live under update-artifacts/ at the project root — the orchestrator passes
// commerceRoot explicitly (it is NOT derivable from codebasePath, which points at bin/custom).
let docsPerRelease = {};
try {
  const meta = JSON.parse(await read(`${commerceRoot}/update-artifacts/version-update-metadata.json`));
  docsPerRelease = meta.docsPerRelease || {};
} catch (e) {
  return { error: `version-update-metadata.json unreadable (${e.message}) — no docs to derive rules from for ${release}.` };
}
const hrefs = docsPerRelease[release] || [];

// Plan loading — TWO files:
//   - PER-RELEASE (input.releasePlanPath): this release's change arrays
//     (customCodeIssues, dependencyChanges, deprecatedExtensions) + the `release` tag.
//   - SHARED (update-artifacts/transformation-plan.json): cross-release data
//     (resolvedVersions, summary, solrUpgrade, docsPerRelease, binaryFindings). The
//     per-release file does NOT duplicate these — read them from the shared file.
// resolvedVersions is the authoritative VALUE source for doc-derived dependency rules
// (never hardcode versions). It lives in the shared plan (ccv2-update-analyze-commerce-codebase
// populated it from the docs).
let resolvedVersions = {};
let releasePlan = {};
let sharedPlan = {};
try {
  releasePlan = JSON.parse(await read(input.releasePlanPath));
} catch (e) {
  // Per-release file missing is a hard error — analyze emits one per in-range release.
  return { error: `Per-release plan unreadable at ${input.releasePlanPath} (${e.message}) — analyze did not emit it?` };
}
try {
  sharedPlan = JSON.parse(await read(`${commerceRoot}/update-artifacts/transformation-plan.json`));
  resolvedVersions = sharedPlan.resolvedVersions || {};
} catch (e) {
  // Fall back to version-update-metadata.json for resolvedVersions if the shared plan is unavailable.
  try {
    const meta2 = JSON.parse(await read(`${commerceRoot}/update-artifacts/version-update-metadata.json`));
    resolvedVersions = meta2.resolvedVersions || {};
  } catch (_) { resolvedVersions = {}; }
}
// Promote cross-release data onto the local releasePlan object so downstream code
// (which reads releasePlan.solrUpgrade, releasePlan.summary.*, etc.) sees a complete
// view without changing every call site. Per-release change arrays stay from the slice.
releasePlan.resolvedVersions = resolvedVersions;
releasePlan.solrUpgrade = sharedPlan.solrUpgrade || {};
releasePlan.summary = sharedPlan.summary || {};
releasePlan.docsPerRelease = sharedPlan.docsPerRelease || {};
releasePlan.binaryFindings = sharedPlan.binaryFindings || [];

if (hrefs.length === 0) {
  // A release with no bundled docs contributes no rules — not an error (see releasesMissingFromDocs).
  return { filesModified: 0, rulesDerived: 0, rulesApplied: 0, changesApplied: 0,
           manualReview: [], provenance: [], errors: [],
           notes: `No release-notes docs mapped to ${release}; nothing to derive.` };
}
```

### Step 1: Load a raw doc (chunked, truncation-aware)

Same reader used by `ccv2-update-read-release-notes` and the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep — the Read tool truncates large files, so page through in windows and concatenate.

```javascript
const docCache = new Map();
async function loadDoc(href) {
  if (!href) return '';
  if (docCache.has(href)) return docCache.get(href);
  const LINES_PER_CHUNK = 1500;
  const MAX_CHUNKS = 40; // ~60K lines hard ceiling
  const path = `${releaseNotesPath}/${href}`;
  let out = '';
  try {
    let first = await read({ file_path: path });
    const wasTruncated = /exceeds maximum allowed tokens|content truncated|File content .* exceeds/i.test(first);
    if (!wasTruncated) { out = first; }
    else {
      let content = '', offset = 1, chunks = 0;
      while (chunks < MAX_CHUNKS) {
        let part;
        try { part = await read({ file_path: path, offset, limit: LINES_PER_CHUNK }); }
        catch (e) { break; }
        if (!part || !part.trim()) break;
        content += part;
        if ((part.match(/\n/g) || []).length < LINES_PER_CHUNK) break; // EOF
        offset += LINES_PER_CHUNK; chunks++;
      }
      out = content || first;
    }
  } catch (e) {
    try {
      let content = '', offset = 1, chunks = 0;
      while (chunks < MAX_CHUNKS) {
        let part;
        try { part = await read({ file_path: path, offset, limit: LINES_PER_CHUNK }); }
        catch (e2) { break; }
        if (!part || !part.trim()) break;
        content += part;
        if ((part.match(/\n/g) || []).length < LINES_PER_CHUNK) break;
        offset += LINES_PER_CHUNK; chunks++;
      }
      out = content;
    } catch (_) { out = ''; }
  }
  docCache.set(href, out);
  return out;
}
```

### Step 2: Reduce a doc to structural code segments

The release notes are now **Markdown** (`update_releases/*.md`), not DITA XML. SAP states upgrades inside Markdown code constructs — fenced blocks, inline code, before/after tables — and in prose change-verbs ("has been upgraded from X to Y", "renamed to", "removed"). `segmentsOf(md)` reduces a Markdown doc to the **same ordered `{tag, text}` segment contract** the DITA version emitted, so Step 3 rule-derivation (below) is unchanged. Each segment carries its tag and the running document section for provenance + classification context.

> **Isolation contract (do not break).** Everything Markdown-specific lives inside `segmentsOf`. Step 3 (rule derivation) and Step 4 (apply) consume ONLY the `{tag, text}` list and key on these tags: `codeblock` (before/after code pairs), `codeph`/`apiname`/`parmname` (identifier carriers, treated interchangeably), `title`/`section` (nearest-heading → `docSection`), `xref` (link target, informational). A future **script-based** extractor may replace `segmentsOf` wholesale — it only has to emit the same ordered `{tag, text}` list. **This `segmentsOf` is the canonical copy; `ccv2-update-analyze-commerce-codebase` Step 2 carries a byte-identical copy — keep them in sync (ccv2-update-reviewer asserts this).**

```javascript
// Markdown → ordered [{ tag, text }]. Tags map to the former DITA tags so Step 3 is unchanged:
//   fenced ``` → codeblock | inline `code`/<code> → codeph | #..## heading & **Before:/After:/Note:** lead-in → title/section
//   [text](x.md#..) → xref (text = target basename) | before/after |table| row → old-cell + new-cell as adjacent codeblock pair
// Clean every emitted text: strip inline HTML, un-escape \( \) \[ \< \>, decode &lt;/&gt;/&amp; (real data has \(.p12\), <bean\>).
function cleanText(inner) {
  return (inner || '')
    .replace(/<\/?(?:code|p|img|br|a|em|strong|span)\b[^>]*>/gi, ' ') // strip inline HTML tags
    .replace(/\\([()[\]*_`<>])/g, '$1')                               // un-escape \( \) \[ \* \< \> etc.
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}

function segmentsOf(md) {
  const segments = [];
  let s = md || '';

  // --- Pre-pass: before/after Markdown tables. A GitHub pipe table whose rows carry
  // `code`/<code> cells is a before→after spec. For each data row emit the FIRST code cell
  // then the LAST code cell as two adjacent `codeblock` segments so Step 3's before/after
  // codeblock diff fires. Mask consumed table spans so their cells aren't re-emitted as codeph.
  const TABLE_RE = /(^\|.*\|\n\|[-: |]+\|\n(?:\|.*\|\n?)+)/gm;
  const masked = [];
  s = s.replace(TABLE_RE, (block) => {
    const rows = block.split('\n').filter(r => /^\|/.test(r));
    const dataRows = rows.slice(2); // skip header + separator
    for (const row of dataRows) {
      const cells = row.split('|').slice(1, -1);
      const codeCells = cells
        .map(c => { const m = c.match(/<code>([\s\S]*?)<\/code>/i) || c.match(/`([^`]+)`/); return m ? m[1] : null; })
        .filter(Boolean);
      if (codeCells.length >= 2) {
        masked.push({ tag: 'codeblock', text: cleanText(codeCells[0]) });
        masked.push({ tag: 'codeblock', text: cleanText(codeCells[codeCells.length - 1]) });
      } else if (codeCells.length === 1) {
        masked.push({ tag: 'codeph', text: cleanText(codeCells[0]) });
      }
    }
    return '\n'; // remove the table span from the main scan
  });
  for (const seg of masked) if (seg.text) segments.push(seg);

  // --- Main ordered tokenizer. Branches tried in priority order; one pass preserves
  // document order (Step 3 depends on order for before/after pairing + running docSection).
  const MD_TOKEN_RE = new RegExp([
    '```[\\w-]*\\n([\\s\\S]*?)```',                 // 1 fenced code → codeblock (g1)
    '(?:^|\\n)(#{1,6})[ \\t]+([^\\n]+)',            // 2 ATX heading → title/section (g2 hashes, g3 text)
    '\\*\\*([^*\\n]{1,80})\\*\\*(?=\\s*[:\\n])',    // 3 bold lead-in (**Before:/After:/Note:**) → section (g4)
    '<code>([\\s\\S]*?)<\\/code>',                   // 4 HTML inline code → codeph (g5)
    '`([^`\\n]+)`',                                   // 5 md inline code → codeph (g6)
    '\\[[^\\]]+\\]\\(([^)\\s]+?\\.md)(?:#[^)]*)?\\)', // 6 md link → xref (g7 target)
  ].join('|'), 'g');

  let m;
  MD_TOKEN_RE.lastIndex = 0;
  while ((m = MD_TOKEN_RE.exec(s)) !== null) {
    let tag, raw;
    if (m[1] !== undefined)       { tag = 'codeblock'; raw = m[1]; }
    else if (m[3] !== undefined)  { tag = (m[2].length <= 2 ? 'title' : 'section'); raw = m[3]; }
    else if (m[4] !== undefined)  { tag = 'section';   raw = m[4]; }
    else if (m[5] !== undefined)  { tag = 'codeph';    raw = m[5]; }
    else if (m[6] !== undefined)  { tag = 'codeph';    raw = m[6]; }
    else if (m[7] !== undefined)  { tag = 'xref';      raw = m[7].replace(/^.*\//, ''); } // basename only
    else continue;
    // codeblock keeps inner verbatim (minus HTML/entity cleanup); others get full cleanText.
    const text = tag === 'codeblock'
      ? cleanText(raw.replace(/`/g, ''))   // keep code content, drop stray backticks
      : cleanText(raw);
    if (text) segments.push({ tag, text });
  }
  return segments;
}
```

### Step 3: Derive rules from the segments

This is the heart of the skill. Walk the segments and read out concrete old→new upgrade rules. SAP expresses them in a few recognizable shapes — derive from whichever is present, and attach the citation:

- **before/after `codeblock` pairs** — a `codeblock` segment showing the old form followed by one showing the new form (fenced blocks, or the old-cell/new-cell pair a before/after table emits). Diff them to `{ oldPattern, newPattern }`.
- **rename statements** — an identifier segment (`codeph`/`apiname`/`parmname`) paired with its replacement via the surrounding prose (`X` "has been replaced by" / "is now" / "renamed to" `Y`).
- **package/import shifts** — e.g. a `codeph` stating a `javax.*` package now resolves under `jakarta.*`. Emit an `import` rule for the package prefix.
- **removals / deprecations** — "X has been removed", "no longer available", "deprecated" with no replacement. Emit `{ oldPattern: X, newPattern: null, kind: 'removal' }`.
- **config / property changes** — a `codeph`/`codeblock` naming a property or Tomcat/XML setting whose value or form changed. Emit `kind: 'config'` (or `kind: 'xml'` for structural XML-DSL edits, capturing the before/after element/attribute form).
- **dependency updates** — a `codeph` naming a Maven/Gradle artifact (`group:artifact`) that the release bumps or replaces. Emit `kind: 'dependency'` with `oldPattern` = the old coordinate (e.g. `javax.servlet:javax.servlet-api` or a `<groupId>/<artifactId>` pair) and `newPattern` = the doc-stated replacement coordinate. For a **version bump** the doc names an artifact but not the literal number — set `newPattern` to a `resolvedVersions` **key reference** (e.g. `{ versionKey: 'springFramework' }`) so Step 4 substitutes the concrete value; if that key is null/absent, route to `manualReview` instead of inventing a version.
- **procedural configs (may not be a simple grep)** — the JDK 21 `tomcat.generaloptions` `--add-opens`/`--add-exports` module list is procedural, not an old→new text pair. Derive it **only** if this release's docs state it concretely enough to cite. If the docs do not state a derivable rule, do NOT hardcode a fallback — emit a `manualReview` item (with `docHref`/`docSection` if any doc mentions the topic, else a clear TODO). No baked-in module-opens list.
- **Tomcat SSL Connector migration (B4 — the one exception to "no baked-in transformer")** — the Tomcat 10.1 `<Connector>`→`<SSLHostConfig>`/`<Certificate>` SSL rewrite IS executed automatically by **Step 4.7**, but ONLY for the single unambiguous supported pattern that `update_releases/configuring-tomcat-ssl-connector.md` documents, and ONLY when the analyzer's phase-5.6 coverage sweep surfaced a `customCodeIssues[]` item planning it (its `sectionTitle` matches the Tomcat-SSL/10.1 regex OR its `fileClass === 'tomcat-config'`) for a source whose B2 `processingMode` authorizes an in-place write. Step 4.7 does NOT scan `server.xml` to decide whether migration is needed (the phase-5.6 sweep is the sole SSL detector); it consumes that planned item and the SAP-documented mapping. **Unsupported, partially-migrated, mixed, or ambiguous SSL configurations still route to `manualReview`** — there is NO generic SSL transformation fallback and NO migration is derived from Tomcat versions alone, B3 template differences, or attribute presence alone. All other procedural Tomcat changes remain report/manualReview.

```javascript
// Rule shape:
//   { oldPattern, newPattern | null, kind: 'import'|'symbol'|'annotation'|'config'|'xml'|'dependency'|'removal',
//     docHref, docSection }
//   For a version-bump dependency rule, newPattern may be { versionKey: '<resolvedVersions key>' }
//   — Step 4 substitutes resolvedVersions[versionKey]; null/absent key ⇒ manualReview (never invent).
//
// Derive rules per doc. `context` = nearest preceding title/section segment text — used as docSection
// AND as classification context. A rule with no derivable docSection is dropped (provenance is required).
const rules = [];
for (const href of hrefs) {
  const xml = await loadDoc(href);
  if (!xml) continue;
  let docSection = '';
  const segs = segmentsOf(xml);
  for (let i = 0; i < segs.length; i++) {
    const { tag, text } = segs[i];
    if (tag === 'title' || tag === 'section') { docSection = text; continue; }
    // Reason over this segment (and its neighbours for before/after codeblock pairs)
    // to extract concrete old→new pairs. Emit only rules you can state precisely.
    // Every emitted rule MUST set docHref = href and docSection = docSection.
    // ... derive and push { oldPattern, newPattern|null, kind, docHref: href, docSection } ...
  }
}
```

**Derivation discipline (required):**
- Only emit a rule you can state as a concrete, greppable `oldPattern`. Vague prose ("review your security config") is NOT a rule — skip it (it is still visible via the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep / customCodeIssues).
- **Never invent** a `newPattern` the doc does not state. If the doc says something is removed with no replacement, that is a `removal` (comment-out), not a rewrite.
- Deduplicate rules across docs by `oldPattern` (first-seen doc wins the citation).

### Step 4: Apply each rule to the customer's custom code

Scan roots: `bin/custom` always; the `_CUSTOMIZE_` overlay when present (analyze tags those `sourceRoot:"customize"` — same rules apply). Glob `*.{java,xml,properties,jsp,tag,tld,gradle}` — the added `gradle` (plus `pom.xml`/`server.xml`/`web.xml`, which match `*.xml`) is what lets dependency and config rules land in build and config files. Process every extension in `summary.customExtensions` — all `bin/custom` extensions are in scope.

```javascript
const scanRoots = [/* codebasePath's bin/custom */, /* + _CUSTOMIZE_ if present */];
const provenance = [];   // every applied edit, with its citation
const manualReview = []; // rules/hits that could not be safely auto-applied
let filesModified = 0, changesApplied = 0;

for (const rule of rules) {
  // Resolve a version-bump dependency rule's value from resolvedVersions (never invent).
  let effectiveNew = rule.newPattern;
  if (rule.kind === 'dependency' && effectiveNew && typeof effectiveNew === 'object' && effectiveNew.versionKey) {
    const val = effectiveNew.versionKey.split('.').reduce((o, k) => (o == null ? o : o[k]), resolvedVersions);
    if (val == null) {
      manualReview.push({ file: null,
        issue: `Doc mandates updating ${rule.oldPattern} but resolvedVersions.${effectiveNew.versionKey} is absent — cannot determine target version`,
        docHref: rule.docHref, docSection: rule.docSection });
      continue;
    }
    effectiveNew = val; // concrete version string from the run
  }
  const escaped = rule.oldPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const root of scanRoots) {
    const matches = await grep({ pattern: escaped, path: root,
      glob: '*.{java,xml,properties,jsp,tag,tld,gradle}', output_mode: 'files_with_matches' });
    for (const file of (matches || [])) {
      // No-binary rule (memory feedback_no_binary_source_edits): never edit compiled
      // artifacts. Comment the usage + emit a manual-review TODO instead.
      if (/\.(class|jar)$/.test(file)) {
        manualReview.push({ file, issue: `Doc-mandated change hits binary artifact: ${rule.oldPattern}`,
          docHref: rule.docHref, docSection: rule.docSection });
        continue;
      }
      if (effectiveNew === null) {
        // removal/deprecation → comment out with a citation marker containing "removed"
        // (Java: /* removed per <docHref>#<docSection>: <oldPattern> */; XML/properties: <!-- removed ... --> / # removed ...).
        // Apply via Edit around the matched usage. Records provenance.
      } else {
        // rewrite: Edit old_string=rule.oldPattern → new_string=effectiveNew
        //   - import/symbol: replace_all
        //   - dependency: targeted edit of the coordinate/version in pom.xml or build.gradle
        //   - xml/config: targeted structural element/attribute edit derived from the doc's before/after
      }
      provenance.push({ file, oldPattern: rule.oldPattern, newPattern: effectiveNew,
        kind: rule.kind, docHref: rule.docHref, docSection: rule.docSection });
      changesApplied++;
    }
  }
}
// filesModified = unique files touched across provenance[].
```

**Provenance is required.** Every entry in `provenance[]` has a non-empty `docHref` and `docSection`. If a rule somehow reaches application without a citation, do NOT apply it — push it to `manualReview` instead. The ccv2-update-reviewer asserts this on every applied change.

### Step 4.5: Apply Solr upgrade rules (consumed from `solrUpgrade`)

In addition to the per-release source/XML/config/dependency rules derived in Step 3, consume **`releasePlan.solrUpgrade.migrationInstructions[]`** — this array is produced by phase-ccv2-update-analyze-commerce-codebase-2.6 (no doc re-parsing here, no rule derivation; the plan has already classified every instruction). Only instructions whose `classification === "DETERMINISTIC_AUTO_TRANSFORM"` are applied; all other classifications (`MANUAL_REVIEW`, `BINARY_PRESERVE`, `NOT_APPLICABLE`, `ALREADY_APPLIED`) are left alone and surface via the plan's reporting.

**Scoping — only Solr sources whose `processingMode === "TRANSFORM_IN_PLACE"` participate.**

```javascript
const solrPlan = (plan.solrUpgrade || {});
const solrSources = (solrPlan.configurationSources || [])
  .filter(s => s.processingMode === 'TRANSFORM_IN_PLACE');  // LOCAL_RUNTIME_SOLR + CCV2_SOLR only
// ENVIRONMENT_SPECIFIC_SOLR is a HARD skip here — never scan, never edit.

// Transform-once invariant — the orchestrator already canonicalized by realpath.
// Defensive dedup by canonicalPath in case the subagent received a non-deduped list.
const seen = new Set();
const solrScanRoots = [];
for (const s of solrSources) {
  const cp = s.canonicalPath || s.path;
  if (seen.has(cp)) continue;
  seen.add(cp);
  solrScanRoots.push(s);
}

const applicableSolrInstructions = (solrPlan.migrationInstructions || [])
  .filter(i => i.classification === 'DETERMINISTIC_AUTO_TRANSFORM')
  .filter(i => i.commerceRelease === currentRelease || i.commerceRelease === 'all');

for (const inst of applicableSolrInstructions) {
  for (const src of solrScanRoots) {
    // Scan glob — Solr-relevant text/config files only. NEVER touch *.jar / *.class.
    const candidates = await grep({
      pattern: inst.oldPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      path: src.path,
      glob: '*.{xml,properties,txt}',
      output_mode: 'files_with_matches'
    }) || [];

    for (const file of candidates) {
      if (/\.(class|jar)$/i.test(file)) {
        manualReview.push({ file, issue: `Solr instruction targets binary ${inst.oldPattern}`,
          docHref: inst.docHref, docSection: inst.docSection });
        continue;
      }
      // Idempotency: if newPattern is already present, record ALREADY_APPLIED and skip.
      // kind: xml-replace uses full newPattern presence; kind: xml-attribute-set
      // checks the attribute's current value.
      const current = await read({ file_path: file }).catch(() => '');
      let alreadyApplied = false;
      if (inst.kind === 'xml-replace' && inst.newPattern && current.includes(inst.newPattern)) {
        alreadyApplied = true;
      } else if (inst.kind === 'xml-attribute-set') {
        // oldPattern carries the attribute XPath (e.g. "/schema/@version"),
        // newPattern carries the target value (e.g. "1.6"). Idempotent when the
        // literal attribute="value" pair is present.
        const [, attr] = String(inst.oldPattern).match(/@([A-Za-z_][A-Za-z0-9_:-]*)$/) || [];
        if (attr && new RegExp(`\\b${attr}\\s*=\\s*"${inst.newPattern.replace(/"/g, '\\"')}"`).test(current)) {
          alreadyApplied = true;
        }
      }
      if (alreadyApplied) {
        inst.status = 'ALREADY_APPLIED';
        continue;
      }

      // Apply the deterministic edit.
      if (inst.kind === 'xml-replace') {
        await edit({ file_path: file, old_string: inst.oldPattern, new_string: inst.newPattern });
      } else if (inst.kind === 'xml-attribute-set') {
        const [, attr] = String(inst.oldPattern).match(/@([A-Za-z_][A-Za-z0-9_:-]*)$/) || [];
        if (!attr) {
          manualReview.push({ file, issue: `Cannot parse attribute name from ${inst.oldPattern}`,
            docHref: inst.docHref, docSection: inst.docSection });
          continue;
        }
        // Replace the attribute's existing value; do NOT invent one if absent.
        const re = new RegExp(`(\\b${attr}\\s*=\\s*")([^"]*)(")`);
        if (!re.test(current)) {
          manualReview.push({ file, issue: `Attribute @${attr} not present in file; cannot set to ${inst.newPattern}`,
            docHref: inst.docHref, docSection: inst.docSection });
          continue;
        }
        const next = current.replace(re, `$1${inst.newPattern}$3`);
        await write({ file_path: file, content: next });
      } else if (inst.kind === 'config') {
        // Property-file edits: targeted key=value rewrite (same shape as the
        // generic 'config' rule kind in Step 3).
        await edit({ file_path: file, old_string: inst.oldPattern, new_string: inst.newPattern });
      }

      provenance.push({ file, oldPattern: inst.oldPattern, newPattern: inst.newPattern,
        kind: inst.kind, docHref: inst.docHref, docSection: inst.docSection });
      changesApplied++;
    }
  }
}
```

**Scope guardrails:**
- Never scan or edit anything under `ENVIRONMENT_SPECIFIC_SOLR` sources — those remain report-only.
- Never scan `*.jar` / `*.class`; if an instruction's `oldPattern` would match a binary filename, it was already classified `BINARY_PRESERVE` by ccv2-update-analyze-commerce-codebase.
- Never derive Solr rules from docs here. The plan is the single source of truth for which Solr edits run. If the plan says `MANUAL_REVIEW`, leave the file alone.

### Step 4.6: Manifest `solrVersion` update (gated on `solrUpgrade.manifestEdit.required`)

Executed exactly when `plan.solrUpgrade.manifestEdit.required === true` AND the current release owns the manifestEdit directive (`manifestEdit.provenance.docHref` cites a doc belonging to this release, OR `manifestEdit.provenance.docSection === "Target TPC default"` — in which case apply it on the FIRST release of the range so it happens exactly once).

```javascript
const me = plan.solrUpgrade?.manifestEdit;
if (me && me.required && me.normalizedFormat === 'major.minor') {
  // Owner-release check: apply exactly once in the per-release loop.
  //
  // Accept the explicit executionOwnerRelease emitted by phase-ccv2-update-analyze-commerce-codebase-2.6.6
  // when the mandatory evidence originates from a JDK17 container's doc
  // (whose docHref lives in docsPerRelease["2211.N"] and is therefore not
  // reachable through the existing docHref lookup against
  // docsPerRelease[currentRelease]). The two legacy branches are unchanged;
  // this adds exactly one additive branch at the front. provenance.docHref
  // is NOT cleared (audit intact). The first-release tag is built from the CURRENT
  // release's own base (strip its trailing ".<minor>") — no hardcoded generation.
  const _base = String(currentRelease).replace(/\.\d+$/, '');
  const ownerIsThisRelease =
    (me.executionOwnerRelease && currentRelease === me.executionOwnerRelease)
    || (me.provenance?.docHref && (plan.docsPerRelease?.[currentRelease] || []).includes(me.provenance.docHref))
    || (!me.provenance?.docHref && currentRelease === (plan.summary?.releasesInRange?.[0] != null ? `${_base}.${plan.summary.releasesInRange[0]}` : currentRelease));

  if (ownerIsThisRelease) {
    // me.manifestPath is the resolved absolute path produced by the
    // orchestrator's find_manifest sidecar (via phase-ccv2-update-analyze-commerce-codebase-2.6). Use it directly;
    // do NOT concat with plan.codebasePath — the real CCv2 layout places
    // manifest.json at <COMMERCE_ROOT>/core-customize/manifest.json while
    // codebasePath points to a nested bin/custom directory, so concatenation
    // produces a bogus path and the manifest edit silently fails.
    const manifestPath = me.manifestPath;
    const manifestText = await read({ file_path: manifestPath });

    // Defensive never-downgrade guard — re-check against the manifest's current
    // value in case the plan was built against stale state.
    const curMatch = manifestText.match(/"solrVersion"\s*:\s*"([^"]+)"/);
    const curValue = curMatch ? curMatch[1] : null;

    const parseMM = v => v && v.split('.').slice(0, 2).map(Number);
    const [curMaj, curMin] = parseMM(curValue) || [];
    const [tgtMaj, tgtMin] = parseMM(me.to) || [];
    const isDowngrade = curValue && (curMaj > tgtMaj || (curMaj === tgtMaj && curMin > tgtMin));

    if (isDowngrade) {
      manualReview.push({ file: manifestPath,
        issue: `Refusing to downgrade manifest.solrVersion from ${curValue} to ${me.to}`,
        docHref: me.provenance?.docHref || null, docSection: me.provenance?.docSection || null });
    } else if (curValue === me.to) {
      // Idempotent no-op — nothing to do.
    } else {
      // Minimal JSON-aware edit: replace the value in place (preserves formatting).
      // When the key is absent, insert it after commerceSuiteVersion. The
      // previous insertion branch consumed the trailing comma of
      // commerceSuiteVersion but failed to preserve the delimiter before the
      // next sibling property, producing invalid JSON (C-02). The fix below
      // keeps the original comma (so the delimiter between
      // commerceSuiteVersion and the next property survives) and appends a
      // NEW trailing comma on the inserted line. A fallback handles the
      // rare case where commerceSuiteVersion is the final key (no trailing
      // comma); it inserts the new key before the closing brace with a
      // leading comma. Both branches are validated by downstream JSON.parse.
      let nextText;
      if (curValue != null) {
        nextText = manifestText.replace(/"solrVersion"\s*:\s*"[^"]+"/, `"solrVersion": "${me.to}"`);
      } else if (/"commerceSuiteVersion"\s*:\s*"[^"]+"\s*,/.test(manifestText)) {
        // Common case: commerceSuiteVersion is followed by another property.
        nextText = manifestText.replace(
          /("commerceSuiteVersion"\s*:\s*"[^"]+"\s*,)/,
          (_m, kv) => `${kv}\n  "solrVersion": "${me.to}",`);
      } else {
        // Rare case: commerceSuiteVersion is the last/only key — insert
        // before the closing brace with a leading comma on this new key.
        nextText = manifestText.replace(
          /("commerceSuiteVersion"\s*:\s*"[^"]+")(\s*)(\})/,
          (_m, kv, ws, brace) => `${kv},\n  "solrVersion": "${me.to}"${ws}${brace}`);
      }
      await write({ file_path: manifestPath, content: nextText });
      provenance.push({ file: manifestPath,
        oldPattern: curValue || '<absent>', newPattern: me.to, kind: 'manifest',
        docHref: me.provenance?.docHref || null, docSection: me.provenance?.docSection || 'Target TPC default' });
      changesApplied++;
    }
  }
}
```

**Rules:**
- The edit is a single-key replacement — do NOT re-serialize the entire manifest (preserves customer formatting).
- Normalization (`9.10.2 → 9.10`) and the "major.minor only when ≥2 components" rule are enforced upstream by ccv2-update-analyze-commerce-codebase; if the plan carries `normalizedFormat: "REJECTED"`, this step is a no-op (the manual-review TODO was already created there).
- Never add `manifest.solrVersion` just because the key is absent — the gating condition is `manifestEdit.required === true`, which is only set when the decision case genuinely requires a version change.
- Idempotent: a second run with the manifest already at `me.to` produces no `provenance[]` entry.

### Step 4.7: Tomcat SSL Connector migration (B4 — the ONLY auto-executed Tomcat config transform)

This step is the single authorized exception to "no baked-in Tomcat transformer" (see Step 3, procedural configs). It performs the SAP-documented legacy `<Connector>` SSL → `<SSLHostConfig>`/`<Certificate>` migration **transactionally**, for the one unambiguous supported pattern only. Everything else about SSL stays `manualReview`.

**Authority & boundaries (do not cross):**
- WHAT must change is decided upstream: `ccv2-update-analyze-commerce-codebase`'s phase-5.6 coverage sweep surfaces identifiers from the raw release docs, each tagged with `sectionTitle` (nearest doc section) + `fileClass` (java/xml/properties/tomcat-config/build-deps/other). An item plans Tomcat SSL migration iff its `sectionTitle` matches the Tomcat-SSL/10.1 regex OR its `fileClass === 'tomcat-config'`. **This step adds execution only** — it NEVER scans `server.xml` to decide whether migration is needed, and NEVER derives a rule from Tomcat versions, B3 template differences, filenames, timestamps, or attribute presence alone.
- The SAP source of truth is `update_releases/configuring-tomcat-ssl-connector.md` (parent `tomcat.md`). Every applied edit cites it in `provenance[]`.
- If any eligibility condition fails → do not modify the file, preserve customer config, record a secret-safe reason in `manualReview[]`.
- **Path confinement (F3):** before capture, the planned `server.xml` path is resolved to its REAL path (`readlink -f`/`realpath`, follows symlinks + collapses `..`) and re-authorized against the resolved path; a path that escapes every writable `tomcatSources[]` root, or that carries a NUL/newline, fails closed to `manualReview`. Every shell/read/write op uses the resolved path. The resolved config path may appear in `manualReview[].file` (it is a config path, not a secret); keystore paths/passwords/aliases never do.

```javascript
// ---- 4.7.0 Gate: is an SSL migration planned for THIS release, and is version context sufficient? ----
// Derive planned SSL entries from customCodeIssues[]. Items are detected by the phase-5.6
// coverage sweep and tagged with sectionTitle (nearest doc title) + fileClass (derived from
// the hit path). An item plans an SSL migration iff its sectionTitle matches Tomcat-SSL/10.1
// wording OR its fileClass === 'tomcat-config' (server.xml hit).
const SSL_SECTION_RE = /tomcat.*(ssl|10\.1|migration)|ssl.*(connector|tomcat|10\.1)/i;
const sslPlanEntries = (releasePlan.customCodeIssues || [])
  .filter(c =>
    SSL_SECTION_RE.test(c.sectionTitle || '') ||
    c.fileClass === 'tomcat-config'
  );

// resolvedVersions.tomcatResolution (B1). Status governs auto-write permission.
// IMPORTANT (read-release-notes contract): NO_CHANGE does NOT by itself authorize migration;
// the SAP doc signal (the presence of a planned SSL customCodeIssues entry for THIS release)
// is the authority. UNKNOWN / UNRESOLVED hard-fail closed.
const tomcatRes = (resolvedVersions && resolvedVersions.tomcatResolution) || null;
const versionStatus = tomcatRes ? tomcatRes.status : null;
const versionAllowsAuto =
  versionStatus === 'RESOLVED' || versionStatus === 'NO_CHANGE'; // doc signal still required (sslPlanEntries non-empty)
// UNKNOWN / UNRESOLVED / null → never auto-write.

// SAP-documented mapping — the ONLY attributes moved. Verbatim values; never resolved/invented.
// (certificateVerification from the SAP example is example-only and intentionally NOT emitted.)
const SSL_ATTR_MAP = {
  keystoreFile: { el: 'Certificate',    attr: 'certificateKeystoreFile' },
  keystorePass: { el: 'Certificate',    attr: 'certificateKeystorePassword' },
  keyAlias:     { el: 'Certificate',    attr: 'certificateKeyAlias' },
  sslProtocol:  { el: 'SSLHostConfig',  attr: 'sslProtocol' },
};
const LEGACY_ATTRS = Object.keys(SSL_ATTR_MAP);
const DOC_HREF = 'configuring-tomcat-ssl-connector.md';
const DOC_SECTION = 'Configuring Tomcat SSL Connector';

// B4 secret-safe fingerprint — identical semantics to B3's in-process fp. NEVER emitted,
// NEVER passed to a shell, NEVER logged. Used only for capture/rollback verification.
const fp = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; } return h.toString(16); };

// ---- 4.7.1 Source eligibility (consume B2 — never rediscover / never reclassify) ----
// tomcatSources[] is provided by the orchestrator (B2 serialized summary.tomcatSources[]).
// Effective processingMode after canonical dedup is authoritative; REPORT_ONLY wins on overlap.
const tomcatSrcs = (typeof tomcatSources !== 'undefined' && Array.isArray(tomcatSources)) ? tomcatSources : [];

// F2 path confinement: resolve the REAL path of a filesystem path at EXECUTION time (follow
// symlinks + collapse '..'). Returns null on failure (dangling symlink, control chars, resolution
// error). Used for BOTH the candidate file AND every authorized root, so containment is compared
// resolved-vs-resolved (never resolved-candidate-vs-unresolved-root). Reject NUL/newline before
// any shell to prevent argument injection.
async function realpathOf(p) {
  if (p == null || /[\0\n\r]/.test(String(p))) return null;
  // F2 shell-safety: single-quote the argument so $, backticks, &, spaces, etc. are NOT expanded
  // or word-split by the shell. Embedded single quotes are escaped via the '\'' idiom. A NUL/newline
  // was already rejected above (they cannot be made safe in a shell argument).
  const out = await bash({ command: `(readlink -f ${shq(p)} 2>/dev/null || realpath ${shq(p)} 2>/dev/null || echo "")` }).catch(() => '');
  const r = String(out).trim();
  if (!r || /[\0\n\r]/.test(r)) return null;
  return r;
}
// F2 shell-safety helper: wrap any path in single quotes, escaping embedded single quotes. EVERY
// filesystem path that reaches a shell command in Step 4.7 goes through shq() — never bare "${...}"
// interpolation — so $, backticks, &, ;, spaces and other metacharacters are inert.
function shq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }
// Path-component containment: is `child` the SAME path as, or strictly INSIDE, `parent`?
// Compares split path components (NOT a textual prefix), so '/srv/tomcat-evil' is never inside
// '/srv/tomcat' even though the string is a prefix. Both inputs must already be resolved/absolute.
function isInside(child, parent) {
  const norm = (s) => s.replace(/\/+$/, '') || '/';
  const cc = norm(child).split('/');
  const pp = norm(parent).split('/');
  if (pp.length > cc.length) return false;
  for (let i = 0; i < pp.length; i++) if (pp[i] !== cc[i]) return false;
  return true;
}

// Resolve every authorized root's REAL path at execution time, then map resolved-root →
// effective processingMode (REPORT_ONLY precedence on collision). A root that cannot be resolved
// is dropped (it can never authorize a write — fail closed).
const modeByCanonical = new Map();
const metaByCanonical = new Map(); // resolved-root → source meta (for overlay classification)
for (const s of tomcatSrcs) {
  const resolved = await realpathOf(s.canonicalPath || s.path);
  if (!resolved) continue; // unresolvable root → cannot authorize
  const prev = modeByCanonical.get(resolved);
  const mode = s.processingMode;
  // REPORT_ONLY is sticky; otherwise last non-report mode stands (STANDARD/OVERLAY both writable).
  if (prev === 'REPORT_ONLY' || mode === 'REPORT_ONLY') { modeByCanonical.set(resolved, 'REPORT_ONLY'); }
  else { modeByCanonical.set(resolved, mode); }
  // Keep an overlay-type-bearing meta for the resolved root; prefer an OVERLAY meta if any source
  // mapping to this resolved root is an overlay (overlay deployment TODO must not be lost on dedup).
  const prevMeta = metaByCanonical.get(resolved);
  if (!prevMeta || (s.type === 'TOMCAT_OVERLAY' && prevMeta.type !== 'TOMCAT_OVERLAY')) metaByCanonical.set(resolved, s);
}
// Decide if a RESOLVED absolute server.xml path is authorized for in-place write, and whether
// it is an overlay (write source but DO NOT auto-deploy). `resolvedFile` MUST already be the
// realpath-resolved candidate.
function authorizeFile(resolvedFile) {
  // The file is authorized only if it is the same path as, or strictly inside, a resolved
  // tomcatSources[] root whose EFFECTIVE processingMode permits a write. Containment is by path
  // components, not textual prefix. ENV_TOMCAT / REPORT_ONLY → never. Longest root wins.
  let best = null;
  for (const [cp, mode] of modeByCanonical.entries()) {
    if (isInside(resolvedFile, cp)) {
      if (!best || cp.length > best.cp.length) best = { cp, mode };
    }
  }
  if (!best) return { authorized: false, reason: 'file not under any discovered tomcatSources[] root' };
  if (best.mode === 'REPORT_ONLY') return { authorized: false, reason: 'ENV_TOMCAT / REPORT_ONLY source — never transformed' };
  // srcMeta was captured alongside the resolved root during modeByCanonical build (metaByCanonical),
  // so no second realpath pass is needed here (keeps authorizeFile synchronous & side-effect free).
  const srcMeta = metaByCanonical.get(best.cp) || null;
  const isOverlay = (srcMeta && srcMeta.type === 'TOMCAT_OVERLAY') || best.mode === 'TRANSFORM_AND_REPORT';
  return { authorized: true, overlay: isOverlay, root: best.cp, mode: best.mode };
}

// Guard: never transform the same physical file twice in one run.
const sslFilesTransformed = new Set();

// Only proceed if a migration is actually planned AND version context allows.
if (sslPlanEntries.length && versionAllowsAuto) {
  for (const entry of sslPlanEntries) {
    const rawFile = entry.file; // server.xml path from the phase-5.6 sweep hit (fileClass: 'tomcat-config')
    if (!rawFile) {
      manualReview.push({ file: null, source: 'TOMCAT_SSL', id: `tomcat-ssl:missing-file-path:global`, issue: 'planned SSL item missing file path — cannot execute', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }
    // ---- F3 input hardening: reject any path carrying a NUL byte or newline BEFORE it ever
    //      reaches a shell (prevents argument-splitting / injection). Fail closed.
    if (/[\0\n\r]/.test(rawFile)) {
      manualReview.push({ file: null, source: 'TOMCAT_SSL', id: `tomcat-ssl:control-char-path:global`, issue: 'tomcat-ssl-connector file path contains a NUL/newline control character — refusing to shell out; routed to manual review', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }

    // ---- F2/F3 realpath confinement: resolve the REAL path (follow symlinks, collapse ..) once,
    //      then authorize against the RESOLVED path AND resolved roots (realpathOf is applied to
    //      both sides; authorizeFile compares by PATH COMPONENTS, not textual prefix). A symlinked
    //      server.xml, a symlinked root, or a '..' segment whose target escapes every writable root
    //      is rejected here. All later shell/read/write ops use absFile (= resolved path).
    const absFile = await realpathOf(rawFile);
    if (!absFile) {
      manualReview.push({ file: rawFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:unresolved-realpath:${rawFile}`, issue: 'could not resolve a real path for server.xml (missing/dangling symlink, control characters, or resolution failed) — SSL migration skipped', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }

    if (sslFilesTransformed.has(absFile)) continue;

    // tomcatSources[] is the authorization source. If it is empty/unavailable we cannot prove
    // the file's processingMode — fail closed to manualReview (never guess a mode).
    if (!tomcatSrcs.length) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:sources-unavailable:${absFile}`, issue: 'tomcatSources[] unavailable — cannot verify processingMode authorizes an in-place SSL write; routed to manual review', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }
    // Authorize the RESOLVED path (not entry.file): a symlink/.. that escapes every writable
    // tomcatSources[] root fails closed here.
    const auth = authorizeFile(absFile);
    if (!auth.authorized) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:authz-escape:${absFile}`, issue: `SSL migration not auto-applied: ${auth.reason === 'file not under any discovered tomcatSources[] root' ? 'resolved path escapes authorized Tomcat source root' : auth.reason}`, docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }

    // ---- 4.7.A Capture (transactional primitive, Phase A) ----
    const readable = await bash({ command: `test -r ${shq(absFile)} && echo OK || echo NO` }).catch(() => 'NO');
    if (!String(readable).includes('OK')) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:unreadable:${absFile}`, issue: 'server.xml unreadable at execution time — SSL migration skipped', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }
    const original = await read({ file_path: absFile }).catch(() => null);
    if (original == null || !original.trim()) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:empty:${absFile}`, issue: 'server.xml empty/unreadable — SSL migration skipped', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }
    const originalFp = fp(original);
    // Capture permissions (octal) for restore; best-effort, portable-ish.
    const permRaw = await bash({ command: `stat -f '%Lp' ${shq(absFile)} 2>/dev/null || stat -c '%a' ${shq(absFile)} 2>/dev/null || echo ''` }).catch(() => '');
    const permTrim = String(permRaw).trim();
    // Only accept a strictly-octal 3-4 digit mode; anything else is discarded so it can
    // never be interpolated into a chmod command. origPerm is a trusted octal literal or null.
    const origPerm = /^[0-7]{3,4}$/.test(permTrim) ? permTrim : null;

    // ---- 4.7.B Prepare (scoped XML-aware SSL editor — produce transformed content IN MEMORY) ----
    const edit = buildSslEdit(original); // see editor below; pure function, no I/O
    if (edit.outcome === 'ALREADY_APPLIED') {
      // Idempotent: documented structure already present, legacy attrs absent. No write.
      // Full secret-safe evidence set (F6) so B5 can reconstruct the no-op outcome from provenance alone.
      provenance.push({
        file: absFile,
        oldPattern: 'tomcat-ssl-connector',
        newPattern: 'SSLHostConfig/Certificate (already applied)',
        kind: 'tomcat-ssl',
        docHref: DOC_HREF, docSection: DOC_SECTION,
        status: 'ALREADY_APPLIED',
        processingMode: auth.mode,
        connectorIdentity: edit.connectorIdentity || null,
        attributesMoved: [],
        elementsInserted: [],
        blockedConnectors: (edit.blockedConnectors || []).map(b => b.identity),
        unrelatedPreserved: true,
        validation: 'N/A',
        rollback: 'N/A',
        overlayDeploymentRequired: !!auth.overlay,
      });
      sslFilesTransformed.add(absFile);
      continue;
    }
    if (edit.outcome !== 'TRANSFORMED') {
      // NOT_APPLICABLE / MANUAL_REVIEW / FAILED — never write. Record secret-safe reason.
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:not-auto-applied:${absFile}`, issue: `SSL migration not auto-applied: ${edit.reason}`, docHref: DOC_HREF, docSection: DOC_SECTION });
      // If the editor classified individual connectors as blocked (e.g. an all-blocked MANUAL_REVIEW
      // file), surface each by identity (port only — secret-safe) so B5 sees exactly what needs
      // manual SSL migration.
      for (const b of (edit.blockedConnectors || [])) {
        manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:blocked-connector:${absFile}::${b.identity}`, issue: `Tomcat SSL connector needs manual migration (${b.identity}): ${b.reason}`, docHref: DOC_HREF, docSection: DOC_SECTION });
      }
      continue;
    }
    const next = edit.content;

    // ---- 4.7.B validation (well-formedness + structural + preservation), BEFORE any write ----
    const vPrep = validateSslResult(original, next, edit);
    if (!vPrep.ok) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:prewrite-validation-fail:${absFile}`, issue: `SSL migration prepared content failed pre-write validation (${vPrep.reason}) — file left unchanged`, docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }

    // ---- 4.7.C Pre-write verification (detect concurrent change since capture) ----
    // F2 req #6: immediately before replacement, re-resolve the path and re-authorize it. If the
    // path's real target changed since capture (e.g. a symlink was swapped to point outside the
    // authorized root in the capture→write window), or it no longer resolves inside a writable
    // root, abort without writing. This narrows — but by itself cannot fully eliminate — the TOCTOU
    // window (see honest limitation note in "4.7 rules"); the atomic temp+rename is confined to the
    // re-authorized directory, so a late swap cannot redirect the write outside the authorized root.
    const reResolved = await realpathOf(rawFile);
    if (!reResolved || reResolved !== absFile) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:realpath-swap:${absFile}`, issue: 'server.xml real path changed between capture and write (possible symlink/path swap) — aborted, file left unchanged', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }
    const reAuth = authorizeFile(reResolved);
    if (!reAuth.authorized) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:write-time-authz-fail:${absFile}`, issue: 'server.xml no longer resolves inside an authorized writable Tomcat source root at write time — aborted, file left unchanged', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }
    const recheck = await read({ file_path: absFile }).catch(() => null);
    if (recheck == null || fp(recheck) !== originalFp) {
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:concurrent-mod:${absFile}`, issue: 'server.xml changed between capture and write (concurrent modification) — aborted, file left unchanged', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }

    // ---- 4.7.D Atomic write (temp in SAME dir → rename) ----
    const dir = absFile.replace(/\/[^/]*$/, '');
    const tmp = `${dir}/.server.xml.b4ssl.${Date.now()}.tmp`;
    let wrote = false, renamed = false;
    try {
      await write({ file_path: tmp, content: next });
      wrote = true;
      // Preserve permissions on the temp file before rename (best-effort).
      if (origPerm) await bash({ command: `chmod ${origPerm} ${shq(tmp)} 2>/dev/null || true` }).catch(() => {});
      // sync + atomic rename over original.
      const mv = await bash({ command: `sync 2>/dev/null; mv -f ${shq(tmp)} ${shq(absFile)} && echo MVOK || echo MVFAIL` }).catch(() => 'MVFAIL');
      renamed = String(mv).includes('MVOK');
      if (!renamed) throw new Error('atomic rename failed');
    } catch (e) {
      // Write/rename failed. If the original was never replaced, nothing to roll back.
      if (wrote && !renamed) await bash({ command: `rm -f ${shq(tmp)} 2>/dev/null || true` }).catch(() => {});
      manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:write-rename-fail:${absFile}`, issue: 'SSL migration write/rename failed — original preserved (no replacement occurred)', docHref: DOC_HREF, docSection: DOC_SECTION });
      continue;
    }

    // ---- 4.7.E Post-write validation (re-read actual on-disk file) ----
    const onDisk = await read({ file_path: absFile }).catch(() => null);
    const vPost = (onDisk == null) ? { ok: false, reason: 'post-write read failed' }
                                   : validateSslResult(original, onDisk, edit, /*postWrite=*/true);
    const matchesPrepared = onDisk != null && fp(onDisk) === fp(next);

    if (vPost.ok && matchesPrepared) {
      // Success. Record secret-safe evidence (attribute NAMES + element names only; never values).
      provenance.push({
        file: absFile,
        oldPattern: `Connector SSL attrs [${edit.movedAttrNames.join(', ')}]`,
        newPattern: `SSLHostConfig/Certificate`,
        kind: 'tomcat-ssl',
        docHref: DOC_HREF, docSection: DOC_SECTION,
        status: 'TRANSFORMED',
        processingMode: auth.mode,
        connectorIdentity: edit.connectorIdentity,           // e.g. "Connector@port=8443" — identity only
        attributesMoved: edit.movedAttrNames,                // names only, never values
        elementsInserted: edit.insertedElements,             // ['SSLHostConfig','Certificate']
        blockedConnectors: (edit.blockedConnectors || []).map(b => b.identity), // identity only; [] when fully migrated
        unrelatedPreserved: true,
        validation: 'PASS',
        rollback: 'N/A',
        overlayDeploymentRequired: !!auth.overlay,
      });
      changesApplied++;
      sslFilesTransformed.add(absFile);
      // Partial migration: eligible connectors were migrated and the file written once atomically.
      // Surface each still-blocked connector by identity (port only) so a half-migrated file is
      // never reported as a clean success. One manualReview[] entry per blocked connector.
      for (const b of (edit.blockedConnectors || [])) {
        manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:blocked-connector:${absFile}::${b.identity}`, issue: `Eligible Tomcat SSL connectors were migrated, but connector ${b.identity} still needs MANUAL SSL migration: ${b.reason}`, docHref: DOC_HREF, docSection: DOC_SECTION });
      }
      if (auth.overlay) {
        manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:overlay-deploy-pending:${absFile}`, issue: 'TOMCAT_OVERLAY source transformed in place — the overlay must still be DEPLOYED/APPLIED to the runtime per the project-specific overlay lifecycle (B4 never auto-deploys overlays)', docHref: DOC_HREF, docSection: DOC_SECTION });
      }
    } else {
      // ---- 4.7.F Rollback ----
      // Detect post-write conflict: if the on-disk fp differs from what WE just wrote, another
      // process changed it after our rename — do NOT blindly overwrite newer content.
      const conflict = onDisk != null && fp(onDisk) !== fp(next);
      if (conflict) {
        manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:external-mod-post-write:${absFile}`, issue: 'Post-write validation failed AND file changed after our write (external modification) — NOT overwriting; manual intervention required', docHref: DOC_HREF, docSection: DOC_SECTION });
        provenance.push({ file: absFile, oldPattern: 'tomcat-ssl-connector', newPattern: null, kind: 'tomcat-ssl', docHref: DOC_HREF, docSection: DOC_SECTION, status: 'FAILED', processingMode: auth.mode, connectorIdentity: edit.connectorIdentity || null, attributesMoved: edit.movedAttrNames || [], elementsInserted: edit.insertedElements || [], blockedConnectors: (edit.blockedConnectors || []).map(b => b.identity), unrelatedPreserved: false, validation: 'FAIL', rollback: 'UNVERIFIED-CONFLICT', overlayDeploymentRequired: !!auth.overlay });
        sslFilesTransformed.add(absFile); // stop further attempts on this file
        continue;
      }
      // Safe rollback: restore exact original via temp→rename, verify by fingerprint.
      const rtmp = `${dir}/.server.xml.b4ssl.rollback.${Date.now()}.tmp`;
      let rollbackVerified = false;
      try {
        await write({ file_path: rtmp, content: original });
        if (origPerm) await bash({ command: `chmod ${origPerm} ${shq(rtmp)} 2>/dev/null || true` }).catch(() => {});
        const rmv = await bash({ command: `sync 2>/dev/null; mv -f ${shq(rtmp)} ${shq(absFile)} && echo MVOK || echo MVFAIL` }).catch(() => 'MVFAIL');
        if (String(rmv).includes('MVOK')) {
          const restored = await read({ file_path: absFile }).catch(() => null);
          rollbackVerified = restored != null && fp(restored) === originalFp;
        }
      } catch (e) { rollbackVerified = false; }
      if (!rollbackVerified) {
        await bash({ command: `rm -f ${shq(rtmp)} 2>/dev/null || true` }).catch(() => {});
        manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:rollback-unverified:${absFile}`, issue: `SSL migration FAILED post-write validation (${vPost.reason}); rollback UNVERIFIED — stop further edits to this file, manual intervention required`, docHref: DOC_HREF, docSection: DOC_SECTION });
        provenance.push({ file: absFile, oldPattern: 'tomcat-ssl-connector', newPattern: null, kind: 'tomcat-ssl', docHref: DOC_HREF, docSection: DOC_SECTION, status: 'FAILED', processingMode: auth.mode, connectorIdentity: edit.connectorIdentity || null, attributesMoved: edit.movedAttrNames || [], elementsInserted: edit.insertedElements || [], blockedConnectors: (edit.blockedConnectors || []).map(b => b.identity), unrelatedPreserved: false, validation: 'FAIL', rollback: 'UNVERIFIED', overlayDeploymentRequired: !!auth.overlay });
      } else {
        manualReview.push({ file: absFile, source: 'TOMCAT_SSL', id: `tomcat-ssl:rollback-verified:${absFile}`, issue: `SSL migration failed post-write validation (${vPost.reason}); original restored and verified — file left as before, routed to manual review`, docHref: DOC_HREF, docSection: DOC_SECTION });
        provenance.push({ file: absFile, oldPattern: 'tomcat-ssl-connector', newPattern: null, kind: 'tomcat-ssl', docHref: DOC_HREF, docSection: DOC_SECTION, status: 'FAILED', processingMode: auth.mode, connectorIdentity: edit.connectorIdentity || null, attributesMoved: edit.movedAttrNames || [], elementsInserted: edit.insertedElements || [], blockedConnectors: (edit.blockedConnectors || []).map(b => b.identity), unrelatedPreserved: true, validation: 'FAIL', rollback: 'VERIFIED', overlayDeploymentRequired: !!auth.overlay });
      }
      sslFilesTransformed.add(absFile);
    }
  }
} else if (sslPlanEntries.length && !versionAllowsAuto) {
  // A migration is planned but version context is UNKNOWN/UNRESOLVED → fail closed.
  for (const entry of sslPlanEntries) {
    manualReview.push({ file: entry.file || null, source: 'TOMCAT_SSL', id: `tomcat-ssl:version-fail-closed:${entry.file || 'global'}`, issue: `SSL migration planned but Tomcat version context is ${versionStatus || 'absent'} — fail closed, routed to manual review`, docHref: DOC_HREF, docSection: DOC_SECTION });
  }
}
```

**4.7.editor — the scoped XML-aware SSL editor (`buildSslEdit`): net-new, SSL-only, NOT a generic XML framework.**

The editor is a pure in-memory function. It does NOT re-serialize the whole document; it computes **surgical byte-span edits** confined to each eligible `<Connector>` and proves that **every byte outside the authorized edit spans is byte-identical to the original** (via `newSpans` + `_outsideOrig`, checked in `validateSslResult` part (c) — so a mutated byte inside a connector we did NOT edit is detected, not just non-connector text). It ignores tag-like content inside comments/CDATA, rejects external entities, never touches the network.

```javascript
function buildSslEdit(xml) {
  // 0) Reject obviously unsupported inputs. Mask comments/CDATA so tag scans ignore inert text,
  //    but keep the ORIGINAL string for span math (we edit the original, not the masked copy).
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) {
    return { outcome: 'MANUAL_REVIEW', reason: 'DOCTYPE/ENTITY present — external entity risk, not auto-edited' };
  }
  // F1: establish the ORIGINAL document is complete, well-formed XML (balanced + correctly nested,
  // valid attribute quoting, NO duplicate attribute names) BEFORE authorizing any transformation.
  // If validity cannot be established, fail closed to MANUAL_REVIEW (no write).
  const wf0 = checkWellFormed(xml);
  if (!wf0.ok) return { outcome: 'MANUAL_REVIEW', reason: `malformed XML in original server.xml: ${wf0.reason}` };
  const mask = xml
    .replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, (m) => ' '.repeat(m.length));
  // Well-formedness is NOT inferred from a regex match — a cheap balance check fails closed.
  const danglingComment = /<!--/.test(mask) || /-->/.test(mask) || /<!\[CDATA\[/.test(mask) || /\]\]>/.test(mask);
  if (danglingComment) return { outcome: 'MANUAL_REVIEW', reason: 'malformed: dangling comment/CDATA' };

  const decode = (s) => s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
  // F1 strict attribute scanner: consumes a tag's inner text left-to-right. Every non-whitespace
  // token MUST be a well-formed `name="value"` / `name='value'` pair. Any residue (an unquoted
  // value, a bare token, a stray '=', an unterminated quote) → malformed === true (fail closed —
  // the editor routes the whole file to MANUAL_REVIEW and never writes). Duplicate attribute names
  // on the same element are recorded in `dupes[]`; we NEVER choose between duplicate values.
  const PAIR_RE = /^([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/;
  const parseAttrsStrict = (tagInner) => {
    const out = []; const seen = new Set(); const dupes = new Set();
    let s = tagInner;
    while (true) {
      s = s.replace(/^\s+/, '');
      if (s === '') break;
      const m = PAIR_RE.exec(s);
      if (!m) { return { attrs: out, dupes: [...dupes], malformed: true }; } // residue is not a valid attr
      const name = m[1];
      if (seen.has(name)) dupes.add(name); else seen.add(name);
      out.push({ name, raw: m[2], value: m[3] != null ? m[3] : m[4], quote: m[2][0] });
      s = s.slice(m[0].length);
    }
    return { attrs: out, dupes: [...dupes], malformed: false };
  };
  const parseAttrs = (tagInner) => parseAttrsStrict(tagInner).attrs;

  // 1) Locate every <Connector ...> span in the MASKED string (so commented connectors are skipped),
  //    but record indices into the ORIGINAL (identical offsets — mask preserves length).
  const connectorRe = /<Connector\b([^>]*?)(\/?)>/g;
  const connectors = [];
  let cm;
  while ((cm = connectorRe.exec(mask))) {
    const start = cm.index;
    const inner = cm[1];
    const selfClosing = cm[2] === '/';
    let end = connectorRe.lastIndex; // end of the opening (or self-closing) tag
    let bodyEnd = end;               // end of the whole element (after </Connector> if present)
    if (!selfClosing) {
      // Find the matching </Connector> in the masked string. Connectors do not nest in server.xml,
      // but guard: if another <Connector appears before the close, identity is ambiguous → bail.
      const closeIdx = mask.indexOf('</Connector>', end);
      const nextOpen = mask.indexOf('<Connector', end);
      if (closeIdx === -1) return { outcome: 'MANUAL_REVIEW', reason: 'malformed: unclosed <Connector>' };
      if (nextOpen !== -1 && nextOpen < closeIdx) return { outcome: 'MANUAL_REVIEW', reason: 'ambiguous/nested Connector structure' };
      bodyEnd = closeIdx + '</Connector>'.length;
    }
    connectors.push({ start, openEnd: end, bodyEnd, inner: decodeInnerSafe(inner, decode), rawInner: inner, selfClosing });
  }
  function decodeInnerSafe(inner) { return inner; } // placeholder (attr values decoded at use)

  if (!connectors.length) return { outcome: 'NOT_APPLICABLE', reason: 'no <Connector> elements' };

  // 2) Classify each connector. Eligible = has ≥1 legacy SSL attr, NO existing SSLHostConfig/Certificate
  //    child, no contradictory/mixed SSL config, unambiguous identity.
  const edits = []; // { span:[start,end], replacement, movedNames, identity, insertedEls }
  const blocked = []; // { identity, reason } — secret-safe (identity = port value only)
  let anyEligible = false, anyBlocked = false, anyAlready = false;
  for (const c of connectors) {
    const parsed = parseAttrsStrict(c.rawInner);
    // F1: a Connector whose attributes are malformed (unquoted value, stray token, bad quoting)
    // or that repeats ANY attribute name (port, legacy SSL attr, or unrelated) is NOT auto-editable.
    // We never choose between duplicate values and never emit a duplicate attribute. Fail the whole
    // file closed to MANUAL_REVIEW (no write) — the executor leaves server.xml untouched.
    if (parsed.malformed) {
      return { outcome: 'MANUAL_REVIEW', reason: 'malformed Connector attributes (unquoted/invalid attribute syntax)' };
    }
    if (parsed.dupes.length) {
      return { outcome: 'MANUAL_REVIEW', reason: `duplicate attribute name(s) on a Connector [${parsed.dupes.join(', ')}] — cannot disambiguate, not auto-edited` };
    }
    const attrs = parsed.attrs;
    const names = new Set(attrs.map(a => a.name));
    const legacyPresent = LEGACY_ATTRS.filter(n => names.has(n));
    const bodyText = c.selfClosing ? '' : mask.slice(c.openEnd, c.bodyEnd);
    const hasSSLHostConfig = /<SSLHostConfig\b/.test(bodyText);
    const hasCertificate = /<Certificate\b/.test(bodyText);

    // Connector identity (for evidence + ambiguity). Prefer port; fall back to a composite.
    // Identity carries attribute NAMES / the port VALUE only — never keystore paths/passwords/aliases.
    const portAttr = attrs.find(a => a.name === 'port');
    const identity = portAttr ? `Connector@port=${decode(portAttr.value)}` : `Connector@${attrs.map(a=>a.name).sort().join('+')}`;

    if (legacyPresent.length === 0 && (hasSSLHostConfig || hasCertificate)) {
      // Already migrated (modern structure, no legacy attrs). ALREADY_APPLIED for this connector.
      anyAlready = true; continue;
    }
    if (legacyPresent.length === 0) { continue; } // non-SSL connector — preserve untouched
    if (hasSSLHostConfig || hasCertificate) {
      // Mixed legacy + modern on the same connector → contradictory, never auto-write.
      anyBlocked = true; blocked.push({ identity, reason: 'mixed legacy + modern SSL on the same connector' }); continue;
    }
    // Duplicate identity among connectors → ambiguous.
    if (connectors.filter(x => {
      const pa = parseAttrs(x.rawInner).find(a => a.name === 'port');
      return pa && portAttr && decode(pa.value) === decode(portAttr.value);
    }).length > 1) { anyBlocked = true; blocked.push({ identity, reason: 'duplicate connector identity (ambiguous port)' }); continue; }

    // Build the replacement for THIS connector span only.
    // - remove legacy attrs from the opening tag
    // - make the connector non-self-closing and insert <SSLHostConfig><Certificate/></SSLHostConfig>
    const certAttrs = [], hostAttrs = [];
    const movedNames = [];
    for (const a of attrs) {
      const map = SSL_ATTR_MAP[a.name];
      if (!map) continue;
      movedNames.push(a.name);
      const pair = `${map.attr}=${a.quote}${a.value}${a.quote}`; // value kept VERBATIM (incl ${...})
      if (map.el === 'Certificate') certAttrs.push(pair); else hostAttrs.push(pair);
    }
    // Reconstruct opening tag preserving ALL non-SSL attributes and their original formatting as
    // closely as possible: rebuild from the original rawInner by deleting only the legacy attr pairs.
    let newInner = c.rawInner;
    for (const a of attrs) {
      if (!SSL_ATTR_MAP[a.name]) continue;
      // delete the exact "name=quote...quote" occurrence (with surrounding whitespace collapse)
      const del = new RegExp(`\\s*${a.name}\\s*=\\s*(?:"[^"]*"|'[^']*')`);
      newInner = newInner.replace(del, '');
    }
    const indent = (xml.slice(0, c.start).match(/(^|\n)([ \t]*)$/) || [,,''])[2] || '';
    const childIndent = indent + '    ';
    const hostOpen = `<SSLHostConfig${hostAttrs.length ? ' ' + hostAttrs.join(' ') : ''}>`;
    const certEl = `<Certificate ${certAttrs.join(' ')} />`;
    const replacement =
      `<Connector${newInner.replace(/\s+$/,'')}>\n` +
      `${childIndent}${hostOpen}\n` +
      `${childIndent}    ${certEl}\n` +
      `${childIndent}</SSLHostConfig>\n` +
      `${indent}</Connector>`;
    edits.push({ span: [c.start, c.bodyEnd], replacement, movedNames, identity, insertedEls: ['SSLHostConfig','Certificate'] });
    anyEligible = true;
  }

  if (anyBlocked && !anyEligible) return { outcome: 'MANUAL_REVIEW', reason: 'SSL config unsupported/mixed/ambiguous', blockedConnectors: blocked };
  if (!anyEligible && anyAlready) return { outcome: 'ALREADY_APPLIED', reason: 'documented structure already present, legacy attrs absent' };
  if (!anyEligible) return { outcome: 'NOT_APPLICABLE', reason: 'no eligible legacy SSL connector' };
  // Partial migration (some eligible, some blocked): per B4.4 the whole server.xml is ONE atomic
  // transaction. We transform the eligible (independent) connector spans and surface the blocked
  // connectors as structured residue (blockedConnectors[], identity-only) so the executor can emit
  // one manualReview[] item per blocked connector AFTER the verified write — never a silent
  // half-migration. The `blocked` array was populated during classification above.

  // 3) Apply non-overlapping span edits right-to-left so indices stay valid; prove preservation.
  edits.sort((a, b) => a.span[0] - b.span[0]);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].span[0] < edits[i-1].span[1]) return { outcome: 'MANUAL_REVIEW', reason: 'overlapping edit spans — refusing to write' };
  }
  let out = xml;
  for (let i = edits.length - 1; i >= 0; i--) {
    const [s, e] = edits[i].span;
    out = out.slice(0, s) + edits[i].replacement + out.slice(e);
  }
  // Preservation proof (F2): everything OUTSIDE the authorized edit spans must be byte-identical.
  // We capture the original's outside-text, and compute where each replacement landed in `out`
  // (newSpans) by walking the edits left-to-right and accumulating the per-edit length delta.
  // The validator reconstructs the candidate's outside from newSpans and asserts byte equality
  // with _outsideOrig — proving ONLY the chosen spans changed (unrelated connectors included).
  const outsideOrig = sliceOutside(xml, edits.map(e => e.span));
  const sortedEdits = [...edits].sort((a, b) => a.span[0] - b.span[0]);
  const newSpans = [];
  let delta = 0;
  for (const ed of sortedEdits) {
    const [s, e] = ed.span;
    const ns = s + delta;
    const ne = ns + ed.replacement.length;
    newSpans.push([ns, ne]);
    delta += ed.replacement.length - (e - s);
  }
  return {
    outcome: 'TRANSFORMED',
    content: out,
    movedAttrNames: Array.from(new Set(edits.flatMap(e => e.movedNames))),
    insertedElements: ['SSLHostConfig', 'Certificate'],
    connectorIdentity: edits.map(e => e.identity).join('; '),
    editSpans: edits.map(e => e.span),
    newSpans,
    blockedResidue: anyBlocked,
    blockedConnectors: blocked,     // [{ identity, reason }] — identity = port value only, secret-safe
    _outsideOrig: outsideOrig,
  };

  function sliceOutside(s, spans) {
    const sorted = [...spans].sort((a,b)=>a[0]-b[0]);
    let idx = 0, acc = '';
    for (const [a,b] of sorted) { acc += s.slice(idx, a); idx = b; }
    acc += s.slice(idx);
    return acc;
  }
}
```

**4.7.validate — `validateSslResult(original, candidate, edit, postWrite)`: structural + preservation, fail-closed.**

```javascript
// Complete in-process XML well-formedness scanner (F1). No external parser, no DOMParser/xml2js/
// xmllint (B3 forbids them). It is a hand-written recursive-descent tokenizer — it does NOT rely on
// bracket counting or a single regex. It proves: balanced + correctly-nested elements, terminated
// tags, valid attribute quoting, and NO duplicate attribute names on any element. Returns
// { ok:true } or { ok:false, reason } (reason carries element/attr NAMES only — never values).
function checkWellFormed(xml) {
  const n = xml.length;
  let i = 0;
  const stack = [];
  const NAME = /[A-Za-z_:][\w:.-]*/y;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) break;
    // Text between tags: a stray '>' in character data is malformed XML.
    if (xml.slice(i, lt).indexOf('>') !== -1) return { ok: false, reason: "stray '>' in text content" };
    i = lt;
    // Comments / CDATA / processing instructions / DOCTYPE — skip inert constructs wholesale.
    if (xml.startsWith('<!--', i)) { const e = xml.indexOf('-->', i + 4); if (e === -1) return { ok: false, reason: 'unterminated comment' }; i = e + 3; continue; }
    if (xml.startsWith('<![CDATA[', i)) { const e = xml.indexOf(']]>', i + 9); if (e === -1) return { ok: false, reason: 'unterminated CDATA' }; i = e + 3; continue; }
    if (xml.startsWith('<?', i)) { const e = xml.indexOf('?>', i + 2); if (e === -1) return { ok: false, reason: 'unterminated processing instruction' }; i = e + 2; continue; }
    if (xml.startsWith('<!', i)) { const e = xml.indexOf('>', i + 2); if (e === -1) return { ok: false, reason: 'unterminated declaration' }; i = e + 1; continue; }
    // Closing tag </name>
    if (xml.startsWith('</', i)) {
      i += 2; NAME.lastIndex = i; const nm = NAME.exec(xml);
      if (!nm || nm.index !== i) return { ok: false, reason: 'invalid closing-tag name' };
      i = NAME.lastIndex;
      while (i < n && /\s/.test(xml[i])) i++;
      if (xml[i] !== '>') return { ok: false, reason: 'unterminated closing tag' };
      i++;
      const top = stack.pop();
      if (top !== nm[0]) return { ok: false, reason: `mismatched/misnested tag: expected </${top || '∅'}> got </${nm[0]}>` };
      continue;
    }
    // Opening (or self-closing) tag <name attrs...>
    i += 1; NAME.lastIndex = i; const nm = NAME.exec(xml);
    if (!nm || nm.index !== i) return { ok: false, reason: "stray or invalid '<'" };
    i = NAME.lastIndex;
    const seen = new Set();
    while (true) {
      while (i < n && /\s/.test(xml[i])) i++;
      if (i >= n) return { ok: false, reason: 'unterminated tag' };
      const ch = xml[i];
      if (ch === '>') { i++; stack.push(nm[0]); break; }
      if (ch === '/' && xml[i + 1] === '>') { i += 2; break; } // self-closing — do not push
      // Must be an attribute: name (=) "value" | 'value'
      NAME.lastIndex = i; const an = NAME.exec(xml);
      if (!an || an.index !== i) return { ok: false, reason: 'invalid attribute syntax' };
      i = NAME.lastIndex;
      if (seen.has(an[0])) return { ok: false, reason: `duplicate attribute name: ${an[0]}` };
      seen.add(an[0]);
      while (i < n && /\s/.test(xml[i])) i++;
      if (xml[i] !== '=') return { ok: false, reason: `attribute '${an[0]}' missing '='/value (unquoted?)` };
      i++;
      while (i < n && /\s/.test(xml[i])) i++;
      const q = xml[i];
      if (q !== '"' && q !== "'") return { ok: false, reason: `attribute '${an[0]}' value not quoted` };
      const close = xml.indexOf(q, i + 1);
      if (close === -1) return { ok: false, reason: `attribute '${an[0]}' has unterminated quote` };
      if (xml.slice(i + 1, close).indexOf('<') !== -1) return { ok: false, reason: `attribute '${an[0]}' value contains '<'` };
      i = close + 1;
    }
  }
  if (stack.length) return { ok: false, reason: `unclosed element(s): ${stack.join(', ')}` };
  return { ok: true };
}

function validateSslResult(original, candidate, edit, postWrite = false) {
  // (a) COMPLETE in-process XML well-formedness (F1): NOT a bracket count, NOT a regex token test,
  //     NOT an external parser (B3 forbids DOMParser/xml2js/xmllint). `checkWellFormed` is a small
  //     recursive-descent tokenizer that walks the whole document, maintains an element stack, and
  //     fails closed on: mismatched/misnested/unclosed tags, stray '<' or '>', unterminated tags,
  //     unquoted/invalid attribute syntax, and DUPLICATE attribute names on any element. This proves
  //     the COMPLETE prepared document is well-formed before any write — a misnested pair like
  //     <a><b></a></b> or a duplicate generated Certificate attribute is rejected here.
  const wf = checkWellFormed(candidate);
  if (!wf.ok) return { ok: false, reason: `malformed XML: ${wf.reason}` };
  const mask = candidate
    .replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, (m) => ' '.repeat(m.length));

  // (b) Each eligible connector now has at least one SSLHostConfig and one Certificate inserted,
  //     each a properly paired/closed element, and the legacy attrs are gone from those connectors.
  const certCount = (mask.match(/<Certificate\b/g) || []).length;
  const hostOpenCount = (mask.match(/<SSLHostConfig\b/g) || []).length;
  const hostCloseCount = (mask.match(/<\/SSLHostConfig>/g) || []).length;
  const expected = (edit.newSpans || edit.editSpans || []).length;
  if (certCount < expected || hostOpenCount < expected) return { ok: false, reason: 'inserted SSL elements missing' };
  if (hostOpenCount !== hostCloseCount) return { ok: false, reason: 'SSLHostConfig not properly paired/closed' };
  // Legacy attrs must be gone from the connectors WE EDITED. A blocked connector that we
  // deliberately preserved (partial migration) may legitimately still carry legacy attrs, so the
  // check is scoped to the edited spans (edit.newSpans) — never to the whole document.
  const editedRanges = Array.isArray(edit.newSpans) ? edit.newSpans : [];
  const inEditedSpan = (pos) => editedRanges.some(([a, b]) => pos >= a && pos < b);
  for (const n of LEGACY_ATTRS) {
    const connOpen = /<Connector\b[^>]*>/g; let m;
    while ((m = connOpen.exec(mask))) {
      if (!inEditedSpan(m.index)) continue; // preserved/blocked connector — not our concern
      if (new RegExp(`\\b${n}\\s*=`).test(m[0])) return { ok: false, reason: `legacy attr ${n} still on an edited Connector` };
    }
  }

  if (edit._outsideOrig != null && Array.isArray(edit.newSpans)) {
    // Preservation (F2): everything OUTSIDE the authorized edit spans must be byte-identical to
    // the original's outside-text. Reconstruct the candidate's outside from edit.newSpans (where
    // our replacements landed) and compare it to edit._outsideOrig byte-for-byte. Proves ONLY the
    // chosen spans changed: a mutated byte inside a NON-edited connector, or anywhere outside an
    // edit span, is detected. In-process only; no shell, no parser.
    const sliceOutsideLocal = (s, spans) => {
      const sorted = [...spans].sort((a, b) => a[0] - b[0]);
      let idx = 0, acc = '';
      for (const [a, b] of sorted) { acc += s.slice(idx, a); idx = b; }
      acc += s.slice(idx);
      return acc;
    };
    if (sliceOutsideLocal(candidate, edit.newSpans) !== edit._outsideOrig) {
      return { ok: false, reason: 'content outside the authorized edit spans changed - preservation violated' };
    }
  } else if (edit._outsideOrig != null) {
    return { ok: false, reason: 'preservation evidence (newSpans) missing - cannot prove span-scoped preservation' };
  }
  return { ok: true };
}
```

**4.7 rules (binding):**
- **Idempotence** — `ALREADY_APPLIED` when the documented `SSLHostConfig`/`Certificate` structure is present AND the legacy attrs are absent AND nothing contradictory exists. A second run produces no write, no duplicate `SSLHostConfig`/`Certificate`, no reinserted legacy attrs.
- **Partial migration** — eligible connectors are transformed; unsupported/already-migrated connectors are preserved untouched; residual needs recorded in `manualReview`. The file is written once, atomically, or not at all.
- **No secrets** — `provenance[]`/`manualReview[]` carry element names, attribute **names**, and connector **identity** (`port`) only. Keystore paths, passwords, aliases, and `${...}` placeholders are NEVER emitted, logged, or passed to a shell. The in-process `fp()` is the only thing derived from content and it is never surfaced.
- **No deploy** — `TOMCAT_OVERLAY` sources are transformed in place but a manual deployment TODO is always recorded; B4 never applies overlay content to the runtime.
- **Reuse, don't duplicate** — the planned SSL `customCodeIssues[]` item (matched by `sectionTitle`/`fileClass`) is the single trigger; no second SSL scan, no parallel action list, no new public status enum (statuses ride on `provenance[].status`).
- **Path confinement + TOCTOU (honest limitation)** — the candidate file AND every authorized `tomcatSources[]` root are realpath-resolved at execution time and containment is checked by path **components** (never a textual prefix), so a symlinked file/root, a `..` traversal, or a sibling directory sharing a name prefix cannot escape the authorized writable roots. A re-resolve + re-authorize + fingerprint recheck runs immediately before the atomic rename to catch a symlink/path swap in the capture→write window, and the temp-file+rename stays inside the re-authorized directory. This NARROWS but does not fully eliminate the inherent filesystem TOCTOU race (resolution and rename are not a single atomic syscall under this tool contract): an adversary with write access to the directory who swaps a path component in the sub-millisecond window between the final recheck and the `mv` could still redirect it. B4 does not claim to defeat a local attacker already holding write access to the Tomcat config directory — it defends against misconfiguration, stale/dangling symlinks, and accidental escapes, and fails closed on every detectable anomaly.

### Step 5: Return (NO commit)

```javascript
return {
  filesModified,
  rulesDerived: rules.length,
  rulesApplied: provenance.length,
  changesApplied,
  manualReview,   // [{ file, issue, docHref, docSection }]
  provenance,     // [{ file, oldPattern, newPattern, kind, docHref, docSection }]
                  //   Tomcat SSL (B4) entries additionally carry: status (TRANSFORMED|ALREADY_APPLIED|FAILED),
                  //   connectorIdentity, attributesMoved[] (NAMES only), elementsInserted[], validation,
                  //   rollback, overlayDeploymentRequired — secret-safe evidence for B5. No raw values ever.
  errors: []
  // NOTE: no gitCommits — the orchestrator's per-release ccv2-update-transform-dynamic loop makes the single per-release commit.
};
```
