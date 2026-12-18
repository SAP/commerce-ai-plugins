## Mandatory Final Step: Self-Review via ccv2-update-reviewer

Before you return from this skill, you MUST spawn `ccv2-update-reviewer` as a **separate Task** and let a fresh subagent judge the plan you just produced. This is NOT optional. This is NOT self-judgeable. The entire point of the review-in-subagent pattern (orchestrator SKILL.md § "CRITICAL: Update Reviewer Integration") is that a fresh subagent — one that does NOT share your context — reads the plan on disk and renders an independent verdict.

### Why this exists

The orchestrator used to spawn `ccv2-update-reviewer` itself as the analysis self-review. We moved that call inside this skill because runtime audits showed the orchestrator was silently skipping reviewer calls (0–2 calls per run across 7 past runs, despite 5 declared call-sites). Moving the call inside the work skill makes the review a hard output contract — but only if YOU actually spawn the Task. If you write the ledger line with your own verdict instead of spawning Task, you have skipped the review while making it LOOK like it happened. That defeats the whole purpose.

### Required steps (execute in order, no shortcuts)

1. Finish writing `update-artifacts/transformation-plan.json` (previous step).
2. Read the run id: `runId = (await read '.claude/RUN_ID').trim()`.
3. Make sure `.claude/run-history/<runId>/` exists (`mkdir -p`).
4. **Spawn the Task** — this is the step most commonly skipped:

   ```
   Task(
     subagent_type: "general-purpose",
     description: "Review update plan before returning",
     prompt: "Use skill: ccv2-update-reviewer

              Input:
              - reviewType: plan_approval
              - updateAnalysisPath: update-artifacts/UPDATE_ANALYSIS.md
              - transformationPlanPath: update-artifacts/transformation-plan.json
              - sourceVersion: <confirmedSourceVersion>
              - targetVersion: <confirmedTargetVersion>
              - updateType: <updateType>

              Review the transformation plan against UPDATE_ANALYSIS.md and the
              raw update_releases coverage sweep. Suggest any modifications,
              additions, or removals. If any modifications are applied, persist
              them to transformation-plan.json before returning. Return the
              plan_approval output shape documented in ccv2-update-reviewer SKILL.md
              (approved, reviewResult, requiresManualReview, canProceedWithoutReview,
              modifications, additions, removals, warnings, highRiskWarnings,
              approvalNotes, journalEntry)."
   )
   ```

5. Capture the Task's return value as `reviewResult`.
6. Append **one** JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with the exact field schema from orchestrator SKILL.md § "CRITICAL: Reviewer Ledger". Populate `verdict`, `canProceed`, `workReportSummary`, and `reviewerNotes` from `reviewResult` — NEVER from your own observations.

   Required fields:
   - `callerSkill: "ccv2-update-analyze-commerce-codebase"`
   - `phase: "analyze-codebase"`
   - `reviewType: "plan_approval"`
   - `scope: { sourceVersion, targetVersion, updateType }`
   - `canProceed`: MUST be a boolean, **never `null`**. Derive via `canProceed: !!reviewResult.approved`.
   - `verdict`: a string ∈ `{"APPROVED", "APPROVED_WITH_WARNINGS", "REJECTED", "FAILED"}`. Derive from `reviewResult.reviewResult` — do NOT assume `APPROVED`: the reviewer returns `REJECTED` (auto-removed items) or `APPROVED_WITH_WARNINGS` (high-risk security changes), with `approved: false`, when the plan needs human sign-off.
7. Return `{ transformationPlan, planSummary, reviewResult }` to the orchestrator.

### How to tell you did it right

In Claude Code's UI, the user should see a new Task card titled **"Review update plan before returning"** after your "plan built" step. The card takes 20–90 seconds (a real review of plan + UPDATE_ANALYSIS.md + update_releases docs). The ledger timestamp matches the Task's completion time, not the moment you wrote the plan.

### Common failures (anti-patterns)

| Anti-pattern | What it looks like | Why it's wrong |
|---|---|---|
| **Self-judgement masquerading as self-review** | You skip the Task spawn and write the ledger yourself (`verdict: APPROVED`, `reviewerNotes: "<your own observations>"`). UI shows `Ran 1 shell command` where the Task card should be. | You were the one who built the plan. You cannot be the fresh reviewer that validates it. The ledger line is a lie about what happened. |
| **Shell `printf >> ledger` in place of the Task** | A single bash command appends the ledger line with values you decided. No Task card. | Same as above — the ledger exists, but no second subagent ever ran. The audit script will show `✅ OK` and will be wrong. |
| **Skipping the step entirely** | You return `{transformationPlan, planSummary}` without `reviewResult`. | Orchestrator throws `"ccv2-update-analyze-commerce-codebase did not self-review the plan"` at the analysis self-review step. |
| **Spawning but ignoring the verdict** | Task runs, but you overwrite `reviewResult.approved` or lie in the ledger about `canProceed`. | The orchestrator gates on `reviewResult.approved`; distorting it bypasses the quality gate. |
| **Running Task but shortcutting its input** | You pass `prompt: "approve the plan"` instead of the structured input above. | ccv2-update-reviewer needs the structured `reviewType`/`transformationPlanPath` inputs to do its real job. A short "approve this" prompt gets you a rubber stamp, not a review. |

### If you catch yourself about to shortcut

If you find yourself writing the ledger line directly, STOP. Delete the line. Spawn the Task. The Task spawn is non-negotiable — not because of ceremony, but because the whole quality gate depends on a fresh subagent independently judging the work.

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Analyzing SAP platform code | Only analyze /bin/custom directory |
| Missing javax.xml.bind imports | Search for all javax.* packages, not just servlet |
| Underestimating risk | Be conservative - flag unusual patterns for review |
| Incomplete dependency scan | Check both pom.xml AND build.gradle files |
| Forgetting localextensions.xml | Always check for deprecated extensions |
| Only scanning `/bin/custom` | Also scan for `server.xml` under `*/tomcat/conf/` — custom Tomcat config breaks silently at startup, not at build time |
| Assuming a static rulebook covers everything the docs mandate | There is no static rulebook; the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep reads the per-release doc content and is the single detection channel — do not add a hardcoded category table back |
| Gating detection on `updateType === 'MAJOR'` | Detection is NEVER gated on `updateType` — a change is detected iff an in-range release's docs mandate it (the 5.6 sweep), so a within-JDK range correctly surfaces only what its minors' docs mandate, with no mode switch |
| Hardcoding changes to `release: "2211-jdk21.1"` | Attribute each item to the release whose doc the sweep swept (dependency bumps: the release stating the bump; extension removals: `docSignals.deprecatedExt`). The literal `2211-jdk21.1` only happens to be correct for one JDK17→21 cutover |
| Returning the plan without self-reviewing it | After writing `transformation-plan.json`, this skill MUST follow § "Mandatory Final Step: Self-Review via ccv2-update-reviewer" — spawn a `Task(subagent_type: "general-purpose", prompt: "Use skill: ccv2-update-reviewer ...")`, capture its return as `reviewResult`, append one line to `.claude/run-history/<runId>/reviewer-ledger.jsonl`, and return `{ transformationPlan, planSummary, reviewResult }`. The orchestrator throws at the analysis self-review step if `reviewResult` is missing |
| Writing the ledger with your own verdict instead of spawning Task | The ledger line's `verdict`/`canProceed`/`reviewerNotes` MUST come from the Task's `reviewResult`, not from your own observations. If you catch yourself writing `verdict: APPROVED` because the plan looks fine to you — STOP. You built the plan; you cannot also review it. Spawn the Task |

## Success Criteria

- ✅ All custom extensions identified
- ✅ All extensions under `bin/custom` are in scope
- ✅ Detection is fully doc-driven via the phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep. No detector is gated on `updateType`. `plan.docSignals` carries only `{ deprecatedExt }` (the one release-level gate, for extension removal)
- ✅ Every code-change item lands in `customCodeIssues[]` stamped with `release` + `sectionTitle` + `fileClass`, sourced from the raw doc the sweep swept (never a hardcoded `2211-jdk21.1`)
- ✅ A within-JDK range (e.g. `jdk21.1 → jdk21.6`) produces only the items its in-range minors' docs mandate — a release whose docs mandate nothing yields a *proven* zero (visible in `summary.coverageLedger[]`), not a silent skip
- ✅ Dependencies needing updates listed (attributed to the release that states the bump)
- ✅ Custom `server.xml` (if any) is surfaced by the sweep tagged `fileClass: "tomcat-config"` with its doc `sectionTitle`; no dedicated SSL scanner and no `tomcat-ssl-connector` category tag is emitted
- ✅ When `tomcatSources[]` is present, each source is inventoried read-only (phase-ccv2-update-analyze-commerce-codebase-4.6) and serialized verbatim into `summary.tomcatSources[]` (with `inventoryFiles[]`); `.jar`/`.class` under a Tomcat source enter the shared `binaryFindings[]` (de-duped by physical path), and phase-4.6 never reads `server.xml` contents
- ✅ Every planned change carries a `release` attribution (`2211-jdk21.N` or the `all` sentinel), sourced from the sweep's doc / the bump's release / `docSignals.deprecatedExt`
- ✅ Every per-release mandated change in the raw docs is scanned by the coverage sweep (phase-ccv2-update-analyze-commerce-codebase-5.6); derived hits appear in `customCodeIssues` with the originating `release` + `section` + `sectionTitle` + `fileClass`, and `summary.coverageLedger[]` records the audit
- ✅ The SHARED `transformation-plan.json` plus one `transformation-plan-<relTag>.json` per in-range release are written; each per-release slice carries ONLY `{ release, dependencyChanges, deprecatedExtensions, customCodeIssues }` (cross-release fields live only in the shared file)
- ✅ When `customizeSources[]` is present, each source is walked according to its `processingMode`: `TRANSFORM_AND_APPLY` and `TRANSFORM_AND_REPORT` sources contribute changes to the plan tagged with the correct `sourceRoot` (`config-customize` or `customize`); `REPORT_ONLY` sources produce only `envInventory[]` + `manualReviewItems[]` entries (never change-array items)
- ✅ Every `.jar` / `.class` discovered under any customize source appears in `binaryFindings[]` with `action: "PRESERVED"` and `compatibility: "UNKNOWN"` (unless an existing analyzer rule confirmed incompatibility) — never in a change array
- ✅ Cross-source duplicates (same relative path in multiple customize sources) appear in `duplicateFindings[]` as `IDENTICAL_DUPLICATE` or `CONFLICTING_DUPLICATE`; the analyzer never deletes, merges, or picks a winner
- ✅ `solrUpgrade` section populated for every run (even when no Solr sources exist — carries the version decision, `decisionCase`, and `informationalEvidence`). Source version is resolved from `manifest.solrVersion` (highest priority) → `resolvedVersions.solr.source.default` → `UNKNOWN`. `schema.xml/@version`, `luceneMatchVersion`, and Solr client JAR filenames NEVER contribute to source-version resolution
- ✅ Target decision is compatibility-first: supported current preserved, unsupported → target TPC default, newer-than-default-but-supported preserved (never downgraded), SAP explicit mandatory requirement overrides target default
- ✅ The mere presence of an "Upgrading to Solr X" transition doc does NOT force a version change — mandatory evidence requires either `noLongerSupported` matching the source family or explicit "must upgrade"/"required" wording
- ✅ `solrUpgrade.configurationSources[]` is deduplicated by `canonicalPath` (transform-once invariant). `ENVIRONMENT_SPECIFIC_SOLR` entries have `processingMode === "REPORT_ONLY"` and never contribute transform instructions
- ✅ `solrUpgrade.migrationInstructions[]` classifies each item (`DETERMINISTIC_AUTO_TRANSFORM` | `MANUAL_REVIEW` | `BINARY_PRESERVE` | `NOT_APPLICABLE` | `ALREADY_APPLIED`) with `docHref` + `docSection` provenance
- ✅ `solrUpgrade.baselineFindings[]` carries informational classifications (`CUSTOMER_ADDED` | `TARGET_STANDARD_NEW` | `CUSTOMER_MODIFIED_OR_DIVERGENT` | `UNKNOWN`); the analyzer performs NO file modification during baseline comparison
- ✅ `solrUpgrade.manifestEdit.required === true` only when the decision case genuinely requires a version change — never because the manifest key is simply absent and never because `latest > current`
- ✅ `solrUpgrade.reindex.required` is reported with provenance; the analyzer never schedules or executes a reindex
- ✅ Valid JSON output generated
- ✅ Output saved to `update-artifacts/transformation-plan.json`
- ✅ `ccv2-update-reviewer` invoked as a **separate Task spawn** per § "Mandatory Final Step: Self-Review via ccv2-update-reviewer" — a fresh subagent (not this skill judging its own output) renders the verdict. One line is appended to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with values from `reviewResult` (never from this skill's own observations). Return value is `{ transformationPlan, planSummary, reviewResult }`. UI shows a `Task` card titled "Review update plan before returning" taking 20–90s — if it shows "Ran 1 shell command" instead, the review was skipped and the ledger line is a lie
