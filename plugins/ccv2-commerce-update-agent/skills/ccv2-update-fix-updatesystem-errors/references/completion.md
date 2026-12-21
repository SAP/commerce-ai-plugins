# Usage, Success Criteria, and Completion — ccv2-update-fix-updatesystem-errors

## Usage Example

```javascript
// The ant updatesystem step (ccv2-update-orchestrator): System Update with iteration loop
let updateIteration = 0;
let updateSuccess = false;
const maxUpdateIterations = 10;
const updateFixHistory = [];

while (updateIteration < maxUpdateIterations && !updateSuccess) {
  updateIteration++;
  console.log(`\n--- Updatesystem Attempt ${updateIteration}/${maxUpdateIterations} ---`);
  
  // Run ant updatesystem
  const updateResult = await bash({
    command: `cd "${platformHome}" && . ./setantenv.sh && ant updatesystem -Dtenant=master`,
    description: `Run ant updatesystem (iteration ${updateIteration})`,
    timeout: 600000
  });
  
  if (updateResult.exitCode === 0) {
    updateSuccess = true;
    console.log(`✅ ant updatesystem succeeded`);
    break;
  }
  
  console.log(`❌ ant updatesystem failed (exit code ${updateResult.exitCode})`);
  
  // Analyze and fix errors
  const fixResult = await Agent({
    subagent_type: "general-purpose",
    description: `Fix updatesystem errors (iteration ${updateIteration})`,
    prompt: `Use skill: ccv2-update-fix-updatesystem-errors

    Input:
    - updatesystemResult: ${JSON.stringify(updateResult)}
    - codebasePath: ${input.codebasePath}
    - commerceRoot: ${input.commerceRoot}
    - iteration: ${updateIteration}
    - fixHistory: ${JSON.stringify(updateFixHistory)}
    - runId: ${runId}

    Parse updatesystem errors from logs.
    Apply targeted fixes for each error category.
    Commit fixes with run ID.
    
    Return:
    - fixesApplied
    - nextIteration recommendation`
  });
  
  // Record fixes
  updateFixHistory.push({
    iteration: updateIteration,
    fixes: fixResult.fixesApplied,
    commit: fixResult.fixesApplied[0]?.commit
  });
  
  // Check if we should retry
  if (fixResult.fixesApplied.length === 0) {
    console.log(`⚠️ No fixes applied - cannot proceed`);
    break;
  }
  
  if (!fixResult.nextIteration.shouldRetry) {
    console.log(`⚠️ Remaining errors require manual review`);
    break;
  }
}

// Final check
if (!updateSuccess) {
  throw new Error(`Update FAILED: ant updatesystem failed after ${updateIteration} attempts`);
}

console.log(`✅ System update complete: ant updatesystem successful after ${updateIteration} attempts`);
```

## Success Criteria

- ✅ ant updatesystem completes with exit code 0
- ✅ All type system updates applied
- ✅ All essential data imported
- ✅ Database schema consistent with items.xml
- ✅ **Every `manualReviewItems` entry has a unique `id`** in kebab-case format: `updatesystem-error-{category}-{slug}` where `slug` is derived from the impex filename or error type (e.g. `updatesystem-error-essential-data-user-impex`). Required for deduplication across iterations.
- ✅ `ccv2-update-reviewer` invoked as a **separate Task spawn** per § "Mandatory Final Step: Self-Review via ccv2-update-reviewer" — a fresh subagent judges each applied fix (not this skill judging its own). One line is appended to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with values from `reviewResult`. Return value is `{ workReport, reviewResult }`. UI shows a `Task` card titled "Review updatesystem-fix work (iteration <N>)" taking 20-90s — if it shows "Ran 1 shell command" instead, the review was skipped and the ledger line is a lie

---

## Mandatory Final Step: Self-Review via ccv2-update-reviewer

Before you return from this skill, you MUST spawn `ccv2-update-reviewer` as a **separate Task** and let a fresh subagent judge the updatesystem fixes you just applied. This is NOT optional. This is NOT self-judgeable.

### Scope of this review

**In scope:** every fix you applied in this iteration — commits, files modified, categories of fixes, impex files added, patch extensions wired. The reviewer checks:
- Each fix addresses the real cause (missing type dependency, schema drift, bad impex) and not a workaround (deleting legitimate type definitions, silencing validators)
- **ABSOLUTE**: reject anything that proposes `ant initialize` — absolute database safety rule; the only permitted DB target is `ant updatesystem`
- essentialdata changes go through a patch extension, not loose impex files
- Git commits exist and match the fixes claimed

### Why this exists

Previous runtime audits showed the orchestrator was silently skipping reviewer calls for the ant updatesystem step (ccv2-update-orchestrator) iterations. Moving the call inside this skill ensures the review HAPPENS at every iteration; the orchestrator can still decide what to do with the verdict.

### Required steps (execute in order, no shortcuts)

1. Finish applying all auto-fixes for this iteration + commit (standard flow).
2. Read the run id: `runId = (await read '.claude/RUN_ID').trim()`.
3. Make sure `.claude/run-history/<runId>/` exists (`mkdir -p`).
4. **Spawn the Task** — this is the step most commonly skipped:

   ```
   Task(
     subagent_type: "general-purpose",
     description: "Review updatesystem-fix work (iteration <N>)",
     prompt: "Use skill: ccv2-update-reviewer

              Input:
              - reviewType: work_validation
              - subagentName: ccv2-update-fix-updatesystem-errors
              - iteration: <N>
              - workReport: <your workReport object>
              - updatesystemResult: <the runResult you were given>
              - transformationPlanPath: update-artifacts/transformation-plan.json
              - codebasePath: <input.codebasePath>

              Validate each applied updatesystem fix:
              1. Confirm each fix addresses the real cause (missing type
                 dependency, schema drift, bad impex) and not a workaround
                 (deleting legitimate type definitions, silencing validators).
              2. ABSOLUTE: reject anything that proposes 'ant initialize' —
                 it destroys all data; the only permitted DB target is 'ant updatesystem'.
              3. Confirm essentialdata changes go through a patch extension,
                 not loose impex files.
              4. Check that git commits exist and match the fixes claimed.
              THIS iteration (<N>) only. Return the work_validation output
              shape documented in ccv2-update-reviewer SKILL.md."
   )
   ```

5. Capture the Task's return value as `reviewResult`.
6. Append **one** JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with the schema from orchestrator SKILL.md § "CRITICAL: Reviewer Ledger". Populate from `reviewResult` — NEVER from your own observations.

   Required fields:
   - `callerSkill: "ccv2-update-fix-updatesystem-errors"`
   - `phase: "updatesystem.iter-<N>"` (e.g. `"updatesystem.iter-2"`)
   - `reviewType: "work_validation"`
   - `scope: { iteration: <N>, subagentName: "ccv2-update-fix-updatesystem-errors" }`
   - `canProceed`: MUST be a boolean (`true` or `false`), **never `null`**. Derive from
     `reviewResult.approved` (or `reviewResult.canReturnToOrchestrator`): write
     `canProceed: !!reviewResult.approved`. Writing `null` is a contract violation —
     the orchestrator cannot gate on a nullable value.
   - `verdict`: a string ∈ `{"APPROVED", "APPROVED_WITH_WARNINGS", "REJECTED", "FAILED"}`,
     derived from `reviewResult.approved` + `reviewResult.warnings?.length`.

7. Return `{ workReport, reviewResult }` to the orchestrator.

### How to tell you did it right

In Claude Code's UI, the user should see a new Task card titled **"Review updatesystem-fix work (iteration <N>)"** after your commit step. The card takes 20-90 seconds (a real review of fixes against updatesystemResult + plan + database-safety rules).

### Common failures (anti-patterns)

| Anti-pattern | What it looks like | Why it's wrong |
|---|---|---|
| **Self-judgement masquerading as self-review** | You skip the Task spawn and write the ledger yourself. UI shows `Ran 1 shell command` where the Task card should be. | You applied the fixes. You cannot be the fresh reviewer. The ledger line is a lie. |
| **Shell `printf >> ledger` in place of the Task** | A single bash command appends the ledger line with values you decided. | Same as above — the ledger exists but no second subagent ever ran. |
| **Skipping the step entirely** | You return `{ fixesApplied, ... }` without wrapping in `{ workReport, reviewResult }`. | The orchestrator surfaces reviewer feedback into the next iteration; without `reviewResult` that loop breaks. |
| **Lying in the ledger when the Task returned FAIL** | Task returns `approved: false` (ex: it spotted an `ant initialize` proposal) but you write `verdict: APPROVED` to the ledger. | This defeats the database-safety gate. If the Task says FAIL, the ledger line MUST say FAIL. |
| **Reviewing but not blocking `ant initialize`** | You pass a soft prompt that doesn't carry the ABSOLUTE database-safety rule. | The ccv2-update-reviewer prompt above MUST state that `ant initialize` is a reject-on-sight item. |

### If you catch yourself about to shortcut

If you find yourself writing the ledger line directly, STOP. Delete the line. Spawn the Task. The Task spawn is non-negotiable — especially here, because an unreviewed updatesystem fix can propose `ant initialize` and destroy a database.

---

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Retrying without fixing errors | Must identify and fix root cause |
| Treating all errors as fixable | Flag complex errors for manual review |
| Not committing fixes | Must commit after each iteration |
| Giving up after first failure | Most errors fixable in 2-3 iterations |

## Manual Review Triggers

Escalate to manual review when:
- ❌ Same error persists after 3 fix attempts
- ❌ Error requires architectural refactoring
- ❌ Impex data errors (complex syntax)
- ❌ Schema update requires manual SQL
- ❌ Circular dependencies too complex to auto-fix

## Documentation: UPDATESYSTEM_FIX_LOG.md (REQUIRED)

**Every invocation of this skill MUST append a row to `update-artifacts/UPDATESYSTEM_FIX_LOG.md`** (i.e., `<commerceRoot>/update-artifacts/UPDATESYSTEM_FIX_LOG.md`). This is the durable record of what the agent tried across iterations — without it, future debugging cannot tell which fixes were attempted, in what order, or why each one was chosen.

### File format

If the file does not exist, create it with this header:

```markdown
# Updatesystem Fix Log

This file records every `ccv2-update-fix-updatesystem-errors` attempt across all update runs on this codebase.

| Run ID | Iter | Date (UTC) | Error Category | Error (truncated) | Root Cause | Fix Description | Files Changed | Commit | Outcome |
|--------|------|------------|----------------|-------------------|------------|-----------------|---------------|--------|---------|
```

### What to append

After applying each fix (whether or not it ultimately resolves updatesystem), append ONE row to the table:

| Column | Content |
|--------|---------|
| Run ID | The `runId` input passed by the orchestrator |
| Iter | The `iteration` input |
| Date (UTC) | ISO 8601 timestamp of when the fix was applied |
| Error Category | One of the 6 categories (TYPE_SYSTEM_CONFLICT, MISSING_TYPE_DEPENDENCY, ESSENTIAL_DATA_IMPORT_ERROR, SCHEMA_UPDATE_ERROR, INITIALIZATION_SCRIPT_ERROR, CIRCULAR_TYPE_DEPENDENCY) |
| Error (truncated) | First 100 chars of the raw error message |
| Root Cause | One sentence — why the error occurred |
| Fix Description | One sentence — what was changed and why this should resolve the error |
| Files Changed | Comma-separated list of files (relative paths) |
| Commit | Short SHA of the commit produced by this fix |
| Outcome | One of: `pending` (write before retry), `resolved` (next updatesystem succeeded), `same-error` (next updatesystem hit the same error), `new-error` (next updatesystem hit a different error), `gave-up` (declared not auto-fixable) |

Write the row with `Outcome: pending` when applying the fix. The orchestrator will update the outcome column after the next `ant updatesystem` attempt — OR, if you are also the subagent invoked for the next iteration, update the previous row's outcome before adding your own.

### Why this matters

- Cross-run visibility — when the next update run hits the same error, the log shows what was tried last time
- Fix history is part of the input to this skill (`fixHistory` parameter); the log is the durable equivalent
- Prevents silent fix-loop oscillation (apply fix A → revert fix A → apply fix A again) by making the history visible
- Required artifact for `ccv2-update-generate-documentation` reports

### Commit alongside the fix

When committing the fix, include `update-artifacts/UPDATESYSTEM_FIX_LOG.md` in the same commit as the code changes. Commit message format:

```
[Commerce Update run-{RUN_ID}] Updatesystem fix iter {N}: {category}: {short summary}

{root cause one-liner}

Files changed:
- {file 1}
- {file 2}
- update-artifacts/UPDATESYSTEM_FIX_LOG.md (fix log entry)
```
