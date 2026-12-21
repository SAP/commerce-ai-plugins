## Implementation

### phase-ccv2-update-analyze-commerce-codebase-0: Read Update Rules (updateType-aware)

```javascript
// Read the UPDATE_ANALYSIS.md generated/updated by ccv2-update-read-release-notes
const updateRules = await read(`${commerceRoot}/update-artifacts/UPDATE_ANALYSIS.md`);

// Extract resolvedVersions from the "## Resolved Target Versions" table written by ccv2-update-read-release-notes.
// This is the single source of truth for all target library versions — do NOT hardcode versions here.
function parseResolvedVersions(analysisContent) {
  const section = analysisContent.match(/## Resolved Target Versions[\s\S]*?(?=\n## |\n---|\Z)/);
  if (!section) return null;
  const rows = [...section[0].matchAll(/\| ([^\|]+) \| ([^\|]+) \|/g)].slice(1); // skip header
  // Strict semver cleaner — every value in the table is a library version destined
  // for a pom.xml/build.gradle <version> tag, so rejects anything not dotted.
  const cleanVersion = (v) => {
    const m = v.trim().match(/[0-9]+(?:\.[0-9]+)*(?:[.-][A-Za-z0-9]+)*/);
    return m ? m[0] : null;
  };
  const map = {};
  for (const [, lib, ver] of rows) {
    map[lib.trim()] = ver;
  }
  return {
    // Core libraries
    jakartaServletApi:    cleanVersion(map['jakarta.servlet:jakarta.servlet-api']         || ''),
    jakartaAnnotationApi: cleanVersion(map['jakarta.annotation:jakarta.annotation-api']   || ''),
    jakartaPersistenceApi:cleanVersion(map['jakarta.persistence:jakarta.persistence-api'] || ''),
    jakartaValidationApi: cleanVersion(map['jakarta.validation:jakarta.validation-api']   || ''),
    springFramework:      cleanVersion(map['org.springframework:spring-framework']        || ''),
    springSecurity:       cleanVersion(map['org.springframework.security:spring-security']|| ''),
    tomcat:               cleanVersion(map['org.apache.tomcat:tomcat']                    || ''),
    // Search — Solr rows grouped by validity class.
    // Backward-compat keys mirror solr.target.* (the compatibility baseline).
    // phase-ccv2-update-analyze-commerce-codebase-2.6 uses source.* for the effective-source resolution path when
    // manifest.solrVersion is absent.
    solr: {
      latest:     cleanVersion(map['search:solr-latest']     || ''),
      default:    cleanVersion(map['search:solr-default']    || ''),
      deprecated: cleanVersion(map['search:solr-deprecated'] || ''),
      target: {
        latest:     cleanVersion(map['search:solr-latest']     || ''),
        default:    cleanVersion(map['search:solr-default']    || ''),
        deprecated: cleanVersion(map['search:solr-deprecated'] || ''),
      },
      source: {
        latest:     cleanVersion(map['search:solr-source-latest']     || ''),
        default:    cleanVersion(map['search:solr-source-default']    || ''),
        deprecated: cleanVersion(map['search:solr-source-deprecated'] || ''),
      },
    },
    // Additional libraries mentioned in the upgrade guide prose (Tika/Chart.js)
    tika:                 cleanVersion(map['org.apache.tika:tika'] || ''),
    chartJs:              cleanVersion(map['chart.js']              || ''),
  };
}
const resolvedVersions = parseResolvedVersions(updateRules);
// A partial resolvedVersions is normal now — Solr rows may not all be present,
// and TPC doesn't list Tika/Chart.js for most minors. Warn only when the *core*
// library set is incomplete, since ccv2-update-transform-dynamic's dependency rules depend on those
// and would fail without them.
const coreKeys = ['jakartaServletApi', 'jakartaAnnotationApi', 'jakartaPersistenceApi',
                  'jakartaValidationApi', 'springFramework', 'springSecurity', 'tomcat'];
const missingCore = resolvedVersions
  ? coreKeys.filter(k => resolvedVersions[k] == null)
  : coreKeys;
if (missingCore.length > 0) {
  console.warn(`⚠️  Missing core resolved versions: ${missingCore.join(', ')} — transformation skills will lack version targets. Check ccv2-update-read-release-notes output.`);
}

// --- Raw-doc inputs for the phase-ccv2-update-analyze-commerce-codebase-5.6 completeness sweep ---------------------
// The coverage sweep scans the RAW update_releases Markdown docs (not UPDATE_ANALYSIS.md),
// so it needs the plugin's docs path + the release→href map produced by ccv2-update-read-release-notes.
if (!process.env.CLAUDE_PLUGIN_ROOT) {
  return { error: "CLAUDE_PLUGIN_ROOT not set — cannot locate update_releases for the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep." };
}
const releaseNotesPath = `${process.env.CLAUDE_PLUGIN_ROOT}/update_releases`;

// docsPerRelease ("2211-jdk21.N" → [href,...]) and releasesInRange come from
// version-update-metadata.json (written by phase-ccv2-update-read-release-notes-5).
let docsPerRelease = {};
let releasesInRange = input.releasesInRange || [];
// B5: compound Tomcat resolution ({source,target,status,provenance,...}) is written
// into version-update-metadata.json by ccv2-update-read-release-notes. parseResolvedVersions()
// above reconstructs ONLY the scalar `tomcat` (bare TARGET) from the UPDATE_ANALYSIS.md
// TPC table — it does NOT carry the compound object. The Tomcat projection (phase-ccv2-update-analyze-commerce-codebase-5.9)
// needs source/status/provenance, so read the compound value here from the metadata JSON.
// Never re-derive it, never infer source from the target install. null when absent/legacy.
let metaTomcatResolution = null;
try {
  const meta = JSON.parse(await read(`${commerceRoot}/update-artifacts/version-update-metadata.json`));
  docsPerRelease = meta.docsPerRelease || {};
  metaTomcatResolution = meta.resolvedVersions?.tomcatResolution || null;
  if (!releasesInRange.length) {
    // metadata stores minors as ints; normalize to full "<base>.N" tags used everywhere else.
    // Derive the base from an existing docsPerRelease key (a full tag like "2211-jdk21.4"),
    // else from the input targetVersion — never a hardcoded generation.
    const _tagKey = Object.keys(docsPerRelease).find(k => /\.\d+$/.test(k));
    const _base = _tagKey ? _tagKey.replace(/\.\d+$/, '')
                          : (typeof targetVersion === 'string' ? targetVersion.replace(/\.\d+$/, '') : null);
    releasesInRange = (meta.releasesInRange || []).map(n =>
      (typeof n === 'number' && _base) ? `${_base}.${n}` : n);
  }
} catch (e) {
  console.warn(`⚠️  version-update-metadata.json unreadable (${e.message}) — phase-ccv2-update-analyze-commerce-codebase-5.6 will have no raw docs to scan; completeness backstop degraded.`);
}

// --- Doc-signal gating (deprecated-extension detection only) ------------------
// Only the `deprecatedExt` signal is computed here, used by phase-ccv2-update-analyze-commerce-codebase-5
// (Identify Deprecated / Removed Extensions), because "which OOTB extensions a release
// removes" is a release-level fact the phase-5.6 sweep's identifier-grep cannot infer on
// its own. All other detection flows through the phase-5.6 coverage sweep.
//
// This helper scans each in-range release's raw docs ONCE (reusing the same
// docsPerRelease Markdown docs + segmenter the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep uses) and returns
// the EARLIEST in-range release whose docs mandate extension removal (or null if none).
//
// SAFETY NET: `ccv2-update-transform-dynamic` re-derives every rule from the docs at apply time and
// applies a doc-mandated rule even if the plan array missed it. So a false-negative here
// under-REPORTS in the plan/report but does NOT cause an under-transformation — the
// engine is the backstop.

// Signal phrase for the one remaining category. Matches the *documentation's* wording
// (what SAP writes when a release removes/deprecates an extension), NOT customer code.
// Kept deliberately broad (case-insensitive) so a release that mandates it is not missed.
const CATEGORY_DOC_SIGNALS = {
  deprecatedExt:  /\b(removed|deprecat\w+)\b.*\bextension\b|\bextension\b.*\b(removed|deprecat\w+)\b|installer\s+recipe/i,
};

// Returns { deprecatedExt: "2211-jdk21.N"|null }
// Earliest in-range release (ascending) whose docs match the signal wins.
async function computeDocSignals() {
  const signals = { deprecatedExt: null };
  const ascending = [...releasesInRange].sort((a, b) => {
    const na = parseInt(String(a).replace(/.*\./, ''), 10);
    const nb = parseInt(String(b).replace(/.*\./, ''), 10);
    return na - nb;
  });
  for (const release of ascending) {
    const hrefs = docsPerRelease[release] || [];
    if (!hrefs.length) continue;
    let blob = '';
    for (const href of hrefs) {
      // Uses the shared chunked reader `loadDoc(href)` + `docCache` defined in the
      // phase-ccv2-update-analyze-commerce-codebase-5.6 sweep. IMPLEMENTATION NOTE: `loadDoc`/`docCache` must be hoisted to
      // this (phase-ccv2-update-analyze-commerce-codebase-0) scope so both this gate and the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep share one cache —
      // define them once here and reference them in 5.6, rather than redefining. Every
      // doc read here is cached, so 5.6 pays no second read cost.
      blob += await loadDoc(href) + '\n';
    }
    for (const cat of Object.keys(signals)) {
      if (signals[cat] === null && CATEGORY_DOC_SIGNALS[cat].test(blob)) {
        signals[cat] = release;   // first (earliest) release that mandates it
      }
    }
  }
  return signals;
}
const docSignals = await computeDocSignals();

// Log the resolved gating so the plan/report is auditable.
for (const [cat, rel] of Object.entries(docSignals)) {
  console.log(`[DOC-GATE] ${cat}: ${rel ? `mandated at ${rel}` : 'NOT mandated by any in-range release → skipped'}`);
}

// The deprecated-extension phase runs iff an in-range release's docs mandate it.
// `updateType` is only an OBSERVATION (does the range cross the JDK17→21 boundary?)
// used for logging/report framing — it gates NO detector.
const mandated = (cat) => docSignals[cat] !== null;

// Shared accumulator for every PRESERVED .jar/.class discovered across ALL sources
// (customize, Solr, Tomcat). De-dup is by physical `file` path so the same artifact
// is never recorded twice. The plan's top-level `binaryFindings[]` is this array.
const binaryFindings = [];
```

### phase-ccv2-update-analyze-commerce-codebase-1: Scan Codebase

Discover custom extensions using three independent signals and cross-validate them:

**Signal A — filesystem**: Find all `extensioninfo.xml` files under `{codebasePath}`. Each parent directory is a custom extension.
```bash
find {codebasePath} -name "extensioninfo.xml" -type f
```

**Signal B — `localextensions.xml`**: Locate the file by name rather than assuming a fixed path — `find <commerceRoot> -maxdepth 6 -name localextensions.xml | grep -v update-artifacts | head -1` (resolves regardless of whether the layout has a `hybris/` segment). Extract all `<extension name="..."/>` entries whose path resolves into `bin/custom/` (not `bin/platform/` or `bin/modules/`).

**Signal C — directory structure**: List all directories directly under `{codebasePath}` that contain at least one `.java` file in a `src/` subtree. These are leaf-level extension candidates.

**Cross-validation rule**: The authoritative list is the intersection of A and B — extensions that both have an `extensioninfo.xml` on disk *and* are registered in `localextensions.xml`. Extensions in A but not B are present in the filesystem but not active; note them but don't include in the update scope. Extensions in B but not A indicate a config pointing to a missing directory — flag as an error. Signal C is used to catch edge cases where `extensioninfo.xml` is missing; if C finds extensions not in A, investigate before excluding.

**Signal D** — Every extension under `bin/custom` is in scope. Do **not** exclude any extension on the basis of its `extensioninfo.xml` coremodule `packageroot` (or any `de.hybris.platform.*` / `com.sap.*` prefix), its name, or any similar heuristic — an extension living under `bin/custom` is a customer-owned extension and must be handled regardless of its namespace. The only exclusion rule is the A∩B cross-validation above (filesystem presence ∩ `localextensions.xml` registration).

**Signal E — dependency graph + build order (`<requires-extension>`)**: once the in-scope custom extension list is final (A∩B), parse each extension's `extensioninfo.xml` for its declared dependencies and compute a **build order** so later phases (and `ccv2-update-fix-build-errors`) can resolve errors leaf-dependency-first — a dependent extension often fails only because the extension it requires hasn't been fixed yet.
```bash
# For each in-scope extension dir, read its declared required extensions:
grep -oE 'requires-extension name="[^"]*"' "{extDir}/extensioninfo.xml" | sed -E 's/.*name="([^"]*)".*/\1/'
```

- Keep only edges whose target is **another in-scope custom extension**. Drop edges to anything not in the custom list (platform/modules extensions) — those are supplied pre-built by the platform and never gate our fix order.
- **Topological sort (Kahn's algorithm, leaf/no-deps first):** compute in-degrees from the edge set, repeatedly emit any node whose remaining dependencies are all already emitted.

  ```
  order = []; pending = {all in-scope exts}
  while pending not empty:
    ready = [e in pending where every dep(e) is in order]   # deps within-scope only
    if ready is empty:            # cycle — do not fail
      note "dependency cycle among: " + join(pending)
      order += pending in discovery order; break
    order += sort(ready) ; pending -= ready
  ```
- On a **cycle**, do NOT hard-stop (Ant tolerates orderings the analyzer shouldn't reject): append the cycle members in discovery order and add a note to `manualReviewItems[]` (e.g. `"Extension dependency cycle among: A, B — build order fell back to discovery order"`).
- Write the result to the plan `summary`:
  - `buildOrder`: the ordered array of in-scope extension names (leaf-first).
  - `extensionDependencies`: `{ ext: [requiredInScopeExt, …] }` (in-scope edges only), for reviewer/report.
- Log one transparency line, e.g. `[BUILD ORDER] leafExt → midExt → rootExt (N in-scope, M edges, cycles: none)`.


```bash
# Count Java files
find {codebasePath} -name "*.java" | wc -l

# Count XML files
find {codebasePath} -name "*.xml" | wc -l
```

### Additional source roots — customize sources

The orchestrator passes a **`customizeSources[]`** list of deterministically-discovered customization sources. For each entry decide behavior from `processingMode`:

| `processingMode` | Source types | Behavior |
|------------------|--------------|----------|
| `TRANSFORM_AND_APPLY` | `STANDARD_CONFIG_CUSTOMIZE` (`${CONFIG_DIR}/customize`) | Walk as a second source root, run the same detection passes as `bin/custom`, push items into the same change arrays. Binaries do NOT enter change arrays — record in `binaryFindings[]`. |
| `TRANSFORM_AND_REPORT` | `CUSTOMIZE_OVERLAY` (`_CUSTOMIZE_`) | Same walk and same detection as above. Binaries → `binaryFindings[]`. **No `ant customize` executed by orchestrator** — pure transform + report. |
| `REPORT_ONLY` | `ENV_CUSTOMIZE` (`env/<env>/customize`) | **Do NOT transform.** Do NOT push into any change array. Inventory files and populate `envInventory[]` and `binaryFindings[]` (informational only). |

Skip Signals A–D for all customize sources — they are not extension trees (no `extensioninfo.xml`, no `localextensions.xml` entry). For transformable sources walk directly:

```bash
find "{source.path}" -type f \( -name "*.java" -o -name "*.xml" -o -name "*.properties" \) | grep -v update-artifacts
```

Feed the returned files through the **same detection channel** used for `bin/custom` (the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep, plus any `pom.xml`/`build.gradle` dependency extraction under it). Push the resulting items into the **same change arrays** (`customCodeIssues`, `dependencyChanges`, `deprecatedExtensions`). Each transformable-source item:

- carries its actual file path (so `ccv2-update-transform-dynamic` processes it with no contract change), and
- carries a `release` stamp (same attribution as `bin/custom` items — the sweep stamps it from the doc swept), and
- is tagged with a **`sourceRoot`** derived from the discovered `type`:
  - `STANDARD_CONFIG_CUSTOMIZE` → `sourceRoot: "config-customize"`
  - `CUSTOMIZE_OVERLAY` → `sourceRoot: "customize"`
  - `bin/custom` items default to `sourceRoot: "custom"`.

**Never invent a new compatibility rule for customize sources.** Existing analyzer rules are authoritative — the same rule that fires against `bin/custom/**` fires against eligible files under `${CONFIG_DIR}/customize` or `_CUSTOMIZE_`.

When `customizeSources` is omitted or empty, this sub-section is a no-op — only `bin/custom` is scanned.

#### Binary policy (all customize sources)

For every file under any customize source whose extension is `.jar` or `.class`:

- **Never** decompile, rewrite, patch, or replace the file.
- Do NOT push it into any change array (change arrays are for source/config transformations only).
- Emit one entry into `binaryFindings[]`:

```json
{
  "file": "<absolute path>",
  "source": "<STANDARD_CONFIG_CUSTOMIZE|CUSTOMIZE_OVERLAY|ENV_CUSTOMIZE>",
  "sourceRoot": "<config-customize|customize|env-customize>",
  "type": "jar|class",
  "action": "PRESERVED",
  "compatibility": "UNKNOWN",
  "manualReview": true,
  "metadata": { "sizeBytes": <int>, "sha256": "<hex>", "manifest": "<optional first-lines>" },
  "todo": "Validate compatibility manually with the artifact owner/vendor."
}
```

Allowed inspection: filename/version, manifest metadata, byte hashing (SHA-256), class major-version metadata. Forbidden: decompilation, byte-patching, automatic replacement, automatic download of a newer version. `compatibility: "INCOMPATIBLE_CONFIRMED"` is only ever set when an existing analyzer rule provides deterministic evidence — otherwise it stays `UNKNOWN`.

`binaryFindings[]` is NOT an expected-source-transformations list. The ccv2-update-reviewer MUST NOT treat these entries as changes that should have been applied.

#### Env customize inventory

For every file under an `ENV_CUSTOMIZE` source (`env/<env>/customize`), inventory only — no transformation, no copy, no application:

```json
{
  "file": "<absolute path>",
  "source": "ENV_CUSTOMIZE",
  "sourceRoot": "env-customize",
  "sizeBytes": <int>,
  "sha256": "<hex>",
  "isBinary": true|false
}
```

Push into `envInventory[]`. Binaries additionally get a `binaryFindings[]` entry as above (with `source: "ENV_CUSTOMIZE"`). Emit **one** manual-review TODO per env source in `manualReviewItems[]`:

```json
{
  "source": "ENV_CUSTOMIZE",
  "path": "<env source path>",
  "reason": "Environment-specific customization detected; migration/application lifecycle is project/environment-specific.",
  "action": "NOT PERFORMED",
  "todo": "Review this environment-specific customization manually and apply the changes according to the project's deployment process."
}
```

Env files never enter `dependencyChanges`, `deprecatedExtensions`, or `customCodeIssues`.

#### Project-specific lifecycle evidence (informational)

While walking a `CUSTOMIZE_OVERLAY` source, statically detect (for reporting only) any of:

- `<target name="customize_local"` in a nearby `buildcallbacks.xml`
- shell/CI scripts referencing `_CUSTOMIZE_` by name
- a `copy`/`move` macro whose source path resolves inside `_CUSTOMIZE_`

If found, record in `projectSpecificApplication[]`:

```json
{
  "source": "CUSTOMIZE_OVERLAY",
  "sourcePath": "<overlay path>",
  "evidence": "<one-line description>",
  "definition": "<file where evidence was found>",
  "automaticExecution": "NOT PERFORMED",
  "todo": "Validate and execute the project's customization/application procedure manually after the upgraded overlay has been reviewed."
}
```

**Do NOT execute the detected target.** This is a lightweight static hint — not an Ant interpreter. A `buildcallbacks.xml` located *inside* a customize source is itself a normal configuration file and may be transformed by the standard rules; the restriction is only against executing customer-specific lifecycle targets.

#### Cross-source duplicate detection

After walking all customize sources, compute duplicates by **relative path within each source's root**. For every relative path that occurs in more than one source:

- Compute SHA-256 of each copy.
- If all hashes match → `IDENTICAL_DUPLICATE`.
- If hashes differ → `CONFLICTING_DUPLICATE`.

Emit into `duplicateFindings[]`:

```json
{
  "relativePath": "<path relative to each source root>",
  "kind": "IDENTICAL_DUPLICATE|CONFLICTING_DUPLICATE",
  "occurrences": [
    { "source": "STANDARD_CONFIG_CUSTOMIZE", "path": "<abs>", "sha256": "<hex>" },
    { "source": "CUSTOMIZE_OVERLAY",         "path": "<abs>", "sha256": "<hex>" }
  ],
  "action": "REPORT",
  "manualAction": "<only for CONFLICTING_DUPLICATE: manual review required — do not merge or pick a winner>"
}
```

**Never** delete either copy, merge, or invent precedence. A conflict that only involves project-specific/report-only sources does not by itself block standard `ant customize` on `STANDARD_CONFIG_CUSTOMIZE`.

### Code-change detection — all categories via the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep

All code-change detection flows through the **phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep**: it reads each in-range release's raw `update_releases` docs, derives scan patterns at runtime, and routes every doc-mandated code change into `customCodeIssues[]` stamped with `release` + `sectionTitle` + `fileClass`. There are no hardcoded category tables.

- **Namespace cutover** — the sweep surfaces the mandated packages from the release's docs (e.g. `migrating-from-javax-to-jakarta.md`). No baked-in package list.
- **Framework / security API** — the sweep surfaces the mandated symbols from the docs. `classifyChange()` applies an identifier-targeted `high` severity override for `HttpServletRequestWrapper` (see 5.6), so a custom request-wrapper the docs mention lands as a high-severity `customCodeIssues` item for `ccv2-update-transform-dynamic` to apply the `isIncludeDispatch()` guard. No baked-in symbol list.
- **Tomcat SSL** — a `server.xml` hit is tagged `fileClass: "tomcat-config"` and carries the doc's `sectionTitle`; transform-dynamic Step 4.7 filters SSL work by `sectionTitle` regex OR `fileClass === 'tomcat-config'`. No category tag, no dedicated SSL scanner, no `keystoreFile` grep here.

### phase-ccv2-update-analyze-commerce-codebase-4: Analyze Dependencies (always — every release may bump versions)

**Reference**: `UPDATE_ANALYSIS.md` per-release blocks (`### Release 2211-jdk21.N`) and the `## Resolved Target Versions` table. Dependency bumps are NOT gated on/off — any release in range may bump a library — but each bump is attributed to the release whose docs state it (the same descending walk-back the version resolver uses).

Check `pom.xml` and `build.gradle` for library coordinates the release docs name as bumped or replaced. Versions come from `resolvedVersions` (parsed from the docs); there is no hardcoded library list.

### phase-ccv2-update-analyze-commerce-codebase-4.6: Inventory Tomcat Configuration Sources (read-only)

The orchestrator passes a **`tomcatSources[]`** list of deterministically-discovered, canonically-deduplicated Tomcat configuration sources (three logical types — see the Input section). This sub-phase is **purely a read-only inventory**: it enumerates files under each authorized source root and serializes the result into `summary.tomcatSources[]`. It does **not** transform anything and does **not** make processing-mode decisions beyond carrying through the values the orchestrator already assigned.

**This sub-phase is NOT an SSL scanner and does not read `server.xml` contents.** Tomcat SSL migration is planned when the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep surfaces a `server.xml` hit (tagged `fileClass: "tomcat-config"`) from a release whose docs mandate the connector change — not by any dedicated scanner. phase-ccv2-update-analyze-commerce-codebase-4.6 may *enumerate* a `server.xml` filename in `inventoryFiles[]`, but never inspects its contents and never emits a change entry.

When `tomcatSources` is omitted or empty, this sub-phase is a no-op and `summary.tomcatSources[]` is `[]`.

```javascript
// phase-ccv2-update-analyze-commerce-codebase-4.6 — read-only Tomcat inventory. Bounded to each authorized root;
// symlink targets outside the root are NEVER traversed or hashed.
const tomcatSourcesOut = [];
for (const src of (tomcatSources || [])) {
  const root = src.canonicalPath || src.path;
  // `-type f` only (never -L): a symlink whose target lies outside `root`
  // is not followed. `-path "${root}/*"` keeps enumeration inside the root.
  const listed = (await bash({
    command: `find "${root}" -maxdepth 8 -type f -path "${root}/*" ` +
             `2>/dev/null | grep -vE 'migration-backups|update-backups' || true`
  })).stdout.split('\n').map(s => s.trim()).filter(Boolean);

  const inventoryFiles = [];
  for (const abs of listed) {
    const rel = abs.startsWith(root + '/') ? abs.slice(root.length + 1) : abs;
    inventoryFiles.push(rel);
    // Route .jar/.class into the SAME binaryFindings[] array, de-duped by
    // physical path so a file already recorded under another source (customize
    // or Solr) is not emitted twice. Preserves existing binaryFindings[] semantics.
    if (/\.(jar|class)$/i.test(abs)) {
      const already = binaryFindings.some(b => b.file === abs);
      if (!already) {
        const st = (await bash({ command: `wc -c < "${abs}" 2>/dev/null | tr -d ' '` })).stdout.trim();
        const sha = (await bash({ command: `shasum -a 256 "${abs}" 2>/dev/null | awk '{print $1}'` })).stdout.trim();
        binaryFindings.push({
          file: abs,
          source: src.type,                     // STANDARD_CONFIG_TOMCAT | TOMCAT_OVERLAY | ENV_TOMCAT
          sourceRoot: 'tomcat',
          type: /\.jar$/i.test(abs) ? 'jar' : 'class',
          action: 'PRESERVED',
          compatibility: 'UNKNOWN',
          manualReview: true,
          metadata: { sizeBytes: parseInt(st, 10) || 0, sha256: sha },
          todo: 'Validate compatibility manually with the artifact owner/vendor.',
        });
      }
    }
  }

  tomcatSourcesOut.push({
    path: src.path,
    canonicalPath: src.canonicalPath || src.path,
    type: src.type,
    lifecycle: src.lifecycle,
    processingMode: src.processingMode,
    logicalRoles: src.logicalRoles || [src.type],
    fileCount: inventoryFiles.length,
    inventoryFiles,
  });
}
```

`tomcatSourcesOut` is written to `summary.tomcatSources[]` at plan-assembly time.

### phase-ccv2-update-analyze-commerce-codebase-4.7: Tomcat Target-Template Comparison (read-only, informational)

**Purpose.** Compare the customer's Tomcat configuration (discovered by phase-ccv2-update-analyze-commerce-codebase-4.6 / B2) against the **target platform's** Tomcat templates so the user can see where their config and the new SAP baseline diverge. This is **informational only**: the target template is a baseline reference, **never** replacement content. This phase performs ZERO file modification — it reads both sides and reports presence/divergence. It never serializes XML back, never edits customer files, never auto-copies target defaults, and never auto-inserts missing config.

**Relationship to SSL detection.** SSL migration is planned solely via the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep: a `server.xml` hit from a release whose docs mandate the connector change is emitted into `customCodeIssues[]` tagged `fileClass: "tomcat-config"` with the doc's `sectionTitle`. phase-ccv2-update-analyze-commerce-codebase-4.7 may **observe** SSL-related elements (e.g. a `Connector` with an SSL attribute, `SSLHostConfig`, `Certificate`) for presence/divergence, but it emits NO change entry, triggers NO SSL re-scan, and produces NO SSL migration planning. No phase emits a `tomcat-ssl-connector` category tag.

**No new XML dependency.** There is no DOMParser/xml2js/xmllint anywhere in this codebase and B3 does not add one. The comparator is a minimal, bounded, regex-driven structural reader built only for the scoped elements below. It is NOT a generic config-diff engine. External entities are never resolved and no network access occurs — the reader only matches opening tags and their attributes within a single file's text.

**phase-ccv2-update-analyze-commerce-codebase-4.7.1 — Target template discovery (bounded).** Locate up to two baselines under the resolved `platformHome` (passed in from the orchestrator). `develop` is the **primary** attribution baseline; `production` is **secondary** and never overrides `develop`.

```javascript
// phase-ccv2-update-analyze-commerce-codebase-4.7 — Tomcat target-template comparison (read-only, informational).
// Guarded: no-op unless we have both a platformHome and at least one customer
// Tomcat source eligible for element-level compare.
const tomcatTemplateComparison = { status: 'UNAVAILABLE', baselines: [], comparedSources: [], findings: [] };
// LOCAL manual-review accumulator. `plan` is a late `const` declared ~1000 lines
// below; writing to `plan.manualReviewItems` here is a temporal-dead-zone
// ReferenceError. phase-ccv2-update-analyze-commerce-codebase-4.7 pushes ONLY to this local; plan assembly merges it
// into the single global `manualReviewItems[]` channel (with dedup).
const tomcatManualReviewItems = [];
const pushTomcatManualReview = (item) => {
  // Dedup identity = (source, relativePath, scope/issue identity, reason).
  // develop/production evidence stays distinct via templateRole in findings[],
  // but we never emit two identical GLOBAL todos for the same logical concern.
  const key = [item.source, item.relativePath || '', item.identity || '', item.reason || ''].join('|');
  if (!tomcatManualReviewItems.some(x => [x.source, x.relativePath || '', x.identity || '', x.reason || ''].join('|') === key)) {
    tomcatManualReviewItems.push(item);
  }
};

{
  const templatesRoot = platformHome ? `${platformHome}/resources/configtemplates` : null;
  const baselineDefs = [
    { templateRole: 'develop',    rel: 'develop/tomcat' },
    { templateRole: 'production', rel: 'production/tomcat' },
  ];
  const baselines = [];
  if (templatesRoot) {
    for (const def of baselineDefs) {
      const abs = `${templatesRoot}/${def.rel}`;
      // Existence probe only; exclude the vanilla `resources/tomcat-<ver>/` dirs,
      // eclipsebin/configtemplates, and the runtime `tomcat/` dir by construction —
      // we only ever look under resources/configtemplates/{develop,production}/tomcat.
      const present = (await bash({
        command: `test -d "${abs}" && echo yes || echo no`
      })).stdout.trim() === 'yes';
      baselines.push({ templateRole: def.templateRole, path: abs, present });
    }
  }
  tomcatTemplateComparison.baselines = baselines;
  const presentBaselines = baselines.filter(b => b.present);
```

If neither baseline is present (or `platformHome` is null), leave `status: "UNAVAILABLE"` and emit no findings — the comparison simply does not run.

**phase-ccv2-update-analyze-commerce-codebase-4.7.2 — Customer config selection (consume B2).** Only `TRANSFORM_IN_PLACE` / `TRANSFORM_AND_REPORT` sources (STANDARD_CONFIG_TOMCAT, TOMCAT_OVERLAY) are element-compared. `ENV_TOMCAT` (REPORT_ONLY) is **excluded from element comparison** and instead produces a single `manualReviewItems[]` note. Noise files (`.DS_Store`, `README.txt`, `*.tpl`) are skipped. An unreadable file is preserved → reported → routed to manual review (never fails the phase).

```javascript
  // Eligible customer sources: in-place / in-place-and-report. ENV is report-only.
  const eligible = (tomcatSourcesOut || []).filter(s =>
    s.processingMode === 'TRANSFORM_IN_PLACE' || s.processingMode === 'TRANSFORM_AND_REPORT');
  const envSources = (tomcatSourcesOut || []).filter(s => s.processingMode === 'REPORT_ONLY');

  if (envSources.length) {
    pushTomcatManualReview({
      source: 'ENV_TOMCAT',
      required: true,  // genuine actionable step — NOT a B3 informational observation
      reason: 'Environment-specific Tomcat config (ENV_TOMCAT) is report-only and is not element-compared against the target template.',
      todo: 'Review environment-specific Tomcat config manually against the target platform template.',
    });
  }

  const NOISE = /(^|\/)(\.DS_Store|README\.txt)$|\.tpl$/i;
  const isNoise = (rel) => NOISE.test(rel);
```

**phase-ccv2-update-analyze-commerce-codebase-4.7.3 — Minimal structural reader (secret-safe, in-process).** The reader extracts, per scoped file, a set of **element identities** keyed by a stable, non-sensitive attribute (never by document position or free text). Values are compared **in-process** as `equal | differs` only — raw attribute/property values, passwords, keystore passwords, private keys, tokens, and connection strings are **never** stored, logged, placed in a shell command, or emitted. A finding stores the element/key identity plus the `equal/differs` verdict, nothing else.

The reader is **regex-driven** (the declared "no DOMParser/xml2js/xmllint" invariant holds). To be reliable rather than naive it: (1) strips XML comments (`<!-- … -->`) and CDATA (`<![CDATA[ … ]]>`) from a working copy before matching, so tag-like text inside them is never read as config; (2) tolerates single- and double-quoted attribute values and attributes spanning newlines; (3) handles self-closing elements; (4) **normalizes** each matched opening tag to a sorted `(name,value)` attribute set with standard XML entities decoded (`&amp; &lt; &gt; &quot; &apos;`) and compares the normalized sets, so attribute-order and formatting-only differences do NOT create false divergence; (5) never resolves external entities and never performs network access.

Scope (opening tags only, within the named parent context):

| File | Scoped elements | Stable identity attribute (non-sensitive allow-list) |
|------|-----------------|------------------------------------------------------|
| `server.xml` | `Connector`, `SSLHostConfig`, `Certificate`, `Valve`, `Realm`, `Listener`, `GlobalNamingResources` | `Connector@port`, `SSLHostConfig@hostName`, `Certificate@type`, `Valve@className`, `Realm@className`, `Listener@className` |
| `context.xml` | `Context`, `Resource`, `Environment`, `Manager` | `Resource@name`, `Environment@name`, `Manager@className`, `Context@path` |
| `*.properties` | key/value lines | the logical key (value compared in-process, never stored) |

**`web.xml` is NOT structurally compared.** Its element identity is defined by child-element TEXT (`<filter-name>`, `<servlet-name>`, `<web-resource-name>`), which an attribute-keyed regex reader cannot express. Building a child-text identity mechanism is a new feature, out of corrective scope. Therefore, when a `web.xml` exists on **both** customer and baseline sides, the phase emits exactly ONE file-level `MANUAL_REVIEW` finding (`detail: "web.xml-structural-compare-unsupported"`) and attempts no element matching. `web.xml` is never silently skipped.

If an element occurs more than once and no scoped identity attribute uniquely distinguishes the instances **within the correct parent scope**, the instance is NOT matched by position — it is recorded once as `classification: "MANUAL_REVIEW"` with `detail: "ambiguous"`. If the reader cannot reliably establish the parent scope for a scoped element, it emits `MANUAL_REVIEW` with `detail: "structural-scope-unsupported"` for that scope and attributes nothing. If a file is malformed/truncated such that structure cannot be read reliably, the whole FILE is routed to `MANUAL_REVIEW` (`detail: "malformed"`) and customer config is preserved — add/delete/modify is never inferred from an unreliable read.

```javascript
  // ---- Secret-safe, in-process structural reader (regex-driven; NO XML parser) ----
  // Values are compared in-process only; they never enter a shell argv, a log,
  // a finding identity, or any serialized output.

  const decodeEntities = (s) => s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

  // Strip comments + CDATA from a working copy so tag-like text inside them is
  // never matched. Replace with equal-length-ish whitespace to keep offsets sane.
  const stripInert = (xml) => xml
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ');

  // Minimal well-formedness guard: balanced-ish angle brackets and no stray
  // comment/CDATA openers left dangling. Not a validator — only enough to
  // fail CLOSED to MANUAL_REVIEW rather than mis-read truncated/garbled input.
  const looksMalformed = (xml) => {
    if (/<!--/.test(xml) && !/-->/.test(xml)) return true;      // dangling comment
    if (/<!\[CDATA\[/.test(xml) && !/\]\]>/.test(xml)) return true; // dangling CDATA
    const opens = (xml.match(/</g) || []).length;
    const closes = (xml.match(/>/g) || []).length;
    if (opens !== closes) return true;                           // unbalanced brackets
    return false;
  };

  // Parse one opening tag's attributes → sorted, entity-decoded (name,value) pairs,
  // then join into a canonical fingerprint string compared in-process. The
  // fingerprint is used ONLY for the equal/differs boolean and is NEVER emitted.
  const ATTR_RE = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  const canonicalAttrs = (tagText) => {
    const pairs = [];
    let a;
    while ((a = ATTR_RE.exec(tagText))) {
      const name = a[1];
      const raw = a[3] !== undefined ? a[3] : (a[4] !== undefined ? a[4] : '');
      pairs.push([name, decodeEntities(raw)]);
    }
    pairs.sort((x, y) => x[0].localeCompare(y[0]));
    // In-process fingerprint only. Not stored, not emitted.
    return pairs.map(([n, v]) => `${n}=${v}`).join('');
  };

  // Read scoped element identities from an XML file.
  // Returns one of:
  //   { ok:true, ids:Map<identity,{fp}> }         — reliable read
  //   { ok:false, reason:'unreadable' }            — file missing/empty/unreadable
  //   { ok:false, reason:'malformed' }             — structure not reliably readable
  // `fp` is the in-process attribute fingerprint (never emitted).
  async function readXmlIdentities(absFile, scope) {
    const probe = (await bash({ command: `test -r ${JSON.stringify(absFile)} && echo ok || echo no` })).stdout.trim();
    if (probe !== 'ok') return { ok: false, reason: 'unreadable' };
    const raw = (await bash({ command: `cat ${JSON.stringify(absFile)} 2>/dev/null || true` })).stdout;
    if (!raw.trim()) return { ok: false, reason: 'malformed' }; // empty/whitespace-only → not reliable config
    if (looksMalformed(raw)) return { ok: false, reason: 'malformed' };
    const txt = stripInert(raw);
    const ids = new Map();
    for (const [el, idAttr] of Object.entries(scope)) {
      // Tolerant of newlines inside the tag, single/double quotes, self-closing.
      const tagRe = new RegExp(`<${el}(?:\\s[^>]*?)?/?>`, 'g');
      let m, ambiguous = false;
      while ((m = tagRe.exec(txt))) {
        const tag = m[0];
        let identity;
        if (idAttr) {
          const am = tag.match(new RegExp(`\\b${idAttr}\\s*=\\s*("([^"]*)"|'([^']*)')`));
          const idVal = am ? (am[2] !== undefined ? am[2] : am[3]) : null;
          // identity attr value is non-sensitive by allow-list (port, className, name, type, path, hostName)
          identity = (idVal !== null && idVal !== undefined) ? `${el}@${idAttr}=${decodeEntities(idVal)}` : null;
        } else {
          identity = el; // singleton container (e.g. GlobalNamingResources)
        }
        if (identity === null) { ambiguous = true; continue; }
        const fp = canonicalAttrs(tag);
        if (ids.has(identity)) { ambiguous = true; } // duplicate identity in scope → ambiguous
        ids.set(identity, { fp });
      }
      if (ambiguous) ids.set(`${el}:__ambiguous__`, { ambiguous: true });
    }
    return { ok: true, ids };
  }

  // ---- Java-Properties-compatible reader (in-process) ----
  // Returns one of:
  //   { ok:true, keys:Map<key,{fp}>, dups:Set<key> }
  //   { ok:false, reason:'unreadable' }
  // Values are fingerprinted in-process (never stored/emitted). Supports
  // =/:/whitespace separators, escaped separators in keys, line continuations,
  // #/! comments, empty values, and \uXXXX / standard escapes.
  function parsePropsText(txt) {
    const keys = new Map();
    const dups = new Set();
    const unescape = (s) => s
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\([:=\\ tnrf])/g, (_, c) =>
        c === 't' ? '\t' : c === 'n' ? '\n' : c === 'r' ? '\r' : c === 'f' ? '\f' : c);
    // Fold line continuations (trailing odd number of backslashes).
    const physical = txt.split('\n');
    const logical = [];
    let buf = null;
    for (let line of physical) {
      if (buf !== null) { line = buf + line; buf = null; }
      const trimmedLeft = line.replace(/^\s+/, '');
      // continuation if line ends with an odd count of backslashes
      const m = line.match(/(\\*)$/);
      const trailing = m ? m[1].length : 0;
      if (trailing % 2 === 1) { buf = line.slice(0, -1); continue; }
      logical.push(trimmedLeft);
    }
    if (buf !== null) logical.push(buf.replace(/^\s+/, ''));
    for (const ln of logical) {
      if (!ln || ln.startsWith('#') || ln.startsWith('!')) continue;
      // Find first UNESCAPED separator among = : or whitespace.
      let i = 0, sepIdx = -1;
      for (; i < ln.length; i++) {
        const ch = ln[i];
        if (ch === '\\') { i++; continue; } // skip escaped char
        if (ch === '=' || ch === ':') { sepIdx = i; break; }
        if (/\s/.test(ch)) { sepIdx = i; break; }
      }
      let rawKey, rawVal;
      if (sepIdx === -1) { rawKey = ln; rawVal = ''; }
      else {
        rawKey = ln.slice(0, sepIdx);
        let rest = ln.slice(sepIdx);
        // consume the separator run (one =/: optionally padded by whitespace, or whitespace only)
        rest = rest.replace(/^\s*[:=]?\s*/, '');
        rawVal = rest;
      }
      const key = unescape(rawKey).trim();
      if (!key) continue;
      const fp = unescape(rawVal); // in-process fingerprint only
      if (keys.has(key)) dups.add(key);
      keys.set(key, { fp });
    }
    return { keys, dups };
  }

  async function readPropsKeys(absFile) {
    // Distinguish missing/unreadable from empty-but-present using an explicit
    // existence+readability probe, so a legitimately empty file is a successful
    // empty parse (not a false "unreadable"). The caller still gates target
    // existence separately; this guards the readability dimension.
    const probe = (await bash({ command: `test -r ${JSON.stringify(absFile)} && echo ok || echo no` })).stdout.trim();
    if (probe !== 'ok') return { ok: false, reason: 'unreadable' };
    const txt = (await bash({ command: `cat ${JSON.stringify(absFile)} 2>/dev/null || true` })).stdout;
    const { keys, dups } = parsePropsText(txt || '');
    return { ok: true, keys, dups };
  }
```

**phase-ccv2-update-analyze-commerce-codebase-4.7.4 — Compare and classify (conservative).** For each eligible customer source, for each scoped file that also exists in a baseline, compute presence/divergence per the Solr-baseline precedent (file-set + identity-set, neutral classification). `develop` is the attribution baseline; because the source platform baseline is unavailable after the swap, a divergence defaults to `MANUAL_REVIEW` / `CUSTOMER_MODIFIED_OR_DIVERGENT` — observation is NOT a confirmed modification. `develop` and `production` findings are kept **separate** via `templateRole`; `production` never overrides `develop`.

```javascript
  // server.xml / context.xml are attribute-keyed structural compares. web.xml is
  // NOT (child-text identity, out of scope) → handled separately below.
  const XML_SCOPE = {
    'server.xml':  { Connector: 'port', SSLHostConfig: 'hostName', Certificate: 'type', Valve: 'className', Realm: 'className', Listener: 'className', GlobalNamingResources: null },
    'context.xml': { Context: 'path', Resource: 'name', Environment: 'name', Manager: 'className' },
  };
  const comparedSources = [];
  const findings = [];
  let anyPartial = false; // set when a read/parse failure forces a trustworthy-but-incomplete compare

  for (const src of eligible) {
    const custRoot = src.canonicalPath || src.path;
    comparedSources.push({ type: src.type, path: src.path, fileCount: src.fileCount });

    for (const bl of presentBaselines) {
      for (const rel of (src.inventoryFiles || [])) {
        if (isNoise(rel)) continue;
        const base = rel.split('/').pop();
        const custAbs = `${custRoot}/${rel}`;
        const tgtAbs  = `${bl.path}/${rel}`;
        const tgtExists = (await bash({ command: `test -f "${tgtAbs}" && echo yes || echo no` })).stdout.trim() === 'yes';

        // ---- web.xml: unsupported structural compare → single file-level MANUAL_REVIEW ----
        if (base === 'web.xml') {
          if (tgtExists) {
            findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'file', identity: rel, classification: 'MANUAL_REVIEW', detail: 'web.xml-structural-compare-unsupported' });
            pushTomcatManualReview({ source: 'TOMCAT_TEMPLATE_COMPARISON', relativePath: rel, identity: 'web.xml', reason: 'web.xml structural comparison is unsupported (child-text identity).', todo: 'Review web.xml manually against the target template.' });
          }
          continue;
        }

        // ---- server.xml / context.xml: attribute-keyed structural compare ----
        if (base.endsWith('.xml') && XML_SCOPE[base]) {
          const cust = await readXmlIdentities(custAbs, XML_SCOPE[base]);
          if (!cust.ok) {
            // unreadable/malformed on CUSTOMER side → fail closed, preserve, PARTIAL
            anyPartial = true;
            findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'file', identity: rel, classification: 'MANUAL_REVIEW', detail: cust.reason });
            pushTomcatManualReview({ source: 'TOMCAT_TEMPLATE_COMPARISON', relativePath: rel, identity: rel, reason: `Customer Tomcat XML could not be reliably read (${cust.reason}); preserved.`, todo: 'Review this file manually against the target template.' });
            continue;
          }
          if (!tgtExists) {
            findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'file', identity: rel, classification: 'CUSTOMER_ADDED', detail: 'present-in-customer-only' });
            continue;
          }
          const tgt = await readXmlIdentities(tgtAbs, XML_SCOPE[base]);
          if (!tgt.ok) {
            // Target exists but cannot be read/parsed → do NOT turn customer keys
            // into false CUSTOMER_ADDED. Fail closed to PARTIAL + MANUAL_REVIEW.
            anyPartial = true;
            findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'file', identity: rel, classification: 'MANUAL_REVIEW', detail: `target-${tgt.reason}` });
            pushTomcatManualReview({ source: 'TOMCAT_TEMPLATE_COMPARISON', relativePath: rel, identity: rel, reason: `Target Tomcat XML template could not be reliably read (${tgt.reason}); comparison partial.`, todo: 'Review this file manually against the target template.' });
            continue;
          }
          const custIds = cust.ids, tgtIds = tgt.ids;
          const allIds = new Set([...custIds.keys(), ...tgtIds.keys()]);
          for (const id of allIds) {
            if (id.endsWith(':__ambiguous__')) {
              const bareEl = id.replace(':__ambiguous__', '');
              findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'element', identity: bareEl, classification: 'MANUAL_REVIEW', detail: 'ambiguous' });
              pushTomcatManualReview({ source: 'TOMCAT_TEMPLATE_COMPARISON', relativePath: rel, identity: bareEl, reason: `Ambiguous ${bareEl} element(s) in ${rel} (no unique in-scope identity).`, todo: 'Review these elements manually; identity could not be established without positional guessing.' });
              continue;
            }
            const inCust = custIds.has(id), inTgt = tgtIds.has(id);
            if (inCust && !inTgt) {
              findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'element', identity: id, classification: 'CUSTOMER_ADDED', detail: 'present-in-customer-only' });
            } else if (!inCust && inTgt) {
              findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'element', identity: id, classification: 'TARGET_STANDARD_NEW', detail: 'present-in-target-only' });
            } else if (inCust && inTgt && custIds.get(id).fp !== tgtIds.get(id).fp) {
              findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'element', identity: id, classification: 'CUSTOMER_MODIFIED_OR_DIVERGENT', detail: 'differs' });
            }
            // equal in both → not reported (uninteresting case, mirrors Solr precedent)
          }

        // ---- *.properties: logical-key compare ----
        } else if (base.endsWith('.properties')) {
          const cust = await readPropsKeys(custAbs);
          if (!cust.ok) {
            anyPartial = true;
            pushTomcatManualReview({ source: 'TOMCAT_TEMPLATE_COMPARISON', relativePath: rel, identity: rel, reason: `Customer Tomcat properties could not be reliably read (${cust.reason}); preserved.`, todo: 'Review this file manually against the target template.' });
            continue;
          }
          if (!tgtExists) continue; // no baseline counterpart → nothing to compare against
          const tgt = await readPropsKeys(tgtAbs);
          if (!tgt.ok) {
            // Target properties exist but unreadable → do NOT coerce to empty Map
            // (would make every customer key a false CUSTOMER_ADDED). Fail closed.
            anyPartial = true;
            pushTomcatManualReview({ source: 'TOMCAT_TEMPLATE_COMPARISON', relativePath: rel, identity: rel, reason: `Target Tomcat properties template could not be reliably read (${tgt.reason}); comparison partial.`, todo: 'Review this file manually against the target template.' });
            continue;
          }
          // Duplicate keys on either side → that key is not reliably comparable.
          const dupKeys = new Set([...(cust.dups || []), ...(tgt.dups || [])]);
          const allKeys = new Set([...cust.keys.keys(), ...tgt.keys.keys()]);
          for (const k of allKeys) {
            if (dupKeys.has(k)) {
              findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'property', identity: k, classification: 'MANUAL_REVIEW', detail: 'duplicate-key' });
              pushTomcatManualReview({ source: 'TOMCAT_TEMPLATE_COMPARISON', relativePath: rel, identity: k, reason: `Duplicate property key '${k}' in ${rel} prevents reliable comparison.`, todo: 'Resolve the duplicate key and review manually.' });
              continue;
            }
            const inCust = cust.keys.has(k), inTgt = tgt.keys.has(k);
            if (inCust && !inTgt) findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'property', identity: k, classification: 'CUSTOMER_ADDED', detail: 'present-in-customer-only' });
            else if (!inCust && inTgt) findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'property', identity: k, classification: 'TARGET_STANDARD_NEW', detail: 'present-in-target-only' });
            else if (inCust && inTgt && cust.keys.get(k).fp !== tgt.keys.get(k).fp) findings.push({ templateRole: bl.templateRole, source: src.type, relativePath: rel, level: 'property', identity: k, classification: 'CUSTOMER_MODIFIED_OR_DIVERGENT', detail: 'differs' });
          }
        }
        // other file types → not element-compared (inventory already covers them)
      }
    }
  }

  tomcatTemplateComparison.comparedSources = comparedSources;
  tomcatTemplateComparison.findings = findings;
  tomcatTemplateComparison.status = presentBaselines.length
    ? (eligible.length ? (anyPartial ? 'PARTIAL' : 'COMPARED') : 'NO_CUSTOMER_CONFIG')
    : 'UNAVAILABLE';
}
```

**What this phase does NOT do:** it never auto-inserts a `TARGET_STANDARD_NEW` element into customer config (a target-standard candidate is NOT a proven requirement), never removes/rewrites a `CUSTOMER_ADDED` element, never claims incompatibility without an SAP doc, never emits `tomcatUpgrade.migrationInstructions` (that is B4), and never writes to any customer file.

### phase-ccv2-update-analyze-commerce-codebase-5: Identify Deprecated / Removed Extensions (doc-driven, any release)

**Reference**: the raw `update_releases/` Markdown docs for the in-range releases (via `docsPerRelease`) — surfaced through the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep. **No hardcoded extension list.**
**Not gated on `updateType`** — a within-JDK-21 minor can remove/deprecate an OOTB extension just as a major can. The set is whatever the in-range releases' docs mandate; a range that removes nothing simply produces no entries. Each commented-out extension is attributed to the release whose doc named it (`<file>.md` → its release).

**RULE**: Comment out removed/deprecated extensions with an XML comment containing "removed".

**How the removed/deprecated set is derived (doc-driven, not baked in):** the set of OOTB extensions a release removes or deprecates is stated in that release's docs (installer-recipe changes, "Standard Upgrade Steps", removed-modules notes). phase-ccv2-update-analyze-commerce-codebase-5.6 already loads those raw docs and extracts structural code-segment identifiers; extension names the docs mark removed/deprecated surface there. This phase's job is only to **apply** that finding: for each such name, grep `localextensions.xml`; on a real hit, comment the `<extension>` line out with a `removed:` marker that cites the source doc (`<file>.md`). Never comment out an extension that is not named as removed/deprecated by an in-range release's docs.

Example transformation (name is illustrative — the actual names come from the docs):
```xml
<!-- removed: <extension name="someDeprecatedExt"/> -->  <!-- source: update_releases/<file>.md -->
```

### phase-ccv2-update-analyze-commerce-codebase-5.5: Attribute Each Change to a Release (MANDATORY)

Every change item emitted by phase-ccv2-update-analyze-commerce-codebase-1 through -5 MUST carry a `release` key before the plan is serialized. This is what makes the downstream ccv2-update-transform-dynamic run release-driven: the orchestrator loops over `releasesInRange` and applies each release's slice of the plan in order (oldest → newest), committing one commit per release.

**Content source.** Attribution comes from the **phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep** (which stamps each `customCodeIssues` item with the release whose raw doc it swept) and, for the two remaining typed buckets, from the rules below — NOT a hardcoded release and NOT the lossy `UPDATE_ANALYSIS.md` summary. This guarantees the stamp equals the release the documentation actually named, for any range (major or minor):

| Change | Attribution rule |
|--------|------------------|
| `customCodeIssues` | The release whose raw doc the 5.6 sweep swept to surface the identifier. If the identifier maps to a cross-cutting doc not tied to one release, use `"all"`. **Never hardcode `2211-jdk21.1`.** |
| `dependencyChanges` | The release whose "Upgrading to" prose states that specific bump — the same descending walk-back the version resolver uses (`resolveArtifactVersion`). If the bump is stated at, e.g., jdk21.15, attribute the change to `2211-jdk21.15`. |
| `deprecatedExtensions` | The release whose doc (`<file>.md`, surfaced by the 5.6 sweep) named the extension as removed/deprecated (`docSignals.deprecatedExt`). |

**Consistency invariant.** The 5.6 sweep stamps every `customCodeIssues` item with the release of the doc it swept, so "the sweep surfaced it" and "the item carries a real release" are the same fact — an item can never appear in the plan with a fabricated or missing release.

**Sentinel `"all"`.** When a change is cross-cutting or cannot be tied to one release, set `release: "all"`. The orchestrator applies `"all"` items on the earliest release iteration (via an `|| 'all'` filter) and `ccv2-update-apply-guardrail-transformations` re-sweeps any leftovers after the loop — so no change is ever dropped.

**Rules:**
- Attribute against the **in-range** releases only (`releasesInRange` from `ccv2-update-read-release-notes`). Never invent a release outside the range.
- Never round a change UP to a later release than the one that mandates it — that would defer a required change past the release that introduced it.
- If a release in range has no bundled docs (`releasesMissingFromDocs`), no change is attributed to it; it simply contributes nothing to the loop.

### phase-ccv2-update-analyze-commerce-codebase-5.6: Documentation-Driven Coverage Sweep (MANDATORY — the single detection channel)

**Why this phase exists.** This is the **only** code-change detection channel. It reads each in-range release's raw `update_releases/` Markdown docs and surfaces every doc-mandated change — including which OOTB extensions a release removes, which renamed API/bean a release mandates, which config key changed at, say, jdk21.14 — into `customCodeIssues[]`. Its source of truth is the **raw docs**, not the summarized `UPDATE_ANALYSIS.md`: the summary is lossy, and any mandate a summary bullet dropped would be unrecoverable downstream. Reading the raw docs (via `docsPerRelease`) makes coverage a function of the documentation itself, not of a summary or a static rulebook. A change the docs state but whose pattern the sweep cannot turn into a concrete identifier is **not silently dropped** — `ccv2-update-transform-dynamic` re-derives rules from the same docs at apply time (backstop), and the coverage ledger records what was detected vs scanned.

**Behavior: derive scan + flag hits.** For each release in range, load every raw doc mapped to it, extract candidate identifiers from **structural code segments only** (fenced code, inline code, before/after table cells — via `stripDita`), filter out pure version literals, and scan the codebase; only **actual matches** become `customCodeIssues` items (no unconditional noise).

```javascript
// --- Step 1: Load a raw update_releases Markdown doc (chunked, truncation-aware) ---
// SHARED READER: `loadDoc()` + `docCache` are ALSO used by the phase-ccv2-update-analyze-commerce-codebase-0 doc-signal gate
// (computeDocSignals). Define them once and hoist to the earliest caller (phase-ccv2-update-analyze-commerce-codebase-0);
// the block below is that shared definition. Because the cache is shared, docs read
// during gating are not re-read here.
// Ported from ccv2-update-read-release-notes/SKILL.md loadDoc(): the Read tool truncates large
// files, so page through in windows and concatenate. Hard cap guards runaway files.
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
      if (chunks >= MAX_CHUNKS) console.warn(`⚠️  [coverage] doc ${href} exceeded ${MAX_CHUNKS} chunks — read may be partial.`);
      out = content || first;
    }
  } catch (e) {
    // Whole-file read refused (too large): fall back to windowed reads from the start.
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
    if (!out) console.warn(`⚠️  [coverage] doc ${href} could not be read (${e.message}) — skipped.`);
  }
  docCache.set(href, out);
  return out;
}

// --- Step 2: Reduce a release-notes Markdown doc to structural code segments ---
// The release notes are Markdown (`update_releases/*.md`). This is the SAME segmenter as
// `ccv2-update-transform-dynamic` Step 2 `segmentsOf` — keep it BYTE-IDENTICAL (ccv2-update-reviewer asserts
// this). It emits the same ordered { tag, text } contract the former DITA extractor produced,
// so downstream (extractCandidates / classifyChange) is unchanged. `stripDita` is retained as
// the symbol name for its existing call sites; its body is now the Markdown segmenter.
//   fenced ``` → codeblock | inline `code`/<code> → codeph | #..## heading & **Before:/After:/Note:** → title/section
//   [text](x.md#..) → xref (text = target basename) | before/after |table| row → old-cell + new-cell adjacent codeblock pair
function cleanText(inner) {
  return (inner || '')
    .replace(/<\/?(?:code|p|img|br|a|em|strong|span)\b[^>]*>/gi, ' ') // strip inline HTML tags
    .replace(/\\([()[\]*_`<>])/g, '$1')                               // un-escape \( \) \[ \* \< \> etc.
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}
function stripDita(md) {
  const segments = [];
  let s = md || '';

  const TABLE_RE = /(^\|.*\|\n\|[-: |]+\|\n(?:\|.*\|\n?)+)/gm;
  const masked = [];
  s = s.replace(TABLE_RE, (block) => {
    const rows = block.split('\n').filter(r => /^\|/.test(r));
    const dataRows = rows.slice(2);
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
    return '\n';
  });
  for (const seg of masked) if (seg.text) segments.push(seg);

  const MD_TOKEN_RE = new RegExp([
    '```[\\w-]*\\n([\\s\\S]*?)```',
    '(?:^|\\n)(#{1,6})[ \\t]+([^\\n]+)',
    '\\*\\*([^*\\n]{1,80})\\*\\*(?=\\s*[:\\n])',
    '<code>([\\s\\S]*?)<\\/code>',
    '`([^`\\n]+)`',
    '\\[[^\\]]+\\]\\(([^)\\s]+?\\.md)(?:#[^)]*)?\\)',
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
    else if (m[7] !== undefined)  { tag = 'xref';      raw = m[7].replace(/^.*\//, ''); }
    else continue;
    const text = tag === 'codeblock'
      ? cleanText(raw.replace(/`/g, ''))
      : cleanText(raw);
    if (text) segments.push({ tag, text });
  }
  return segments;
}

// --- Step 3: Candidate identifiers from a structural text segment ---
// Same identifier heuristics as before, plus a stopword filter so the raw-doc
// firehose doesn't flood grep with Java/DITA boilerplate.
const STOPWORDS = new Set([
  'String','Object','List','Map','Set','Collection','Override','Deprecated',
  'Nullable','NonNull','Exception','Boolean','Integer','Long','Class','Optional',
]);
function looksLikeBoilerplate(c) {
  if (STOPWORDS.has(c)) return true;
  if (/^(com\.sap|de\.hybris)$/.test(c)) return true;       // bare vendor roots (too broad to grep)
  if (/^[a-z][a-z0-9]*$/.test(c)) return true;              // bare single-segment lowercase word
  // Require class-like (starts uppercase) OR a ≥2-dot dotted path OR an annotation.
  const classLike = /^[A-Z]/.test(c);
  const dottedPath = (c.match(/\./g) || []).length >= 2;
  const annotation = /^@/.test(c);
  return !(classLike || dottedPath || annotation);
}
function extractCandidates(text) {
  const candidates = new Set();
  for (const c of text.match(/\b[A-Z][A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*\b/g) || []) candidates.add(c);
  for (const c of text.match(/\b[a-z][a-z0-9_]+(?:\.[a-z0-9_]+){2,}\b/g) || []) candidates.add(c); // config key / package path
  for (const c of text.match(/@[A-Z][A-Za-z0-9_]+/g) || []) candidates.add(c);
  for (const c of text.match(/`([^`]+)`/g) || []) candidates.add(c.replace(/`/g, ''));
  return [...candidates].filter(c => !looksLikeBoilerplate(c));
}

// --- Step 4: Candidate filter (version-literals skipped) ---
// Only pure version literals (e.g. "9.8.0") are filtered: they are noise, not identifiers.
const isVersionLike = (c) => /^[0-9]+(\.[0-9]+)+/.test(c);
function coveredByFastPath(candidate) {
  return isVersionLike(candidate);
}

// --- Step 5: Classify severity from the nearest title/section context + identifier ---
// Raw structural tokens have no verb sentence; use the surrounding title/section text.
// If no context, default to method_replacement/medium and let the reviewer re-tier.
// IDENTIFIER-TARGETED OVERRIDE: `HttpServletRequestWrapper` carries known-high severity
// even when context is sparse (Spring 6 strict contextPath/requestURI invariant;
// transform-dynamic applies the isIncludeDispatch() guard). The override is keyed on the
// candidate identifier, not on a hardcoded framework version.
function classifyChange(context, candidate) {
  const c = (candidate || '');
  if (/HttpServletRequestWrapper/i.test(c)) {
    return { changeType: 'method_replacement', severity: 'high' };
  }
  const b = (context || '').toLowerCase();
  if (/\bremov(ed|al)\b|\bno longer\b|\bdeleted\b/.test(b)) return { changeType: 'architectural', severity: 'high' };
  if (/\brenamed to\b|\breplaced by\b|\bnow use[sd]?\b/.test(b))  return { changeType: 'class_replacement', severity: 'high' };
  if (/\bpropert|config|setting|key\b/.test(b))                    return { changeType: 'property_change', severity: 'medium' };
  return { changeType: 'method_replacement', severity: 'medium' };
}

// --- Driver: iterate releasesInRange (ascending); scan each release's RAW docs ---
const coverageLedger = [];
// Scan roots: bin/custom always; each transformable customize source (STANDARD_CONFIG_CUSTOMIZE
// or CUSTOMIZE_OVERLAY) added as a second source root with the same rules. ENV_CUSTOMIZE
// (REPORT_ONLY) is NEVER scanned by the coverage sweep — it inventories separately.
const transformableSources = (customizeSources || []).filter(s => s.processingMode !== 'REPORT_ONLY');
const scanRoots = [
  { path: codebasePath, sourceRoot: 'custom' },
  ...transformableSources.map(s => ({
    path: s.path,
    sourceRoot: s.type === 'STANDARD_CONFIG_CUSTOMIZE' ? 'config-customize' : 'customize',
  })),
];
// Cross-release dedup: grep each identifier once TOTAL. First-seen release wins
// attribution (honors "never round a change up"), and cumulative docs repeat heavily.
const seenGlobal = new Set();

for (const release of [...releasesInRange].sort()) {   // ascending → earliest release wins attribution
  const hrefs = docsPerRelease[release] || [];
  let docsScanned = 0, candidatesDerived = 0, coveredCount = 0, scanned = 0, hits = 0;
  for (const href of hrefs) {
    const md = await loadDoc(href);
    if (!md) continue;
    docsScanned++;
    const segments = stripDita(md);
    // Track nearest title/section text as we walk segments so classifyChange has context.
    let context = '';
    for (const { tag, text } of segments) {
      if (tag === 'title' || tag === 'section') { context = text; }
      const cands = extractCandidates(text);
      candidatesDerived += cands.length;
      for (const cand of cands) {
        if (coveredByFastPath(cand)) { coveredCount++; continue; }
        if (seenGlobal.has(cand)) continue;   // grepped in an earlier (or this) release already
        seenGlobal.add(cand);
        scanned++;
        // Per-candidate classification: the identifier-targeted override (e.g.
        // HttpServletRequestWrapper → high) takes priority over context-based classification.
        const { changeType, severity } = classifyChange(context, cand);
        for (const root of scanRoots) {
          const matches = await grep({
            pattern: cand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            path: root.path, glob: '*.{java,xml,properties}', output_mode: 'content', '-n': true
          });
          for (const hit of (matches || [])) {
            const issue = `Doc-mandated change: ${cand}${context ? ` (${context})` : ''}`;
            const hitPath = hit.file || hit;
            // Derive `fileClass` from the hit path so downstream (e.g. transform-dynamic
            // Step 4.7 Tomcat SSL) can group hits semantically by file kind.
            const fileClass = (() => {
              if (/\bpom\.xml$|\bbuild\.gradle$/.test(hitPath)) return 'build-deps';
              if (/\bserver\.xml$/.test(hitPath))               return 'tomcat-config';
              if (/\.java$/.test(hitPath))                      return 'java';
              if (/\.xml$/.test(hitPath))                       return 'xml';
              if (/\.properties$/.test(hitPath))                return 'properties';
              return 'other';
            })();
            // `sectionTitle` is the doc's nearest title/section text (e.g. "Tomcat 10.1
            // Migration") — persisted alongside `section` (the raw doc path) so downstream
            // can filter by section-title regex.
            const sectionTitle = context || '';
            // Honor the no-binary-source-edits rule: never plan edits to compiled .class or non-public jars.
            if (/\.class:/.test(hitPath) || /\.jar\b/.test(hitPath)) {
              customCodeIssues.push({
                file: hit.file, lineNumber: hit.line, issue: `${issue} references binary artifact`,
                changeType: 'manual_review_binary', oldPattern: cand, newPattern: '',
                severity: 'high', section: `update_releases/${href}`, sectionTitle, fileClass,
                release, sourceRoot: root.sourceRoot
              });
              hits++;
              continue;
            }
            customCodeIssues.push({
              file: hit.file, lineNumber: hit.line, issue,
              changeType, oldPattern: cand, newPattern: '',
              severity, section: `update_releases/${href}`, sectionTitle, fileClass,
              release, sourceRoot: root.sourceRoot
            });
            hits++;
          }
        }
      }
    }
  }
  if (hrefs.length && docsScanned === 0) {
    console.warn(`⚠️  [coverage] Release ${release}: ${hrefs.length} doc(s) mapped but none readable — completeness backstop degraded for this release.`);
  }
  coverageLedger.push({ release, docsScanned, candidatesDerived, coveredByFastPath: coveredCount, scanned, hits });
}
// Attach the audit trail so ccv2-update-reviewer + the report can prove the docs were fully swept.
plan.summary.coverageLedger = coverageLedger;
// Persist the in-range release list (from ccv2-update-read-release-notes) so ccv2-update-reviewer can verify the
// ledger covers every release — a release in range with no ledger entry means the sweep skipped it.
plan.summary.releasesInRange = releasesInRange;   // provided to this skill by ccv2-update-read-release-notes / orchestrator dispatch
// Attach the read-only Tomcat inventory (phase-ccv2-update-analyze-commerce-codebase-4.6). Empty array when no tomcatSources were passed.
plan.summary.tomcatSources = tomcatSourcesOut;
```

### phase-ccv2-update-analyze-commerce-codebase-2.6: Solr Upgrade Planning (version decision + inventory + plan)

Build the `solrUpgrade` plan section referenced in the Output JSON above. This phase is pure analysis — no file transformations are applied here. Downstream, `ccv2-update-transform-dynamic` consumes the `DETERMINISTIC_AUTO_TRANSFORM` instructions and the `manifestEdit` directive; everything else is reported as manual-review / informational.

**Hard rule — prohibited source-version evidence:** NEVER infer the source Solr server version from `schema.xml/@version`, `luceneMatchVersion`, `solrconfig.xml` root `@version`, `solr.xml`, `solr-solrj-*.jar` filenames, Lucene version values, README free text, or any arbitrary XML/property value. These values legitimately diverge from the Solr server version and are captured separately in `solrUpgrade.informationalEvidence` with the explicit label "NOT source Solr server version evidence."

#### phase-ccv2-update-analyze-commerce-codebase-2.6.1 — Resolve the effective source Solr server version (strict precedence)

```javascript
// Priority 1 — manifest.solrVersion (highest confidence).
if (sourceSolrFromManifest && /^\d+(\.\d+)+/.test(sourceSolrFromManifest)) {
  solrUpgrade.sourceSolrVersion       = sourceSolrFromManifest;
  solrUpgrade.sourceVersionSource     = 'MANIFEST_EXPLICIT';
  solrUpgrade.sourceVersionConfidence = 'HIGH';
  solrUpgrade.sourceVersionProvenance = {
    manifestPath: manifestPath || null, jsonKey: 'solrVersion', originalValue: sourceSolrFromManifest
  };
}
// Priority 2 — SOURCE Commerce TPC default (SAP's documented implicit default).
else if (resolvedVersions.solr?.source?.default) {
  solrUpgrade.sourceSolrVersion       = resolvedVersions.solr.source.default;
  solrUpgrade.sourceVersionSource     = 'SAP_IMPLICIT_DEFAULT';
  solrUpgrade.sourceVersionConfidence = 'HIGH';
  const prov = (await read('version-update-metadata.json').then(JSON.parse).catch(() => ({})))
      ?.resolvedProvenance?.['solr.source'];
  solrUpgrade.sourceVersionProvenance = prov
    ? { docHref: prov.docHref, release: `2211-${prov.minor}`, channel: prov.channel }
    : null;
}
// Priority 3 — UNKNOWN. Downstream MUST NOT guess.
else {
  solrUpgrade.sourceSolrVersion       = 'UNKNOWN';
  solrUpgrade.sourceVersionSource     = 'UNKNOWN';
  solrUpgrade.sourceVersionConfidence = 'NONE';
  solrUpgrade.sourceVersionProvenance = null;
  solrUpgrade.requiresManualReview    = true;
}
```

#### phase-ccv2-update-analyze-commerce-codebase-2.6.2 — Decide the target Solr version (compatibility-first, never downgrade)

```javascript
const targetDefault     = resolvedVersions.solr?.target?.default    || null;
const targetLatest      = resolvedVersions.solr?.target?.latest     || null;
const targetDeprecated  = resolvedVersions.solr?.target?.deprecated || null;

// A Solr version is "supported" by the target if it is NOT listed as deprecated / not valid.
// Comparison is on the major.minor token (SAP TPC rows use "9.x"/"8.x" family markers; be
// strict about matching the version family, not the exact patch, when deprecation is given
// at family granularity).
function isSupported(ver) {
  if (!ver || ver === 'UNKNOWN') return false;
  if (!targetDeprecated) return true;        // nothing marked deprecated → assume supported
  const dep = String(targetDeprecated).trim();
  // match either the exact major.minor or a family marker like "8.x"
  const famRe = new RegExp(`^${dep.replace(/\.x$/i, '')}\\b`);
  return !famRe.test(ver);
}

// SAP explicit upgrade requirement — only when a transition doc either marks a
// specific version "no longer supported" AND that matches the resolved source,
// OR carries an explicit "must upgrade" / "required to upgrade" wording.
// The MERE EXISTENCE of an "Upgrading to Solr X" document is NOT sufficient
// evidence (task Adjustment 1). Documents that only say "we recommend you
// upgrade" become optionalLatestAvailable + a recommendation, never a force.
// Exact match semantics for mandatory evidence. A shared-MAJOR family match
// (`...match(/^(\d+)/)?.[1] === sourceFamily`) would treat
// "Solr 9.2 is no longer supported" as mandatory evidence against a
// source of 9.10, violating the never-downgrade invariant. The force
// path requires normalized major.minor equality on BOTH sides; any
// normalization failure (bare major, wildcard like "9.2.x", null/UNKNOWN)
// makes the force path inert and falls through to the normal decision.
const normalizeMajorMinor = (v) => {
  if (v == null) return null;
  const s = String(v).trim();
  // Reject wildcard inputs explicitly — "9.2.x", "9.2.*", "≤9.2", ">=9.2",
  // bare majors like "9". The force path must not fire on these.
  if (/[*xX?≤<>]/.test(s)) return null;
  const m = s.match(/^(\d+\.\d+)(?:\.|$|[-_])/);
  if (!m) return null;
  return /^\d+\.\d+$/.test(m[1]) ? m[1] : null;
};
const sourceMM = normalizeMajorMinor(solrUpgrade.sourceSolrVersion);
const explicitMandatory = (solrTransitionDocs || []).find(d => {
  const unsup = d.mandatoryEvidence?.noLongerSupported && d.mandatoryEvidence?.unsupportedVersion;
  if (unsup) {
    const unsupMM = normalizeMajorMinor(d.mandatoryEvidence.unsupportedVersion);
    // Both sides must normalize AND match on major.minor exactly. If either
    // side fails to normalize, the mandatory force path is inert (step 3 in §6).
    if (sourceMM && unsupMM && sourceMM === unsupMM) return true;
  }
  // "explicitly required" wording (e.g. "you must upgrade", "required to
  // upgrade") remains a valid mandatory-evidence path independent of the
  // version-match path.
  return d.mandatoryEvidence?.explicitlyRequired === true;
});

if (solrUpgrade.sourceSolrVersion === 'UNKNOWN') {
  solrUpgrade.decisionCase          = 'UNKNOWN';
  solrUpgrade.versionDecisionSource = null;
  solrUpgrade.selectedSolrVersion   = null;
  solrUpgrade.targetSolrVersion     = null;
  solrUpgrade.versionChangeRequired = false;
  solrUpgrade.status                = 'MANUAL_REVIEW';
} else if (explicitMandatory) {
  solrUpgrade.decisionCase          = 'SAP_EXPLICIT_MIGRATION_REQUIREMENT';
  solrUpgrade.versionDecisionSource = 'SAP_EXPLICIT_MIGRATION_REQUIREMENT';
  solrUpgrade.selectedSolrVersion   = explicitMandatory.targetSolrVersion;
  solrUpgrade.targetSolrVersion     = explicitMandatory.targetSolrVersion;
  solrUpgrade.versionChangeRequired = explicitMandatory.targetSolrVersion !== solrUpgrade.sourceSolrVersion;
  solrUpgrade.mandatoryEvidence     = {
    docHref: explicitMandatory.docHref, docSection: explicitMandatory.docSection,
    commerceRelease: explicitMandatory.commerceRelease, reason: explicitMandatory.mandatoryEvidence
  };
} else if (!isSupported(solrUpgrade.sourceSolrVersion) && targetDefault) {
  solrUpgrade.decisionCase          = 'UNSUPPORTED_SOURCE';
  solrUpgrade.versionDecisionSource = 'TARGET_TPC_DEFAULT';
  solrUpgrade.selectedSolrVersion   = targetDefault;
  solrUpgrade.targetSolrVersion     = targetDefault;
  solrUpgrade.versionChangeRequired = true;
} else if (isSupported(solrUpgrade.sourceSolrVersion)) {
  solrUpgrade.decisionCase          = 'SUPPORTED_PRESERVE';
  solrUpgrade.versionDecisionSource = 'TARGET_TPC_DEFAULT';
  solrUpgrade.selectedSolrVersion   = solrUpgrade.sourceSolrVersion;
  solrUpgrade.targetSolrVersion     = solrUpgrade.sourceSolrVersion;
  solrUpgrade.versionChangeRequired = false;    // NEVER downgrade; preserve current.
} else {
  solrUpgrade.decisionCase          = 'UNKNOWN';
  solrUpgrade.status                = 'MANUAL_REVIEW';
}

// B2 defensive never-downgrade guard (decision-time, not only manifest-write).
// If any branch above selected a version lower than the current comparable
// source version, revert to preserving the source. This closes any residual
// path by which a mis-classified SAP_EXPLICIT_MIGRATION_REQUIREMENT or future
// decision-rule change could produce an automatic downgrade. The guard is
// inert when either side cannot be normalized to a comparable major.minor —
// the normal manual-review path still applies in that case.
//
// When the guard fires AND the pre-guard branch had
// !isSupported(source), do NOT relabel to SUPPORTED_PRESERVE (that would
// falsely assert that an unsupported source is supported). Instead, physically
// preserve the source (never downgrade) but semantically route to UNKNOWN /
// MANUAL_REVIEW so the customer sees the correct signal and a SOLR manual-
// review item is emitted. The SUPPORTED_PRESERVE branch of the guard is
// preserved exactly for the "supported source > target default" case.
if (solrUpgrade.selectedSolrVersion && solrUpgrade.sourceSolrVersion && solrUpgrade.sourceSolrVersion !== 'UNKNOWN') {
  const selMM = normalizeMajorMinor(solrUpgrade.selectedSolrVersion);
  const srcMM = normalizeMajorMinor(solrUpgrade.sourceSolrVersion);
  if (selMM && srcMM) {
    const [selMaj, selMin] = selMM.split('.').map(Number);
    const [srcMaj, srcMin] = srcMM.split('.').map(Number);
    const isDowngrade = (selMaj < srcMaj) || (selMaj === srcMaj && selMin < srcMin);
    if (isDowngrade) {
      // Capture the pre-mutation support classification; HIGH-1 branches on it.
      const wasUnsupportedSource = !isSupported(solrUpgrade.sourceSolrVersion);

      // Physical preservation (never downgrade) — identical in both branches.
      solrUpgrade.selectedSolrVersion   = solrUpgrade.sourceSolrVersion;
      solrUpgrade.targetSolrVersion     = solrUpgrade.sourceSolrVersion;
      solrUpgrade.versionChangeRequired = false;
      delete solrUpgrade.mandatoryEvidence;

      if (wasUnsupportedSource) {
        // Do not falsely assert supported. The source is unsupported
        // by the target but the only available auto-upgrade target would be
        // a downgrade. Preserve physically, route to MANUAL_REVIEW semantically.
        solrUpgrade.decisionCase          = 'UNKNOWN';
        solrUpgrade.versionDecisionSource = null;
        solrUpgrade.status                = 'MANUAL_REVIEW';
        plan.manualReviewItems = plan.manualReviewItems || [];
        plan.manualReviewItems.push({
          source: 'SOLR',
          reason: `Source Solr ${solrUpgrade.sourceSolrVersion} is not supported by the target Commerce platform, but the only available auto-upgrade target (${selMM}) would be a downgrade. Preserved physically. Manual intervention required.`,
          todo: 'Choose a supported Solr version manually and update manifest.solrVersion.'
        });
      } else {
        // Original SUPPORTED_PRESERVE semantics preserved for the
        // "supported source > target default" case — the source IS supported
        // and the guard correctly refuses the downgrade.
        solrUpgrade.decisionCase          = 'SUPPORTED_PRESERVE';
        solrUpgrade.versionDecisionSource = 'TARGET_TPC_DEFAULT';
      }
    }
  }
}

// Report latest as OPTIONAL unless the decision already selected it.
solrUpgrade.optionalLatestAvailable =
  (targetLatest && targetLatest !== solrUpgrade.selectedSolrVersion) ? targetLatest : null;
```

**Anti-rule (quoted verbatim from Adjustment 1):** the mere presence of an "Upgrading to Solr X" document is NOT sufficient evidence for mandatory upgrade. Only `noLongerSupported` with a specific affected version matching `sourceSolrVersion`, or explicit "must upgrade" / "required to upgrade" wording, qualifies. Everything else is informational and reported as `optionalLatestAvailable` + a recommendation — never forced.

#### phase-ccv2-update-analyze-commerce-codebase-2.6.3 — Inventory and classify each discovered Solr source

```javascript
solrUpgrade.configurationSources = [];

for (const src of (solrSources || [])) {
  const entry = {
    path: src.path, canonicalPath: src.canonicalPath, type: src.type,
    processingMode: src.processingMode, logicalRoles: src.logicalRoles,
    inventoryFiles: [], binaryFiles: []
  };

  if (src.processingMode === 'TRANSFORM_IN_PLACE') {
    // Walk the Solr-relevant file set — do NOT read .jar/.class content for transformation.
    const configGlob = '*.{xml,properties,txt}';
    const files = await listFiles(src.path, configGlob);
    for (const f of files) {
      const base = f.split('/').pop();
      let kind = 'resource';
      if (/^solrconfig\.xml$/i.test(base))                                   kind = 'config';
      else if (/^(managed-schema|schema\.xml)$/i.test(base))                 kind = 'schema';
      else if (/^solr\.xml$/i.test(base))                                    kind = 'config';
      else if (/\.properties$/i.test(base))                                  kind = 'properties';
      else if (/^(stopwords|synonyms|protwords|contractions).*\.txt$/i.test(base)) kind = 'resource';
      entry.inventoryFiles.push({ file: f, kind, sha256: sha256(f) });
    }
    // Binary policy — mirrors binaryFindings[] for customize sources.
    const binaries = await listFiles(src.path, '*.{jar,class}');
    for (const b of binaries) {
      entry.binaryFiles.push({
        file: b, source: src.type, sourceRoot: `solr-${src.type.toLowerCase()}`,
        type: b.endsWith('.jar') ? 'jar' : 'class',
        action: 'PRESERVED', compatibility: 'UNKNOWN', manualReview: true,
        metadata: { sizeBytes: statSize(b), sha256: sha256(b) },
        todo: 'Validate compatibility manually with the artifact owner/vendor.'
      });
      // Record into the shared binaryFindings[] accumulator, de-duped by physical path.
      if (!binaryFindings.some(x => x.file === b)) {
        binaryFindings.push(entry.binaryFiles[entry.binaryFiles.length - 1]);
      }
    }
  } else if (src.processingMode === 'REPORT_ONLY') {
    // Environment-specific Solr: inventory only, no transformation.
    entry.envSolrInventory = (await listFiles(src.path, '*')).map(f => ({
      file: f, source: src.type, sourceRoot: 'env-solr',
      sizeBytes: statSize(f), sha256: sha256(f),
      isBinary: /\.(jar|class)$/i.test(f)
    }));
    solrUpgrade.environmentTodos = solrUpgrade.environmentTodos || [];
    solrUpgrade.environmentTodos.push({
      source: src.type, path: src.path,
      reason: 'Environment-specific Solr detected; application lifecycle is project/environment-specific.',
      action: 'NOT PERFORMED',
      todo: 'Review this environment-specific Solr configuration manually and apply the changes per the project deployment process.'
    });
  }

  solrUpgrade.configurationSources.push(entry);
}
```

#### phase-ccv2-update-analyze-commerce-codebase-2.6.4 — Derive and classify Solr upgrade instructions

Reuse the same `stripDita` Markdown segmenter used by `ccv2-update-transform-dynamic` (`segmentsOf`) — do not duplicate the logic. For each entry in `solrTransitionDocs[]`, segment the doc and classify every derived instruction:

| Shape in the doc | Classification | `kind` |
|---|---|---|
| Before/After `<codeblock>` pair (concrete `<lib dir=…>` → `<str name="modules">…`) | `DETERMINISTIC_AUTO_TRANSFORM` | `xml-replace` |
| `<cmd>` asserting `schema.xml` **version = X.Y** (e.g. "1.6") | `DETERMINISTIC_AUTO_TRANSFORM` for LOCAL_RUNTIME_SOLR + CCV2_SOLR; `MANUAL_REVIEW` for ENVIRONMENT_SPECIFIC_SOLR | `xml-attribute-set` (`/schema/@version`) |
| `<postreq>` with reindex wording | `MANUAL_REVIEW` + populate `reindex.required` | n/a |
| "Consider migrating…" / "if you choose…" / customer-decision wording | `MANUAL_REVIEW` | n/a |
| Instruction targets `.jar`/`.class` (plugin binaries, custom libs) | `BINARY_PRESERVE` | n/a |
| `oldPattern` not present in any customer `inventoryFiles[]` | `NOT_APPLICABLE` | n/a |
| `oldPattern` absent AND `newPattern` already present in the file | `ALREADY_APPLIED` | — |

Every emitted instruction records `{ docHref, docSection, commerceRelease, order, classification, kind, oldPattern, newPattern? }`. Deterministic edits are the only ones `ccv2-update-transform-dynamic` applies; all others are manual-review / informational.

Reindex consolidation: if any transition doc for the resolved target has `reindex.required === true`, set `solrUpgrade.reindex = { required: true, reason: <doc wording>, provenance: [{ docHref, docSection }] }` and emit a `manualReviewItems[]` TODO ("Re-index Solr after upgrade — do NOT auto-execute."). If every applicable doc explicitly states "not necessary" / "not required", set `required: false`.

#### phase-ccv2-update-analyze-commerce-codebase-2.6.5 — Target SAP Solr baseline comparison (informational only)

Locate the target Solr baseline dynamically (do NOT hardcode the full path):

```bash
BASELINE_DIR=$(find "${commerceRoot}" -maxdepth 7 -type d \
  -path '*modules/search-and-navigation/solrserver/resources/solr' 2>/dev/null | head -1)
```

If `BASELINE_DIR` is absent (target solrserver module not deployed): emit **one** `baselineFindings[]` entry with `classification: "UNKNOWN", reason: "Target Solr baseline not found on disk"` and skip the comparison.

For every `configurationSources[]` entry with `processingMode === "TRANSFORM_IN_PLACE"`, compare file sets relative to the configset-equivalent root:

- File only in customer → `CUSTOMER_ADDED` (preserve, report)
- File only in baseline → `TARGET_STANDARD_NEW` (informational — NEVER auto-copy)
- Same relative file in both, `sha256` differs → `CUSTOMER_MODIFIED_OR_DIVERGENT` (preserve, manual review unless a doc-derived deterministic rule applies)
- Same relative file in both, `sha256` matches → not reported (match is the uninteresting case)

**Critical:** this comparison performs ZERO file modification — not even `copy TARGET_STANDARD_NEW` or `delete CUSTOMER_ADDED`. The classification is purely informational so the user knows in-place upgrade may miss new SAP defaults. "customer − target" is NOT a true customer-delta because the source platform baseline is normally unavailable after the swap; use neutral classification only.

#### phase-ccv2-update-analyze-commerce-codebase-2.6.6 — Manifest edit directive

```javascript
solrUpgrade.manifestEdit = { required: false };
if (solrUpgrade.versionChangeRequired && solrUpgrade.selectedSolrVersion && solrUpgrade.sourceSolrVersion !== 'UNKNOWN') {
  // Normalise major.minor only when the input has deterministic >=2 components.
  const parts = String(solrUpgrade.selectedSolrVersion).split('.');
  const normalized = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : null;
  if (!normalized) {
    solrUpgrade.manifestEdit = { required: false, normalizedFormat: 'REJECTED', from: solrUpgrade.sourceSolrVersion, to: solrUpgrade.selectedSolrVersion };
    plan.manualReviewItems = plan.manualReviewItems || [];
    plan.manualReviewItems.push({ source: 'MANIFEST', reason: `Cannot normalize Solr version ${solrUpgrade.selectedSolrVersion} to major.minor.`, todo: 'Update manifest.json → solrVersion manually.' });
  } else {
    solrUpgrade.manifestEdit = {
      required: true,
      from: sourceSolrFromManifest || null,          // null when key was absent
      to: normalized,
      jsonKey: 'solrVersion',
      // H1 — resolved absolute path from the orchestrator's find_manifest
      // sidecar. Emits null when the orchestrator did not supply a resolved
      // path (e.g. no manifest.json was found); downstream treats a null
      // path as "cannot apply this edit" rather than falling back to a
      // bare filename that would resolve to the wrong location.
      manifestPath: manifestPath || null,
      normalizedFormat: 'major.minor',
      provenance: solrUpgrade.mandatoryEvidence
        ? { docHref: solrUpgrade.mandatoryEvidence.docHref, docSection: solrUpgrade.mandatoryEvidence.docSection }
        : { docHref: resolvedVersions.solr?.target?.provenance?.docHref || null, docSection: 'Target TPC default' },
      // Explicit execution-owner relTag for mandatory evidence whose docHref
      // lives in a JDK17 container's docsPerRelease bucket (e.g. "2211.N"),
      // not in any JDK21 bucket. The transition extractor in ccv2-update-read-release-notes
      // already re-stamped mandatoryEvidence.commerceRelease to a JDK21 relTag
      // at the seam (preserving the original key in sourceContainerRelease).
      // Propagate that normalized owner here so the three downstream ownership
      // check sites (ccv2-update-transform-dynamic Step 4.6, orchestrator BLOCKER-1 inline,
      // ccv2-update-reviewer gate iv) can accept the record via one additive
      // branch WITHOUT clearing provenance.docHref (audit intact). For a
      // JDK21-sourced record, this value equals the normal owner relTag; the
      // three sites' existing branches continue to match (behavior unchanged).
      executionOwnerRelease: solrUpgrade.mandatoryEvidence?.commerceRelease || null
    };
  }
}
```

Do NOT add `manifest.solrVersion` merely because it is absent — if the effective source TPC default is still supported, leave the manifest alone.

#### phase-ccv2-update-analyze-commerce-codebase-2.6.7 — Informational evidence (NEVER source-version evidence)

Scan every file in `configurationSources[*].inventoryFiles[]` once more to collect:

- `schema.xml/@version` values (`solrUpgrade.informationalEvidence.schemaXmlVersion[]`)
- `luceneMatchVersion` element values (`solrUpgrade.informationalEvidence.luceneMatchVersion[]`)
- `solr-solrj-*.jar` filename versions discovered under `bin/platform/ext-tools/**` or similar (`solrUpgrade.informationalEvidence.solrClientJar[]`)

All three are reported with the explicit label `"These values are NOT Solr server version evidence."` in `UPDATE_ANALYSIS.md`. **Divergence between these values and `manifest.solrVersion` is NOT an error** and must not be flagged as such.

### phase-ccv2-update-analyze-commerce-codebase-5.7: Append Customize Migration section to UPDATE_ANALYSIS.md

Extend the existing `UPDATE_ANALYSIS.md` in place — do not create a separate document. After the coverage sweep completes, append a `## Customize Migration` block containing everything the downstream skills (`ccv2-update-generate-documentation`, `ccv2-update-reviewer`) need to render/validate the customize outcome. The section is idempotent: if it already exists (from a prior run), replace the block between `<!-- customize-migration:begin -->` and `<!-- customize-migration:end -->` rather than appending a duplicate.

```javascript
function renderCustomizeSection(plan) {
  const sources = plan.summary?.customizeSources || [];
  // binaryFindings[] is a shared global accumulator (customize + Solr + Tomcat).
  // The Customize Migration section renders ONLY customize-source binaries —
  // allow-list by the source classification, never by sourceRoot alone.
  const CUSTOMIZE_BINARY_SOURCES = ['STANDARD_CONFIG_CUSTOMIZE', 'CUSTOMIZE_OVERLAY', 'ENV_CUSTOMIZE'];
  const binaries = (plan.binaryFindings || []).filter(b => CUSTOMIZE_BINARY_SOURCES.includes(b.source));
  const duplicates = plan.duplicateFindings || [];
  const envInv = plan.envInventory || [];
  const projSpecific = plan.projectSpecificApplication || [];
  const manual = plan.manualReviewItems || [];

  const table = (rows) => rows.length === 0 ? '_None detected._\n' : rows.join('\n') + '\n';

  const detectedRows = sources.length === 0 ? '_No customize sources detected._' :
    ['| Path | Type | Lifecycle | Processing Mode | Files |',
     '|------|------|-----------|-----------------|-------|',
     ...sources.map(s => `| ${s.path} | ${s.type} | ${s.lifecycle} | ${s.processingMode} | ${s.fileCount} |`)
    ].join('\n');

  const appliedRows = (() => {
    const items = [
      ...(plan.dependencyChanges || []),
      ...(plan.deprecatedExtensions || []),
      ...(plan.customCodeIssues || []),
    ].filter(it => it.sourceRoot === 'config-customize' || it.sourceRoot === 'customize');
    if (items.length === 0) return '_No customize source transformations planned._';
    return ['| File | Source Root | Transformation | Status |',
      '|------|-------------|----------------|--------|',
      ...items.map(it => `| ${it.file} | ${it.sourceRoot} | ${it.issue || it.oldPattern || ''} | PLANNED |`),
    ].join('\n');
  })();

  const manualRows = manual.length === 0 ? '_None._' :
    ['| Source | Path | Reason | Action | TODO |',
     '|--------|------|--------|--------|------|',
     ...manual.map(m => `| ${m.source} | ${m.path} | ${m.reason} | ${m.action} | ${m.todo} |`)
    ].join('\n');

  const binaryRows = binaries.length === 0 ? '_None._' :
    ['| Path | Source | Type | Compatibility | Action | TODO |',
     '|------|--------|------|---------------|--------|------|',
     ...binaries.map(b => `| ${b.file} | ${b.source} | ${b.type} | ${b.compatibility} | ${b.action} | ${b.todo} |`)
    ].join('\n');

  const duplicateRows = duplicates.length === 0 ? '_None._' :
    ['| Relative Path | Kind | Occurrences | Action |',
     '|---------------|------|-------------|--------|',
     ...duplicates.map(d => `| ${d.relativePath} | ${d.kind} | ${d.occurrences.map(o => o.source).join(', ')} | ${d.action} |`)
    ].join('\n');

  const projRows = projSpecific.length === 0 ?
    '_No project-specific application lifecycle detected. If your project applies `_CUSTOMIZE_` via a custom target (e.g. `customize_local`), review and run it manually after the upgraded overlay has been reviewed._' :
    ['| Source | Evidence | Definition | Automatic Execution | TODO |',
     '|--------|----------|------------|---------------------|------|',
     ...projSpecific.map(p => `| ${p.sourcePath} | ${p.evidence} | ${p.definition} | ${p.automaticExecution} | ${p.todo} |`)
    ].join('\n');

  return `<!-- customize-migration:begin -->
