# Mandatory Final Step: Self-Review via ccv2-update-reviewer

Load this before the self-review step. Before you return from this skill, you
MUST spawn `ccv2-update-reviewer` as a **separate Task** and let a fresh subagent
judge the remaining transformations you just applied. This is NOT optional. This
is NOT self-judgeable.

The orchestrator no longer spawns the reviewer separately; it inspects
`workReport.reviewResult` from your return value.

## Required steps

1. Finish applying all remaining transformations + commit (standard flow).
2. Read the run id: `runId = (await read '.claude/RUN_ID').trim()`.
3. Make sure `.claude/run-history/<runId>/` exists (`mkdir -p`).
4. Spawn a Task with `subagent_type: "general-purpose"`, `description: "Review ccv2-update-apply-guardrail-transformations work"`, and prompt:

   ```
   Use skill: ccv2-update-reviewer

   Input:
   - reviewType: work_validation
   - subagentName: ccv2-update-apply-guardrail-transformations
   - workReport: <your workReport object>
   - transformationPlanPath: update-artifacts/transformation-plan.json
   - codebasePath: <input.codebasePath>

   Validate the applied catch-all transformations:
   1. Confirm each change addresses a real plan item (customCodeIssues or
      release:"all" leftover).
   2. Flag any workaround or compatibility shim.
   3. Check git commits exist and correspond to the changes claimed.
   Return the work_validation output shape documented in ccv2-update-reviewer
   SKILL.md.
   ```

5. Capture the Task's return value as `reviewResult`.
6. Append **one** JSONL line to `.claude/run-history/<runId>/reviewer-ledger.jsonl` with schema from orchestrator SKILL.md § "CRITICAL: Reviewer Ledger":
   - `callerSkill: "ccv2-update-apply-guardrail-transformations"`
   - `phase: "guardrail-transformations"`
   - `reviewType: "work_validation"`
   - `scope: { subagentName: "ccv2-update-apply-guardrail-transformations" }`
   - `canProceed`: MUST be a boolean, **never `null`**. Derive via
     `canProceed: !!reviewResult.approved`.
   - `verdict`: a string ∈ `{"APPROVED", "APPROVED_WITH_WARNINGS", "PASS", "REJECTED", "FAILED"}`,
     derived from `reviewResult.approved` + `reviewResult.warnings?.length`.
   - Populate `verdict` / `canProceed` / `workReportSummary` / `reviewerNotes` from `reviewResult` — NEVER from your own observations
7. Return `{ workReport, reviewResult }` to the orchestrator.

## How to tell you did it right

UI should show a Task card titled **"Review ccv2-update-apply-guardrail-transformations work"** after your commit step, taking 20-90s. If it shows "Ran 1 shell command" instead, the review was skipped and the ledger line is a lie.

## Common failures

Same anti-pattern list as every other work skill: self-judgement masquerading as self-review, `printf >> ledger` in place of the Task, lying in the ledger when the Task returned FAIL. See `ccv2-update-fix-build-errors` SKILL.md § "Mandatory Final Step" → "Common failures" for the full table — the rules are identical here.
