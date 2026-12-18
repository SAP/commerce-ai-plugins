# Iteration Strategy and Completion — ccv2-update-fix-build-errors

## Iteration Strategy

This skill runs in a loop with ccv2-update-build-sap-commerce:

```
Build (Skill 6) → Fix Errors (Skill 7) → Build Again (Skill 6) → Fix Again (Skill 7) → ...
```

**Stop conditions**:
1. ✅ Build succeeds (errorsRemaining = 0)
2. ⚠️ No errors fixed in iteration (stuck)
3. ⚠️ Max iterations reached (10)

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Fixing symptoms not causes | Look for root cause (e.g., missing dependency) |
| Not batching file edits | Group fixes by file to minimize I/O |
| Breaking code with fixes | Verify syntax after each fix |
| Ignoring error context | Read surrounding lines for better understanding |
| Not tracking fixes | Always increment counters for reporting |

## Error Handling

- **Cannot parse error**: Flag for manual review
- **Fix causes new error**: Rollback if possible, flag for review
- **File not writable**: Skip file, add to errors
- **Ambiguous fix**: Be conservative - flag for manual review

## Success Criteria

- ✅ 80%+ of auto-fixable errors resolved
- ✅ All import errors fixed (95% target)
- ✅ Most symbol errors fixed (80% target)
- ✅ Manual review items clearly documented with suggestions
- ✅ Fix summary generated with counts per category
- ✅ No new errors introduced by fixes
- ✅ `ccv2-update-reviewer` invoked as a **separate Task spawn** per § "Mandatory Final Step: Self-Review via ccv2-update-reviewer" — a fresh subagent judges each applied fix (not this skill judging its own fixes). One line is appended to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with values from `reviewResult`. Return value is `{ workReport, reviewResult }`. UI shows a `Task` card titled "Review build-fix work (iteration <N>)" taking 20-90s — if it shows "Ran 1 shell command" instead, the review was skipped and the ledger line is a lie

---

## Mandatory Final Step: Self-Review via ccv2-update-reviewer

Before you return from this skill, you MUST spawn `ccv2-update-reviewer` as a **separate Task** and let a fresh subagent judge the build fixes you just applied. This is NOT optional. This is NOT self-judgeable. The entire point of the review-in-subagent pattern (orchestrator SKILL.md § "CRITICAL: Update Reviewer Integration") is that a fresh subagent — one that does NOT share your context — reads the fixes you applied and the original build errors, and renders an independent verdict on whether each fix addresses the real cause (missed migration step, wrong API) rather than the symptom (missing bean, missing import).

### Scope of this review

**In scope:** every fix you applied in this iteration — commits, files modified, categories of fixes. The reviewer checks:
- Each fix addresses the real cause, not just the symptom
- No workarounds or compatibility shims introduced
- `manualReviewRequired[]` items are legitimately out of auto-fix scope (not just "skipped because hard")
- Git commits exist and correspond to the claimed fixes

**Out of scope:** errors that remain unfixed are not a reviewer gate — they are reported via `errorsRemaining` and will be addressed in subsequent iterations or manual review.

### Why this exists

Previous runtime audits showed the orchestrator was silently skipping reviewer calls for ccv2-update-build-sap-commerce build-fix iterations (0 confirmed reviewer calls despite N iterations per run). Even when the old orchestrator-level reviewer did run, the ccv2-update-build-sap-commerce loop ignored its verdict (comment in orchestrator: "Do NOT abort the loop here"). Moving the call inside this skill ensures the review at least HAPPENS at every iteration; the orchestrator can still decide what to do with the verdict.

### Required steps (execute in order, no shortcuts)

1. Finish applying all auto-fixes for this iteration + commit (standard flow).
2. Read the run id: `runId = (await read '.claude/RUN_ID').trim()`.
3. Make sure `.claude/run-history/<runId>/` exists (`mkdir -p`).
4. **Spawn the Task** — this is the step most commonly skipped:

   ```
   Task(
     subagent_type: "general-purpose",
     description: "Review build-fix work (iteration <N>)",
     prompt: "Use skill: ccv2-update-reviewer

              Input:
              - reviewType: work_validation
              - subagentName: ccv2-update-fix-build-errors
              - iteration: <N>
              - workReport: <your workReport object>
              - buildResult: <the buildResult you were given>
              - transformationPlanPath: update-artifacts/transformation-plan.json
              - codebasePath: <input.codebasePath>

              Validate each applied build fix:
              1. Confirm each fix addresses the real cause (missed migration
                 step, wrong API) and not just the symptom (missing bean,
                 missing import).
              2. Flag any workaround or compatibility shim.
              3. Check that git commits exist and correspond to the fixes
                 claimed.
              4. Confirm manualReviewRequired[] items are legitimately out of
                 auto-fix scope.
              THIS iteration (<N>) only. Return the work_validation output
              shape documented in ccv2-update-reviewer SKILL.md (approved,
              validationResult, discrepancies, missingChanges, unexpectedChanges,
              notes, canReturnToOrchestrator, journalEntry)."
   )
   ```

5. Capture the Task's return value as `reviewResult`.
6. Append **one** JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with the exact field schema from orchestrator SKILL.md § "CRITICAL: Reviewer Ledger". Populate `verdict`, `canProceed`, `workReportSummary`, and `reviewerNotes` from `reviewResult` — NEVER from your own observations.

   Required fields:
   - `callerSkill: "ccv2-update-fix-build-errors"`
   - `phase: "build.iter-<N>"` (e.g. `"build.iter-3"`)
   - `reviewType: "work_validation"`
   - `scope: { iteration: <N>, subagentName: "ccv2-update-fix-build-errors" }`
   - `canProceed`: MUST be a boolean, **never `null`**. Derive via
     `canProceed: !!reviewResult.approved`.
   - `verdict`: a string ∈ `{"APPROVED", "APPROVED_WITH_WARNINGS", "REJECTED", "FAILED"}`,
     derived from `reviewResult.approved` + `reviewResult.warnings?.length`.

7. Return `{ workReport, reviewResult }` to the orchestrator.

### How to tell you did it right

In Claude Code's UI, the user should see a new Task card titled **"Review build-fix work (iteration <N>)"** after your commit step. The card takes 20-90 seconds (a real review of fixes against buildResult + plan). The ledger timestamp matches the Task's completion time, not the moment you finished applying fixes.

### Common failures (anti-patterns)

| Anti-pattern | What it looks like | Why it's wrong |
|---|---|---|
| **Self-judgement masquerading as self-review** | You skip the Task spawn and write the ledger yourself (`verdict: APPROVED`, `reviewerNotes: "<your own observations>"`). UI shows `Ran 1 shell command` where the Task card should be. | You applied the fixes. You cannot be the fresh reviewer that validates them. The ledger line is a lie. |
| **Shell `printf >> ledger` in place of the Task** | A single bash command appends the ledger line with values you decided. No Task card. | Same as above — the ledger exists, but no second subagent ever ran. |
| **Skipping the step entirely** | You return `{ errorsFixed, ... }` without wrapping in `{ workReport, reviewResult }`. | The orchestrator surfaces reviewer feedback into the next iteration; without `reviewResult` that loop breaks. |
| **Shortcutting the input** | You pass `prompt: "did I fix things right?"` instead of the structured input above. | ccv2-update-reviewer needs the structured `reviewType`/`iteration`/`workReport`/`buildResult` inputs to do its real job. |
| **Lying in the ledger when the Task returned FAIL** | You spawn the Task, it returns `approved: false`, you write `verdict: APPROVED` to the ledger anyway. | This defeats the audit script's ability to detect bad iterations. If the Task says FAIL, the ledger line MUST say FAIL. |

### If you catch yourself about to shortcut

If you find yourself writing the ledger line directly, STOP. Delete the line. Spawn the Task. The Task spawn is non-negotiable.

---

## Notes

- Be conservative - only fix what you're confident about
- Log all fixes for audit trail
- Preserve code formatting and style
- When in doubt, flag for manual review
- Each iteration should reduce errors, or stop
