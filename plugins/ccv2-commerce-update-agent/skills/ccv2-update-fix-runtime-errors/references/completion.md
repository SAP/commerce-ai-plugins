# Usage, Constraints, and Completion — ccv2-update-fix-runtime-errors

## Documentation: RUNTIME_FIX_LOG.md (REQUIRED)

**Every invocation of this skill MUST append a row to `RUNTIME_FIX_LOG.md` at the project root** (`<commerceRoot>/RUNTIME_FIX_LOG.md`). This is the durable record of what the agent tried across iterations — without it, future debugging cannot tell which fixes were attempted, in what order, or why each one was chosen.

### File format

If the file does not exist, create it with this header:

```markdown
# Runtime Fix Log

This file records every `ccv2-update-fix-runtime-errors` attempt across all update runs on this codebase.

| Run ID | Iter | Date (UTC) | Error Category | Service | Error (truncated) | Root Cause | Fix Description | Files Changed | Commit | Rebuild? | Outcome |
|--------|------|------------|----------------|---------|-------------------|------------|-----------------|---------------|--------|----------|---------|
```

### What to append

After applying each fix (whether or not it ultimately resolves the smoke test), append ONE row per error to the table:

| Column | Content |
|--------|---------|
| Run ID | The `runId` input passed by the orchestrator |
| Iter | The `iteration` input |
| Date (UTC) | ISO 8601 timestamp of when the fix was applied |
| Error Category | One of the 5 categories (or UNCLASSIFIED) |
| Service | `hac` / `backoffice` / `solr` / `smartedit` / `storefront:<context>` / `startup-log` |
| Error (truncated) | First 100 chars of `errorsFound[].error` |
| Root Cause | One sentence — why the error occurred |
| Fix Description | One sentence — what was changed and why this should resolve it |
| Files Changed | Comma-separated relative paths |
| Commit | Short SHA of the commit produced by this fix |
| Rebuild? | `yes` (fix touched `.java`) / `no` |
| Outcome | One of: `pending` (write before retry), `resolved` (next smoke test passed), `same-error` (next smoke test hit same failure), `new-error` (next smoke test hit a different failure), `gave-up` (declared not auto-fixable) |

Write the row with `Outcome: pending` when applying the fix. On the next invocation (next iteration), update the previous row's outcome before appending the new row.

### Why this matters

- Cross-run visibility — when the next update run hits the same runtime error, the log shows what was tried last time
- Fix history is part of the input to this skill (`fixHistory` parameter); the log is the durable equivalent
- Prevents silent fix-loop oscillation (apply fix A → revert fix A → apply fix A again) by making the history visible
- Required artifact for `ccv2-update-generate-documentation` reports

### Commit format

Include `RUNTIME_FIX_LOG.md` in the same commit as the code changes:

```
[Commerce Update run-{RUN_ID}] Runtime fix iter {N}: {category}: {short summary}

{root cause one-liner}

Files changed:
- {file1}
- {file2}
- RUNTIME_FIX_LOG.md (fix log entry)
```

---

## Hard Constraints

| Constraint | Reason |
|------------|--------|
| No HAC console scripting | Server is stopped before this skill runs |
| No FlexibleSearch queries | No server; would also couple skill to DB state |
| No direct ImpEx | Absolute database safety rule — patch extension only |
| No `.class` file edits | Binary guard — flag for manual review |
| No OOTB platform/modules edits | Customer custom code only (`bin/custom/`) |
| No speculative `@SuppressWarnings` or `@Lazy` | Workarounds mask real upgrade issues |
| `requiresRebuild: true` when `.java` touched | Orchestrator must rebuild before next smoke test |
| `requiresUpdatesystem: true` when patch extension created | Orchestrator must re-run the ant updatesystem step before the runtime-validation stage continues |
| Never auto-apply `permitAll()` to auth-gated endpoints — route to manual security review (flag-only, no generated snippet) | Security regression (SEC-248 / SEC-381) |
| Never auto-disable CSRF — route to manual security review | Security regression (SEC-381) |
| Security-weakening fixes are flag-only: report `requiresHITL: true`, emit no code | Autonomy gate — SSPF §5.2.9 / OWASP AST03 |

---

## Human-in-the-Loop (HITL) gate for security-weakening fixes

Spring Security Strategies B (`spring_security_csrf`) and C (`spring_security_permitall`) weaken
authentication/CSRF. They are **never auto-applied and never machine-generated**. This is a hard
security requirement (SEC-381 secure autonomous capabilities, SEC-248 authorization concept,
SSPF §5.2.9 human-in-the-loop autonomy gate, OWASP AST03 over-privileged skill).

**Contract:**

- An item is HITL-gated iff it carries `securityImpact` (`"disables-csrf"` or `"adds-permitall"`).
- Such an item MUST appear in `fixesNotApplied[]` only — **never** `fixesApplied[]` — with
  `applied: false`, `requiresManualReview: true`, and `requiresHITL: true`.
- The skill produces **no** ready-to-paste security-weakening snippet: no `.csrf(...disable)`, no
  `.requestMatchers(...).permitAll()`. It reports root cause, affected service/path, and a
  `manualAction` directing a human to perform the security review. ("Flag only, no proposal.")
- The skill never calls `edit()` and never commits for these items.
- When any HITL-gated item is produced, set `nextIteration.requiresHITL = true` and
  `nextIteration.shouldRetry = false`. The orchestrator surfaces these to the user and must **not**
  loop/retry them automatically (mirrors the `requiresUpdatesystem` break).
- Only Strategy A (`antMatchers`→`requestMatchers` rename) is an auto-applied Spring Security fix —
  it preserves the existing authorization intent and does not weaken anything.

---

## Usage Example (runtime-validation stage: Orchestrator Integration)

The orchestrator replaces the generic "implement approved fixes" subagent with this skill:

```javascript
// === STEP 3: If approved, invoke ccv2-update-fix-runtime-errors ===
if (approved && !smokeTestsPassing && lastProposal?.proposedFixes?.length > 0) {

  const fixResult = await Agent({
    subagent_type: "general-purpose",
    description: `Apply runtime fixes (iteration ${runtimeIteration})`,
    prompt: `Use skill: ccv2-update-fix-runtime-errors

    Input:
    - analysisResult: ${JSON.stringify(lastProposal)}
    - codebasePath: ${input.codebasePath}
    - commerceRoot: ${input.commerceRoot}
    - iteration: ${runtimeIteration}
    - fixHistory: ${JSON.stringify(runtimeFixHistory)}
    - runId: ${runId}

    Classify errors from analysisResult, apply targeted fixes per category,
    commit fixes with RUNTIME_FIX_LOG.md row, return fixesApplied + nextIteration.`
  });

  runtimeFixHistory.push({
    iteration: runtimeIteration,
    fixes: fixResult.fixesApplied,
    notApplied: fixResult.fixesNotApplied
  });

  // Rebuild before next boot if fix touched .java files
  if (fixResult.nextIteration?.requiresRebuild) {
    console.log('🔨 Runtime fix touched .java — rebuilding before next smoke test...');
    await Agent({
      subagent_type: "general-purpose",
      description: `Rebuild after runtime fix (iteration ${runtimeIteration})`,
      prompt: `Use skill: ccv2-update-build-sap-commerce
      Input:
      - commerceRoot: ${input.commerceRoot}
      - runId: ${runId}
      Run ant clean all (or ant build), return buildResult.`
    });
  }

  // If patch extension was scaffolded, must re-run the ant updatesystem step (ccv2-update-orchestrator) before continuing the runtime-validation stage
  if (fixResult.nextIteration?.requiresUpdatesystem) {
    console.log('⚠️ Patch extension scaffolded — must re-run the ant updatesystem step (ccv2-update-orchestrator) before resuming the runtime-validation stage.');
    console.log('📝 Manual action required: complete the ImpEx in the patch extension, then re-run.');
    smokeTestsPassing = false;
    break; // Exit the the runtime-validation loop — orchestrator reports to user
  }

  // If a security-weakening 403 was flagged (CSRF/permitAll), it is HITL-gated: never auto-applied,
  // never auto-retried. Surface to the user and break — a human must decide the auth/CSRF change.
  if (fixResult.nextIteration?.requiresHITL) {
    console.log('🔒 Security-weakening fix flagged for mandatory human review (CSRF/permitAll).');
    console.log('📝 Manual action required: see fixesNotApplied[] (requiresHITL) — this agent does not modify auth/CSRF.');
    smokeTestsPassing = false;
    break; // Exit the runtime-validation loop — orchestrator reports to user
  }
}
```

---

## Success Criteria

- ✅ All `errorsFound[]` from `analysisResult` are classified into a category
- ✅ At least one fix applied per non-UNCLASSIFIED error (or a clear reason why not)
- ✅ `requiresRebuild` flag correctly set (`true` iff any fix touched a `.java` file)
- ✅ `requiresUpdatesystem` flag correctly set (`true` iff a patch extension was scaffolded)
- ✅ `RUNTIME_FIX_LOG.md` row appended with `Outcome: pending`
- ✅ Commit created including code changes + log row
- ✅ No OOTB files modified
- ✅ No security-weakening change was auto-applied or machine-generated: no commit, edit, or output
  contains `.csrf(...disable)` or `.requestMatchers(...).permitAll()`. Every CSRF/`permitAll` 403 is
  in `fixesNotApplied[]` with `requiresHITL: true` + `securityImpact`, and `nextIteration.requiresHITL`
  is set when any such item exists.
- ✅ No HAC introspection, FlexibleSearch, or direct ImpEx executed
- ✅ `ccv2-update-reviewer` invoked as a **separate Task spawn** per § "Mandatory Final Step: Self-Review via ccv2-update-reviewer" with `reviewType: work_validation` (NOT `runtime_fix_approval` — that one is used by the runtime-analysis subagent (`runtime-smoke-test-analysis`) BEFORE the proposal is implemented; this skill applies the fix AFTER approval, so it reviews completed work). One line is appended to `.claude/run-history/<runId>/reviewer-ledger.jsonl`. Return value is `{ workReport, reviewResult }`.

---

## Mandatory Final Step: Self-Review via ccv2-update-reviewer

Before you return from this skill, you MUST spawn `ccv2-update-reviewer` as a **separate Task** and let a fresh subagent judge the runtime fixes you just applied. This is NOT optional. This is NOT self-judgeable.

### Semantic clarification — reviewType

The runtime-validation stage has TWO distinct review stages:

| Stage | Caller | reviewType | What it reviews |
|---|---|---|---|
| Pre-implementation gate | the runtime analysis subagent (`runtime-smoke-test-analysis`, orchestrator inline prompt) | `runtime_fix_approval` | The PROPOSAL (proposedFixes[]), BEFORE any code is modified |
| Post-implementation validation | **this skill** (ccv2-update-fix-runtime-errors) | **`work_validation`** | The IMPLEMENTATION (actual edits, commits) AFTER the fix is applied |

Do NOT use `runtime_fix_approval` here — that reviewType is already consumed by the analysis step. A `ccv2-update-fix-runtime-errors` ledger line with `reviewType: runtime_fix_approval` is incorrect and will confuse the audit.

### Required steps

1. Finish applying the approved fixes + commit + RUNTIME_FIX_LOG.md row (standard flow).
2. Read the run id: `runId = (await read '.claude/RUN_ID').trim()`.
3. Make sure `.claude/run-history/<runId>/` exists (`mkdir -p`).
4. Spawn a Task:

   ```
   Task(
     subagent_type: "general-purpose",
     description: "Review runtime-fix implementation (iteration <N>)",
     prompt: "Use skill: ccv2-update-reviewer

              Input:
              - reviewType: work_validation
              - subagentName: ccv2-update-fix-runtime-errors
              - iteration: <N>
              - workReport: <your workReport object>
              - approvedProposal: <the proposal that was approved in the analysis step>
              - transformationPlanPath: update-artifacts/transformation-plan.json
              - codebasePath: <input.codebasePath>

              Validate the applied runtime fix:
              1. Confirm each applied edit matches the approved proposal exactly
                 (no scope creep, no additional unapproved changes).
              2. Confirm requiresRebuild / requiresUpdatesystem flags are set
                 correctly (requiresRebuild=true iff .java touched).
              3. Confirm git commit exists with the fixes claimed in RUNTIME_FIX_LOG.md.
              4. Reject any workaround beyond what the proposal approved.
              Return the work_validation output shape (approved, validationResult,
              discrepancies, missingChanges, unexpectedChanges, notes,
              canReturnToOrchestrator, journalEntry)."
   )
   ```

5. Capture the Task's return value as `reviewResult`.
6. Append **one** JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl`:

   Required fields:
   - `callerSkill: "ccv2-update-fix-runtime-errors"`
   - `phase: "runtime-validation.iter-<N>.implement"` (matches orchestrator's phase label)
   - `reviewType: "work_validation"` (**NOT** `runtime_fix_approval`)
   - `scope: { iteration: <N>, subagentName: "ccv2-update-fix-runtime-errors" }`
   - `canProceed`: MUST be a boolean, **never `null`**. Derive via
     `canProceed: !!reviewResult.approved`.
   - `verdict`: a string ∈ `{"APPROVED", "APPROVED_WITH_WARNINGS", "REJECTED", "FAILED"}`.

7. Return `{ workReport, reviewResult }` to the orchestrator.

### Common failures

Same anti-pattern list as every other work skill (self-judgement, `printf >> ledger` without Task spawn, lying in ledger when Task returned FAIL). The one specific to this skill: **using `reviewType: runtime_fix_approval`**. That reviewType is for the analysis-step proposal review; here we review the already-applied implementation, which is `work_validation`.
