# Read Release Notes — Error Handling

## Error Handling

| Failure | Action |
|---------|--------|
| `CLAUDE_PLUGIN_ROOT` not set / `update_releases/index.md` missing or unreadable | FAIL with clear error — cannot proceed without the documentation index |
| `index.md` has no `Update Release 2211-jdk21.N` release nodes | FAIL with clear error |
| A referenced doc `href` is missing/unreadable | Warn (`warnings[]`) and skip that document; continue with the rest |
| A release in range has no upgrade guide in the bundle (e.g. jdk21.3) | Warn (`warnings[]`), add to `releasesMissingFromDocs`, skip it; surfaced at the confirmation gate |
| manifest.json (customer project) not found | Require explicit `sourceVersion` parameter, error if also missing |
| Unknown version format | STOP — list valid formats: `2211.xx` (JDK17) or `2211-jdk21.x` (JDK21) |
| Target-minor upgrade guide absent from bundle | Fall back to nearest lower-or-equal minor's guide via walk-back; add `warnings[]` entry; never round up |
| `resolvedVersions.*` sanitization rejects a raw value | Emit `null` for that entry; log the raw value in `warnings[]` |
| An artifact's version is stated nowhere in any in-range guide's prose | Emit `null` + warning (downstream treats null as `manualReview`, never a guessed version) |
| Source-side Solr version absent from the source guide (MAJOR) | `solr.source.*` is `null`; downstream treats null source as "no mandatory transition asserted" |

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Overwriting UPDATE_ANALYSIS.md without reading it first | Read existing file first, merge content from the loaded docs |
| Missing intermediate versions | Enumerate ALL versions between source and target; intersect with releases present in the bundle |
| Ignoring OpenRewrite recipes | Extract them from the jdk21.1 upgrade guide / its step sub-docs — they show what SAP already automates |
| Not handling missing releases (e.g., no 2211-jdk21.3) | The index.md parser only yields releases that have a release node; range minors not present are skipped and recorded in `releasesMissingFromDocs` |
| Hardcoding target library versions | Extract at runtime from the target-minor upgrade-guide prose — never bake versions into prose |
| Gating release nodes on depth alone | Non-release content also sits at the release indent level. Gate on the `Update Release 2211-jdk21.N` **text** pattern, not depth. |
| Attributing a shared-snapshot file to a single release | `library-changes.md` / `third-party-compatibility.md` / `spring-framework-changes.md` / `fixed-issues.md` are one base-2211 snapshot each. Load once into the cross-cutting bucket; never push into `docsPerRelease[key]`. |
| Emitting a resolvedVersions value with parenthetical qualifiers (e.g. `"6.0.0 (Servlet 6.0)"`) | The `sanitizeVersion` helper strips these; downstream skills inject values directly into `<version>` tags and will produce invalid pom.xml otherwise |
| Identifying a doc's minor or role by parsing a title | Use the `versionIndex` built in phase-ccv2-update-read-release-notes-3.1 from the `index.md` release tree (`upgrade_guide_href` per minor). |
| Reading only the target minor's guide and stopping | SAP does not restate unchanged artifacts at each minor. Walk backwards through all minors in `[0..target]` per artifact until a value is found; emit `null` only if nothing in the entire range mentions it. |
| Following a `../dir/x.md` link to a path that does not exist | Strip `../dir/` and resolve the BASENAME against `update_releases/`; if absent, skip silently. |
| Letting the Read tool truncate a large doc | Docs over ~25K tokens are truncated. Detect truncation in `loadDoc` and page through with `offset`/`limit`, concatenating windows. |

## Success Criteria

- ✅ Source version detected from manifest.json (or provided)
- ✅ Target version validated
- ✅ Update type classified (MAJOR or MINOR)
- ✅ `index.md` loaded and parsed into `releases[]` (anchored on `Update Release 2211-jdk21.N` release nodes)
- ✅ Release range resolved: `releasesInRange` intersected with releases present in the bundle; `releasesMissingFromDocs` recorded
- ✅ Each in-range release's docs read into `loadedDocs` — release note + `upgrading-to-N.md` guide + one-level linked sub-docs; shared-snapshot files loaded ONCE into a cross-cutting bucket (never per-release attributed)
- ✅ One-level link expansion run: `[text](x.md)` targets basename-resolved into `update_releases/`; those that exist and are absent from `index.md` are loaded and attributed to the same release; `xrefExpandedDocs` recorded; absent basenames skipped silently
- ✅ Oversized docs (>~25K tokens) read in `offset`/`limit` chunks and concatenated — no silent truncation
- ✅ Target-minor upgrade-guide prose used for dynamic version resolution
- ✅ `resolvedVersions` emitted as bare, sanitized version strings (or `null` when not derivable) — never hardcoded
- ✅ `## Resolved Target Versions` table written to update-artifacts/UPDATE_ANALYSIS.md
- ✅ update-artifacts/UPDATE_ANALYSIS.md generated/updated with per-release blocks + cross-cutting sections
- ✅ `version-update-metadata.json` written with `releasesInRange`, `releasesMissingFromDocs`, `metadataReleasesUsed`, `docsPerRelease`, `resolvedVersions`, `resolvedProvenance`, `warnings`
- ✅ All warnings logged for missing docs, missing releases, fallbacks, or sanitization failures
