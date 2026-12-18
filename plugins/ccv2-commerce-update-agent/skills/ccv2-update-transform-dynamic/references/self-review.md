## Success Criteria

- ✅ Every old→new rule was derived from an `update_releases` Markdown doc mapped to this release — no hardcoded tables (source, dependency, AND config)
- ✅ Dependency version values come from the plan's `resolvedVersions` — never hardcoded; a missing key routes to `manualReview`
- ✅ Every applied edit in `provenance[]` cites `docHref` + `docSection`
- ✅ Removals are commented out (never deleted), rewrites use the doc-stated replacement (never invented)
- ✅ Procedural module-opens config not stated in this release's docs goes to `manualReview` — no baked-in fallback
- ✅ Tomcat SSL (B4): the supported, deterministic legacy `<Connector>`→`<SSLHostConfig>`/`<Certificate>` migration is auto-executed by Step 4.7 transactionally (capture → validate → atomic write → post-validate → rollback-on-failure), ONLY for sources whose B2 `processingMode` authorizes a write and ONLY when the phase-5.6 coverage sweep surfaced a planning `customCodeIssues[]` item (sectionTitle matches Tomcat-SSL/10.1 OR fileClass === 'tomcat-config'); unsupported/partial/mixed/ambiguous SSL stays `manualReview`; the phase-5.6 sweep is the only SSL detector; no values are ever resolved, invented, logged, or shell-exposed
- ✅ No binary artifacts edited — binary hits routed to `manualReview`
- ✅ Solr: only `solrUpgrade.migrationInstructions[]` entries with `classification === "DETERMINISTIC_AUTO_TRANSFORM"` are applied; `MANUAL_REVIEW` / `BINARY_PRESERVE` / `NOT_APPLICABLE` / `ALREADY_APPLIED` are left untouched
- ✅ Solr: only `configurationSources[]` entries with `processingMode === "TRANSFORM_IN_PLACE"` are scanned — `ENVIRONMENT_SPECIFIC_SOLR` is a hard skip
- ✅ Solr: canonical dedup means no physical directory is transformed twice, even when reached through multiple logical paths
- ✅ Solr: idempotent — a second run of the same release's slice applies no changes and marks every applicable instruction `ALREADY_APPLIED`
- ✅ Manifest: `solrVersion` is edited exactly when `manifestEdit.required === true` AND the owner release matches; never downgraded; never added merely because the key is absent
- ✅ No git commit created by this skill (per-release commit is still owned by the wrapper subagent after ad-hoc edits)
- ✅ Work report returned with `rulesDerived`, `rulesApplied`, `changesApplied`, `provenance`, `manualReview`
- ✅ `ccv2-update-reviewer` invoked as a **separate Task spawn** per § "Mandatory Final Step: Self-Review via ccv2-update-reviewer" — a fresh subagent judges the doc-driven edits (not this skill judging its own output). One line is appended to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with values from `reviewResult`. Return value is `{ workReport, reviewResult }`. UI shows a `Task` card titled "Review doc-driven transform for release <relTag>" taking 20-90s — if it shows "Ran 1 shell command" instead, the review was skipped and the ledger line is a lie

---

## Mandatory Final Step: Self-Review via ccv2-update-reviewer

Before you return from this skill, you MUST spawn `ccv2-update-reviewer` as a **separate Task** and let a fresh subagent judge the doc-driven edits you just applied. This is NOT optional. This is NOT self-judgeable. The entire point of the review-in-subagent pattern (orchestrator SKILL.md § "CRITICAL: Update Reviewer Integration") is that a fresh subagent — one that does NOT share your context — reads what was applied and the release's `update_releases/` docs, and renders an independent verdict.

### Scope of this review

**In scope:** the doc-driven rules you derived and applied in Steps 1-3 above — every entry in `provenance[]` must cite `docHref` + `docSection`, every edit must match a rule the `update_releases/` docs mandate for THIS release, and every removal/rewrite must be doc-stated (never invented).

**Out of scope:** `localextensions.xml` deprecatedExtensions commenting and `customCodeIssues` ad-hoc edits — those are applied by the per-release wrapper AFTER this skill returns and are not visible to you. The git commit happens in the wrapper too; `gitCommitsVerified` for your review is expected to be false/null and that is fine.

### Why this exists

Previous runtime audits showed the orchestrator was silently skipping reviewer calls during the per-release ccv2-update-transform-dynamic loop (0-2 calls per run despite 13+ releases needing validation). The old contract said "orchestrator calls reviewer after commit" — in practice the orchestrator rarely did. Moving the call inside this skill makes the review a hard output contract: if you don't return `{ workReport, reviewResult }`, the orchestrator throws at its per-release ccv2-update-transform-dynamic inspection.

### Required steps (execute in order, no shortcuts)

1. Finish applying all doc-driven rules (Steps 1-3 of WORKFLOW above).
2. Read the run id: `runId = (await read '.claude/RUN_ID').trim()`.
3. Make sure `.claude/run-history/<runId>/` exists (`mkdir -p`).
4. **Spawn the Task** — this is the step most commonly skipped:

   ```
   Task(
     subagent_type: "general-purpose",
     description: "Review doc-driven transform for release <relTag>",
     prompt: "Use skill: ccv2-update-reviewer

              Input:
              - reviewType: work_validation
              - releaseFilter: <relTag>
              - subagentName: ccv2-update-transform-dynamic
              - workReport: <your workReport object>
              - transformationPlanPath: update-artifacts/transformation-plan.json
              - codebasePath: <input.codebasePath>

              Validate that this release's doc-driven changes (plan items where
              release === '<relTag>' || release === 'all') were applied with
              provenance. Do NOT flag later releases' not-yet-applied changes
              as missing. Do NOT flag localextensions.xml deprecatedExtensions
              commenting or customCodeIssues ad-hoc edits as missing — those
              are applied by the per-release wrapper after this skill returns.
              Expect gitCommitsVerified to be false/null; the commit happens
              in the wrapper. Return the work_validation output shape documented
              in ccv2-update-reviewer SKILL.md (approved, validationResult,
              discrepancies, missingChanges, unexpectedChanges, notes,
              canReturnToOrchestrator, journalEntry)."
   )
   ```

5. Capture the Task's return value as `reviewResult`.
6. Append **one** JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with the exact field schema from orchestrator SKILL.md § "CRITICAL: Reviewer Ledger". Populate `verdict`, `canProceed`, `workReportSummary`, and `reviewerNotes` from `reviewResult` — NEVER from your own observations.

   Required fields:
   - `callerSkill: "ccv2-update-transform-dynamic"`
   - `phase: "transform.<relTag>"` (e.g. `"transform.2211-jdk21.4"`)
   - `reviewType: "work_validation"`
   - `scope: { release: "<relTag>", subagentName: "ccv2-update-transform-dynamic" }`
   - `canProceed`: MUST be a boolean, **never `null`**. Derive via
     `canProceed: !!reviewResult.approved`.
   - `verdict`: a string ∈ `{"APPROVED", "APPROVED_WITH_WARNINGS", "PASS_WITH_WARNINGS", "REJECTED", "FAILED"}`,
     derived from `reviewResult.approved` + `reviewResult.warnings?.length`.

7. Return `{ workReport, reviewResult }` to the per-release wrapper.

### How to tell you did it right

In Claude Code's UI, the user should see a new Task card titled **"Review doc-driven transform for release <relTag>"** after you finish applying edits. The card takes 20-90 seconds (a real review of provenance[] against the release's `update_releases/` docs). The ledger timestamp matches the Task's completion time, not the moment you finished applying edits.

### Common failures (anti-patterns)

| Anti-pattern | What it looks like | Why it's wrong |
|---|---|---|
| **Self-judgement masquerading as self-review** | You skip the Task spawn and write the ledger yourself (`verdict: APPROVED`, `reviewerNotes: "<your own observations>"`). UI shows `Ran 1 shell command` where the Task card should be. | You were the one who applied the edits. You cannot be the fresh reviewer that validates them. The ledger line is a lie about what happened. |
| **Shell `printf >> ledger` in place of the Task** | A single bash command appends the ledger line with values you decided. No Task card. | Same as above — the ledger exists, but no second subagent ever ran. The audit script will show ✅ OK and will be wrong. |
| **Skipping the step entirely** | You return `{ filesModified, rulesApplied, ... }` without wrapping in `{ workReport, reviewResult }`. | The per-release wrapper and orchestrator both expect `reviewResult`; without it the retry/commit decision cannot be made. |
| **Spawning but ignoring the verdict** | Task runs, but you overwrite `reviewResult.approved` or lie in the ledger about `canProceed`. | The orchestrator gates on `reviewResult.approved`; distorting it bypasses the quality gate. |
| **Running Task but shortcutting its input** | You pass `prompt: "approve this release"` instead of the structured input above. | ccv2-update-reviewer needs the structured `reviewType`/`releaseFilter`/`workReport` inputs to do its real job. A short prompt gets you a rubber stamp, not a review. |
| **Flagging ad-hoc or commit as missing** | Reviewer complains that `localextensions.xml` is not updated or that no commit exists for this release. | Those are the wrapper's responsibility, not yours. Your scope is doc-driven rules only. Make sure your reviewer prompt tells it so. |

### If you catch yourself about to shortcut

If you find yourself writing the ledger line directly, STOP. Delete the line. Spawn the Task. The Task spawn is non-negotiable — not because of ceremony, but because the whole quality gate depends on a fresh subagent independently judging the work.

---

## Return Format

```javascript
return {
  workReport: {
    filesModified,
    rulesDerived,
    rulesApplied,
    changesApplied,
    manualReview,
    provenance,   // REQUIRED — reviewer validates every entry carries docHref + docSection
    errors
  },
  reviewResult   // from the ccv2-update-reviewer Task spawn above
};
```

The per-release wrapper aggregates this `workReport` with its own ad-hoc edits into the release's single commit. The orchestrator inspects `reviewResult.approved` at its per-release ccv2-update-transform-dynamic review gate; if false, the release is retried with reviewer feedback.
