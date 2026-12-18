# Skill Implementation

## Implementation

### 🛑 MANDATORY: Journal wrapping (non-optional)

**Every** `Agent()` invocation below MUST be wrapped with journal helpers so `RUN_JOURNAL_*.md` grows LIVE as the run progresses. The user relies on this file to check progress mid-run (via `tail -f` or `cat`) — a run that writes nothing to the journal until the end is a failed run, even if it succeeds functionally.

### 🛑 MANDATORY: One journal entry per Agent() call (do NOT collapse iterations)

Each `Agent()` call MUST produce exactly one `appendPhaseEntry` call. **Collapsing multiple iterations into a single summary entry violates this spec** and defeats the purpose of a live journal — the user cannot see iteration-by-iteration progress mid-run, cannot catch infinite loops early, cannot pinpoint which iteration introduced a problem.

**Specifically forbidden:**
- Writing one "ccv2-update-build-sap-commerce: 10 iterations, error trend 2→12→1→..." entry instead of 10 separate `build.iter-N` + 10 `build-fix.iter-N` entries.
- Writing a single "Reviewer: PASS" one-liner instead of a full reviewer entry per iteration.
- Aggregating the "fix history" at the end of a loop in lieu of per-iteration entries.

**Rule**: if orchestrator code calls `Agent()` N times inside a loop, the journal must contain N `appendPhaseEntry` sections for that loop — one for each `Agent()` call, written AS SOON AS the call returns. A loop that produces 20 Agent() calls produces 20 journal entries, not 1 summary.

### 🛑 MANDATORY: Journal-first workflow (preamble BEFORE spawn)

Each `Agent()` call MUST be preceded by `appendJournalPreamble(...)`. The preamble is written to disk BEFORE the subagent spawns and describes the **intent**: what the next invocation is about to do, what documentation it will consult, what it is expected to decide. When the subagent returns, `runPhaseWithJournal` promotes the preamble in place — replacing `⏳ in progress` with `✅` / `⚠️` / `❌`, appending the outcome below the Intent. The Intent text stays, so the finished entry reads **intent → outcome** as one coherent chain-of-thought section.

**Why this matters**: in prior runs the orchestrator LLM wrote journal entries AFTER the Agent() call returned, by which point the LLM had already shifted focus to the next skill. The result was collapsed tables with one-line summaries instead of the reasoning that justified each decision. Writing the preamble first inverts the incentive: the Intent is captured while the LLM is still thinking about THIS skill.

**Preamble rules:**
- **Prose, 2–4 sentences.** Not a bullet list. Not a one-liner.
- States (a) the specific intent of this invocation, (b) sources that will be consulted (UPDATE_ANALYSIS.md sections, log files, prior-iter results), (c) in loop iterations, context carried from the prior iter (e.g. "iter 2 fixed 234 import_errors; expecting symbol_not_found residuals (~45) now").
- No markdown headings or sublists inside the preamble text.
- Written in the voice of the orchestrator ("about to run build iter 3", not "the subagent will…").

**The pattern for every skill** — preamble first, then wrapper:

```javascript
await appendJournalPreamble(journalPath, "<phaseName>", "<skillName>",
  `About to <specific action> — intent: <what we're trying to achieve>.
   Will consult <specific sources>. ${priorIterContext}`);

const output = await runPhaseWithJournal(journalPath, "<phaseName>", "<skillName>", async () => {
  return await Agent({
    subagent_type: "general-purpose",
    description: "...",
    prompt: `Use skill: <skill-name>
      ...
      IMPORTANT: include a \`journalEntry\` block in your JSON output per the
      schema in this skill's Output section. Populate summary,
      documentationConsulted, decisions, and problems fields with what you
      actually did, read, decided, and encountered.

      IMPORTANT: your journalEntry describes THIS invocation only. Do NOT
      aggregate across prior iterations or runs — the orchestrator stitches
      iterations together via separate entries.`
  });
});
```

**Never call `Agent({...})` directly for an update phase.** The wrapper is the only path — it guarantees a journal entry lands for every subagent spawn. **Never call `runPhaseWithJournal` without first calling `appendJournalPreamble`** for the same `phaseName` + `skillName`. Both calls together are the atomic unit.

**For loops (ccv2-update-build-sap-commerce build, ccv2-update-orchestrator:ant updatesystem step, ccv2-update-orchestrator:runtime-validation)**: apply the SAME pattern per iteration. Do NOT wait for the loop to finish. A ccv2-update-build-sap-commerce run with 8 iterations produces 8 separate journal entries for the build step (`"build.iter-1"` ... `"build.iter-8"`) + 8 separate entries for `ccv2-update-fix-build-errors` (`"build-fix.iter-N"`) + 8 reviewer entries (`"build-review.iter-N"`), each written AS SOON AS the respective `Agent()` call returns. Never buffer them until loop exit.

**For AskUser interactions**: wrap with `appendUserInteraction` using `askedAt = Date.now()` captured BEFORE the AskUser call.

**At the very start of the run (before ccv2-update-read-release-notes)**: call `initJournal` and capture `runStart = Date.now()`.

**At the very end (after the last skill, or on early termination)**: call `finalizeJournal(journalPath, runStart, "<verdict>")`.

Failure to journal ANY skill means the audit trail is broken — this is not documentation drift, it is a correctness violation.

---

### Initialize journal (before all other skills)

```javascript
const journalPath = await initJournal(sourceVersion, targetVersion, input.commerceRoot);
const runStart = Date.now();
const llmModel = process.env.CLAUDE_MODEL || 'unknown';
console.log(`📓 Run journal: ${journalPath}`);
```

The journal path is stored in `journalPath` for the rest of the run. Every subsequent `appendPhaseEntry` / `appendUserInteraction` / `finalizeJournal` call uses it.

```javascript
// Read the resolved manifest path sidecar written by skills/ccv2-update-start/SKILL.md Step [3/8].
// Hoisted here (before ccv2-update-read-release-notes) so it can be passed to ccv2-update-read-release-notes for direct
// manifest.json access without a two-candidate search. Reads the same sidecar that is
// used later for ccv2-update-analyze-commerce-codebase. Gracefully empty when the project has no
// manifest.json (non-CCv2 classic project with no manifest).
const MANIFEST_PATH = (await read({ file_path: `${input.commerceRoot}/.claude/pre-update-solr-manifest-path` }).catch(() => '')).trim();
```

### ccv2-update-read-release-notes: Pre-Analysis

```javascript
// Target version is REQUIRED. It is auto-detected from hybris/bin/platform/build.number
// by the /ccv2-update-start pre-flight and passed in. No hardcoded fallback — a missing value
// means the caller didn't run pre-flight properly, and we should refuse to guess.
if (!input.targetVersion) {
  throw new Error(
    'targetVersion is required. It must be auto-detected from ' +
    'hybris/bin/platform/build.number by the /ccv2-update-start pre-flight. ' +
    'Run /ccv2-update-start instead of invoking this skill directly.'
  );
}
const targetVersion = input.targetVersion;

// DELEGATE to subagent - keep orchestrator context clean.
// runPhaseWithJournal makes the Agent() call + journal entry one atomic op.
await appendJournalPreamble(journalPath, "read-release-notes", "ccv2-update-read-release-notes",
  `About to load the SAP release notes for the ${input.sourceVersion || '<auto-detect>'} → ${targetVersion}
   range and generate a per-release UPDATE_ANALYSIS.md. Will consult
   update_releases/index.md, the per-release upgrade guides it indexes,
   and manifest.json for source version auto-detection. Expected to produce
   releasesInRange, releasesMissingFromDocs, and resolvedVersions (Spring,
   Tomcat, Solr) by per-artifact walk-back across the in-range releases.`);
const releaseNotesResult = await runPhaseWithJournal(journalPath, "read-release-notes", "ccv2-update-read-release-notes", async () => {
  return await Agent({
    subagent_type: "general-purpose",
    description: "Load release notes and detect version",
    prompt: `Use skill: ccv2-update-read-release-notes

    Input:
    - codebasePath: ${input.commerceRoot}
    - targetVersion: ${targetVersion}
    ${input.sourceVersion ? `- sourceVersion: ${input.sourceVersion}` : ''}
    ${MANIFEST_PATH ? `- manifestPath: "${MANIFEST_PATH}"` : ''}
    Load update_releases/index.md, resolve the release range, read each
    in-range release's upgrade docs, and generate a per-release UPDATE_ANALYSIS.md.

    IMPORTANT: include a \`journalEntry\` block in your JSON output per the
    schema in this skill's Output section. Populate summary,
    documentationConsulted (update_releases Markdown docs consulted),
    decisions (update type detection, version-resolution choices), and problems
    (missing docs, skipped links) with what you actually did.`
  });
});
// The read-release-notes entry is written automatically by runPhaseWithJournal above.

const sourceVersion = releaseNotesResult.sourceVersion || input.sourceVersion;
const updateType = releaseNotesResult.updateType || 'MAJOR';   // OBSERVATION only; gates nothing

// Derive the release-tag base from a target version so release-tag construction does NOT
// hardcode a specific SAP generation (2211-jdk21, 2311-jdk21, 2411-jdk25…). Shape is
// "<base>.<minor>". Fails CLOSED on an unexpected shape — never silently builds a wrong tag.
// Defined once here; reused at the version-confirmation gate and the Phase 3a loop.
function deriveBaseFromTarget(tv) {
  if (!tv || typeof tv !== 'string') throw new Error(`Cannot derive release base: target version missing/invalid (${tv})`);
  const m = tv.match(/^(.+)\.\d+$/);
  if (!m) throw new Error(`Cannot derive release base from target version "${tv}" — expected "<base>.<minor>"`);
  return m[1];
}
```

### version-confirmation gate (ccv2-update-orchestrator): VERSION CONFIRMATION (human gate — MANDATORY)

Before any codebase changes, the customer must confirm the resolved source and target versions and the incremental release range. This gate lets the customer correct a mis-detected version (source from `manifest.json`, target from `build.number`) and see exactly which JDK21 releases will be applied — and which in-range releases have no bundled documentation — before transformations begin.

```javascript
// Loop until the user confirms. `ccv2-update-read-release-notes` returns:
//   sourceVersion, targetVersion, updateType, intermediateVersions,
//   releasesInRange (minors that will be applied), releasesMissingFromDocs.
let confirmed = false;
let rn = releaseNotesResult;
let effectiveSource = sourceVersion;
let effectiveTarget = targetVersion;

while (!confirmed) {
  // Base derived from the current effective target so the preview tags match the range
  // being confirmed (not a hardcoded generation). Fails closed on a malformed target.
  const gateBase  = deriveBaseFromTarget(effectiveTarget);
  const inRange   = (rn.releasesInRange || []).map(n => `${gateBase}.${n}`).join(', ') || '(none)';
  const missing   = (rn.releasesMissingFromDocs || []).map(n => `${gateBase}.${n}`).join(', ') || 'none';

  const answer = await AskUserQuestion({
    questions: [{
      header: "Confirm versions",
      question:
        `Detected SOURCE: ${effectiveSource} (from manifest.json)\n` +
        `Detected TARGET: ${effectiveTarget} (from build.number)\n` +
        `Update type: ${rn.updateType}\n` +
        `Releases to apply incrementally: ${inRange}\n` +
        `In range but MISSING from bundled docs (skipped): ${missing}\n\n` +
        `Proceed with these versions?`,
      multiSelect: false,
      options: [
        { label: "Confirm & proceed", description: "Versions and release range are correct — start the update." },
        { label: "Edit source", description: "Override the detected source version and recompute the range." },
        { label: "Edit target", description: "Override the detected target version and recompute the range." },
        { label: "Abort", description: "Stop the run without making any changes." },
      ],
    }],
  });
  const choice = answer["Confirm versions"];

  if (choice === "Abort") {
    throw new Error('Update aborted by user at version-confirmation gate. No changes were made.');
  }

  if (choice === "Confirm & proceed") { confirmed = true; break; }

  // Edit source / Edit target — collect the override, then re-invoke ccv2-update-read-release-notes.
  const editWhich = choice === "Edit source" ? "source" : "target";
  const edit = await AskUserQuestion({
    questions: [{
      header: `New ${editWhich}`,
      question: `Enter the corrected ${editWhich} version (e.g. ${editWhich === 'source' ? '2211.35 or 2211-jdk21.7' : '2211-jdk21.15'}). Choose "Other" to type it.`,
      multiSelect: false,
      options: [
        { label: "Keep current", description: `Leave ${editWhich} as ${editWhich === 'source' ? effectiveSource : effectiveTarget}.` },
      ],
    }],
  });
  const typed = edit[`New ${editWhich}`];
  if (typed && typed !== "Keep current") {
    if (editWhich === "source") effectiveSource = typed;
    else effectiveTarget = typed;
  }

  // Re-invoke ccv2-update-read-release-notes with the overridden version(s). It recomputes the
  // range and regenerates UPDATE_ANALYSIS.md; then we re-present the gate.
  rn = await Agent({
    subagent_type: "general-purpose",
    description: "Recompute release range after version edit",
    prompt: `Use skill: ccv2-update-read-release-notes

  Input:
  - codebasePath: ${input.commerceRoot}
  - targetVersion: ${effectiveTarget}
  - sourceVersion: ${effectiveSource}
  ${MANIFEST_PATH ? `- manifestPath: "${MANIFEST_PATH}"` : ''}

  Recompute the release range for the overridden versions.
  Load update_releases/index.md and regenerate the per-release UPDATE_ANALYSIS.md.`
  });
}

// Adopt the confirmed values for all downstream skills.
const confirmedSourceVersion = effectiveSource;
const confirmedTargetVersion = effectiveTarget;

// Load Solr evidence sidecars written by skills/ccv2-update-start/SKILL.md and the Solr
// transition-doc index produced by ccv2-update-read-release-notes. All three are optional —
// an empty string / empty array is a legitimate value when the project has no
// manifest.solrVersion / no useConfig.solr.location / no explicit Solr
// upgrade documents in range.
//
// Corrective patch #4 (H1) — the writer in skills/ccv2-update-start/SKILL.md Step [3/8]
// persists these sidecars under `$COMMERCE_ROOT/.claude/` (COMMERCE_ROOT is
// the directory containing `bin/platform`). The orchestrator's own bash
// block at the top of this file already reads one of these sidecars from
// `$COMMERCE_ROOT` (see MANIFEST_SOLR_LOCATION, line 168). The three JS
// reads below previously used `${input.codebasePath}/.claude/...`, which
// on a real CCv2 layout (`codebasePath` points to `.../core-customize/hybris/bin/custom`)
// resolves to a non-existent `.claude` directory and silently drops every
// Solr sidecar. The orchestrator already receives the correct root as
// `input.commerceRoot` ("Path to SAP Commerce root" — see Input docs);
// read Solr-specific sidecars from the same canonical root.
// (MANIFEST_PATH is hoisted before ccv2-update-read-release-notes so ccv2-update-read-release-notes can use it.)
const MANIFEST_SOLR_VERSION = (await read({ file_path: `${input.commerceRoot}/.claude/pre-update-solrVersion` }).catch(() => '')).trim();
const MANIFEST_SOLR_LOCATION = (await read({ file_path: `${input.commerceRoot}/.claude/pre-update-solr-config-location` }).catch(() => '')).trim();
// Read solrTransitionDocs[] from the persisted metadata file that
// phase-ccv2-update-read-release-notes-5 already writes to disk (its output). Pulling from
// releaseNotesResult.rawMetadata would silently drop them (not a field on
// the ccv2-update-read-release-notes return contract) and the analyzer would never
// classify SAP_EXPLICIT_MIGRATION_REQUIREMENT. Uses the same `read()` helper
// used above for the sidecar files; falls back to [] when the metadata file
// is absent (first run before ccv2-update-read-release-notes completes writes it).
const SOLR_TRANSITION_DOCS_JSON = await (async () => {
  try {
    const metaText = await read({ file_path: `${input.codebasePath}/version-update-metadata.json` });
    const meta = JSON.parse(metaText);
    return JSON.stringify(meta.solrTransitionDocs || []);
  } catch { return '[]'; }
})();
```

> After this gate, all downstream skills use `confirmedSourceVersion` / `confirmedTargetVersion`.
>
> **Increment model:** Documentation is consumed **release by release** and accumulated into `UPDATE_ANALYSIS.md` (one `## Release 2211-jdk21.N` block per release in range). Transforms and the build run **once** against the cumulative result — there is no per-release build loop. SAP's upgrade guides are cumulative, and intermediate releases may not build standalone.

### ccv2-update-analyze-commerce-codebase: Analysis

```javascript
// DELEGATE to subagent via runPhaseWithJournal — journal entry is automatic.
await appendJournalPreamble(journalPath, "analyze-codebase", "ccv2-update-analyze-commerce-codebase",
  `About to scan ${input.codebasePath} and generate transformation-plan.json for the
   ${confirmedSourceVersion} → ${confirmedTargetVersion} range. Will consult
   UPDATE_ANALYSIS.md (per-release sections), the raw update_releases Markdown docs
   (via docsPerRelease — the completeness source of truth, not the summary),
   and the customize/Solr source lists for processingMode-driven walks.
   Expected to attribute each planned change to its originating release and
   emit binaryFindings[] + duplicateFindings[] + solrUpgrade plan.`);
const analysisResult = await runPhaseWithJournal(journalPath, "analyze-codebase", "ccv2-update-analyze-commerce-codebase", async () => {
  return await Agent({
    subagent_type: "general-purpose",
    description: "Analyze SAP Commerce codebase",
    prompt: `Use skill: ccv2-update-analyze-commerce-codebase

Input:
- codebasePath: ${input.codebasePath}
- commerceRoot: ${input.commerceRoot}
- platformHome: ${PLATFORM_HOME}
- customizeSources: ${CUSTOMIZE_SOURCES_JSON}
- solrSources: ${SOLR_SOURCES_JSON}
- tomcatSources: ${TOMCAT_SOURCES_JSON}
- sourceSolrFromManifest: ${MANIFEST_SOLR_VERSION}         # may be empty when the key is absent
- solrConfigLocationFromManifest: ${MANIFEST_SOLR_LOCATION} # raw manifest.useConfig.solr.location
- manifestPath: "${MANIFEST_PATH}"                          # H1 — resolved absolute path from find_manifest; empty when no manifest.json found
- solrTransitionDocs: ${SOLR_TRANSITION_DOCS_JSON}         # from version-update-metadata.json
- sourceVersion: ${confirmedSourceVersion}
- targetVersion: ${confirmedTargetVersion}
- updateType: ${updateType}
- releasesInRange: ${JSON.stringify((rn.releasesInRange || []).map(n => `${deriveBaseFromTarget(confirmedTargetVersion)}.${n}`))}

Read update-artifacts/UPDATE_ANALYSIS.md for version-specific rules. It is organized per release
(one "## Release 2211-jdk21.N" block per release in range) followed by cross-cutting
sections; attribute each planned change to its originating release where possible.
Run the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep against the RAW update_releases Markdown docs (loaded via
docsPerRelease from version-update-metadata.json), NOT against UPDATE_ANALYSIS.md —
the summary is lossy and is not the completeness source of truth.
For each customizeSources[] entry, walk according to its processingMode:
  - TRANSFORM_AND_APPLY (STANDARD_CONFIG_CUSTOMIZE) → scan as source root, tag sourceRoot:"config-customize"
  - TRANSFORM_AND_REPORT (CUSTOMIZE_OVERLAY)        → scan as source root, tag sourceRoot:"customize"
  - REPORT_ONLY (ENV_CUSTOMIZE)                     → inventory only (envInventory[]), NEVER transform
For every .jar/.class encountered under any source: emit binaryFindings[] (PRESERVED, UNKNOWN)
and NEVER push into a change array. Emit duplicateFindings[] for same-relative-path
occurrences across sources (IDENTICAL_DUPLICATE / CONFLICTING_DUPLICATE — never merge).
Generate transformation plan.

Run phase-ccv2-update-analyze-commerce-codebase-2.6 (Solr upgrade planning). Resolve the effective source Solr server
version with strict precedence (manifest.solrVersion > resolvedVersions.solr.source.default
> UNKNOWN). NEVER infer the source Solr server version from schema.xml/@version,
luceneMatchVersion, or Solr client JAR filenames — those are informational only.
Decide the target per task §6 + Adjustment 1: compatibility-first, never downgrade,
preserve supported current versions, and treat an "Upgrading to Solr X" doc as a
mandatory version transition ONLY when it carries noLongerSupported wording matching
the resolved source or explicit "must upgrade" / "required to upgrade" wording.
Inventory each solrSources[] entry (TRANSFORM_IN_PLACE scans config files + .jar/.class;
REPORT_ONLY env sources are inventory-only). Compare TRANSFORM_IN_PLACE sources against
the target SAP Solr baseline (informational — NEVER modify files). Emit solrUpgrade
plan section.

Inventory each tomcatSources[] entry (read-only, bounded to the authorized root — never
follow symlinks outside it). Serialize them verbatim (with inventoryFiles[]) into
summary.tomcatSources[]. Route every .jar/.class under a Tomcat source into the SAME
binaryFindings[] array (PRESERVED/UNKNOWN), de-duplicated by physical path so a file
already recorded under another source is not emitted twice. Do NOT run an SSL
scan here — SSL migration is planned by the phase-ccv2-update-analyze-commerce-codebase-5.6
coverage sweep (a server.xml hit tagged fileClass: "tomcat-config"); this inventory merely enumerates files.

IMPORTANT: include a \`journalEntry\` block in your JSON output per the
schema documented in the orchestrator's Run Journal section. Populate
summary (what you scanned + counts), documentationConsulted
(UPDATE_ANALYSIS.md sections referenced), decisions (categorization
choices, customCodeIssues routing), and problems if any.`
  });
});
```

### ccv2-update-orchestrator:analysis-review — INSPECT ANALYZE SELF-REVIEW

This stage is a collaboration, not a single actor: `ccv2-update-analyze-commerce-codebase` **spawns** `ccv2-update-reviewer` on the plan it just produced (review-in-subagent pattern), `ccv2-update-reviewer` **judges** the plan and returns a verdict, and `ccv2-update-analyze-commerce-codebase` carries that verdict back as `reviewResult`. The orchestrator does NOT spawn the reviewer itself — it only **inspects** the returned `reviewResult` and gates on `approved`:

```javascript
// ccv2-update-analyze-commerce-codebase returns { transformationPlan, planSummary, reviewResult }
// (see ccv2-update-analyze-commerce-codebase SKILL.md § "Return value"). The reviewer was already
// invoked at the end of ccv2-update-analyze-commerce-codebase and the result is on disk in
// .claude/run-history/<runId>/reviewer-ledger.jsonl.

const planReview = analysisResult.reviewResult;

if (!planReview || typeof planReview.approved !== 'boolean') {
  // Contract violation — analyze did not self-review. The audit script
  // (validation/audit-reviewer-coverage.sh) will also flag this because the
  // ledger will be missing the plan_approval entry.
  await finalizeJournal(journalPath, runStart,
    "❌ Failed at analysis self-review — ccv2-update-analyze-commerce-codebase returned no reviewResult (contract violation)");
  throw new Error('ccv2-update-analyze-commerce-codebase did not self-review the plan — see SKILL.md § "Mandatory Final Step"');
}

if (!planReview.approved) {
  // `approved: false` now means the reviewer wants HUMAN SIGN-OFF, not an automatic
  // fatal abort. The reviewer sets it when it auto-removed planned items
  // (planReview.removals) or detected high-risk security changes
  // (planReview.highRiskWarnings — OAuth2/SAML/WebSecurityConfigurerAdapter/
  // filter-chain/datasource). These are COMMON in JDK21 updates, so we route them
  // to an operator checkpoint in the orchestrator's OWN turn (same human-in-the-loop
  // pattern as the Tanuki arm64 pre-flight — see reviewer validation-rules.md
  // § Environment Prerequisites), instead of killing every security-touching run.
  const decision = await AskUserQuestion({
    questions: [{
      header: "Plan sign-off",
      multiSelect: false,
      question:
        `The plan reviewer (${planReview.reviewResult}) needs sign-off before transformations run.\n` +
        (planReview.removals?.length
          ? `• Auto-removed ${planReview.removals.length} planned item(s): ` +
            planReview.removals.map(r => r.reason).join('; ') + `\n`
          : ``) +
        (planReview.highRiskWarnings?.length
          ? `• High-risk security changes:\n  - ` + planReview.highRiskWarnings.join('\n  - ') + `\n`
          : ``) +
        `Proceed with the update?`,
      options: [
        { label: "Approve & proceed", description: "Accept the reviewer's removals/high-risk changes and continue the update." },
        { label: "Reject", description: "Abort the run. Review the plan manually and re-run." }
      ]
    }]
  });
  const operatorApproved = /approve/i.test(decision?.answers?.["Plan sign-off"] || "");

  // Record the operator's decision to the reviewer ledger. This is a HUMAN-approval
  // record (not the orchestrator reviewing its own work), so — like the env pre-flight
  // carve-out — the orchestrator writes it itself, under a distinct reviewType so it
  // does NOT shadow the `plan_approval` verdict line written by
  // ccv2-update-analyze-commerce-codebase. See reviewer-ledger-schema.md § carve-outs.
  await bash(`mkdir -p .claude/run-history/${runId}`);
  await bash(`printf '%s\\n' ${JSON.stringify(JSON.stringify({
    timestamp: new Date().toISOString(),
    callerSkill: "ccv2-update-orchestrator",
    phase: "analysis-review",
    reviewType: "plan_signoff_approval",
    verdict: planReview.reviewResult,          // REJECTED | APPROVED_WITH_WARNINGS
    highRiskCount: planReview.highRiskWarnings?.length ?? 0,
    removalsCount: planReview.removals?.length ?? 0,
    humanApproved: operatorApproved,
    canProceed: operatorApproved,              // MUST be boolean — audit flags null
  }))} >> .claude/run-history/${runId}/reviewer-ledger.jsonl`);

  if (!operatorApproved) {
    await finalizeJournal(journalPath, runStart, "❌ Plan review rejected by operator at sign-off");
    throw new Error('Plan review rejected at human sign-off — cannot proceed with update');
  }
  console.log(`✅ Operator approved plan (${planReview.reviewResult}) at sign-off.`);
}

console.log(`✅ Plan approved with ${planReview.modifications?.length ?? 0} modifications`);
console.log(`⚠️ Warnings: ${planReview.warnings?.length ?? 0}` +
  (planReview.highRiskWarnings?.length ? ` (${planReview.highRiskWarnings.length} high-risk)` : ``));
```

### ccv2-update-transform-dynamic: Transformation (Release-by-Release with Review Loop)

**AXIS: the release is the unit of work.** The transformation stage is driven by the resolved release range, not by transformation type. The orchestrator loops over `releasesInRange` (ascending — e.g. `[1, 2, 4, 5, ...]`), and for each release applies **all** the transformations that release's documentation mandates. The single helper skill `ccv2-update-transform-dynamic` is invoked on that release's slice, followed by the sequential, order-sensitive edits (`deprecatedExtensions` commented out in `localextensions.xml`, then ad-hoc `customCodeIssues`), and a single commit. `ccv2-update-transform-dynamic` derives every upgrade rule — source-code (javax→jakarta, Spring 6 API, Spring Security 6), Maven/Gradle dependency updates, and properties/XML/server.xml config changes — **at runtime from that release's raw update_releases Markdown docs**, using the plan's `resolvedVersions` as the value source for version bumps. There are no hardcoded rule tables. Releases themselves stay **serial** (SAP guides are cumulative). The loop is **identical for MAJOR and MINOR** updates — only the length of `releasesInRange` differs.

**CRITICAL WORKFLOW** — for each release in range:
1. Filter `transformation-plan.json` to that release's changes (items where `release === relTag || release === 'all'`)
2. Skip the release if its slice is empty (log only)
3. Spawn ONE work subagent that applies the slice (ccv2-update-transform-dynamic on the subset, `deprecatedExtensions` commented out, + ad-hoc edits for `customCodeIssues`) and commits a single per-release commit
4. **Orchestrator calls reviewer** to validate that release's slice (`releaseFilter: relTag`)
5. If reviewer finds issues → re-spawn to fix (up to `maxAttempts`)
6. Loop until reviewer approves, then move to the next release

The reviewer validates each release's work IMMEDIATELY after it's committed. **Build is NOT run per release** — releases are transformed and committed one at a time; the single build/fix loop (ccv2-update-build-sap-commerce) runs once against the cumulative result, because SAP's upgrade guides are cumulative and intermediate releases may not build standalone.

```javascript
// The release loop is IDENTICAL for MAJOR and MINOR updates — the only difference is
// the length of releasesInRange (MAJOR: 1..targetMinor; MINOR: sourceMinor+1..targetMinor).
// Do NOT guard on updateType: a MINOR update still has a populated range and a
// release-attributed plan, and must run the same loop.

// Load inputs into this scope. releasesInRange is produced by ccv2-update-read-release-notes and
// carried on the confirmation gate's result (rn); transformationPlan is the reviewer-
// approved plan on disk (stamped with a `release` per item by ccv2-update-analyze-commerce-codebase).
const releasesInRange = rn.releasesInRange || [];   // ascending minors, e.g. [1,2,4,5,...]
const transformationPlan = JSON.parse(
  await read(`${input.commerceRoot}/update-artifacts/transformation-plan.json`)
);

// Release-tag base derived from the confirmed target version via deriveBaseFromTarget()
// (defined once near the version-confirmation gate) — no hardcoded SAP generation, fails
// closed on a malformed target. relTag = `${releaseBase}.${minor}` for each in-range minor.
const releaseBase = deriveBaseFromTarget(confirmedTargetVersion);

// Per-release plan slices are emitted by ccv2-update-analyze-commerce-codebase as
// transformation-plan-<relTag>.json files (pre-filtered to release === relTag || 'all').
// Phase 3a reads those directly instead of slicing the shared plan in-memory, so the
// orchestrator passes a PATH to the transform subagent rather than inlining the plan JSON.
// A fresh read per attempt also picks up any reviewer mutation of the SHARED plan
// (e.g. F-02 solrUpgrade.status) — per-release files themselves are read-only in Phase 3a.
async function loadReleasePlan(relTag) {
  const releasePlanPath = `${input.commerceRoot}/update-artifacts/transformation-plan-${relTag}.json`;
  const raw = await read(releasePlanPath);
  if (!raw) throw new Error(`Missing per-release plan: ${releasePlanPath} (analyze did not emit it — rerun the analysis phase)`);
  return JSON.parse(raw);
}

// A per-release slice is empty when it has no dependency / deprecated-extension /
// customCodeIssues items. (Cross-release solr work is handled by hasSolrWork below.)
const planIsEmpty = (p, hasSolrWork = false) =>
  !(p.dependencyChanges || []).length &&
  !(p.deprecatedExtensions || []).length &&
  !(p.customCodeIssues || []).length &&
  !hasSolrWork;

// transformResults[] is declared at module scope so aggregateTransformResults() can
// reference it from updateIncrementalReport() and saveFinalCheckpoint().
// Do NOT redeclare this inside the loop or inside any function.
const transformResults = [];

for (const rel of releasesInRange) {
  const relTag = `${releaseBase}.${rel}`;
  const releasePlanPath = `${input.commerceRoot}/update-artifacts/transformation-plan-${relTag}.json`;
  const releasePlan = await loadReleasePlan(relTag);

  // Solr-only slices (a release whose only mandated work is a
  // deterministic Solr migrationInstruction OR a manifestEdit owned by this
  // release) must NOT be skipped by planIsEmpty. The ownership rule for
  // manifestEdit mirrors ccv2-update-transform-dynamic Step 4.6 exactly:
  //   (a) manifestEdit.provenance.docHref is listed in plan.docsPerRelease[relTag], OR
  //   (b) manifestEdit has no docHref AND relTag === <base>.<first-release-minor>.
  // Computed inline so planIsEmpty stays a pure predicate on its two inputs.
  // NOTE: solrUpgrade / docsPerRelease / summary live in the SHARED plan; the
  // transform-dynamic subagent reads them from there. For the orchestrator's own
  // skip decision we read them from the SHARED transformationPlan loaded above.
  const solrInstructions = transformationPlan.solrUpgrade?.migrationInstructions || [];
  const hasDeterministicSolrInstruction = solrInstructions.some(i =>
    i.commerceRelease === relTag && i.classification === 'DETERMINISTIC_AUTO_TRANSFORM');
  const me = transformationPlan.solrUpgrade?.manifestEdit;
  const manifestEditOwnedHere = !!(me && me.required && (
    // Accept the explicit executionOwnerRelease emitted by phase-ccv2-update-analyze-commerce-codebase-2.6.6
    // when the mandatory evidence originates from a JDK17 container's doc.
    // Legacy two branches are unchanged; this adds one additive branch at the
    // front. provenance.docHref is NOT cleared.
    (me.executionOwnerRelease && relTag === me.executionOwnerRelease)
    || (me.provenance?.docHref && (transformationPlan.docsPerRelease?.[relTag] || []).includes(me.provenance.docHref))
    || (!me.provenance?.docHref && relTag === (transformationPlan.summary?.releasesInRange?.[0] != null ? `${releaseBase}.${transformationPlan.summary.releasesInRange[0]}` : relTag))
  ));
  const hasSolrWork = hasDeterministicSolrInstruction || manifestEditOwnedHere;

  if (planIsEmpty(releasePlan, hasSolrWork)) {
    console.log(`⏭️  Skip ${relTag} — no plan items attributed to this release`);
    continue;
  }

  console.log(`\n--- Transforming ${relTag} ---`);
  let approved = false;
  let attempts = 0;
  const maxAttempts = 3;
  let lastResult = null;
  let reviewerFeedback = null;

  while (!approved && attempts < maxAttempts) {
    attempts++;
    console.log(`Attempt ${attempts}/${maxAttempts} for ${relTag}`);

    // HEAD before this attempt — used to detect whether a commit was actually created.
    const headBefore = (await bash({
      command: `cd ${input.codebasePath} && git rev-parse HEAD`
    })).stdout.trim();
    const workPhaseName = `transform.${relTag}${attempts > 1 ? `.attempt-${attempts}` : ''}`;

    // Step 1: ONE work subagent applies THIS release's slice.
    // It dispatches to the transform-* skills as helpers on the filtered subset
    // (each skill's contract is unchanged — it just sees fewer items), then applies
    // ad-hoc edits for releasePlan.customCodeIssues + deprecatedExtensions, and commits once.
    await appendJournalPreamble(journalPath, workPhaseName, `ccv2-update-transform-dynamic (${relTag})`,
      `About to apply release ${relTag}'s slice of transformation-plan.json${attempts > 1 ? ` (attempt ${attempts} after prior reviewer feedback)` : ''}.
       Plan slice: ${(releasePlan.dependencyChanges || []).length} dependency,
       ${(releasePlan.deprecatedExtensions || []).length} deprecated-ext,
       ${(releasePlan.customCodeIssues || []).length} customCodeIssues items. ccv2-update-transform-dynamic will consult THIS release's
       raw update_releases Markdown docs to derive the rules at runtime, then make a single per-release commit.
       ${attempts > 1 ? `Prior reviewer feedback: ${JSON.stringify(reviewerFeedback).slice(0, 200)}` : ''}`);
    const workResult = await runPhaseWithJournal(journalPath, workPhaseName, `ccv2-update-transform-dynamic (${relTag})`, async () => {
      return await Agent({
        subagent_type: "general-purpose",
        description: `Transform ${relTag}`,
        prompt: `RUN_ID: ${runId}

        You are applying the changes mandated by SAP release ${relTag} to the customer's custom code.

        Input:
        - codebasePath: ${input.codebasePath}
        - commerceRoot: ${input.commerceRoot}
        - release: ${relTag}
        - releasePlanPath: ${releasePlanPath}
        - sharedPlanPath: ${input.commerceRoot}/update-artifacts/transformation-plan.json
        - updateType: ${updateType}
        - tomcatSources: ${TOMCAT_SOURCES_JSON}
        ${reviewerFeedback ? `\n        REVIEWER FEEDBACK FROM PREVIOUS ATTEMPT:\n        ${JSON.stringify(reviewerFeedback)}\n        Address these issues.` : ''}

        INSTRUCTIONS:
        1. Run ccv2-update-transform-dynamic for this release. It reads THIS release's raw update_releases
           Markdown docs and derives every old→new rule at runtime — source-code API/import/security/XML
           upgrades, Maven/Gradle dependency updates, AND properties/XML/server.xml config
           changes — with NO hardcoded rule tables. It uses the plan's resolvedVersions as the
           value source for dependency version bumps.
           IMPORTANT: ccv2-update-transform-dynamic now **self-reviews** via ccv2-update-reviewer at its
           Mandatory Final Step and returns `{ workReport, reviewResult }` — NOT a bare
           workReport. Capture BOTH and surface them to step 5. The commit still happens
           in step 4 (ccv2-update-transform-dynamic does not commit).
               - ccv2-update-transform-dynamic     → derives old→new rules at runtime from THIS release's raw
                 update_releases Markdown docs and applies them (covers source-code namespace/API renames,
                 Maven/Gradle dependency updates, properties/XML/server.xml config, and any other
                 API/config/XML change the release's docs mandate — there are no hardcoded rule tables).
                 Procedural configs not stated in the docs (JDK21 module-opens, Tomcat SSL rewrite)
                 become provenance-required manualReview items, not hardcoded fallbacks.
                 Pass { codebasePath: ${input.codebasePath}, commerceRoot: ${input.commerceRoot},
                 release: "${relTag}", releasePlanPath: "${releasePlanPath}", updateType: ${updateType}, tomcatSources: ${TOMCAT_SOURCES_JSON} }.
                 ALWAYS invoke it (it reads the docs itself; do not gate on a plan array being non-empty).
           ccv2-update-transform-dynamic must NOT commit; it MUST self-review (see its SKILL.md § "Mandatory
           Final Step: Self-Review via ccv2-update-reviewer") and return `{ workReport, reviewResult }`.
           SOLR: in addition to the per-release code/dependency/config rules above, ccv2-update-transform-dynamic
           consumes releasePlan.solrUpgrade.migrationInstructions[] where
           commerceRelease === "${relTag}" AND classification === "DETERMINISTIC_AUTO_TRANSFORM".
           Scan roots for Solr edits are the releasePlan.solrUpgrade.configurationSources[] entries
           with processingMode === "TRANSFORM_IN_PLACE" (LOCAL_RUNTIME_SOLR + CCV2_SOLR, already
           canonically deduped — never transform the same physical directory twice).
           ENVIRONMENT_SPECIFIC_SOLR sources are a HARD-SKIP; .jar/.class files are preserved
           and never touched. Idempotency: if newPattern is already present in the target file,
           emit status: "ALREADY_APPLIED" for that instruction and skip the file.
           Manifest edit: when releasePlan.solrUpgrade.manifestEdit.required === true AND
           manifestEdit's docHref matches THIS release, update manifest.json → solrVersion with the
           normalized major.minor value; otherwise do not touch manifest.json. Never downgrade.
           TOMCAT SSL (B4): ccv2-update-transform-dynamic Step 4.7 auto-executes the SAP-documented
           legacy <Connector> SSL → <SSLHostConfig>/<Certificate> migration transactionally, but ONLY
           for the single unambiguous supported pattern, ONLY when a releasePlan.customCodeIssues[]
           entry whose sectionTitle matches the Tomcat-SSL/10.1 regex OR whose fileClass === 'tomcat-config'
           was emitted by the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep, and ONLY for a
           server.xml whose B2 tomcatSources[] effective processingMode authorizes an in-place write
           (STANDARD_CONFIG_TOMCAT / TOMCAT_OVERLAY-source; ENV_TOMCAT and any REPORT_ONLY-dedup result
           are never written). resolvedVersions.tomcatResolution.status gates auto-write
           (UNKNOWN/UNRESOLVED fail closed to manualReview). Unsupported/mixed/partial/ambiguous SSL stays
           manualReview. The transform is idempotent and secret-safe (no keystore/password/alias values
           ever appear in evidence, logs, or shell). TOMCAT_OVERLAY writes record a manual deployment TODO
           (B4 never auto-deploys overlays). Pass tomcatSources into ccv2-update-transform-dynamic.
        2. After ccv2-update-transform-dynamic returns `{ workReport, reviewResult }`, apply the SEQUENTIAL,
           order-sensitive ad-hoc edits (these are OUTSIDE ccv2-update-transform-dynamic's review scope):
             a. For each entry in releasePlan.deprecatedExtensions, COMMENT OUT (never delete) the
                extension in localextensions.xml using an XML comment containing "removed"
                (e.g. <!-- removed: <extension name="someDeprecatedExt"/> -->).
             b. Ad-hoc edits for any releasePlan.customCodeIssues not already covered by ccv2-update-transform-dynamic.
        3. Aggregate ccv2-update-transform-dynamic's workReport + your ad-hoc edits into ONE work report
           (filesModified, changesApplied, errors, ccv2-update-transform-dynamic provenance[], per-helper summaries).
           Preserve `reviewResult` from ccv2-update-transform-dynamic verbatim — do NOT re-review, do NOT alter.
        4. Commit ONCE for this release: [Commerce Update run-${runId}] Release ${relTag}: <summary of all changes>
           Return the commit hash in gitCommits[]. If there is genuinely NOTHING to change
           (all patterns already applied), report changesApplied: 0 and gitCommits: [] — do NOT
           create an empty commit.
        5. Return `{ workReport, reviewResult, gitCommits }` — reviewResult comes verbatim from
           ccv2-update-transform-dynamic's Mandatory Final Step. Do NOT spawn a second ccv2-update-reviewer
           here; the orchestrator inspects reviewResult.approved to decide retry vs continue.`
      });
    });

    lastResult = workResult;

    // Detect whether the work subagent actually committed. A non-empty slice that produced
    // no commit is suspicious (either nothing changed, or the subagent failed to commit).
    const headAfter = (await bash({
      command: `cd ${input.codebasePath} && git rev-parse HEAD`
    })).stdout.trim();
    const committed = headAfter !== headBefore;
    if (!committed) {
      console.log(`ℹ️  ${relTag}: no new commit (changesApplied=${workResult.workReport?.changesApplied ?? 'unknown'}). ` +
                  `reviewResult will confirm whether this is expected.`);
    }

    // Step 2: Inspect self-review verdict (NO new spawn — ccv2-update-transform-dynamic already self-reviewed).
    const reviewResult = workResult.reviewResult;

    if (!reviewResult || typeof reviewResult.approved !== 'boolean') {
      // Contract violation — ccv2-update-transform-dynamic did not self-review.
      // The audit script will flag this (missing transform.${relTag} ledger entry).
      console.log(`❌ ${relTag}: workResult.reviewResult missing or malformed — ccv2-update-transform-dynamic ` +
                  `did not self-review (see ccv2-update-transform-dynamic SKILL.md § "Mandatory Final Step"). ` +
                  `Treating as rejection and retrying with feedback.`);
      reviewerFeedback = {
        notes: `ccv2-update-transform-dynamic returned no reviewResult (contract violation). Fix by ` +
               `spawning ccv2-update-reviewer as a separate Task before returning.`
      };
      continue;
    }

    // Reviewer contract (ccv2-update-reviewer work_validation return):
    //   { approved, validationResult, discrepancies, missingChanges,
    //     unexpectedChanges, gitCommitsVerified, notes, canReturnToOrchestrator }
    if (reviewResult.approved) {
      console.log(`✅ ${relTag} approved by self-review (${reviewResult.validationResult})`);
      approved = true;
      transformResults.push({ release: relTag, result: lastResult, reviewResult, attempts });
    } else {
      console.log(`❌ ${relTag} needs fixes: ${reviewResult.notes}`);
      reviewerFeedback = {
        missingChanges: reviewResult.missingChanges,
        unexpectedChanges: reviewResult.unexpectedChanges,
        discrepancies: reviewResult.discrepancies,
        gitCommitsVerified: reviewResult.gitCommitsVerified,
        notes: reviewResult.notes
      };
    }
  }

  if (!approved) {
    console.log(`⚠️ ${relTag} not approved after ${maxAttempts} attempts. Flagging for manual review.`);
    transformResults.push({ release: relTag, result: lastResult, approved: false, requiresManualReview: true });
  }
}
```

### ccv2-update-apply-guardrail-transformations: Remaining Transformations

```javascript
// DELEGATE to subagent via runPhaseWithJournal — journal entry is automatic.
await appendJournalPreamble(journalPath, "guardrail-transformations", "ccv2-update-apply-guardrail-transformations",
  `About to run the ccv2-update-apply-guardrail-transformations catch-all for any plan items unhandled by ccv2-update-transform-dynamic's
   release loop (customCodeIssues not covered by ccv2-update-transform-dynamic, release:"all"
   items deferred, cross-cutting edits). Will consult transformation-plan.json
   and transformResults[] to compute the delta. Also responsible for removing
   shadow/duplicate JARs under */web/webroot/WEB-INF/lib/ that would otherwise
   shadow the deletions committed by ccv2-update-transform-dynamic.`);
const remainingResult = await runPhaseWithJournal(journalPath, "guardrail-transformations", "ccv2-update-apply-guardrail-transformations", async () => {
  return await Agent({
    subagent_type: "general-purpose",
    description: "Apply guardrail transformations",
    prompt: `Use skill: ccv2-update-apply-guardrail-transformations

    Input:
    - codebasePath: ${input.codebasePath}
    - commerceRoot: ${input.commerceRoot}
    - transformationPlan: ${JSON.stringify(transformationPlan)}
    - transformResults: ${JSON.stringify(transformResults)}
    - updateType: ${updateType}
    - commerceRoot: ${input.commerceRoot}

    IMPORTANT:
    1. Apply any guardrail transformations
    2. Commit changes to git
    3. Report to ccv2-update-reviewer for validation
    4. Only return after reviewer approval
    5. SOLR: never transform a solrUpgrade.configurationSources[] entry whose type is
       "ENVIRONMENT_SPECIFIC_SOLR" — those are REPORT_ONLY. Any env entry becomes a
       manualReviewItems[] TODO only. Deduplicate against the Solr provenance already
       recorded by ccv2-update-transform-dynamic in transformResults[]*.provenance[] — do NOT
       re-attempt an instruction whose docHref + oldPattern already appear there.

    IMPORTANT: include a \`journalEntry\` block in your JSON output —
    summary, documentationConsulted, decisions, problems.`
  });
});
```

### ccv2-update-orchestrator → ant customize step: Apply Standard SAP Customize (`ant customize`) — gated on `STANDARD_CONFIG_CUSTOMIZE`

**Purpose**: Only the SAP-standard `${CONFIG_DIR}/customize` directory is eligible for automatic execution of the standard SAP `ant customize` target. Its sources were already transformed by ccv2-update-analyze-commerce-codebase (analyzer scanned it as a source root tagged `sourceRoot: "config-customize"`), so `ant customize` layers the *upgraded* files onto `${HYBRIS_BIN_DIR}` before ccv2-update-build-sap-commerce's compile step.

**Critical**: this step is **skipped end-to-end** when no `STANDARD_CONFIG_CUSTOMIZE` source was discovered. It is NEVER triggered by:

- a `CUSTOMIZE_OVERLAY` (`_CUSTOMIZE_`) — those are project-specific and require manual application. Detected `customize_local` targets are recorded in the report only, never executed.
- an `ENV_CUSTOMIZE` (`env/<env>/customize`) — detection-only.

The execution outcome is recorded as one of `CUSTOMIZE_APPLIED`, `CUSTOMIZE_APPLIED_WITH_WARNINGS`, `CUSTOMIZE_APPLY_SKIPPED`, `CUSTOMIZE_APPLY_FAILED`, or `NOT_APPLICABLE` — and is written to `phaseResults.customize` so `ccv2-update-generate-documentation` can render it. Failures use the same `ccv2-update-fix-build-errors` fixer as the build loop (compile-class errors), capped at `maxCustomizeIterations`.

**Non-blocking findings** (see `binaryFindings[]` policy in analyzer): UNKNOWN JARs, `.class` files pending manual review, `IDENTICAL_DUPLICATE` entries, ordinary textual differences do NOT block `ant customize`. If any such unresolved finding is present the outcome is `CUSTOMIZE_APPLIED_WITH_WARNINGS`. Only a **deterministic incompatibility** produced by an existing analyzer rule (`compatibility: "INCOMPATIBLE_CONFIRMED"`) skips execution → `CUSTOMIZE_APPLY_SKIPPED` with a blocking TODO. A successful `ant customize` does NOT change any `UNKNOWN` compatibility to `COMPATIBLE`.

```javascript
// Parse the discovery from the shell block above.
const customizeSources = JSON.parse(CUSTOMIZE_SOURCES_JSON || '[]');
const standardConfigCustomize = customizeSources.find(s => s.type === 'STANDARD_CONFIG_CUSTOMIZE');
const overlaySources = customizeSources.filter(s => s.type === 'CUSTOMIZE_OVERLAY');
const envSources     = customizeSources.filter(s => s.type === 'ENV_CUSTOMIZE');

// Load analyzer output to check for blocking incompatibilities and to relay
// non-blocking warnings into the execution status.
const analyzerPlan = JSON.parse(await read(`${input.commerceRoot}/update-artifacts/transformation-plan.json`));
const confirmedIncompatibleUnderConfig = (analyzerPlan.binaryFindings || [])
  .filter(b => b.source === 'STANDARD_CONFIG_CUSTOMIZE' && b.compatibility === 'INCOMPATIBLE_CONFIRMED');
const unresolvedWarningsUnderConfig = (analyzerPlan.binaryFindings || [])
  .filter(b => b.source === 'STANDARD_CONFIG_CUSTOMIZE' && b.compatibility !== 'INCOMPATIBLE_CONFIRMED')
  .length;

let customizeStatus = 'NOT_APPLICABLE';
let customizeReason = '';

if (!standardConfigCustomize) {
  customizeStatus = 'NOT_APPLICABLE';
  customizeReason = 'No STANDARD_CONFIG_CUSTOMIZE source detected.';
  console.log(`⏭️  ccv2-update-orchestrator → ant customize step: ${customizeReason} — skipping standard ant customize.`);
} else if (confirmedIncompatibleUnderConfig.length > 0) {
  customizeStatus = 'CUSTOMIZE_APPLY_SKIPPED';
  customizeReason = `Blocking deterministic incompatibility in ${confirmedIncompatibleUnderConfig.length} artifact(s) under STANDARD_CONFIG_CUSTOMIZE.`;
  console.log(`⛔ ccv2-update-orchestrator → ant customize step: ${customizeReason} — skipping standard ant customize (blocking TODO recorded).`);
} else {
  let customizeIter = 0;
  let customizeOk = false;
  const maxCustomizeIterations = input.maxCustomizeIterations || 10;

  while (customizeIter < maxCustomizeIterations && !customizeOk) {
    customizeIter++;
    console.log(`ccv2-update-orchestrator → ant customize step: ant customize (iteration ${customizeIter}/${maxCustomizeIterations})`);

    // Run standard `ant customize` from the platform dir with the standard Ant env.
    await appendJournalPreamble(journalPath, `customize.iter-${customizeIter}`, "ant customize",
      `About to run \`ant customize\` iteration ${customizeIter}/${maxCustomizeIterations} to layer the
       transformed STANDARD_CONFIG_CUSTOMIZE source (${standardConfigCustomize.path}) onto ${PLATFORM_HOME}.
       Will consult the ant log and categorize any errors the same way ccv2-update-build-sap-commerce does.
       ${customizeIter > 1 ? `Prior iter attempted fixes via ccv2-update-fix-build-errors; residual errors to be re-tried.` : ''}`);
    const customizeResult = await runPhaseWithJournal(journalPath, `customize.iter-${customizeIter}`, "ant customize", async () => {
      return await Agent({
        subagent_type: "general-purpose",
        description: `ant customize (iteration ${customizeIter})`,
        prompt: `Run the SAP-standard customize target and report results.

        Input:
        - platformHome: ${PLATFORM_HOME}
        - configCustomizeDir: ${standardConfigCustomize.path}

        Execute:
          cd ${PLATFORM_HOME} && . ./setantenv.sh && timeout 1800 ant customize 2>&1 | tee customize.log

        Parse and categorize errors the same way ccv2-update-build-sap-commerce does (import_error,
        symbol_not_found, compilation_error, dependency_error, annotation_error,
        spring_config_error, deprecated_api, unknown). Return:
          { success, errors, categorizedErrors, log: "${PLATFORM_HOME}/customize.log" }.

        IMPORTANT: include a \`journalEntry\` block describing THIS iteration (${customizeIter}) only.`
      });
    });

    if (customizeResult.success) {
      customizeOk = true;
      customizeStatus = unresolvedWarningsUnderConfig > 0
        ? 'CUSTOMIZE_APPLIED_WITH_WARNINGS'
        : 'CUSTOMIZE_APPLIED';
      customizeReason = unresolvedWarningsUnderConfig > 0
        ? `Standard ant customize succeeded; ${unresolvedWarningsUnderConfig} unresolved UNKNOWN/manual-review finding(s) were copied unchanged (compatibility NOT confirmed).`
        : 'Standard ant customize succeeded.';
      console.log(`✅ ${customizeReason}`);
      break;
    }

    // Fix via the SAME fixer used for build errors — customize emits javac-class errors.
    await appendJournalPreamble(journalPath, `customize-fix.iter-${customizeIter}`, "ccv2-update-fix-build-errors (customize)",
      `About to apply ccv2-update-fix-build-errors to the customize errors from iter ${customizeIter}.
       Will consult categorizedErrors (${Object.keys(customizeResult.categorizedErrors || {}).join(', ') || 'none'})
       and apply the same strategies as the main build loop uses (import_error → add jakarta import, etc.).
       Expected to produce fixes and a commit; residual errors re-tried in the next customize iter.`);
    const fixResult = await runPhaseWithJournal(journalPath, `customize-fix.iter-${customizeIter}`, "ccv2-update-fix-build-errors (customize)", async () => {
      return await Agent({
        subagent_type: "general-purpose",
        description: `Fix customize errors (iteration ${customizeIter})`,
        prompt: `Use skill: ccv2-update-fix-build-errors

        Input:
        - buildResult: ${JSON.stringify(customizeResult)}
        - codebasePath: ${input.codebasePath}
        - commerceRoot: ${input.commerceRoot}

        Apply auto-fix strategies to the customize errors.
        Commit fixes: [Commerce Update run-${runId}] Customize fix iteration ${customizeIter}: <summary>
        Flag complex errors for manual review.

        IMPORTANT: include a \`journalEntry\` block describing THIS iteration (${customizeIter}) only.`
      });
    });

    if (fixResult.errorsFixed === 0) {
      customizeStatus = 'CUSTOMIZE_APPLY_FAILED';
      customizeReason = `Standard ant customize failed at iteration ${customizeIter} with no auto-fixable errors.`;
      console.log(`⚠️  ${customizeReason} Reporting to user; overall update continues.`);
      break;
    }
  }
}

// _CUSTOMIZE_ overlays: NEVER auto-applied. Any detected project-specific evidence is
// already captured in transformation-plan.json → projectSpecificApplication[]. Restate
// here so the skill result surfaces it prominently.
if (overlaySources.length > 0) {
  console.log(`ℹ️  ${overlaySources.length} _CUSTOMIZE_ overlay source(s) detected. Sources were transformed in place; automatic application is NOT performed (project-specific lifecycle). See UPDATE_ANALYSIS.md → "Project-Specific Application".`);
}

// env/<env>/customize: NEVER touched. Restate for logs.
if (envSources.length > 0) {
  console.log(`ℹ️  ${envSources.length} env customize source(s) detected. Detected + inventoried only; not transformed, not applied. See UPDATE_ANALYSIS.md → "Environment-Specific Customize".`);
}

// Record for downstream reporting. Not fatal to the overall update.
phaseResults.customize = {
  status: customizeStatus,
  reason: customizeReason,
  sources: customizeSources,
  binaryWarnings: unresolvedWarningsUnderConfig,
  confirmedIncompatible: confirmedIncompatibleUnderConfig.length,
};
```

### ccv2-update-build-sap-commerce: Build Iteration Loop

```javascript
let iteration = 0;
let buildSuccess = false;

while (iteration < input.maxBuildIterations && !buildSuccess) {
  iteration++;

  // Incremental build: only the FIRST iteration needs a full `ant clean all` (compiles
  // every extension from scratch after ccv2-update-transform-dynamic skill). Subsequent iterations follow
  // a ccv2-update-fix-build-errors pass that touched only a handful of files, so `ant all` (incremental)
  // recompiles just the affected extensions — the single biggest wall-clock saving on a
  // large (e.g. 40-extension) project, where `clean all` can cost 8–20 min each pass.
  const antTarget = iteration === 1 ? 'clean all' : 'all';

  // DELEGATE build to subagent via wrapper — journal entry is automatic.
  await appendJournalPreamble(journalPath, `build.iter-${iteration}`, "ccv2-update-build-sap-commerce",
    `About to run \`ant ${antTarget}\` for build iteration ${iteration}/${input.maxBuildIterations}.
     ${iteration === 1
       ? `First iteration — full clean+all compile after transformations.`
       : `Incremental build; only files touched by ccv2-update-fix-build-errors iter ${iteration-1} should need recompilation.`}
     Will consult the build log at ${platformHome}/build.log and categorize errors by type
     (import_error, symbol_not_found, dependency_error, compilation_error, annotation_error,
     spring_config_error, deprecated_api, unknown).`);
  const buildResult = await runPhaseWithJournal(journalPath, `build.iter-${iteration}`, "ccv2-update-build-sap-commerce", async () => {
    return await Agent({
      subagent_type: "general-purpose",
      description: `Build SAP Commerce (iteration ${iteration}, ant ${antTarget})`,
      prompt: `Use skill: ccv2-update-build-sap-commerce

      Input:
      - codebasePath: ${input.commerceRoot}
      - platformHome: ${platformHome}
      - configDir: ${configDir}
      - dataDir: ${dataDir}
      - logDir: ${logDir}
      - antTarget: ${antTarget}

      Execute 'ant ${antTarget}', parse errors, categorize by type.
      NOTE: iteration 1 uses 'clean all' (full compile); later iterations use 'all'
      (incremental) because only the files ccv2-update-fix-build-errors touched need recompiling.
      If an incremental 'all' build produces confusing/stale errors, fall back to
      'clean all' for that iteration and note it in the result.

      IMPORTANT: include a \`journalEntry\` block — summary (success/failure +
      counts), documentationConsulted (log paths, UPDATE_ANALYSIS §18),
      decisions (categorization), problems (top error categories with root
      cause hints).

      IMPORTANT: your journalEntry describes THIS iteration (${iteration}) only.
      Do NOT aggregate "error trend across iterations" or similar — the
      orchestrator stitches iterations together via separate journal entries.`
    });
  });

  if (buildResult.success) {
    buildSuccess = true;
    break;
  }

  // DELEGATE fix to subagent via wrapper — journal entry is automatic.
  const topCategories = Object.entries(buildResult.categorizedErrors || {})
    .filter(([_, n]) => n > 0).sort((a,b) => b[1]-a[1]).slice(0, 3)
    .map(([k, n]) => `${k}(${n})`).join(', ') || 'none';
  await appendJournalPreamble(journalPath, `build-fix.iter-${iteration}`, "ccv2-update-fix-build-errors",
    `About to apply ccv2-update-fix-build-errors to iteration ${iteration}'s compile errors.
     Build reported ${buildResult.errors?.length ?? 0} errors; top categories: ${topCategories}.
     Will consult UPDATE_ANALYSIS.md sections referenced by those categories and the
     ccv2-update-fix-build-errors mapping tables. Expected to produce a commit; residuals re-tried next iter.`);
  const fixResult = await runPhaseWithJournal(journalPath, `build-fix.iter-${iteration}`, "ccv2-update-fix-build-errors", async () => {
    return await Agent({
      subagent_type: "general-purpose",
      description: `Fix build errors (iteration ${iteration})`,
      prompt: `Use skill: ccv2-update-fix-build-errors

      Input:
      - buildResult: ${JSON.stringify(buildResult)}
      - codebasePath: ${input.codebasePath}
      - commerceRoot: ${input.commerceRoot}
      - iteration: ${iteration}

      Apply auto-fix strategies.
      Commit fixes to git after each iteration.
      Flag complex errors for manual review.

      IMPORTANT: ccv2-update-fix-build-errors now self-reviews via ccv2-update-reviewer at its
      Mandatory Final Step and returns { workReport, reviewResult } — NOT a bare
      workReport. Return both; the orchestrator inspects reviewResult.approved to
      surface flagged workarounds back into the next iteration's feedback.

      IMPORTANT: include a \`journalEntry\` block — summary (fixed/remaining),
      documentationConsulted (UPDATE_ANALYSIS sections used, memory checked),
      decisions (strategies applied, manual review flagged), problems
      (categories that could not be auto-fixed and why).

      IMPORTANT: your journalEntry describes THIS iteration (${iteration}) only.
      Do NOT aggregate across prior fix iterations.`
    });
  });

  // === INSPECT SELF-REVIEW VERDICT (NO new spawn — ccv2-update-fix-build-errors self-reviewed) ===
  // Mirror of ccv2-update-transform-dynamic's inspection. Prevents ccv2-update-fix-build-errors from applying
  // symptomatic patches when the real cause is an update step that was skipped.
  const reviewResult4a = fixResult.reviewResult;

  if (!reviewResult4a || typeof reviewResult4a.approved !== 'boolean') {
    // Contract violation — ccv2-update-fix-build-errors did not self-review.
    console.log(`⚠️ Iter ${iteration}: fixResult.reviewResult missing — ccv2-update-fix-build-errors did ` +
                `not self-review (see ccv2-update-fix-build-errors SKILL.md § "Mandatory Final Step"). ` +
                `Continuing without gate (next build attempt will reveal correctness).`);
  } else if (!reviewResult4a.approved) {
    // Soft gate — surface the flag, don't abort. Next build attempt reveals whether
    // the flagged workaround actually resolved compilation.
    console.log(`⚠️ Self-review flagged fix at iteration ${iteration}: ${reviewResult4a.notes || reviewResult4a.feedback}`);
  }

  // Unwrap workReport for downstream code that reads errorsFixed etc.
  const fixWorkReport = fixResult.workReport ?? fixResult;

  if (fixWorkReport.errorsFixed === 0) {
    console.log(`⚠️ No errors auto-fixed. Stopping.`);
    break;
  }
}

// LOOP COMPLETION VERIFICATION — append a short section to the journal so the
// user can confirm iteration-by-iteration entries weren't collapsed. Expected
// entry count: for each failing iter → 2 entries (build + fix); for the final
// succeeding iter → 1 entry (build only). The review is NO LONGER a separate
// orchestrator spawn — it is inlined inside ccv2-update-fix-build-errors' Mandatory Final
// Step and reflected in the reviewer-ledger, not in the journal. Total:
// (iteration - (buildSuccess ? 1 : 0)) * 2 + (buildSuccess ? 1 : 0).
const expected4aEntries = (iteration - (buildSuccess ? 1 : 0)) * 2 + (buildSuccess ? 1 : 0);
await appendJournal(journalPath, `## ccv2-update-build-sap-commerce loop completion\n\n` +
  `- Iterations run: ${iteration}\n` +
  `- Build success: ${buildSuccess ? '✅' : '❌'}\n` +
  `- Expected journal entries above for this loop: ${expected4aEntries} ` +
  `(${iteration - (buildSuccess ? 1 : 0)} failing iters × 2 [build + fix] + ` +
  `${buildSuccess ? 1 : 0} succeeding iter × 1 [build only])\n` +
  `- Reviews are self-reviews inside ccv2-update-fix-build-errors; count them in ` +
  `.claude/run-history/<runId>/reviewer-ledger.jsonl, not in this journal.\n` +
  `- If you see fewer journal entries than expected here, an orchestrator pass ` +
  `collapsed iterations — the spec was violated.\n\n---\n\n`);
```

### ccv2-update-orchestrator → ant updatesystem step: System Update (ant updatesystem) — Auto-Fix Loop

**Purpose**: Apply database schema and essentialdata changes via `ant updatesystem` BEFORE the runtime smoke test in ccv2-update-orchestrator:runtime-validation. Running updatesystem first ensures the boot in ccv2-update-orchestrator:runtime-validation sees a fully initialized DB and surfaces real runtime errors (not "missing type system" noise that masks them).

**Prerequisites**: ccv2-update-build-sap-commerce build succeeded. hybrisserver NOT running.

**Loop pattern** (same shape as ccv2-update-build-sap-commerce build loop):
1. Stop any stray hybris/tomcat processes
2. Run `ant updatesystem -Dtenant=master`
3. If success → continue to ccv2-update-orchestrator:runtime-validation
4. If failure → spawn subagent with `ccv2-update-fix-updatesystem-errors` skill, commit fix, retry
5. Cap at `maxUpdatesystemIterations` (default: 10)

```javascript
// Skip if explicitly disabled
if (input.skipUpdateSystem) {
  console.log('⏭️ Skipping ccv2-update-orchestrator → ant updatesystem step: updatesystem (disabled)');
} else {
  console.log('🚀 ccv2-update-orchestrator → ant updatesystem (with auto-fix loop)');

  // === STEP 0 (orchestrator turn): Apple Silicon Tanuki quarantine pre-flight — HUMAN-GATED ===
  // The macOS Gatekeeper quarantine flag makes the Tanuki wrapper hang silently when the platform
  // boots — and `ant updatesystem` is the FIRST step that boots the wrapped platform (before
  // ant alltests and the runtime smoke test). So the privileged xattr/chmod fix is gated HERE, once,
  // in the orchestrator's own turn, BEFORE the first boot — not inside a spawned subagent (a subagent
  // has no channel to prompt the operator).
  //
  // Design: exact-literal allowlist (no keyword matching) + explicit human approval + always-audit.
  // STATE-AWARE: probe actual state first; only prompt when a wrapper is genuinely quarantined or
  // non-executable — a clean wrapper is a silent no-op (no prompt, no ledger line). FAIL-CLOSED: if the
  // operator declines, DO NOT boot into a known hang — skip the ant updatesystem step entirely.
  let preflightEnvApproved = true;                     // default: nothing to do is not a blocker
  {
    const uname = (await bash(`echo "$(uname -s)/$(uname -m)"`)).trim();
    if (uname === "Darwin/arm64") {
      // `platformHome` is derived (path-discovery.md:18) from an unbounded `find ... | head -1` with
      // NO containment check, and `find` can follow symlinks. Canonicalize with realpath and assert the
      // resolved wrapper dir is under the project root before offering any command for approval.
      const projRoot  = (await bash(`realpath "${input.commerceRoot}"`)).trim();
      const tanukiDir = (await bash(`realpath -m "${platformHome}/resources/tanukiwrapper/bin"`)).trim();
      if (!tanukiDir.startsWith(`${projRoot}/`)) {
        throw new Error(`Refusing env pre-flight: resolved TANUKI_BIN ${tanukiDir} is not under project root ${projRoot}`);
      }
      const TANUKI_BIN   = tanukiDir;
      const arm64Bin     = `${TANUKI_BIN}/wrapper-macosx-arm-64`;
      const universalBin = `${TANUKI_BIN}/wrapper-macosx-universal-64`;

      // Probe ACTUAL state — `xattr -p` exits 0 iff the quarantine attr is present (exit 1 if absent
      // or the file is missing); `test -x` reports executability.
      const isQuarantined = async (f) =>
        (await bash(`test -e "${f}" && xattr -p com.apple.quarantine "${f}" >/dev/null 2>&1 && echo yes || echo no`)).trim() === "yes";
      const needsChmod = async (f) =>
        (await bash(`test -e "${f}" && { test -x "${f}" && echo no || echo yes; } || echo no`)).trim() === "yes";

      // Build the command list from ONLY what would actually change (each an exact allowlist literal).
      const envCommands = [];
      if (await isQuarantined(arm64Bin))     envCommands.push(`xattr -d com.apple.quarantine "${arm64Bin}"`);
      if (await isQuarantined(universalBin)) envCommands.push(`xattr -d com.apple.quarantine "${universalBin}"`);
      if (await needsChmod(arm64Bin))        envCommands.push(`chmod +x "${arm64Bin}"`);  // arm64 host runs the arm64 wrapper; universal intentionally not chmod'd.

      if (envCommands.length === 0) {
        // Nothing quarantined, nothing non-executable → silent no-op. Do NOT prompt, do NOT write ledger.
        console.log("Apple Silicon pre-flight: Tanuki wrapper already clean (no quarantine, executable) — no action needed.");
      } else {
        const ans = await AskUserQuestion({ questions: [{
          header: "Env pre-flight",
          question:
            `Apple Silicon detected. Before \`ant updatesystem\` boots the platform, the Tanuki wrapper needs:\n` +
            `TANUKI_BIN: ${TANUKI_BIN}\n\nThese EXACT commands will run (only for binaries that need it):\n` +
            envCommands.map((c, i) => `  ${i + 1}. ${c}`).join("\n") +
            `\n\nApprove running these commands?`,
          multiSelect: false,
          options: [
            { label: "Approve & run", description: "Run exactly these commands, then continue with ant updatesystem." },
            { label: "Skip",          description: "Do not run them. ant updatesystem (and downstream boot steps) will be skipped — clear quarantine manually and re-run." },
          ],
        }]});
        preflightEnvApproved = ans["Env pre-flight"] === "Approve & run";

        // Orchestrator writes ONE audited ledger line per command actually offered. This is the one
        // ledger line the orchestrator writes itself (operator-approval record, not a self-review of
        // mutated customer code) — see reviewer-ledger-schema.md § preflight carve-out.
        // Ensure the run-history dir exists FIRST: this ledger append runs in the orchestrator's own
        // turn, which can be the first write to this path on an arm64 host (the only explicit
        // `mkdir -p .claude/run-history/<runId>/` lives in a reviewer subagent prompt, not guaranteed
        // to have run yet). Without this, `>>` to a missing dir fails and the audit line — the entire
        // point of this security control — is silently lost.
        await bash(`mkdir -p .claude/run-history/${runId}`);
        for (const cmd of envCommands) {
          await bash(`printf '%s\\n' ${JSON.stringify(JSON.stringify({
            timestamp: new Date().toISOString(),
            callerSkill: "ccv2-update-orchestrator",
            phase: "preflight-env-prereq",
            reviewType: "env_prereq_approval",
            command: cmd,
            allowlistMatch: true,
            humanApproved: preflightEnvApproved,
            verdict: preflightEnvApproved ? "APPROVED" : "REJECTED",
            canProceed: preflightEnvApproved,          // MUST be boolean — audit flags null
          }))} >> .claude/run-history/${runId}/reviewer-ledger.jsonl`);
        }

        if (preflightEnvApproved) {
          for (const cmd of envCommands) { await bash(`${cmd} 2>/dev/null || true`); }
          console.log("Apple Silicon pre-flight: quarantine cleared / wrapper made executable.");
        } else {
          console.log("Apple Silicon pre-flight SKIPPED by operator — boot would hang, so ant updatesystem is skipped.");
        }
      }
    }
  }

  if (!preflightEnvApproved) {
    // Fail-closed: operator declined the quarantine fix. Do NOT run the updatesystem loop — the boot
    // would hang on the quarantined wrapper. Same downstream effect as skipUpdateSystem: ant alltests
    // and runtime-validation already skip when the updatesystem step did not succeed.
    updatesystemResults = { success: false, iterations: 0, fixHistory: [], maxIterationsReached: false, skippedByEnvPreflight: true };
    metricTracker.phaseResults['updatesystem'] = {
      phaseSkipped: true,
      reason: 'Operator declined the Apple Silicon Tanuki quarantine pre-flight — booting would hang.',
      _metadata: { duration: 0 },
    };
    await appendJournal(journalPath, `## ccv2-update-orchestrator → ant updatesystem step: SKIPPED\n\n` +
      `Operator declined the Apple Silicon quarantine pre-flight (AskUserQuestion). The Tanuki wrapper ` +
      `would hang on boot, so the updatesystem step and downstream boot steps are skipped. Clear the ` +
      `quarantine manually and re-run to proceed.\n`);
    console.log('⏭️ Skipping ant updatesystem: operator declined the Tanuki quarantine pre-flight.');
  } else {
  let updatesystemIteration = 0;
  let updatesystemSuccess = false;
  const maxUpdatesystemIterations = input.maxUpdatesystemIterations || 10;
  const updatesystemFixHistory = [];

  while (updatesystemIteration < maxUpdatesystemIterations && !updatesystemSuccess) {
    updatesystemIteration++;
    console.log(`\n--- updatesystem iteration ${updatesystemIteration}/${maxUpdatesystemIterations} ---`);

    // Step 1: Run updatesystem via wrapper — journal entry is automatic.
    await appendJournalPreamble(journalPath, `updatesystem.iter-${updatesystemIteration}`, "ant updatesystem",
      `About to run \`ant updatesystem -Dtenant=master\` iteration ${updatesystemIteration}/${maxUpdatesystemIterations}.
       Will stop any stray hybris/tomcat processes first, then run updatesystem and capture
       /tmp/updatesystem-${runId}-${updatesystemIteration}.log. Expected to apply type system
       updates and essential data imports.
       ${updatesystemIteration > 1 ? `Prior iter failed with: ${(updatesystemFixHistory[updatesystemFixHistory.length-1]?.runResult?.errors || []).slice(0, 2).join('; ')}` : ''}`);
    const runResult = await runPhaseWithJournal(journalPath, `updatesystem.iter-${updatesystemIteration}`, "ant updatesystem", async () => {
      return await Agent({
        subagent_type: "general-purpose",
        description: `Run ant updatesystem (iteration ${updatesystemIteration})`,
        prompt: `You are executing ccv2-update-orchestrator → ant updatesystem step: System Update.

        RUN_ID: ${runId}

        ## Step 1: Stop any running hybris/tomcat processes

        \`\`\`bash
        pkill -f "hybrisserver" || true
        pkill -f "tanukisoftware" || true
        sleep 10
        ps aux | grep -E "(hybris|tomcat)" | grep -v grep || echo "No hybris processes"
        \`\`\`

        ## Step 2: Run updatesystem

        \`\`\`bash
        cd ${platformHome}
        . ./setantenv.sh
        ant updatesystem -Dtenant=master 2>&1 | tee /tmp/updatesystem-${runId}-${updatesystemIteration}.log
        \`\`\`

        ## Step 3: Return result

        \`\`\`json
        {
          "success": true|false,
          "iteration": ${updatesystemIteration},
          "buildOutput": "<short summary>",
          "errors": ["<error1>", "<error2>"],
          "logFile": "/tmp/updatesystem-${runId}-${updatesystemIteration}.log",
          "typesystemUpdates": [...],
          "essentialDataUpdates": [...]
        }
        \`\`\`

        Do NOT attempt fixes — ccv2-update-fix-updatesystem-errors handles that.

        IMPORTANT: include a \`journalEntry\` block in your JSON output —
        summary (success/failure + iteration), documentationConsulted
        (log file path, UPDATE_ANALYSIS §14), decisions, problems (error
        messages and any early root-cause hints).

        IMPORTANT: your journalEntry describes THIS iteration (${updatesystemIteration}) only.
        Do NOT aggregate across prior iterations.`
      });
    });

    if (runResult.success) {
      console.log(`✅ updatesystem successful on iteration ${updatesystemIteration}`);
      updatesystemSuccess = true;
      break;
    }

    console.log(`❌ updatesystem failed: ${runResult.errors?.join(', ') || 'unknown'}`);

    // Step 2: Auto-fix the errors via wrapper — journal entry is automatic.
    await appendJournalPreamble(journalPath, `updatesystem-fix.iter-${updatesystemIteration}`, "ccv2-update-fix-updatesystem-errors",
      `About to apply ccv2-update-fix-updatesystem-errors to iter ${updatesystemIteration}'s failure.
       Will consult the updatesystem log at ${runResult.logFile || '/tmp/updatesystem-*.log'} and categorize
       the error (type system / essential data / impex / schema). Expected to apply a root-cause fix to
       custom code (NEVER platform, NEVER \`ant initialize\`); essential data changes must go through a
       patch extension, not loose impex files.`);
    const fixResult = await runPhaseWithJournal(journalPath, `updatesystem-fix.iter-${updatesystemIteration}`, "ccv2-update-fix-updatesystem-errors", async () => {
      return await Agent({
        subagent_type: "general-purpose",
        description: `Fix updatesystem errors (iteration ${updatesystemIteration})`,
        prompt: `Use skill: ccv2-update-fix-updatesystem-errors

        RUN_ID: ${runId}

        Input:
        - codebasePath: ${input.codebasePath}
        - commerceRoot: ${input.commerceRoot}
        - platformHome: ${platformHome}
        - configDir: ${configDir}
        - logDir: ${logDir}
        - updatesystemResult: ${JSON.stringify(runResult)}
        - iteration: ${updatesystemIteration}

        INSTRUCTIONS:
        1. Diagnose root cause from the log
        2. Apply fixes to custom code only (NOT platform)
        3. Commit with message: [Commerce Update run-${runId}] updatesystem fix ${updatesystemIteration}: <summary>
        4. Return your work report

        IMPORTANT: ccv2-update-fix-updatesystem-errors now self-reviews via ccv2-update-reviewer at
        its Mandatory Final Step and returns { workReport, reviewResult } — NOT a bare
        workReport. Return both; the orchestrator inspects reviewResult.approved to
        surface flagged ant-initialize proposals or loose-impex drift back into the next
        iteration's feedback.

        IMPORTANT: include a \`journalEntry\` block — summary, documentationConsulted
        (log file, UPDATE_ANALYSIS sections), decisions (what root cause you
        identified vs symptoms you ruled out), problems (per errorType with
        resolution).

        IMPORTANT: your journalEntry describes THIS iteration (${updatesystemIteration}) only.
        Do NOT aggregate across prior fix iterations.`
      });
    });

    // === INSPECT SELF-REVIEW VERDICT (NO new spawn — ccv2-update-fix-updatesystem-errors self-reviewed) ===
    // Database-safety rules (reject ant initialize, require patch extension for essentialdata)
    // are enforced BY the self-review inside ccv2-update-fix-updatesystem-errors; orchestrator surfaces verdict.
    const reviewResult4b = fixResult.reviewResult;

    if (!reviewResult4b || typeof reviewResult4b.approved !== 'boolean') {
      // Contract violation
      console.log(`⚠️ Iter ${updatesystemIteration}: fixResult.reviewResult missing — ` +
                  `ccv2-update-fix-updatesystem-errors did not self-review (see its SKILL.md § "Mandatory Final Step"). ` +
                  `Continuing without gate.`);
    } else if (!reviewResult4b.approved) {
      console.log(`⚠️ Self-review flagged updatesystem fix at iteration ${updatesystemIteration}: ${reviewResult4b.notes || reviewResult4b.feedback}`);
    }

    const fixWorkReport4b = fixResult.workReport ?? fixResult;

    updatesystemFixHistory.push({
      iteration: updatesystemIteration,
      runResult,
      fixResult: fixWorkReport4b,
      reviewResult: reviewResult4b
    });

    // Bail out if the fixer made no changes — we'd just loop forever
    if (!fixWorkReport4b.gitCommits || fixWorkReport4b.gitCommits.length === 0) {
      console.log(`⚠️ ccv2-update-fix-updatesystem-errors made no commits. Halting loop.`);
      break;
    }
  }

  // LOOP COMPLETION VERIFICATION — same accounting as ccv2-update-build-sap-commerce.
  // For each failing iter → 2 entries (updatesystem + fix); succeeding iter → 1.
  // The review is NO LONGER a separate orchestrator spawn — it is inlined inside
  // ccv2-update-fix-updatesystem-errors' Mandatory Final Step and reflected in the
  // reviewer-ledger, not in the journal.
  const expected4bEntries = (updatesystemIteration - (updatesystemSuccess ? 1 : 0)) * 2 + (updatesystemSuccess ? 1 : 0);
  await appendJournal(journalPath, `## ccv2-update-orchestrator → ant updatesystem loop completion\n\n` +
    `- Iterations run: ${updatesystemIteration}\n` +
    `- updatesystem success: ${updatesystemSuccess ? '✅' : '❌'}\n` +
    `- Expected journal entries above for this loop: ${expected4bEntries} ` +
    `(${updatesystemIteration - (updatesystemSuccess ? 1 : 0)} failing iters × 2 [us + fix] + ` +
    `${updatesystemSuccess ? 1 : 0} succeeding iter × 1 [us only])\n` +
    `- Reviews are self-reviews inside ccv2-update-fix-updatesystem-errors; count them in ` +
    `.claude/run-history/<runId>/reviewer-ledger.jsonl, not in this journal.\n` +
    `- If you see fewer journal entries than expected here, an orchestrator pass ` +
    `collapsed iterations — the spec was violated.\n\n---\n\n`);

  updatesystemResults = {
    success: updatesystemSuccess,
    iterations: updatesystemIteration,
    fixHistory: updatesystemFixHistory,
    maxIterationsReached: updatesystemIteration >= maxUpdatesystemIterations
  };

  if (!updatesystemSuccess) {
    console.log(`\n⚠️ updatesystem did not succeed after ${updatesystemIteration} iterations.`);
    console.log(`   ccv2-update-orchestrator:runtime-validation (runtime smoke test) will likely fail too — flagging for manual review.`);
  }
  } // end: pre-flight-approved branch
}
```

### ccv2-update-orchestrator → ant alltests step

```javascript
if (input.skipAntTests) {
  console.log('⏭️ Skipping ccv2-update-orchestrator → ant alltests (disabled)');
  metricTracker.phaseResults['alltests'] = { phaseSkipped: true, reason: 'skipAntTests === true', _metadata: { duration: 0 } };
} else if (!updatesystemResults?.success) {
  console.log('⏭️ Skipping the ant alltests step: the ant updatesystem step did not succeed');
  metricTracker.phaseResults['alltests'] = { phaseSkipped: true, reason: 'the ant updatesystem step did not succeed', _metadata: { duration: 0 } };
} else {
  console.log('🚀 ccv2-update-orchestrator → ant alltests');

  const antTestsResult = await Agent({
    subagent_type: "general-purpose",
    description: "Run ant alltests",
    prompt: `You are executing ccv2-update-orchestrator → ant alltests.

    RUN_ID: ${runId}

    ## Step 1: Run ant alltests

    \`\`\`bash
    cd ${platformHome}
    . ./setantenv.sh
    ant alltests 2>&1 | tee /tmp/alltests-${runId}.log
    EXIT_CODE=$?
    \`\`\`

    ## Step 2: Parse results from the log

    Extract from the log:
    - Total tests run (look for "Tests run:" summary lines)
    - Passed, failed, errors, skipped counts
    - For each failed test: class name, test method, failure message (first line only)

    ## Step 3: Return result

    \`\`\`json
    {
      "success": true|false,
      "testsRun": 0,
      "passed": 0,
      "failed": 0,
      "errors": 0,
      "skipped": 0,
      "logFile": "/tmp/alltests-${runId}.log",
      "failedTests": [
        {
          "className": "de.hybris.example.MyServiceTest",
          "testName": "testSomething",
          "message": "AssertionError: expected true but was false"
        }
      ],
      "manualReviewRequired": [
        {
          "id": "ant-test-failure-<className-slug>",
          "file": "<className>",
          "reason": "Test failed after update: <message>",
          "suggestion": "Investigate whether the failure is related to the JDK 21 update or a pre-existing issue. Run the test locally against the previous version to confirm.",
          "priority": "high"
        }
      ]
    }
    \`\`\`

    IMPORTANT:
    - Do NOT fix test failures — only report them
    - "skipped" is the COUNT of skipped tests (a number), not a boolean
    - One manualReviewRequired item per unique failing test class
    - id format: "ant-test-failure-" + className converted to kebab-case slug (e.g. "ant-test-failure-my-service-test")
    - If all tests pass, return empty arrays for failedTests and manualReviewRequired`
  });

  metricTracker.phaseResults['alltests'] = antTestsResult;

  if (antTestsResult.failed > 0 || antTestsResult.errors > 0) {
    console.log(`⚠️ ant alltests: ${antTestsResult.failed} failed, ${antTestsResult.errors} errors out of ${antTestsResult.testsRun} tests`);
    console.log(`   Failures reported as manual review items — update continues`);
  } else {
    console.log(`✅ ant alltests: all ${antTestsResult.testsRun} tests passed`);
  }
}
```

### ccv2-update-orchestrator:runtime-validation — Runtime Smoke Test (HAC + Backoffice + Solr + SmartEdit + Storefront) — Orchestrator-Controlled Review

Orchestrator-owned stage with three actors: the **runtime-analysis subagent** (`runtime-smoke-test-analysis`, inline, no SKILL.md) boots the server, runs the inline `curl` reachability checks, calls **`ccv2-update-browser-validate-endpoints`** for the authoritative real-Chrome render gate, scans the startup console, and proposes (does NOT implement) fixes; **`ccv2-update-reviewer`** approves each proposal; **`ccv2-update-fix-runtime-errors`** implements the approved fix.

**Purpose**: Boot the server (now with a fully updated DB from the ant updatesystem step) and verify the customer-facing services are actually serving traffic — HAC, Backoffice, Solr, SmartEdit, and each custom storefront. This catches Spring 6 / Servlet / Spring Security misconfigurations that build success cannot reveal (e.g. the "Spring Security 6 deny-by-default" trap that returns 404 on every endpoint), as well as a Solr search engine that failed to come up or a SmartEdit app that no longer loads.

**Prerequisites**: ccv2-update-orchestrator → ant updatesystem succeeded. hybrisserver NOT running.

**Smoke-test scope** (inline `curl` reachability checks — no test-generation skill):
- HTTP 200/302 on `/hac`, `/backoffice`, each detected SmartEdit context (`/smartedit` or `/cmssmartedit`), and each detected `/<storefront>` landing page
- Solr reachable: the configured Solr endpoint answers HTTP 200 on its admin/ping endpoint (Solr runs as its own process/port, not under the `:9001` webapp). If Solr is embedded / not run separately per config, report `n/a` rather than FAIL.
- Login page renders without a server-side exception trace in the response body
- No fresh ERROR-level entries in `${logDir}/tomcat/console-*.log` during the startup window

All service contexts and the Solr port are **auto-detected from the customer config — no hardcoded extension names, contexts, or ports.**

This is **runtime validation**, not test generation. The subagent boots the server and hits
each webapp with `curl`; it does not create, build, or commit any test project.

**CRITICAL WORKFLOW**: The orchestrator delegates a runtime-validation subagent:
1. Orchestrator spawns a general-purpose subagent (instructions below)
2. The subagent:
   - Boots hybrisserver and waits for readiness
   - Runs inline `curl` HTTP 200/302 checks against `/hac`, `/backoffice`, each detected SmartEdit context, and each detected storefront path
   - Pings the auto-detected Solr endpoint for HTTP 200 (or reports `n/a` if Solr is embedded/not run separately)
   - Scans the startup-window console log for fresh ERROR entries
   - Proposes (does NOT implement) fixes for any failure
3. Subagent returns the pass/fail proposal to the orchestrator
4. Orchestrator runs the reviewer→implement→commit loop below; if it can't be fixed within the iteration cap, it logs for manual review

```javascript
// Skip if explicitly disabled
if (input.skipRuntimeValidation) {
  console.log('⏭️ Skipping ccv2-update-orchestrator:runtime-validation: Runtime smoke test (disabled)');
} else if (!updatesystemResults?.success && !input.forceRuntimeValidation) {
  console.log('⏭️ Skipping ccv2-update-orchestrator:runtime-validation: the ant updatesystem step did not succeed.');
} else {
  console.log('🚀 ccv2-update-orchestrator:runtime-validation: Runtime Smoke Test (HAC + Backoffice + Storefront)');

  let runtimeIteration = 0;
  let smokeTestsPassing = false;
  const maxRuntimeIterations = input.maxRuntimeIterations || 10;
  const runtimeFixHistory = [];

  while (runtimeIteration < maxRuntimeIterations && !smokeTestsPassing) {
    runtimeIteration++;
    console.log(`\n--- Runtime smoke test iteration ${runtimeIteration}/${maxRuntimeIterations} ---`);

    let approved = false;
    let attempts = 0;
    const maxAttempts = 3;
    let reviewerFeedback = null;
    let lastProposal = null;

    // === STEP 1: Boot, smoke test, propose fixes (with review loop) ===
    while (!approved && attempts < maxAttempts) {
      attempts++;
      console.log(`Analysis attempt ${attempts}/${maxAttempts} for iteration ${runtimeIteration}`);

      const analysisPhaseName = `runtime-validation.iter-${runtimeIteration}.analysis${attempts > 1 ? `-attempt-${attempts}` : ''}`;
      await appendJournalPreamble(journalPath, analysisPhaseName, "runtime smoke test analysis",
        `About to boot hybrisserver and run inline curl reachability checks against HAC, Backoffice,
         Solr, SmartEdit, and each detected storefront context. Will tail the startup-window log for
         fresh ERROR entries and propose root-cause fixes for any failures. DO NOT implement — the
         reviewer must approve before any fix is applied.
         ${attempts > 1 ? `Prior analysis attempt was rejected by the reviewer; this attempt addresses their feedback.` : ''}
         ${runtimeIteration > 1 ? `Prior runtime iter history: ${runtimeFixHistory.length} fix(es) applied so far.` : ''}`);
      const analysisResult = await runPhaseWithJournal(journalPath, analysisPhaseName, "runtime smoke test analysis", async () => {
        return await Agent({
          subagent_type: "general-purpose",
          description: `Smoke test webapps (iteration ${runtimeIteration})`,
          prompt: `You are executing the ccv2-update-orchestrator:runtime-validation Runtime Smoke Test - ANALYSIS ONLY.

        RUN_ID: ${runId}

        ## Your Mission

        Boot the server, run the smoke-test suite against HAC + Backoffice + storefront(s),
        and propose fixes for any failures. DO NOT IMPLEMENT FIXES.

        ## Context

        - Commerce Root: ${input.commerceRoot}
        - Codebase Path: ${input.codebasePath}
        - Iteration: ${runtimeIteration}
        - Previous fixes: ${JSON.stringify(runtimeFixHistory)}
        ${reviewerFeedback ? `
        ## REVIEWER FEEDBACK FROM PREVIOUS ATTEMPT
        ${JSON.stringify(reviewerFeedback)}

        Address this feedback in your new proposal.` : ''}

        ## Step 0: Apple Silicon pre-flight — ALREADY HANDLED BY THE ORCHESTRATOR

        The orchestrator already ran the state-aware, human-approved Tanuki quarantine pre-flight
        **before the `ant updatesystem` step** (the first step that boots the wrapped platform). It
        probed actual state and only prompted the operator if a wrapper was genuinely quarantined or
        non-executable — a clean wrapper is a silent no-op. The wrapper is therefore ready by the time
        you boot here.

        Do NOT run `xattr`/`chmod`/quarantine commands yourself, and do NOT propose them as fixes —
        they are out of scope for runtime analysis. If the server still hangs on boot with a
        Gatekeeper/quarantine symptom, report it as an **environment blocker** (the operator may have
        declined the pre-flight, in which case this step should not have been reached) — do not work
        around it.

        ## Step 1: Start hybrisserver

        \`\`\`bash
        cd ${platformHome}
        # Record the current end of the tomcat console log BEFORE boot so Step 3 can scan
        # ONLY this run's startup window (not historical ERRORs from earlier boots).
        CONSOLE_LOG=$(ls -t ${logDir}/tomcat/console-*.log 2>/dev/null | head -1)
        PREBOOT_LINES=$( [ -f "$CONSOLE_LOG" ] && wc -l < "$CONSOLE_LOG" || echo 0 )
        ./hybrisserver.sh > /tmp/hybris-startup-${runtimeIteration}.log 2>&1 &
        # Wait for "Server startup in" message or timeout (max 6 min)
        for i in $(seq 1 72); do
          sleep 5
          if grep -q "Server startup in" /tmp/hybris-startup-${runtimeIteration}.log; then
            break
          fi
        done
        # Re-resolve the active console log after boot (name may have rotated on start).
        CONSOLE_LOG=$(ls -t ${logDir}/tomcat/console-*.log 2>/dev/null | head -1)
        \`\`\`

        ## Step 2: Discover deployed web contexts, then run HTTP reachability checks (curl)

        `/hac` and `/backoffice` are always present. All other contexts — storefronts,
        SmartEdit, OCC/REST — **must be discovered from the customer config at runtime**.
        Never hardcode an extension name, web-root path, or port.

        SAP Commerce declares each extension's HTTP context path in its `project.properties`
        using one of three patterns:
        - `webroot.<ext>.http=http://localhost:<port>/<ctx>` (OCC/REST style)
        - `<ext>.webroot=/<ctx>` (storefront / SmartEdit style)
        - `ext.<ext>.extension.webmodule.webroot=/<ctx>` (alternate platform style)

        The discovery script below reads all `project.properties` files for active extensions
        and extracts the declared context paths. A context is only probed when at least one
        active extension declares it.

        \`\`\`bash
        COMMERCE_ROOT="${input.commerceRoot}"

        # Locate the active localextensions.xml (exclude backups and env-specific copies).
        LOCAL_EXT_XML=$(find "$COMMERCE_ROOT" -maxdepth 6 -name 'localextensions.xml' \
          ! -path '*/update-backups/*' ! -path '*/env/*' ! -path '*/update-artifacts/*' | head -1)

        # Extract all active (non-commented) extension names into a newline-separated list.
        ACTIVE_EXTS=$(grep -E "<extension[^>]+name=" "$LOCAL_EXT_XML" 2>/dev/null \
          | grep -v '<!--' \
          | grep -oE "name=['\"]([^'\"]+)['\"]" \
          | sed "s/name=['\"]//;s/['\"]//")

        # Scan all project.properties for the three context-path declaration patterns.
        # Extract <extname> <ctx-root> pairs and keep only active extensions.
        discover_contexts() {
          find "$COMMERCE_ROOT" -name 'project.properties' \
            -not -path '*/update-backups/*' \
            -not -path '*/update-artifacts/*' \
            2>/dev/null \
          | xargs grep -hoE \
              'webroot\.[a-z0-9]+\.http=http://localhost:[0-9]+/[^ ]+|[a-z0-9]+\.webroot=/[^ ]+|ext\.[a-z0-9]+\.extension\.webmodule\.webroot=/[^ ]+' \
              2>/dev/null \
          | while IFS= read -r line; do
              local ext ctx
              if echo "$line" | grep -qE '^webroot\.[a-z0-9]+\.http='; then
                ext=$(echo "$line" | sed 's/webroot\.\([^.]*\)\.http=.*/\1/')
                ctx=$(echo "$line" | sed 's|webroot\.[^.]*\.http=http://localhost:[0-9]*||' | grep -oE '^/[^/]+')
              elif echo "$line" | grep -qE '^ext\.[a-z0-9]+\.extension\.webmodule\.webroot='; then
                ext=$(echo "$line" | sed 's/ext\.\([^.]*\)\.extension\.webmodule\.webroot=.*/\1/')
                ctx=$(echo "$line" | sed 's|ext\.[^.]*\.extension\.webmodule\.webroot=||' | grep -oE '^/[^/]+')
              else
                ext=$(echo "$line" | sed 's/\.webroot=.*//')
                ctx=$(echo "$line" | sed 's|[^=]*=||' | grep -oE '^/[^/]+')
              fi
              [ -z "$ctx" ] && continue
              # Only emit if the extension is active.
              echo "$ACTIVE_EXTS" | grep -qxF "$ext" && echo "$ext $ctx"
            done \
          | sort -u
        }

        STOREFRONT_CONTEXTS=""
        SMARTEDIT_CONTEXTS=""
        OCC_CONTEXTS=""

        while IFS=' ' read -r ext ctx; do
          ctx_lower=$(echo "$ctx" | tr '[:upper:]' '[:lower:]')
          case "$ctx_lower" in
            /smartedit*|/cmssmartedit*)
              SMARTEDIT_CONTEXTS="$SMARTEDIT_CONTEXTS $ctx" ;;
            /occ*|/rest*)
              OCC_CONTEXTS="$OCC_CONTEXTS $ctx" ;;
            /hac*|/backoffice*|/mediaweb*|/processing*|/testweb*|/maintenanceweb*|/resourceserver*|/authorizationserver*)
              : ;; # platform internals — skipped
            *)
              STOREFRONT_CONTEXTS="$STOREFRONT_CONTEXTS $ctx" ;;
          esac
        done < <(discover_contexts)

        # De-duplicate (same context may be declared by multiple extensions).
        STOREFRONT_CONTEXTS=$(echo "$STOREFRONT_CONTEXTS" | tr ' ' '\n' | sort -u | tr '\n' ' ')
        SMARTEDIT_CONTEXTS=$(echo "$SMARTEDIT_CONTEXTS"   | tr ' ' '\n' | sort -u | tr '\n' ' ')
        OCC_CONTEXTS=$(echo "$OCC_CONTEXTS"               | tr ' ' '\n' | sort -u | tr '\n' ' ')

        # --- HTTP probe helper ---
        check() { # $1 = path; prints "<path> -> PASS|FAIL <reason>"
          local code
          # Target is http://localhost (local self-signed dev host) — `-k` is a no-op over
          # plain HTTP, kept only for copy/paste robustness; never used against a remote host.
          code=$(curl -s -o /tmp/body.$$ -w '%{http_code}' -k -m 20 "http://localhost:9001$1")
          if [ "$code" = "200" ] || [ "$code" = "302" ]; then
            if grep -qiE 'Exception|stacktrace|BeanCreationException|Caused by|org\.apache\.jasper|HTTP Status 5' /tmp/body.$$; then
              echo "$1 -> FAIL ($code but body contains an exception trace)"
            else
              echo "$1 -> PASS ($code)"
            fi
          else
            echo "$1 -> FAIL ($code)"
          fi
          rm -f /tmp/body.$$
        }

        # Always-present contexts.
        check /hac
        check /backoffice

        # Storefronts — probe each discovered context; n/a if none declared.
        if [ -n "$(echo "$STOREFRONT_CONTEXTS" | tr -d ' ')" ]; then
          for ctx in $STOREFRONT_CONTEXTS; do check "$ctx"; done
        else
          echo "/storefront -> n/a (no storefront context declared in active extensions)"
        fi

        # SmartEdit — probe each discovered context; n/a if none declared.
        if [ -n "$(echo "$SMARTEDIT_CONTEXTS" | tr -d ' ')" ]; then
          for ctx in $SMARTEDIT_CONTEXTS; do check "$ctx"; done
        else
          echo "/smartedit -> n/a (not deployed — no SmartEdit context declared in active extensions)"
        fi

        # OCC / REST — probe each discovered context; n/a if none declared.
        # A 404 is only a FAIL when the extension is actually deployed.
        if [ -n "$(echo "$OCC_CONTEXTS" | tr -d ' ')" ]; then
          for ctx in $OCC_CONTEXTS; do check "$ctx"; done
        else
          echo "/occ -> n/a (not deployed — no OCC/REST context declared in active extensions)"
        fi
        \`\`\`

        Record the printed `PASS`/`FAIL` verbatim as each service's `smokeTestResults` value —
        the body-trace outcome is authoritative, not the raw status code.
        For `n/a` entries (SmartEdit not deployed, OCC not deployed, no storefront found),
        record them as `n/a` — they are not failures and must not trigger manual review items.

        ## Step 2b: Solr reachability (auto-detected port)

        Solr runs as its own process/port, NOT under the \`:9001\` webapp. Detect the Solr
        mode and port from the customer config (do NOT hardcode names or ports):

        \`\`\`bash
        # Find the configured Solr port from *.properties (solrserver / solr config).
        # Only fall back to 8983 if nothing is configured. Never hardcode an extension name.
        SOLR_PORT=$(grep -rhoE '(solr[a-z]*\.port|solr\.[a-z.]*port)[[:space:]]*=[[:space:]]*[0-9]+' \
          "${input.commerceRoot}" 2>/dev/null | grep -oE '[0-9]+$' | head -1)
        SOLR_PORT=${SOLR_PORT:-8983}
        # Determine whether Solr is expected to run standalone (embedded => skip, report n/a).
        SOLR_MODE=$(grep -rhoE 'solrserver\.instances\.default\.mode[[:space:]]*=[[:space:]]*[a-z]+' \
          "${input.commerceRoot}" 2>/dev/null | grep -oiE '(standalone|cloud|embedded)' | head -1)
        if [ "$SOLR_MODE" = "embedded" ]; then
          echo "solr -> n/a (embedded)"
        else
          # Target is http://localhost (local self-signed dev host) — `-k` is a no-op over
          # plain HTTP, kept only for copy/paste robustness; never used against a remote host.
          scode=$(curl -s -o /dev/null -w '%{http_code}' -k -m 20 \
            "http://localhost:$SOLR_PORT/solr/admin/info/system?wt=json")
          echo "solr (port $SOLR_PORT) -> $scode"
          # 200 => PASS; anything else => FAIL (search engine did not come up)
        fi
        \`\`\`

        Record pass/fail per service (HAC, Backoffice, Solr, SmartEdit, each storefront).
        Do NOT generate, build, or commit any test project — these are one-shot reachability probes.

        ## Step 2c: Browser validation (authoritative when available)

        The curl checks above see only the HTTP status + body text of each landing page. They
        cannot see an SPA whose shell is 200 but whose XHR/fetch 500s, client-side console
        errors, or whether the page actually rendered. Run the `ccv2-update-browser-validate-endpoints`
        skill to render each endpoint in a real Chrome via the `chrome-devtools` MCP and get
        the authoritative verdict.

        Invoke `ccv2-update-browser-validate-endpoints` with:
        - `baseUrl`: `http://localhost:9001`
        - `paths`: the SAME contexts already detected in Step 2 — `{path:"/hac",name:"HAC"}`,
          `{path:"/backoffice",name:"Backoffice"}`, each entry from `$STOREFRONT_CONTEXTS`,
          each entry from `$SMARTEDIT_CONTEXTS`, and each entry from `$OCC_CONTEXTS`.
          Only include contexts that were actually probed (not `n/a` ones). Do NOT re-detect;
          reuse the Step 2 context sets. (Solr is validated by Step 2b only — it is not a page.)

        Interpret the returned JSON:
        - If `available == false` (Chrome / chrome-devtools MCP not reachable): the browser gate
          is skipped. The curl Step 2 / 2b results stand UNCHANGED — never hard-fail on a
          missing browser.
        - If `available == true`: each `results[].verdict` is **authoritative** and OVERRIDES
          the curl verdict for the same service. A browser `FAIL` forces that service to FAIL
          even when curl returned 200/302 (e.g. a rendered 500 error page, a 500 XHR, or an
          error-level console message). A browser `PASS` confirms the service.

        Carry the browser outcome into Step 5 as `browserValidation` and fold each overriding
        verdict into the corresponding `smokeTestResults` entry (append `(browser: FAIL …)` to
        the reason when the browser verdict changed the curl result).

        ## Step 3: Inspect logs for ERROR entries (startup window only)

        Scan the current run's startup window for context-init failures — Spring / Hibernate /
        Spring-Security errors appear here even when the HTTP checks individually return 200.
        Bound the scan to lines written AFTER the pre-boot offset so historical ERRORs from
        earlier boots do NOT fail this run:

        \`\`\`bash
        # Lines the tomcat console gained during THIS boot (from the Step 1 pre-boot offset):
        if [ -f "$CONSOLE_LOG" ]; then
          STARTUP_ERRORS=$(tail -n +$((PREBOOT_LINES + 1)) "$CONSOLE_LOG" \
            | grep -iE 'ERROR|Caused by|BeanCreationException|Context initialization failed|Unable to start' || true)
        fi
        # Also scan this iteration's own startup capture (fresh file per run — no windowing needed):
        STARTUP_ERRORS="$STARTUP_ERRORS
        $(grep -iE 'ERROR|Caused by|BeanCreationException|Context initialization failed|Unable to start' \
            /tmp/hybris-startup-${runtimeIteration}.log 2>/dev/null || true)"
        echo "$STARTUP_ERRORS"
        \`\`\`

        Every distinct entry becomes an `errorsFound[]` item (with `location` = the log +
        component, `rootCause` traced to the update). A non-empty startup-window ERROR set
        forces `smokeTestsPassing=false` even if all HTTP checks passed.

        ## Step 4: Stop hybrisserver

        \`\`\`bash
        pkill -f "hybrisserver" || true
        sleep 10
        \`\`\`

        ## Step 5: Return proposal (DO NOT IMPLEMENT)

        `smokeTestsPassing` is true only when every non-`n/a` service is PASS under its
        **effective** verdict **and** the Step 3 startup-window scan found no ERROR /
        `BeanCreationException` / context-init failure. The effective verdict for a page is the
        Step 2c browser verdict when `browserValidation.available == true` (it overrides curl),
        otherwise the curl Step 2 / 2b verdict. A service reported `n/a` (no web module found
        in active extensions for that context type) does NOT count as a failure and must not
        block a passing verdict; a startup-window ERROR DOES, even when every HTTP
        check individually returned PASS; and a browser `FAIL` DOES, even when curl returned 200/302.

        \`\`\`json
        {
          "iteration": ${runtimeIteration},
          "serverStarted": true|false,
          "smokeTestsPassing": true|false,
          "smokeTestResults": {
            "hac": "PASS|FAIL <reason>",
            "backoffice": "PASS|FAIL <reason>",
            "solr": "PASS|FAIL|n/a <reason>",
            "<discovered-storefront-context>": "PASS|FAIL|n/a <reason>",
            "<discovered-smartedit-context>": "PASS|FAIL|n/a (not deployed — no SmartEdit web module in active extensions)",
            "<discovered-occ-rest-context>": "PASS|FAIL|n/a (not deployed — no OCC/REST web module in active extensions)"
          },
          "browserValidation": {
            "available": true|false,
            "anyFailure": true|false
          },
          "errorsFound": [
            {
              "error": "<exact error message>",
              "location": "<file:line or component>",
              "rootCause": "<why this happened — trace to update>",
              "relatedUpdateSection": "<section from UPDATE_ANALYSIS.md>"
            }
          ],
          "proposedFixes": [
            {
              "description": "<what will be changed>",
              "files": ["<file1>", "<file2>"],
              "changes": "<specific changes to make>",
              "rationale": "<why this fix addresses the root cause>",
              "risk": "LOW|MEDIUM|HIGH",
              "rollbackPlan": "<how to undo if needed>"
            }
          ],
          "alternativeApproaches": ["<other approaches considered>"]
        }
        \`\`\`

        IMPORTANT: Stop hybrisserver before returning. DO NOT implement any fixes.
        IMPORTANT: Never return errorsFound=[] when serverStarted=false or serverHealthy=false — always report what went wrong.
        IMPORTANT: include a \`journalEntry\` block in your JSON output —
        summary (smoke test results per webapp), documentationConsulted
        (log paths tailed, UPDATE_ANALYSIS sections cross-referenced),
        decisions (root cause hypothesis chosen), problems (each error with
        proposed fix and rationale).

        IMPORTANT: your journalEntry describes THIS iteration (${runtimeIteration}) only.
        Do NOT aggregate across prior runtime iterations.

        ## Step 6: MANDATORY — self-review the proposal via ccv2-update-reviewer

        **If smokeTestsPassing === true, SKIP this step** — no proposedFixes to review.

        Otherwise, before returning your final JSON, you MUST spawn ccv2-update-reviewer as a
        separate Task to judge the proposedFixes you just produced. This is NOT optional,
        NOT self-judgeable. A fresh subagent with no shared context independently validates
        each proposed fix is root-cause (not symptom) and is not a workaround or compatibility
        shim. This is the LAST GATE before custom code is modified by ccv2-update-fix-runtime-errors.

        Required steps:

        1. Read runId from .claude/RUN_ID (strip whitespace).
        2. mkdir -p .claude/run-history/<runId>/ (so the ledger file can be appended).
        3. Spawn a Task with subagent_type general-purpose, description
           "Review runtime fix proposal (iteration ${runtimeIteration})", and prompt
           containing:
             - "Use skill: ccv2-update-reviewer"
             - Input: reviewType=runtime_fix_approval, iteration=${runtimeIteration},
               proposal=<your Step 5 JSON>, codebasePath=${input.codebasePath}
             - Instructions: review each proposedFix — (a) verify root cause analysis
               is correct, (b) check fix addresses root cause not symptom, (c) ensure
               alignment with UPDATE_ANALYSIS.md, (d) reject workarounds and
               compatibility shims
             - Expected return shape: approved, canProceedWithImplementation,
               modifications, rejectedFixes, warnings, requiresManualIntervention,
               feedback, journalEntry (see ccv2-update-reviewer SKILL.md § Output)
        4. Capture the Task's return value as reviewResult.
        5. Append ONE JSONL line to .claude/run-history/<runId>/reviewer-ledger.jsonl.
           Required fields (schema per orchestrator SKILL.md § "CRITICAL: Reviewer Ledger"):
             - timestamp: ISO-8601
             - callerSkill: "runtime-smoke-test-analysis"
             - phase: "runtime-validation.iter-${runtimeIteration}"
             - reviewType: "runtime_fix_approval"
             - scope: { iteration: ${runtimeIteration} }
             - verdict: APPROVED | APPROVED_WITH_WARNINGS | REJECTED (derived from reviewResult)
             - canProceed: !!reviewResult.canProceedWithImplementation (MUST be boolean, never null)
             - workReportSummary: short string with proposedFixes count + top rootCauses
             - reviewerNotes: reviewResult.feedback / notes / approvalNotes — NEVER your own
               observations
        6. Add reviewResult to your final JSON return value as the top-level key reviewResult.
           The orchestrator reads analysisResult.reviewResult.canProceedWithImplementation to
           decide whether to apply the fixes or re-propose.

        Common failures (DO NOT do these):
        - Skipping the Task spawn and writing the ledger yourself. If the UI shows
          "Ran 1 shell command" where a Task card should be, the review was skipped and
          the ledger line is a lie.
        - Overwriting reviewResult.canProceedWithImplementation to true when the Task
          returned false. This bypasses the quality gate and lands an unreviewed fix
          in custom code.
        - Shortcutting the ccv2-update-reviewer prompt to "approve my fixes". The structured
          input above is required for the reviewer to do real work.
        - Flagging smokeTestsPassing=true cases through Step 6. Those have no
          proposedFixes to review — Step 6 is explicitly skipped.

        If you catch yourself about to shortcut, STOP. Delete the ledger line. Spawn the
        Task. The spawn is non-negotiable because ccv2-update-fix-runtime-errors in Step 3 of the
        orchestrator trusts reviewResult.canProceedWithImplementation blindly.`
        });
      });

      lastProposal = analysisResult;

      if (analysisResult.smokeTestsPassing) {
        console.log(`✅ Smoke tests passing — runtime is healthy`);
        smokeTestsPassing = true;
        approved = true;
        break;
      }

      if (!analysisResult.errorsFound || analysisResult.errorsFound.length === 0) {
        console.log(`⚠️ Smoke tests failed but no root-cause errors captured. Manual review.`);
        break;
      }

      // === STEP 2: Inspect self-review verdict (NO new spawn — analysis subagent self-reviewed in its Step 6) ===
      const reviewResult = analysisResult.reviewResult;

      if (!reviewResult || (typeof reviewResult.approved !== 'boolean' && typeof reviewResult.canProceedWithImplementation !== 'boolean')) {
        // Contract violation
        console.log(`⚠️ Iter ${runtimeIteration} attempt ${attempts}: analysisResult.reviewResult missing — ` +
                    `analysis subagent did not self-review (see Step 6 of its prompt). Retrying with feedback.`);
        reviewerFeedback = {
          feedback: `Analysis subagent returned no reviewResult (contract violation). ` +
                    `Fix by spawning ccv2-update-reviewer as a separate Task in Step 6 before returning.`
        };
        continue;
      }

      if (reviewResult.canProceedWithImplementation || reviewResult.approved) {
        console.log(`✅ Runtime fix proposal approved by self-review`);
        approved = true;
      } else {
        console.log(`❌ Runtime fix proposal needs revision: ${reviewResult.feedback || reviewResult.notes}`);
        reviewerFeedback = {
          feedback: reviewResult.feedback,
          modifications: reviewResult.modifications,
          rejectedFixes: reviewResult.rejectedFixes,
          warnings: reviewResult.warnings
        };

        if (reviewResult.requiresManualIntervention) {
          console.log(`🛑 Manual intervention required. Stopping.`);
          break;
        }
      }
    }

    // === STEP 3: If approved, invoke ccv2-update-fix-runtime-errors ===
    if (approved && !smokeTestsPassing && lastProposal?.proposedFixes?.length > 0) {
      console.log(`Applying structured runtime fixes for iteration ${runtimeIteration}...`);

      await appendJournalPreamble(journalPath, `runtime-validation.iter-${runtimeIteration}.implement`, "ccv2-update-fix-runtime-errors",
        `About to implement the ${lastProposal.proposedFixes.length} runtime fix(es) just approved by the reviewer.
         Will classify each error into one of the 5 structured categories and apply targeted strategies,
         commit the fixes with a RUNTIME_FIX_LOG.md row, and set requiresRebuild / requiresUpdatesystem
         flags so the orchestrator knows whether to recompile or re-run updatesystem before next boot.`);
      const fixResult = await runPhaseWithJournal(journalPath, `runtime-validation.iter-${runtimeIteration}.implement`, "ccv2-update-fix-runtime-errors", async () => {
        return await Agent({
          subagent_type: "general-purpose",
          description: `Apply runtime fixes (iteration ${runtimeIteration})`,
          prompt: `Use skill: ccv2-update-fix-runtime-errors

          Input:
          - analysisResult: ${JSON.stringify(lastProposal)}
          - codebasePath: ${input.codebasePath}
          - commerceRoot: ${input.commerceRoot}
          - platformHome: ${platformHome}
          - configDir: ${configDir}
          - logDir: ${logDir}
          - iteration: ${runtimeIteration}
          - fixHistory: ${JSON.stringify(runtimeFixHistory)}
          - runId: ${runId}

          Classify each error from analysisResult into one of the 5 structured categories,
          apply targeted fix strategies, commit the fixes with a RUNTIME_FIX_LOG.md row,
          and return fixesApplied + fixesNotApplied + nextIteration (including requiresRebuild
          and requiresUpdatesystem flags).

          IMPORTANT: include a \`journalEntry\` block — summary of what you
          implemented, decisions (classification + strategies chosen), problems
          (any surprises during implementation).

          IMPORTANT: your journalEntry describes THIS iteration (${runtimeIteration}) only.
          Do NOT aggregate across prior fix iterations.`
        });
      });

      runtimeFixHistory.push({
        iteration: runtimeIteration,
        fixes: fixResult.fixesApplied,
        notApplied: fixResult.fixesNotApplied,
        commit: fixResult.fixesApplied?.[0]?.commit,
        attempts
      });

      console.log(`🔧 Applied ${fixResult.fixesApplied?.length ?? 0} fixes, ` +
                  `${fixResult.fixesNotApplied?.length ?? 0} flagged for manual review`);

      // Rebuild before the next server start if the fix touched compiled source.
      // ccv2-update-fix-runtime-errors sets requiresRebuild=true when any .java file was changed.
      if (fixResult.nextIteration?.requiresRebuild) {
        console.log(`🛠️  Runtime fix touched compiled source — running incremental 'ant all' before restart.`);
        await appendJournalPreamble(journalPath, `runtime-validation.iter-${runtimeIteration}.rebuild`, "ccv2-update-build-sap-commerce (post-runtime-fix)",
          `About to run incremental \`ant all\` to recompile the .java files that the just-applied
           runtime fix touched. The next server boot must see the freshly compiled classes, not stale
           bytecode from ccv2-update-build-sap-commerce. No commit here — the fix itself was already committed by ccv2-update-fix-runtime-errors.`);
        const rebuild = await runPhaseWithJournal(journalPath, `runtime-validation.iter-${runtimeIteration}.rebuild`, "ccv2-update-build-sap-commerce (post-runtime-fix)", async () => {
          return await Agent({
            subagent_type: "general-purpose",
            description: `Rebuild after runtime fix (iteration ${runtimeIteration})`,
            prompt: `Use skill: ccv2-update-build-sap-commerce

            Input:
            - codebasePath: ${input.commerceRoot}
            - platformHome: ${platformHome}
            - configDir: ${configDir}
            - dataDir: ${dataDir}
            - logDir: ${logDir}
            - antTarget: all

            Run incremental 'ant all' so the next server start sees the freshly compiled
            runtime-fix classes. Parse and categorize any errors. Do NOT commit.

            IMPORTANT: include a \`journalEntry\` block — THIS invocation only.`
          });
        });
        if (!rebuild.success) {
          console.log(`⚠️ Rebuild after runtime fix failed — surfacing as a build error; not restarting on stale classes.`);
          runtimeFixHistory.push({
            iteration: runtimeIteration,
            rebuildFailed: true,
            buildErrors: rebuild.errors || rebuild.errorSummary,
            requiresManualReview: true
          });
          break;
        }
      }

      // If a patch extension was scaffolded for missing data, ccv2-update-orchestrator:runtime-validation cannot continue
      // until tccv2-update-orchestrator → ant updatesystem re-runs with the new extension registered.
      if (fixResult.nextIteration?.requiresUpdatesystem) {
        console.log(`⚠️ Patch extension scaffolded for missing data — must re-run ccv2-update-orchestrator → ant updatesystem step (ant updatesystem) before resuming ccv2-update-orchestrator:runtime-validation.`);
        console.log(`📝 Complete the ImpEx in the patch extension, then re-run the update from ccv2-update-orchestrator → ant updatesystem step.`);
        runtimeFixHistory.push({
          iteration: runtimeIteration,
          patchExtensionScaffolded: true,
          requiresManualReview: true
        });
        break;
      }

      // Security-weakening 403 (CSRF-disable / permitAll) is HITL-gated: ccv2-update-fix-runtime-errors
      // never auto-applies or machine-generates it. Surface to the user and break — a human must
      // decide the auth/CSRF change. Do NOT auto-retry (it would re-hit the same 403 every iteration).
      if (fixResult.nextIteration?.requiresHITL) {
        console.log(`🔒 Security-weakening fix flagged for mandatory human review (CSRF/permitAll) — this agent does not modify authentication/CSRF.`);
        console.log(`📝 Review fixesNotApplied[] entries with requiresHITL:true and decide the authorization rule manually.`);
        runtimeFixHistory.push({
          iteration: runtimeIteration,
          securityHITL: true,
          requiresManualReview: true
        });
        break;
      }
    } else if (!approved && attempts >= maxAttempts) {
      runtimeFixHistory.push({
        iteration: runtimeIteration,
        proposal: lastProposal,
        approved: false,
        requiresManualReview: true
      });
      break;
    }
  }

  // LOOP COMPLETION VERIFICATION — ccv2-update-orchestrator:runtime-validation has analysis + review + (optional) implement
  // per iteration. If the iteration passed on analysis, there's no review/implement
  // (smokeTestsPassing=true, break). The counts are approximate; the point is to make
  // iteration-collapsing visible.
  await appendJournal(journalPath, `## ccv2-update-orchestrator:runtime-validation loop completion\n\n` +
    `- Iterations run: ${runtimeIteration}\n` +
    `- Smoke tests passing: ${smokeTestsPassing ? '✅' : '❌'}\n` +
    `- Expected journal entries above for this loop: at least ${runtimeIteration} analysis entries ` +
    `+ up to ${runtimeIteration} review entries + up to ${runtimeIteration} implement entries ` +
    `(review+implement are absent on the iteration that passes smoke tests).\n` +
    `- If you see fewer, an orchestrator pass collapsed iterations — the spec was violated.\n\n---\n\n`);

  runtimeValidationResults = {
    iterations: runtimeIteration,
    smokeTestsPassing,
    fixHistory: runtimeFixHistory,
    maxIterationsReached: runtimeIteration >= maxRuntimeIterations
  };

  if (!smokeTestsPassing) {
    console.log(`\n⚠️ Smoke tests not passing after ${runtimeIteration} iterations.`);
    console.log(`Runtime fixes applied: ${runtimeFixHistory.filter(f => f.commit).length}`);
    console.log(`Remaining issues flagged for manual review.`);
  } else {
    console.log(`\n✅ All smoke tests passed!`);
  }
}
```

### ccv2-update-generate-documentation: Documentation

```javascript
// ccv2-update-generate-documentation — FINAL pass. UPDATE_REPORT.md has been kept live
// by updateIncrementalReport() after every prior skill, so at this point most
// sections are already filled. The final call rewrites the Executive Summary
// (verdict + gate table) + status badge, and produces UPDATE_REPORT.pdf.
await appendJournalPreamble(journalPath, "document", "ccv2-update-generate-documentation",
  `About to produce the FINAL UPDATE_REPORT.md + UPDATE_REPORT.pdf. Most sections
   were kept live by updateIncrementalReport() after each prior skill; this invocation
   fills the Executive Summary (verdict + gate table) + status badge (✅/⚠️/❌). Will consult
   every phase result in metricTracker.phaseResults and stamp an overall verdict.`);
const docResult = await runPhaseWithJournal(journalPath, "document", "ccv2-update-generate-documentation", async () => {
  return await Agent({
    subagent_type: "general-purpose",
    description: "Finalize update documentation (Executive Summary + PDF)",
    prompt: `Use skill: ccv2-update-generate-documentation

    Input:
    - phase: "final"
    - allResults: <aggregated metricTracker.phaseResults>
    - runId: "${runId}"
    - commerceRoot: "${input.commerceRoot}"
    - sourceVersion: "${input.sourceVersion}"
    - targetVersion: "${input.targetVersion}"
    - targetIepVersion: "${input.targetIepVersion || ''}"
    - transformationPlan: ${JSON.stringify(transformationPlan)}
    - manifestPath: "${MANIFEST_PATH}"
    - pluginVersion: "${input.pluginVersion || 'n/a'}"
    - llmModel: "${llmModel}"

    This is the FINAL pass. Fill in the Executive Summary (verdict + gate table),
    stamp overall status (✅ / ⚠️ / ❌), and produce UPDATE_REPORT.pdf.

    Also write the confirmed target versions back into the customer's manifest.json
    (commerceSuiteVersion ← targetVersion; the integrations extensionPacks entry ←
    targetIepVersion when present), AND move any OOTB extension listed in
    transformationPlan.deprecatedExtensions out of manifest.json → useExtensions into a
    _removedExtensions audit block (name + reason + source). Custom extensions are never
    touched. This runs only here, at phase="final", so the manifest is only stamped after
    ccv2-update-build-sap-commerce / the ant updatesystem step succeeded. ccv2-update-generate-documentation does NOT commit — stage the manifest
    change into the final commit below.

    IMPORTANT: include a \`journalEntry\` block — summary (sections filled +
    overall verdict badge), decisions (verdict rationale), problems if any.`
  });

// Manifest write-back + commit are owned by ccv2-update-generate-documentation itself
// (per its SKILL.md § "Commit the manifest change yourself"). The orchestrator
// just logs the outcome from the returned manifestUpdate; it does NOT commit
// customer files (per § "CRITICAL: No orchestrator-inline work").
if (docResult?.manifestUpdate?.status === 'updated') {
  const mu = docResult.manifestUpdate;
  const iepPart = mu.iep ? `, IEP ${mu.iep.from || '(none)'} → ${mu.iep.to}` : '';
  const removed = mu.removedExtensions || [];
  const removedPart = removed.length
    ? `; removed ${removed.length} extension(s): ${removed.map(e => e.name).join(', ')}`
    : '';
  console.log(`\n📝 manifest.json updated by ccv2-update-generate-documentation: commerceSuiteVersion ${mu.commerceSuiteVersion.from} → ${mu.commerceSuiteVersion.to}${iepPart}${removedPart}`);
} else if (docResult?.manifestUpdate) {
  console.log(`\nℹ️  manifest.json not changed (${docResult.manifestUpdate.status}).`);
}

console.log('\n════════════════════════════════════════════════════');
console.log('  Update complete. Reports generated above.');
console.log('════════════════════════════════════════════════════\n');

// === FINAL CHECKPOINT ===

// Save final checkpoint (aggregates all skill results)
console.log('\n💾 Saving final checkpoint...');
const finalCheckpoint = await saveFinalCheckpoint();
console.log(`   Saved to: .claude/run-history/${runId}/CHECKPOINT.json`);

// Final summary
console.log(`\n🎉 Update ${runId} complete!`);
console.log(`   Duration: ${(finalCheckpoint.duration / 60).toFixed(1)} minutes`);
console.log(`   Run history: .claude/run-history/${runId}/`);
console.log(`     - CHECKPOINT.json (full metrics)`);
console.log(`     - UPDATE_REPORT.md (readable report) → update-artifacts/UPDATE_REPORT.md`);
console.log(`   Journal: ${journalPath}`);

// LIVE JOURNAL — finalize with total duration + verdict
// Verdict is derived from whether the update passed all critical stages.
// Adapt this line if your success criteria differ.
const finalVerdict = buildSuccess && (updatesystemSuccess ?? true) && (smokeTestsPassing ?? true)
  ? "✅ Success"
  : "⚠️ Completed with manual review items";
await finalizeJournal(journalPath, runStart, finalVerdict);
```

**Early termination**: any `throw new Error(...)` above must be preceded by `finalizeJournal(journalPath, runStart, "❌ Failed at <skill> — reason")` so the journal has a terminal marker even on failure. Do not let the run end silently — a journal without an "End of run" section is impossible to distinguish from a crashed run.


## Git Commit Strategy

Each subagent commits its work before returning to orchestrator. The orchestrator then calls reviewer:

| Skill | Commit Message Pattern |
|-------|----------------------|
| ccv2-update-transform-dynamic | `[Commerce Update run-{RUN_ID}] <skill>: <summary>` |
| ccv2-update-apply-guardrail-transformations | `[Commerce Update run-{RUN_ID}] Guardrail: <summary>` |
| ccv2-update-build-sap-commerce | `[Commerce Update run-{RUN_ID}] Build fix iteration <N>: <summary>` |
| ccv2-update-orchestrator → ant updatesystem step | `[Commerce Update run-{RUN_ID}] updatesystem fix <N>: <summary>` |
| ccv2-update-orchestrator → runtime-validation | `[Commerce Update run-{RUN_ID}] Runtime fix <N>: <root cause summary>` |
| ccv2-update-generate-documentation (Docs) | `[Commerce Update run-{RUN_ID}] Documentation: Generate UPDATE_REPORT.md` |
| ccv2-update-orchestrator → final checkpoint | `[Commerce Update run-{RUN_ID}] Final checkpoint: save CHECKPOINT.json` |

## Error Handling

| Skill | If Fails | Action |
|-------|----------|--------|
| ccv2-update-read-release-notes (Pre-Analysis) | CONTINUE | Fallback to static UPDATE_ANALYSIS.md |
| ccv2-update-analyze-commerce-codebase (Analysis) | STOP | Cannot proceed without plan |
| ccv2-update-orchestrator:analysis-review | STOP | Cannot proceed without approval |
| ccv2-update-transform-dynamic (Transform) | RETRY | Orchestrator calls reviewer, if issues found, spawns subagent again to fix |
| ccv2-update-apply-guardrail-transformations (Remaining) | CONTINUE | Flag unhandled items, continue to build |
| ccv2-update-build-sap-commerce (Build) | CONTINUE | Document failures, continue to the ant updatesystem step |
| ccv2-update-orchestrator → ant updatesystem step (Update) | CONTINUE | Document failures, flag for manual review, continue to the ant alltests step |
| ccv2-update-orchestrator → ant alltests step (ant alltests) | CONTINUE | Report failed tests as manual review items, never blocks update |
| ccv2-update-orchestrator → runtime-validation (Runtime) | CONTINUE | Document remaining issues, continue to ccv2-update-generate-documentation |
| ccv2-update-generate-documentation (Docs) | CONTINUE | Return JSON results |
| ccv2-update-orchestrator → final checkpoint | CONTINUE | Log warning if checkpoint save fails, but update itself is complete |

## Success Criteria

**Complete Success:**
- ✅ Analysis completes
- ✅ Reviewer approves plan
- ✅ All transformations apply and pass reviewer validation
- ✅ Build succeeds (within max iterations)
- ✅ Runtime validation passes - server starts clean (within max iterations)
- ✅ System update (ant updatesystem) completes successfully
- ✅ `ant alltests` passes (or skipped via skipAntTests)
- ✅ Tests achieve ≥80% coverage (or skipped)
- ✅ Documentation generated
- ✅ Final CHECKPOINT.json saved to run history

**Partial Success (manual review required):**
- ⚠️ Build succeeds with warnings
- ⚠️ Server starts but with non-critical warnings
- ⚠️ System update requires manual type system changes
- ⚠️ Test coverage < 80%
- ⚠️ Manual review items remain from ccv2-update-orchestrator:runtime-validation

**Failure:**
- ❌ Reviewer rejects plan
- ❌ Build never succeeds after max iterations
- ❌ Server never starts clean after max runtime iterations
- ❌ Critical transformations fail reviewer validation after max attempts
- ❌ System update fails with blocking errors
- ❌ ccv2-update-analyze-commerce-codebase fails

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Doing work in orchestrator context | ALWAYS delegate to subagents |
| Skipping reviewer approval | NEVER proceed without plan approval |
| Subagent calling reviewer directly | Subagents return to orchestrator, ORCHESTRATOR calls reviewer |
| Not committing after transformation | Each subagent MUST commit before returning |
| Not tracking phase results | Wrap every phase in `runPhaseWithMetrics` so results feed the live report |
| Not saving final CHECKPOINT | Always save at end — the CHECKPOINT.json aggregates all skill results |
| ccv2-update-orchestrator:runtime-validation: Fixing symptoms not root causes | ALWAYS trace errors to update cause |
| ccv2-update-orchestrator:runtime-validation: Implementing before reviewer approval | NEVER implement fixes without approval |
| ccv2-update-orchestrator:runtime-validation: Stopping at "server runs" | Goal is COMPLETE update, not just running |
| ccv2-update-orchestrator:runtime-validation: Same context for all iterations | Each iteration needs fresh subagent context |
