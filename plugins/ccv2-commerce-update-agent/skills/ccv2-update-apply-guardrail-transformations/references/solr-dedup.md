# Solr Source Rule — dedup & pre-apply guard

Load this when about to apply any `solrUpgrade.migrationInstructions[]` item, or
when deduping Solr edits against ccv2-update-transform-dynamic provenance. For the *design history*
behind the `manifestEdit`-ownership constraint (why this skill never applies it),
read `references/solr-dedup-notes.md`.

## Rule table

`solrUpgrade.configurationSources[]` carries three logical Solr types, two
transformable and one strictly report-only:

| `type` | `processingMode` | Action |
|---|---|---|
| `LOCAL_RUNTIME_SOLR` | `TRANSFORM_IN_PLACE` | Covered by `ccv2-update-transform-dynamic` in ccv2-update-transform-dynamic. **Do NOT re-apply here** unless the plan carries an instruction with `commerceRelease: "all"` that was not applied in any release's slice. |
| `CCV2_SOLR` | `TRANSFORM_IN_PLACE` | Same as `LOCAL_RUNTIME_SOLR`. Dedupe by `canonicalPath` — aliased sources that resolve to the same physical directory were already transformed once by ccv2-update-transform-dynamic. |
| `ENVIRONMENT_SPECIFIC_SOLR` | `REPORT_ONLY` | ⛔ **NEVER apply.** Any `solrUpgrade.migrationInstructions[]` that resolves to an env source is a bug in analyzer output — record in `unhandledItems[]` with reason `"ENVIRONMENT_SPECIFIC_SOLR is REPORT_ONLY and must never be transformed"`, do NOT edit the file. |

The `manifestEdit` for Solr is owned **exclusively** by
`ccv2-update-transform-dynamic` Step 4.6; this skill does NOT fallback-apply it.
See `references/solr-dedup-notes.md`.

## Dedup against ccv2-update-transform-dynamic provenance (sole authority)

```javascript
// The orchestrator pushes
//   transformResults.push({ release: relTag, result: lastResult, reviewResult, attempts })
// so the per-release work report (including its `provenance` array) is nested
// under `.result`, not at the top level. A top-level `r.provenance` read would
// always be undefined → the Set would always be empty → the "sole authority"
// catch-all dedup would be non-functional. Reading `r.result?.provenance`
// restores it.
const alreadyApplied = new Set(
  (transformResults || [])
    .flatMap(r => (r.result?.provenance) || [])
    .filter(p => /^(xml-replace|xml-attribute-set|config|manifest)$/.test(p.kind))
    .filter(p => /solr|manifest\.json$/i.test(p.file || ''))
    .map(p => `${p.docHref}::${p.oldPattern}`)
);
const solrSources = (plan.solrUpgrade?.configurationSources || []);
const transformableSolr = new Set(solrSources
  .filter(s => s.processingMode === 'TRANSFORM_IN_PLACE')
  .map(s => s.canonicalPath || s.path));
const envSolr = new Set(solrSources
  .filter(s => s.processingMode === 'REPORT_ONLY')
  .map(s => s.canonicalPath || s.path));

const applicableSolr = (plan.solrUpgrade?.migrationInstructions || [])
  .filter(i => i.classification === 'DETERMINISTIC_AUTO_TRANSFORM')
  // Do NOT filter by commerceRelease. A `commerceRelease === 'all'` filter
  // would silently drop per-release instructions, defeating the catch-all
  // safety net: an instruction tagged with a concrete release that
  // ccv2-update-transform-dynamic failed to apply (because of a glob miss, pattern-escape
  // issue, or any other ccv2-update-transform-dynamic edge case) would never reach this skill.
  // The actual evidence of application is the ccv2-update-transform-dynamic provenance[] — that
  // is the sole authority for dedup below.
  .filter(i => !alreadyApplied.has(`${i.docHref}::${i.oldPattern}`));         // dedupe vs ccv2-update-transform-dynamic provenance (sole authority)
```

## Per-file idempotency pre-apply guard

```javascript
// Solr-only per-file pre-apply guard. Mirrors the idempotency check that
// ccv2-update-transform-dynamic Step 4.5 performs internally, so the catch-all never
// double-applies a Solr instruction even when the `${docHref}::${oldPattern}`
// dedup Set misses (e.g. a docHref that shows up in two different code paths,
// or an edge case where ccv2-update-transform-dynamic applied the edit without recording
// provenance). For every (instruction, source) pair this skill is about to
// apply, re-read the candidate files first:
//   - if oldPattern is not present → skip with reason
//     "oldPattern not found — assumed applied by ccv2-update-transform-dynamic";
//   - if newPattern is already present → skip with reason
//     "newPattern already present — assumed applied by ccv2-update-transform-dynamic".
// The non-Solr catch-all branch is unchanged.
async function solrPreApplyGuard(inst, file) {
  const current = await read({ file_path: file }).catch(() => null);
  if (current == null) return null;                     // file unreadable — defer to normal error path
  // xml-attribute-set has a semantic oldPattern (e.g. "/schema/@version")
  // that is NOT a literal file string; its idempotency signal is the
  // attribute="value" pair matching inst.newPattern. Handle that kind
  // separately before the generic oldPattern-presence check.
  if (inst.kind === 'xml-attribute-set') {
    const [, attr] = String(inst.oldPattern || '').match(/@([A-Za-z_][A-Za-z0-9_:-]*)$/) || [];
    if (attr && inst.newPattern != null) {
      const esc = String(inst.newPattern).replace(/"/g, '\\"');
      if (new RegExp(`\\b${attr}\\s*=\\s*"${esc}"`).test(current)) {
        return 'newPattern already present — assumed applied by ccv2-update-transform-dynamic';
      }
      return null;                                      // attribute present but different value — proceed with edit
    }
    return null;                                        // malformed oldPattern — defer to normal apply path
  }
  const escapedOld = String(inst.oldPattern || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (escapedOld && !new RegExp(escapedOld).test(current)) {
    return 'oldPattern not found — assumed applied by ccv2-update-transform-dynamic';
  }
  if (inst.kind === 'xml-replace' && inst.newPattern && current.includes(inst.newPattern)) {
    return 'newPattern already present — assumed applied by ccv2-update-transform-dynamic';
  }
  return null;                                          // not skipped — proceed with edit
}
// Invoke solrPreApplyGuard(inst, candidateFile) immediately before each Solr
// catch-all edit/write; when it returns a reason, push the instruction into
// unhandledItems[] with that reason instead of applying it.
```

Any Solr instruction whose target file resolves under an `envSolr` canonical path
is pushed into `unhandledItems[]` instead of being applied, with the reason above.
The `ccv2-update-transform-dynamic` skill's canonical dedup is treated as
authoritative — if it already touched a canonical path, this skill never
re-applies to that same path.
