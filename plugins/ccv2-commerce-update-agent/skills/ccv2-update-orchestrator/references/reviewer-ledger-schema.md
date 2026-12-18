# Reviewer Integration, Ledger, Run Journal, Skill Tracking, When to Use, Input, Workflow

## CRITICAL: Update Reviewer Integration (review-in-subagent)

The **ccv2-update-reviewer** skill is the central quality authority. **The orchestrator does NOT invoke the reviewer directly.** Instead, each work skill self-reviews its own output before returning:

1. The work skill produces its artifact (plan, transform commit, build fix, updatesystem fix, runtime fix proposal, update report)
2. The work skill spawns `ccv2-update-reviewer` as a sub-subagent with its own `workReport` as input
3. The work skill appends a single line to **`.claude/run-history/<runId>/reviewer-ledger.jsonl`** (see "CRITICAL: Reviewer Ledger" below) recording the call
4. The work skill returns `{workReport, reviewResult}` to the orchestrator
5. The orchestrator inspects `reviewResult.approved` (or `canProceedWithImplementation` for runtime fixes) and decides: continue, re-spawn with feedback, or throw

This replaces the old pattern where the orchestrator spawned the reviewer separately after each skill. Benefits:
- Reviewer presence is guaranteed by the work skill's output contract (no longer an optional step the agent can skip)
- Deterministic on-disk ledger enables post-run audit (`validation/audit-reviewer-coverage.sh`) — independent of RUN_JOURNAL
- Enforcement grep: `grep -c "Use skill: ccv2-update-reviewer" skills/ccv2-update-orchestrator/SKILL.md` must return exactly **2** — the two documentary references in this paragraph (this bullet + the per-work-skill bullet below). The orchestrator's runtime-analysis inline prompt that INSTRUCTS the analysis subagent to spawn the reviewer lives in `references/phase-implementation.md` (1 hit there), so it does NOT add to the SKILL.md count. Any SKILL.md count > 2 means the orchestrator added a direct `Agent({...})` spawn of the reviewer, which violates the pattern. The audit script `validation/audit-reviewer-coverage.sh` enforces this.
- Per work skill: `grep -rln "Use skill: ccv2-update-reviewer" skills/ | grep -v ccv2-update-orchestrator | grep -v ccv2-update-reviewer/SKILL.md` must list exactly the 6 converted work skills (`ccv2-update-analyze-commerce-codebase`, `ccv2-update-transform-dynamic`, `ccv2-update-apply-guardrail-transformations`, `ccv2-update-fix-build-errors`, `ccv2-update-fix-updatesystem-errors`, `ccv2-update-fix-runtime-errors`).

## CRITICAL: No orchestrator-inline work (mandatory subagent spawn)

The orchestrator is a **dispatcher**, not a **worker**. For every work step at ccv2-update-analyze-commerce-codebase, ccv2-update-transform-dynamic, ccv2-update-apply-guardrail-transformations, ccv2-update-build-sap-commerce, ccv2-update-orchestrator → ant updatesystem and ccv2-update-orchestrator → runtime-validation, the orchestrator MUST spawn a subagent via `Agent({...})` with the appropriate `Use skill: <work-skill>` prompt. The orchestrator MUST NOT apply fixes, edits, commits, or any other code-mutating actions directly via its own `Edit`, `Write`, or `Bash` tools, EVEN IF:

- The fix looks trivial (a single-line import add, a one-character typo, same-pattern-as-earlier)
- A prior spawn crashed mid-way (network error, API timeout, submit failure)
- The subagent round-trip "feels wasteful" for simple fixes
- Time is pressing and inline is faster

**Why**: when the orchestrator applies work inline, it also writes the reviewer-ledger line itself. The ledger line records the orchestrator's own judgement of its own work — exactly the self-judgement anti-pattern the review-in-subagent pattern was designed to prevent. The audit script still reports ✅ OK (ledger line exists), but no fresh pair of eyes ever validated the fix. A later runtime failure attributed to that inline fix will have no reviewer trace to review.

### Mandatory flow for every work step

```
orchestrator:
  await Agent({
    subagent_type: "general-purpose",
    description: "...",
    prompt: `Use skill: <work-skill> ...`
  })
  // Inspect returned reviewResult; decide retry / continue / throw.
```

If the Agent call throws, retry up to the loop's `maxAttempts`. **Do NOT fall back to inline work.** If after `maxAttempts` the spawn still fails, surface the error — the user needs to know a subagent spawn is broken, not have the orchestrator paper over it.

### Allowed orchestrator-level actions (NOT work)

The orchestrator MAY use `Bash`/`Read`/`Write` directly for:
- Reading the run id from `.claude/RUN_ID`
- Reading `transformation-plan.json`, `UPDATE_ANALYSIS.md`, logs
- Writing journal entries (`appendJournalPreamble`, `appendJournal`, `finalizeJournal`)
- `git rev-parse HEAD` sanity checks (read-only)
- Starting / stopping tomcat for ccv2-update-orchestrator:runtime-validation (operational, not code-mutating)
- Writing `UPDATE_RUN.md`, `CHECKPOINT.json` (orchestrator telemetry, not customer code)

What the orchestrator MAY NOT do directly: `Edit` on customer code, `git commit` of fixes, `git add` of fixed files, inline `printf >> reviewer-ledger.jsonl` for a fix step (the ledger line is written by the subagent that applied the fix, not by the orchestrator).

## CRITICAL: Reviewer Ledger

Each call to `ccv2-update-reviewer` MUST be recorded as a single JSONL line in **`.claude/run-history/<runId>/reviewer-ledger.jsonl`** by the work skill that invoked it. `<runId>` is read from `.claude/RUN_ID`.

Fields (fixed shape, one line per call):

```json
{
  "timestamp": "2026-10-09T14:32:17.812Z",
  "callerSkill": "ccv2-update-analyze-commerce-codebase",
  "phase": "analyze-codebase",
  "reviewType": "plan_approval",
  "scope": { "sourceVersion": "2211.35", "targetVersion": "2211.jdk21.7" },
  "verdict": "APPROVED",
  "canProceed": true,
  "workReportSummary": "transformationPlan.json produced; 234 doc-mandated namespace changes, 56 API changes, …",
  "reviewerNotes": "Plan approved with 2 additions."
}
```

- `callerSkill` is the work skill that spawned the reviewer (NOT the reviewer itself; NOT the orchestrator). For callers that have their own SKILL.md this is the skill name (`ccv2-update-analyze-commerce-codebase`, `ccv2-update-transform-dynamic`, `ccv2-update-apply-guardrail-transformations`, `ccv2-update-fix-build-errors`, `ccv2-update-fix-updatesystem-errors`, `ccv2-update-fix-runtime-errors`). For the runtime-analysis subagent — which is an inline prompt in orchestrator SKILL.md (Step 6) and has no SKILL.md of its own — the role label `runtime-smoke-test-analysis` is used instead; the audit script accepts it alongside the real skill names.
- `phase` matches the orchestrator's step ID where the call originated (`analyze-codebase`, `transform.<relTag>`, `remaining-transformations`, `build.iter-<N>`, `updatesystem.iter-<N>`, `runtime-validation.iter-<N>`, `runtime-validation.iter-<N>.implement`, and `preflight-env-prereq` — see the "Environment pre-flight ledger line" carve-out below). Note that `ccv2-update-analyze-commerce-codebase`'s self-review runs **inside** the `analyze-codebase` step and the reviewer runs there too, so the `plan_approval` ledger line is tagged `phase: "analyze-codebase"` — there is no separate journal entry for the review (the orchestrator only *inspects* the returned `reviewResult`; inspection spawns no subagent, so it generates no `## …` journal section of its own). Seeing a `plan_approval` line tagged `analyze-codebase` is by design, not a drift.
- `reviewType` is one of `plan_approval | work_validation | runtime_fix_approval` (the three self-review types currently wired; `report_review` for UPDATE_REPORT.md is a Part-2 extension of #48 and is NOT accepted by the audit script yet). The environment pre-flight line uses the distinct value `env_prereq_approval`, and the plan sign-off line uses `plan_signoff_approval` (see carve-outs below) — both are operator-approval records, not reviewer self-review types.
- `verdict` is `APPROVED | APPROVED_WITH_WARNINGS | REJECTED | FAILED`
- `canProceed` is the boolean the orchestrator uses to decide whether to continue (reflects `approved` or `canProceedWithImplementation` depending on reviewType). MUST be a boolean, NEVER `null`.

The ledger is **append-only** — never rewritten. Audit tooling (`validation/audit-reviewer-coverage.sh`) compares the ledger against the shipped expected call set (plan_approval × 1 + work_validation per release in ccv2-update-transform-dynamic with work + ccv2-update-apply-guardrail-transformations × 1 + per ccv2-update-build-sap-commerce iteration + per ant-updatesystem-step iteration + runtime_fix_approval per ccv2-update-orchestrator:runtime-validation iteration with failures + work_validation per ccv2-update-orchestrator:runtime-validation implement) and reports missing calls. Missing ledger entry for an expected call = that work skill didn't invoke the reviewer and must be fixed.

Ledger location is `.claude/run-history/<runId>/` (NOT `update-artifacts/`) so audits across runs persist even when `update-artifacts/` is wiped.

### Carve-out: the environment pre-flight ledger line (`phase: "preflight-env-prereq"`)

There is **one** ledger line the **orchestrator writes itself** rather than a work subagent: the record of the Apple Silicon Tanuki quarantine pre-flight (the human-approved `xattr`/`chmod` gate that runs in the orchestrator's own turn just before `ant updatesystem` — see `phase-implementation.md` § "STEP 0 (orchestrator turn): Apple Silicon Tanuki quarantine pre-flight"). This is a deliberate, narrow exception to the "subagent writes the ledger, not the orchestrator" rule above and in § "No orchestrator-inline work". It does **not** re-introduce the self-judgement anti-pattern, because this line records a *human operator's* approval of an environment-setup command — it is not the orchestrator reviewing its own mutation of customer code.

This line has a slightly different shape — one line **per allowlisted command actually offered** to the operator:

```json
{
  "timestamp": "2026-11-09T09:13:00.000Z",
  "callerSkill": "ccv2-update-orchestrator",
  "phase": "preflight-env-prereq",
  "reviewType": "env_prereq_approval",
  "command": "xattr -d com.apple.quarantine \"<TANUKI_BIN>/wrapper-macosx-arm-64\"",
  "allowlistMatch": true,
  "humanApproved": true,
  "verdict": "APPROVED",
  "canProceed": true
}
```

Rules for this line:
- `callerSkill` is `ccv2-update-orchestrator` — it is **exempt** from the expected-caller enforcement set (the audit script lists any unknown `callerSkill` as informational `ℹ️`, not a failure).
- `command` / `allowlistMatch` / `humanApproved` are extra fields specific to this line; the audit script's `NORMALIZE` filter ignores them.
- `canProceed` MUST still be a boolean (`true` when approved, `false` when declined) — the audit script flags `canProceed: null` on any line. On decline, `verdict` is `REJECTED` and the orchestrator skips `ant updatesystem` (fail-closed).
- A **clean wrapper writes no line at all**: when nothing is quarantined/non-executable the gate is a silent no-op, so zero `preflight-env-prereq` lines in a run is normal and the audit never requires them.

### Carve-out: the plan sign-off ledger line (`phase: "analysis-review"`, `reviewType: "plan_signoff_approval"`)

The reviewer's `plan_approval` verdict (written by `ccv2-update-analyze-commerce-codebase`) can come back `approved: false` with `requiresManualReview: true` when the reviewer auto-removed planned items or flagged high-risk security changes (OAuth2/SAML/`WebSecurityConfigurerAdapter`/filter-chain/datasource). The orchestrator does **not** auto-abort in that case — it prompts the operator (`AskUserQuestion`, orchestrator's own turn; see `phase-implementation.md` § "ccv2-update-orchestrator:analysis-review") and records the operator's decision.

Like the env pre-flight line, this is a line the **orchestrator writes itself**, and for the same reason: it records a *human operator's* sign-off, not the orchestrator reviewing its own mutation. It uses a distinct `reviewType` so it does **not** shadow or duplicate the reviewer's `plan_approval` verdict line.

```json
{
  "timestamp": "2026-11-09T09:20:00.000Z",
  "callerSkill": "ccv2-update-orchestrator",
  "phase": "analysis-review",
  "reviewType": "plan_signoff_approval",
  "verdict": "APPROVED_WITH_WARNINGS",
  "highRiskCount": 2,
  "removalsCount": 0,
  "humanApproved": true,
  "canProceed": true
}
```

Rules for this line:
- `callerSkill` is `ccv2-update-orchestrator` — **exempt** from the expected-caller enforcement set (same as the pre-flight carve-out; unknown `callerSkill` is informational `ℹ️`, not a failure).
- `verdict` carries the reviewer's `reviewResult` (`REJECTED` or `APPROVED_WITH_WARNINGS`); `highRiskCount` / `removalsCount` are extra fields the audit's `NORMALIZE` filter ignores.
- `canProceed` MUST be a boolean (`true` when the operator approved, `false` when declined). On decline, the orchestrator aborts the run (fail-closed).
- **Written only when the reviewer returned `approved: false`**: a plan that auto-approved (`approved: true`, no removals, no high-risk) prompts no operator and writes no `plan_signoff_approval` line, so zero lines in a run is normal and the audit never requires them.

## CRITICAL: Run Journal (chain-of-thought audit trail)

Every update run produces a **RUN_JOURNAL_YYYY-MM-DD_HH-MM.md** file under `update-artifacts/`, generated live by the orchestrator. It records **why** decisions were made, not just **what** happened — complementing UPDATE_REPORT.md (which reports outcomes) with the reasoning behind them.

### Purpose

When a run needs to be audited or debugged, the journal reconstructs:
- Which skills ran, in what order, and how long each took.
- Which documentation each skill consulted (which UPDATE_ANALYSIS.md sections, which update_releases Markdown docs, etc.).
- What decisions were taken and why (especially when the skill had multiple valid paths).
- What problems were encountered, their root causes, and how they were resolved.
- What questions were asked of the user and what answers came back.

The journal's filename derives from the local timestamp at run start. Each run leaves its own file; history is preserved.

### File name and location

Format: `RUN_JOURNAL_YYYY-MM-DD_HH-MM.md`, under `update-artifacts/` (same directory as `UPDATE_ANALYSIS.md` and `UPDATE_REPORT.md`).

Example: `RUN_JOURNAL_2026-09-25_16-30.md`

Never overwrite an existing journal. If a filename collision occurs (rare — same minute), append `_2`, `_3`, etc.

### Sole writer: the orchestrator

Subagents do NOT write to the journal directly. They return a structured `journalEntry` block in their output (see schema below), and the orchestrator transcribes it into the journal after each skill completes.

This single-writer discipline avoids file corruption during parallel ccv2-update-transform-dynamic subagents.

### Optional `journalEntry` field in skill outputs

Every skill MAY include a `journalEntry` block in its returned JSON output. If it's missing, the orchestrator writes a minimal placeholder (step ID, timestamp, duration, skill name only). Populating it enriches the audit trail.

Schema:

```json
{
  "journalEntry": {
    "summary": "One-line description of what this skill did in this invocation",
    "documentationConsulted": [
      "UPDATE_ANALYSIS.md §7 (Spring Security 6)",
      "update_releases/upgrading-to-2211-jdk21-18.md"
    ],
    "decisions": [
      "Chose SecurityFilterChain upgrade path over legacy bridge because pre-upgrade config already used builder pattern"
    ],
    "problems": [
      {
        "error": "Description of the problem encountered",
        "rootCause": "Why it happened",
        "fix": "What was done to resolve it"
      }
    ]
  }
}
```

All four sub-fields are optional. Empty arrays or omitted fields are fine.

### Journal-writing helpers (orchestrator only)

The orchestrator implements five helpers. Each helper that writes to disk uses atomic writes (write to `.tmp`, then `mv`) so the journal is never partially rewritten.

**Conventions for helper inputs:**
- `startTime` and `endTime` are numeric ms-epoch values (e.g. `Date.now()`), not Date objects or strings.
- `phaseName` is a short step ID used verbatim in the section header: `## {phaseName} — {skillName}`. Use the short form from the step table below (`"read-release-notes"`, `"analyze-codebase"`, `"transform"`, `"build"`, etc.). For parallel transform subphases, use a dotted form like `"transform.javax"`, `"transform.spring6"` so all five sit as distinct sections.

```javascript
// Returns true if a file exists at `path`. Defined here because the journal
// helpers are the only callers; implemented via `bash test -f` so it uses the
// same shell primitive the rest of the orchestrator relies on (no extra tool).
async function fileExists(path) {
  const out = (await bash(`test -f "${path}" && echo yes || echo no`)).stdout.trim();
  return out === 'yes';
}

// Called ONCE at the very start of the run, right after run detection.
// The journal lives under update-artifacts/ alongside UPDATE_ANALYSIS.md
// and UPDATE_REPORT.md (the git-ignored dev-artifact home on develop).
async function initJournal(sourceVersion, targetVersion, commerceRoot) {
  const now = new Date();
  const stamp = now.toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
  await bash(`mkdir -p "${commerceRoot}/update-artifacts"`);
  let path = `${commerceRoot}/update-artifacts/RUN_JOURNAL_${stamp}.md`;

  // Collision-safety (same minute → append _2, _3, ...)
  let suffix = 2;
  while (await fileExists(path)) {
    path = `${commerceRoot}/update-artifacts/RUN_JOURNAL_${stamp}_${suffix}.md`;
    suffix++;
  }

  const header = `# Run Journal — ${stamp.replace('_', ' ')}\n\n` +
    `Source version: ${sourceVersion}\n` +
    `Target version: ${targetVersion}\n` +
    `Commerce root: ${commerceRoot}\n\n` +
    `---\n\n`;

  await write({ file_path: path, content: header });
  return path; // Store as journalPath for the rest of the run.
}

// Append arbitrary markdown to the journal atomically.
async function appendJournal(journalPath, markdown) {
  const current = await read({ file_path: journalPath });
  const tmp = `${journalPath}.tmp`;
  await write({ file_path: tmp, content: current + markdown });
  await bash(`mv "${tmp}" "${journalPath}"`);
}

// Format a skill's journalEntry (or a minimal placeholder) into a skill section.
async function appendPhaseEntry(journalPath, phaseName, skillName, startTime, endTime, output) {
  const durationSec = Math.round((endTime - startTime) / 1000);
  const durationStr = durationSec >= 60
    ? `${Math.floor(durationSec / 60)}m ${durationSec % 60}s`
    : `${durationSec}s`;

  let md = `## ${phaseName} — ${skillName}\n\n`;
  md += `Started: ${new Date(startTime).toISOString().slice(11, 19)}\n`;
  md += `Ended: ${new Date(endTime).toISOString().slice(11, 19)} (${durationStr})\n\n`;

  const entry = output?.journalEntry;
  if (entry?.summary) {
    md += `**Summary**: ${entry.summary}\n\n`;
  } else {
    md += `**Summary**: (no journalEntry provided by skill)\n\n`;
  }

  if (entry?.documentationConsulted?.length > 0) {
    md += `**Documentation consulted**:\n`;
    for (const doc of entry.documentationConsulted) md += `- ${doc}\n`;
    md += `\n`;
  }

  if (entry?.decisions?.length > 0) {
    md += `**Decisions**:\n`;
    for (const d of entry.decisions) md += `- ${d}\n`;
    md += `\n`;
  }

  if (entry?.problems?.length > 0) {
    md += `**Problems**:\n`;
    for (const p of entry.problems) {
      md += `- **Problem**: ${p.error ?? '(no error text provided)'}\n`;
      if (p.rootCause) md += `  - **Root cause**: ${p.rootCause}\n`;
      if (p.fix) md += `  - **Fix**: ${p.fix}\n`;
    }
    md += `\n`;
  }

  md += `---\n\n`;
  await appendJournal(journalPath, md);
}

// Record a user interaction (AskUser question + options + response).
// askedAt is an optional ms-epoch timestamp of WHEN the question was asked.
// If omitted, the current wall-clock time is used — but for chain-of-thought
// accuracy prefer to pass Date.now() captured just BEFORE the AskUser call.
async function appendUserInteraction(journalPath, question, options, response, askedAt) {
  const t = askedAt ?? Date.now();
  const time = new Date(t).toISOString().slice(11, 19);
  let md = `## User Interaction — ${time}\n\n`;
  md += `> **Question**: "${question}"\n`;
  if (options?.length > 0) {
    md += `> **Options presented**:\n`;
    for (const [i, opt] of options.entries()) {
      md += `>   ${i + 1}. ${opt}\n`;
    }
  }
  md += `> **User response**: ${response}\n\n`;
  md += `---\n\n`;
  await appendJournal(journalPath, md);
}

// Called once at the end of the run.
async function finalizeJournal(journalPath, totalStart, verdict) {
  const totalSec = Math.round((Date.now() - totalStart) / 1000);
  const totalStr = totalSec >= 60
    ? `${Math.floor(totalSec / 60)}m ${totalSec % 60}s`
    : `${totalSec}s`;
  let md = `## End of run\n\n`;
  md += `Total duration: ${totalStr}\n`;
  md += `Overall verdict: ${verdict}\n\n`;
  await appendJournal(journalPath, md);
}

// 🛑 PREAMBLE — WRITE INTENT BEFORE SPAWNING AN AGENT 🛑
//
// Writes a partial journal section with an "⏳ in progress" marker and the
// orchestrator's INTENT for the upcoming Agent() call: what the subagent is
// about to do, what documentation it should consult, what it is expected to
// decide. The preamble is written BEFORE Agent() spawns; runPhaseWithJournal
// below detects the preamble on this phaseName and promotes it in place
// (replaces ⏳ with ✅/❌, appends Summary/Decisions/Problems below the intent).
//
// Why: in real runs the orchestrator LLM collapsed per-iteration journal
// entries into tables with 1-line summaries, prioritizing "momentum to the
// next skill" over writing substantial entries. The agent itself admitted
// the fix was to "write per-skill entry BEFORE starting the next skill's
// subagent call". This helper encodes that discipline as code — not advice.
//
// preambleText is PROSE, 2-4 sentences. NOT a bullet list. NOT a one-liner.
// It names (a) the intent of this invocation, (b) sources it will consult,
// (c) in loop iterations, context carried from the prior iter.
//
// INVARIANT: phaseName MUST be unique per in-flight spawn. The preamble→promote
// handshake stashes the start time on globalThis keyed by `${journalPath}#${phaseName}`,
// and promoteJournalPreamble splices the FIRST section whose heading matches that
// phaseName. If two concurrent spawns (e.g. parallel transform subphases) shared a
// phaseName, the second preamble would overwrite the first's stashed start time and
// the promote could splice the wrong section. The skill table already guarantees
// uniqueness (dotted forms like "transform.javax", "transform.spring6", "build.iter-3") — keep it.
async function appendJournalPreamble(journalPath, phaseName, skillName, preambleText) {
  const start = Date.now();
  const timeStr = new Date(start).toISOString().slice(11, 19);
  let md = `## ${phaseName} — ${skillName} ⏳ in progress\n\n`;
  md += `Started: ${timeStr}\n\n`;
  md += `**Intent (preamble)**: ${preambleText}\n\n`;
  md += `<!-- outcome will be appended here when runPhaseWithJournal completes -->\n\n`;
  await appendJournal(journalPath, md);
  // Return the start timestamp so runPhaseWithJournal can use it for duration.
  // Also stash by phaseName so the wrapper can find the preamble to promote.
  if (!globalThis.__journalPreambles) globalThis.__journalPreambles = {};
  globalThis.__journalPreambles[`${journalPath}#${phaseName}`] = { start };
  return start;
}

// 🛑 WRAPPER — THE ONLY WAY TO CALL Agent() DURING AN UPDATE SKILL 🛑
//
// Combines "spawn subagent" + "record outcome in journal" into one atomic
// operation. Agents reading this skill: whenever an Implementation section
// below invokes Agent({...}) via this wrapper, you MUST do the same — pass
// the Agent call as a thunk. Do NOT bypass by writing a bare await Agent({...})
// without appendPhaseEntry — a journal entry MUST be written for every
// Agent() call.
//
// If appendJournalPreamble was called earlier for the same phaseName, this
// wrapper PROMOTES the preamble: it reads the journal, replaces the "⏳ in
// progress" marker with the final verdict (✅ when output.journalEntry has
// a summary, ⚠️ when it has problems, ❌ when the Agent threw), and appends
// the full Summary/Decisions/Problems block below the preamble's Intent. The
// preamble's Intent text is PRESERVED — the chain-of-thought reads
// "intent → outcome" in-place, not two separate sections.
//
// If no preamble was written for this phaseName, the wrapper falls back to
// current behavior (appends a fresh entry).
//
// Why: we observed real runs where the orchestrator agent "forgot" to call
// appendPhaseEntry after Agent(). Making the two one operation removes the
// opportunity to forget — you literally cannot invoke Agent via this path
// without the journal entry landing.
async function runPhaseWithJournal(journalPath, phaseName, skillName, agentFn) {
  const preambleKey = `${journalPath}#${phaseName}`;
  const preamble = globalThis.__journalPreambles?.[preambleKey];
  const start = preamble?.start ?? Date.now();
  let output, error;
  try {
    output = await agentFn();
  } catch (e) {
    error = e;
  }
  if (preamble) {
    // Promote the existing preamble in place — do NOT append a new section.
    await promoteJournalPreamble(journalPath, phaseName, skillName, start, Date.now(), output, error);
    delete globalThis.__journalPreambles[preambleKey];
  } else {
    // Fallback: no preamble was written → append a fresh entry (current behavior).
    await appendPhaseEntry(journalPath, phaseName, skillName, start, Date.now(), output);
  }
  if (error) throw error;
  return output;
}

// Rewrite the "⏳ in progress" section for this phaseName in place:
// - Replace the ⏳ marker in the ## heading with ✅ / ⚠️ / ❌ based on outcome.
// - Append Ended / duration / Summary / Documentation consulted / Decisions /
//   Problems BELOW the preamble's Intent (the Intent text stays).
// Promotion is atomic: read the journal, splice, atomic write via .tmp + mv.
async function promoteJournalPreamble(journalPath, phaseName, skillName, startTime, endTime, output, error) {
  const current = await read({ file_path: journalPath });
  const marker = `## ${phaseName} — ${skillName} ⏳ in progress`;
  const idx = current.indexOf(marker);
  if (idx < 0) {
    // Preamble section not found — unexpected. Fall back to appending a fresh entry so
    // nothing is lost. Log via console; the journal still receives the outcome.
    console.log(`⚠️  promoteJournalPreamble: preamble marker not found for ${phaseName}; appending fresh entry.`);
    return appendPhaseEntry(journalPath, phaseName, skillName, startTime, endTime, output);
  }

  // Pick the verdict glyph from the outcome.
  let verdict = '✅';
  if (error) verdict = '❌';
  else if (output?.journalEntry?.problems?.length > 0) verdict = '⚠️';

  const durationSec = Math.round((endTime - startTime) / 1000);
  const durationStr = durationSec >= 60
    ? `${Math.floor(durationSec / 60)}m ${durationSec % 60}s`
    : `${durationSec}s`;

  // Build the outcome block to append below the preamble's Intent.
  const entry = output?.journalEntry;
  let outcomeMd = `Ended: ${new Date(endTime).toISOString().slice(11, 19)} (${durationStr})\n\n`;
  if (error) {
    outcomeMd += `**Error**: ${error.message}\n\n`;
  }
  if (entry?.summary) outcomeMd += `**Summary**: ${entry.summary}\n\n`;
  else outcomeMd += `**Summary**: (no journalEntry provided by skill)\n\n`;
  if (entry?.documentationConsulted?.length > 0) {
    outcomeMd += `**Documentation consulted**:\n`;
    for (const doc of entry.documentationConsulted) outcomeMd += `- ${doc}\n`;
    outcomeMd += `\n`;
  }
  if (entry?.decisions?.length > 0) {
    outcomeMd += `**Decisions**:\n`;
    for (const d of entry.decisions) outcomeMd += `- ${d}\n`;
    outcomeMd += `\n`;
  }
  if (entry?.problems?.length > 0) {
    outcomeMd += `**Problems**:\n`;
    for (const p of entry.problems) {
      outcomeMd += `- **Problem**: ${p.error ?? '(no error text provided)'}\n`;
      if (p.rootCause) outcomeMd += `  - **Root cause**: ${p.rootCause}\n`;
      if (p.fix) outcomeMd += `  - **Fix**: ${p.fix}\n`;
    }
    outcomeMd += `\n`;
  }
  outcomeMd += `---\n\n`;

  // Splice: replace the marker heading with the verdict heading, and replace
  // the "<!-- outcome ... -->" placeholder (plus its trailing blank lines) with
  // the outcome block. Preserve everything else (including the preamble's Intent).
  const headerReplaced = current.slice(0, idx)
    + `## ${phaseName} — ${skillName} ${verdict}`
    + current.slice(idx + marker.length);

  const placeholder = `<!-- outcome will be appended here when runPhaseWithJournal completes -->\n\n`;
  const placeholderIdx = headerReplaced.indexOf(placeholder, idx);
  const final = placeholderIdx >= 0
    ? headerReplaced.slice(0, placeholderIdx) + outcomeMd + headerReplaced.slice(placeholderIdx + placeholder.length)
    : headerReplaced; // placeholder stripped — shouldn't happen, but we don't crash on it

  const tmp = `${journalPath}.tmp`;
  await write({ file_path: tmp, content: final });
  await bash(`mv "${tmp}" "${journalPath}"`);
}
```

### When to call each helper

At the start of the run, immediately after detecting run ID and paths:
```javascript
const journalPath = await initJournal(sourceVersion, targetVersion, input.commerceRoot);
const runStart = Date.now();
```

Around every skill invocation — always via `runPhaseWithJournal`. `phaseName` matches the step table in this skill's Workflow section — ccv2-update-read-release-notes is the `read-release-notes` step ID, analysis is `analyze-codebase`, and so on:
```javascript
const output = await runPhaseWithJournal(journalPath, "read-release-notes", "ccv2-update-read-release-notes", async () => {
  return await Agent({ ... });
});
```

Around every `AskUser` call. Capture the `askedAt` timestamp BEFORE the call so the journal records when the question was asked, not when the answer came back:
```javascript
const askedAt = Date.now();
const answer = await AskUser("Run transformations in parallel or sequentially?", ["Parallel", "Sequential"]);
await appendUserInteraction(journalPath, "Run transformations in parallel or sequentially?", ["Parallel", "Sequential"], answer, askedAt);
```

At the very end, after the final checkpoint or after early termination:
```javascript
await finalizeJournal(journalPath, runStart, "✅ Success" /* or "⚠️ Manual review required" / "❌ Failed at <skill>" */);
```

### Prompt subagents to include journalEntry

Add this line to every `Agent()` prompt (at the end of the input block):

```
Also return an optional `journalEntry` in your output. Schema:
  journalEntry: {
    summary: "One-line what you did",
    documentationConsulted: ["<paths/sections you actually read>"],
    decisions: ["<non-obvious choices you made and why>"],
    problems: [{error, rootCause, fix}]
  }
This is used to populate the run's audit trail. Skip fields you have nothing to say about; omit the whole block if this was a purely mechanical invocation.
```

This is a soft ask — subagents that don't populate it still produce valid results. The orchestrator writes a minimal placeholder.

### What the journal is NOT

- **Not a metric ledger.** Numbers, counts, durations live in `CHECKPOINT.json`.
- **Not the final report.** The user-facing outcome summary is `UPDATE_REPORT.md`.
- **Not a git substitute.** File-level changes and diffs live in commits. The journal records the *reasoning* around them.
- **Not tied to runId.** Filename uses timestamp only; removing the runId system does not break journaling.

## Stage Result Tracking

The orchestrator collects results from every skill into a shared tracker so the live report and final checkpoint can aggregate them.

### Initialization (at start of orchestration)

```javascript
// Initialize skill tracker
const metricTracker = {
  runId,
  startTime: Date.now(),
  phaseResults: {},
  incrementalCheckpoints: []
};

// Ensure run history directory exists
await bash(`mkdir -p .claude/run-history/${runId}`);
```

### Tracking During Each Skill

Wrap every skill execution so results land in the tracker and the live report updates:

```javascript
async function runPhaseWithMetrics(phaseName, skillName, executeFn) {
  console.log(`\n🚀 ${phaseName}: ${skillName}`);

  const startTime = Date.now();
  const result = await executeFn();
  const duration = (Date.now() - startTime) / 1000;

  const enrichedResult = {
    ...result,
    _metadata: {
      phaseName,
      skillName,
      duration,
      timestamp: new Date().toISOString()
    }
  };

  metricTracker.phaseResults[phaseName] = enrichedResult;

  // Save incremental checkpoint
  await saveIncrementalCheckpoint(runId, phaseName, enrichedResult);

  // Update the live UPDATE_REPORT.md so the user can watch progress
  // in real time. ccv2-update-generate-documentation is idempotent — sections whose
  // data isn't present yet render as "⏳ Pending". PDF is intentionally
  // skipped here (only produced on phase="final").
  await updateIncrementalReport(phaseName, enrichedResult);

  return enrichedResult;
}
```

### Save Incremental Checkpoints

After each skill, save a checkpoint for recovery/analysis:

```javascript
async function saveIncrementalCheckpoint(runId, phaseName, result) {
  const checkpointPath = `.claude/run-history/${runId}/phase-${phaseName}.json`;
  await write({
    file_path: checkpointPath,
    content: JSON.stringify(result, null, 2)
  });
  
  metricTracker.incrementalCheckpoints.push({
    phase: phaseName,
    path: checkpointPath,
    timestamp: new Date().toISOString()
  });
}
```

### Incremental UPDATE_REPORT.md Update

After every skill, invoke `ccv2-update-generate-documentation` with the current aggregated
results so `UPDATE_REPORT.md` stays live. This is a light call — the skill only
rewrites markdown, it does NOT regenerate the PDF unless `phase === "final"`.

```javascript
async function updateIncrementalReport(phaseName, latestPhaseResult) {
  // Build the current-state allResults object from everything the metric
  // tracker has collected so far. Skills tolerate missing keys — sections
  // whose data isn't present yet render as "⏳ Pending".
  const allResultsSoFar = {
    transformationPlan:    metricTracker.phaseResults.analyzeCodebase?.transformationPlan,
    transformationResults: aggregateTransformResults(transformResults),
    buildResults:        metricTracker.phaseResults['build'],
    antTestsResults:     metricTracker.phaseResults['alltests'],
    updateSystemResults: metricTracker.phaseResults['updatesystem'],
    runtimeResults:      metricTracker.phaseResults['runtimeValidation'],
    manualReviewItems:   aggregateManualReviewItems(metricTracker.phaseResults),
  };

  try {
    await Agent({
      subagent_type: "general-purpose",
      description: `Update live UPDATE_REPORT.md after ${phaseName}`,
      prompt: `Use skill: ccv2-update-generate-documentation

      Input:
      - phase: "${phaseName}"
      - allResults: ${JSON.stringify(allResultsSoFar)}
      - runId: "${runId}"
      - commerceRoot: "${input.commerceRoot}"
      - sourceVersion: "${input.sourceVersion}"
      - targetVersion: "${input.targetVersion}"
      - manifestPath: "${MANIFEST_PATH}"
      - pluginVersion: "${input.pluginVersion || 'n/a'}"

      This is an INCREMENTAL update. Read the existing UPDATE_REPORT.md if it
      exists, fill in sections whose data is available in allResults, leave the
      rest as "⏳ Pending", and rewrite the file. Do NOT generate the PDF —
      that only runs on phase="final".`
    });
  } catch (err) {
    // Non-fatal: if the incremental update fails (parse error, disk full, etc.)
    // we log and continue. The final call at phase="final" will still produce
    // the full report.
    console.log(`⚠️  Incremental report update failed after ${phaseName}: ${err.message}. Continuing.`);
  }
}
```

The final invocation at the final checkpoint uses `phase: "final"` — same skill, same
algorithm, but this time the `Executive Summary` (verdict + gate table) and the
PDF are produced.

### Final Checkpoint at End of Update

At the very end, aggregate all skill results into a single CHECKPOINT.json:

```javascript
async function saveFinalCheckpoint() {
  const totalDuration = (Date.now() - metricTracker.startTime) / 1000;
  
  const checkpoint = {
    runId,
    branchName,
    startTime: new Date(metricTracker.startTime).toISOString(),
    endTime: new Date().toISOString(),
    duration: totalDuration,

    // All skill results
    readReleaseNotes: metricTracker.phaseResults.readReleaseNotes || null,
    analyzeCodebase: metricTracker.phaseResults.analyzeCodebase || null,
    analyzeReview: metricTracker.phaseResults.analyzeReview || null,
    transform: aggregateTransformResults(transformResults),
    remainingTransformations: metricTracker.phaseResults.remainingTransformations || null,
    build: metricTracker.phaseResults.build || null,
    alltests: metricTracker.phaseResults.alltests || null,
    updatesystem: metricTracker.phaseResults.updatesystem || null,
    runtimeValidation: metricTracker.phaseResults.runtimeValidation || null,
    checkpoint: metricTracker.phaseResults.checkpoint || null,
    
    // Aggregate metrics
    phaseDurations: {
      readReleaseNotes: metricTracker.phaseResults.readReleaseNotes?._metadata?.duration || 0,
      analyzeCodebase: metricTracker.phaseResults.analyzeCodebase?._metadata?.duration || 0,
      transform: sumDurations(metricTracker.phaseResults, 'transform'),
      build: metricTracker.phaseResults.build?._metadata?.duration || 0,
      alltests: metricTracker.phaseResults.alltests?._metadata?.duration || 0,
      updatesystem: metricTracker.phaseResults.updatesystem?._metadata?.duration || 0,
      runtimeValidation: metricTracker.phaseResults.runtimeValidation?._metadata?.duration || 0,
      total: totalDuration
    },
    
    // Aggregate manual review items
    manualReviewItems: aggregateManualReviewItems(metricTracker.phaseResults),
    
    // Metadata
    orchestratorVersion: 'v1.1',
    skillVersions: await captureSkillVersions()
  };
  
  const checkpointPath = `.claude/run-history/${runId}/CHECKPOINT.json`;
  await write({
    file_path: checkpointPath,
    content: JSON.stringify(checkpoint, null, 2)
  });
  
  console.log(`\n💾 Final checkpoint saved: ${checkpointPath}`);
  return checkpoint;
}

async function captureSkillVersions() {
  // Get git SHA for each skill directory
  const skills = await bash(`ls -1 skills/`);
  const versions = {};
  for (const skill of skills.split('\n').filter(Boolean)) {
    try {
      const sha = await bash(`git log -1 --format=%h -- skills/${skill}/ 2>/dev/null || echo "unknown"`);
      versions[skill] = sha.trim();
    } catch (e) {
      versions[skill] = 'unknown';
    }
  }
  return versions;
}

function sumDurations(phaseResults, prefix) {
  return Object.keys(phaseResults)
    .filter(k => k.startsWith(prefix))
    .reduce((sum, k) => sum + (phaseResults[k]?._metadata?.duration || 0), 0);
}

// Aggregates the per-release transformResults[] array (populated by the ccv2-update-transform-dynamic loop)
// into a single summary object. Called by updateIncrementalReport() and saveFinalCheckpoint().
// Must be defined at module scope so both callers can reference transformResults[].
function aggregateTransformResults(results) {
  const byKind = {};
  const tomcatSslProvenance = []; // F1: secret-safe B4 execution evidence (kind:'tomcat-ssl'),
                                  // forwarded verbatim so the report derives EXECUTION status
                                  // (vs. the analysis-time projected label). byKind is preserved.
  let totalFiles = 0, totalChanges = 0, totalRules = 0, totalManual = 0;
  const errors = [];
  const commits = [];
  for (const r of (results || [])) {
    totalFiles   += r.result?.filesModified        || 0;
    totalChanges += r.result?.changesApplied        || 0;
    totalRules   += r.result?.rulesApplied          || 0;
    totalManual  += r.result?.manualReview?.length  || 0;
    if (r.result?.errors?.length)   errors.push(...r.result.errors);
    if (r.result?.gitCommits?.length) commits.push(...r.result.gitCommits);
    for (const p of (r.result?.provenance || [])) {
      byKind[p.kind] = (byKind[p.kind] || 0) + 1;
      if (p.kind === 'tomcat-ssl') {
        // Forward ONLY identity + outcome fields. NEVER keystore paths, passwords,
        // aliases, or ${...} values (B4 already guarantees these never enter provenance).
        tomcatSslProvenance.push({
          file: p.file,
          connectorIdentity: p.connectorIdentity,
          status: p.status,                               // TRANSFORMED | ALREADY_APPLIED | FAILED
          validation: p.validation,                       // PASS | FAIL | N/A
          rollback: p.rollback,                           // N/A | VERIFIED | UNVERIFIED | UNVERIFIED-CONFLICT
          blockedConnectors: p.blockedConnectors || [],   // identity strings only
          processingMode: p.processingMode,               // STANDARD_CONFIG_TOMCAT | TOMCAT_OVERLAY
          overlayDeploymentRequired: p.overlayDeploymentRequired === true,
        });
      }
    }
  }
  return { totalFiles, totalChanges, totalRules, totalManual, byKind, tomcatSslProvenance, errors, commits };
}

function aggregateManualReviewItems(phaseResults) {
  const seen = new Map(); // key → item (first occurrence wins)
  const ordered = [];

  for (const [phase, result] of Object.entries(phaseResults)) {
    // Skills emit the items array under inconsistent names: apply-remaining /
    // fix-updatesystem / analyze-commerce use `manualReviewItems`; ccv2-update-fix-build-errors
    // uses `manualReviewRequired`. Read whichever is an array.
    const phaseItems = Array.isArray(result?.manualReviewItems)
      ? result.manualReviewItems
      : Array.isArray(result?.manualReviewRequired)
        ? result.manualReviewRequired
        : [];
    if (phaseItems.length === 0) continue;

    for (const item of phaseItems) {
      // Items with an explicit `id` deduplicate by that id.
      // Items without an id fall back to a synthetic key so they still deduplicate
      // when the same file+reason combination appears from multiple skills.
      const key = item.id
        ? item.id
        : `${item.file || ''}::${(item.reason || '').slice(0, 80)}`;

      if (!seen.has(key)) {
        seen.set(key, { ...item, _phase: phase });
        ordered.push(key);
      }
    }
  }

  const allItems = ordered.map(k => seen.get(k));

  const counts = { high: 0, medium: 0, low: 0 };
  const byPhase = {};
  for (const item of allItems) {
    const priority = item.priority || item.severity || 'medium';
    if (counts[priority] !== undefined) counts[priority]++;
    const p = item._phase;
    byPhase[p] = (byPhase[p] || 0) + 1;
  }

  return {
    ...counts,
    total: allItems.length,
    byPhase,
    items: allItems,
  };
}
```

### Wrapping Existing Skills

Convert every existing phase call to use `runPhaseWithMetrics`:

**Example - ccv2-update-transform-dynamic per-release transform:**

```javascript
// BEFORE (existing code):
const workResult = await Agent({
  subagent_type: "general-purpose",
  description: "Transform <relTag>",
  prompt: `Apply release <relTag>'s slice (ccv2-update-transform-dynamic as the helper) ...`
});

// AFTER (with metric tracking):
const workResult = await runPhaseWithMetrics(
  'transform.release',
  'transform-release',
  async () => {
    return await Agent({
      subagent_type: "general-purpose",
      description: "Transform <relTag>",
      prompt: `Apply release <relTag>'s slice (ccv2-update-transform-dynamic as the helper) ...`
    });
  }
);
```

Apply this pattern to ALL skill executions in ccv2-update-transform-dynamic, ccv2-update-apply-guardrail-transformations, ccv2-update-build-sap-commerce, the ant updatesystem step of the ccv2-update-orchestrator, the runtime-validation step of the ccv2-update-orchestrator, ccv2-update-generate-documentation, and the final checkpoint step of the ccv2-update-orchestrator.

## When to Use

Use when:
- Starting end-to-end SAP Commerce update
- Have customer custom code ready (/bin/custom)
- Need automated transformation and validation
- Require comprehensive update report

Do NOT use for:
- Individual transformation tasks (use specific skills)
- Platform code updates (only custom code)
- Non-SAP Commerce projects

## Input

- **codebasePath**: Path to `/bin/custom` directory
- **sourceVersion**: Pre-update version (REQUIRED — passed by /ccv2-update-start from `.claude/pre-update-version`)
- **targetVersion**: Target version (REQUIRED — passed by /ccv2-update-start after auto-detection from `hybris/bin/platform/build.number`). Must NOT be hardcoded or user-supplied; the /ccv2-update-start pre-flight is the single source of truth.
- **sourceIepVersion** (optional): Pre-update Integration Extension Pack version (from `.claude/pre-update-version` line 2). Empty when the project has no IEP.
- **targetIepVersion** (optional): Target IEP version (auto-detected by the /ccv2-update-start pre-flight from `integrationservices.build.number`). Empty when the project has no IEP. Threaded into the final `ccv2-update-generate-documentation` call so the manifest `extensionPacks` IEP entry can be written back after a successful build.
- **pluginVersion** (optional): Version of the CommerceUpdateAgent plugin (read from `.claude-plugin/plugin.json` by `/ccv2-update-start`). Threaded into every `ccv2-update-generate-documentation` call for inclusion in the Report Metadata. Falls back to `n/a` in the report when absent.
- **commerceRoot**: Path to SAP Commerce root (for builds)
- **maxBuildIterations**: Max build-fix loops (default: 10)
- **maxUpdatesystemIterations**: Max updatesystem-fix loops for ccv2-update-orchestrator → ant updatesystem step (default: 10)
- **maxRuntimeIterations**: Max runtime-fix loops for ccv2-update-orchestrator:runtime-validation (default: 10)
- **skipTests**: Skip test generation (default: true)
- **skipAntTests**: Skip the ccv2-update-orchestrator → ant alltests step `ant alltests` (default: false — runs by default after updatesystem)
- **skipUpdatesystem**: Skip ccv2-update-orchestrator → ant updatesystem step (default: false)
- **skipRuntimeValidation**: Skip the ccv2-update-orchestrator:runtime-validation runtime smoke test (default: false)
- **forceRuntimeValidation**: Run ccv2-update-orchestrator:runtime-validation even if the ant updatesystem step failed (default: false)

## Workflow Overview

```
ccv2-update-read-release-notes: PRE-ANALYSIS (2-5 min)
  └─ [Subagent] ccv2-update-read-release-notes → per-release update-artifacts/UPDATE_ANALYSIS.md
     (loads update_releases/index.md, resolves the incremental release
      range, reads each in-range release's upgrade docs)

ccv2-update-orchestrator → version-confirmation gate: VERSION CONFIRMATION (human gate — MANDATORY)
  └─ AskUserQuestion: confirm/edit SOURCE + TARGET, show release range +
     releases missing from bundled docs → Confirm / Edit source / Edit target / Abort
     (Edit → re-invoke ccv2-update-read-release-notes, re-present; Abort → stop, no changes)

ccv2-update-analyze-commerce-codebase: ANALYSIS (5-10 min)
  └─ [Subagent] ccv2-update-analyze-commerce-codebase → update-artifacts/transformation-plan.json

ccv2-update-orchestrator:analysis-review — REVIEWER APPROVAL (1-2 min)
  └─ ccv2-update-analyze-commerce-codebase spawns [Subagent] ccv2-update-reviewer (reviewType: plan_approval)
     ├─ Reviews update-artifacts/UPDATE_ANALYSIS.md
     ├─ Reviews update-artifacts/transformation-plan.json
     ├─ Suggests modifications/additions/removals
     └─ Returns approved plan → ccv2-update-orchestrator inspects reviewResult.approved and gates

ccv2-update-transform-dynamic: TRANSFORMATION (10-15 min — LOOP over releasesInRange, oldest→newest)
  For each release in range (e.g. 2211-jdk21.1, .2, .4, ...):
    ├─ Filter transformation-plan.json to THIS release's slice (release === relTag || 'all')
    ├─ Skip the release if its slice is empty
    ├─ [Subagent] Apply the slice — invokes ccv2-update-transform-dynamic as the primary HELPER on the
    │     subset (derives source-code namespace/API, Spring, Security, dependency / config / XML
    │     rules at runtime from THIS release's raw update_releases docs; no hardcoded tables), then
    │     sequential deprecatedExtensions + customCodeIssues. Helpers do NOT commit.
    ├─ Commit ONCE: [Commerce Update run-<id>] Release <relTag>: <summary>
    └─ [Subagent] ccv2-update-reviewer (releaseFilter: relTag) validates this release's slice

  NOTE: build is NOT run per release. Releases are transformed + committed one at a
        time; the single build/fix loop (ccv2-update-build-sap-commerce) runs once against the cumulative
        result (SAP guides are cumulative; intermediate releases may not build standalone).

ccv2-update-apply-guardrail-transformations: GUARDRAIL TRANSFORMATIONS (2-5 min)
  └─ [Subagent] ccv2-update-apply-guardrail-transformations (final guardrail sweep after the release loop)
     └─ Reports to reviewer before returning

ccv2-update-orchestrator → ant customize step: APPLY STANDARD SAP CUSTOMIZE (gated on STANDARD_CONFIG_CUSTOMIZE, max 10 loops)
  Only runs when ${CONFIG_DIR}/customize exists (a STANDARD_CONFIG_CUSTOMIZE source);
  otherwise skipped entirely. Its sources were already transformed by ccv2-update-transform-dynamic.
  loop:
    ├─ [Subagent] cd platform && ant customize (SAP-standard target)
    └─ if errors: [Subagent] ccv2-update-fix-build-errors → commit → repeat
  _CUSTOMIZE_ overlays (CUSTOMIZE_OVERLAY) and env/<env>/customize (ENV_CUSTOMIZE) are
  NEVER auto-applied here — they only surface as manual-review TODOs in the report.

ccv2-update-build-sap-commerce: BUILD ITERATION (10-30 min, max 10 loops)
  loop:
    ├─ [Subagent] ccv2-update-build-sap-commerce (iter 1: 'ant clean all'; later iters: 'ant all' incremental)
    └─ if errors: [Subagent] ccv2-update-fix-build-errors → commit → repeat

ccv2-update-orchestrator → ant updatesystem step: SYSTEM UPDATE (5-20 min, max 10 loops)  ← MOVED EARLIER
  Goal: Apply DB schema and essentialdata BEFORE booting the server, so the
        runtime smoke test in ccv2-update-orchestrator:runtime-validation gets a fully initialized system.
  Prerequisites: ccv2-update-build-sap-commerce build successful, server NOT running.
  loop:
    ├─ [Subagent] Stop any running hybris/tomcat process
    ├─ [Subagent] Run 'ant updatesystem -Dtenant=master'
    └─ if errors: [Subagent] ccv2-update-fix-updatesystem-errors → commit → repeat

ccv2-update-orchestrator → ant alltests step: ANT ALLTESTS (5-30 min, optional)
  Goal: Run the project's full JUnit test suite via 'ant alltests' to verify
        the upgraded code passes all existing tests.
  Prerequisites: the ant updatesystem step succeeded, server NOT running.
  Skipped if: input.skipAntTests === true
  On failure: CONTINUE — failed tests are reported as manual review items,
              update is NOT blocked

ccv2-update-orchestrator → runtime-validation — RUNTIME SMOKE TEST (15-45 min, max 10 loops)
  Goal: Boot server, then verify HAC, Backoffice, and storefront(s) are
        actually reachable and rendering — not just that the JVM started.
  Prerequisites: the ant updatesystem step succeeded, DB ready, server not running.
  CRITICAL: Orchestrator controls the review loop (same pattern as ccv2-update-transform-dynamic)
  loop:
    ├─ [Subagent] Start hybrisserver, wait for readiness
    ├─ [Subagent] Inline HTTP reachability checks (curl) vs the running server:
    │     ├─ HTTP 200/302 on /hac, /backoffice, and each custom storefront path
    │     ├─ Login page renders without server-side errors
    │     └─ No fresh ERROR-level entries in console.log during startup
    ├─ if all pass: exit loop
    └─ else: [Subagent] analyze runtime errors → propose fix → reviewer
              approves → implement → commit → repeat

ccv2-update-generate-documentation: DOCUMENTATION (2-5 min)
  └─ [Subagent] ccv2-update-generate-documentation

ccv2-update-orchestrator → final checkpoint: FINAL CHECKPOINT (<1 min)
  └─ Save final CHECKPOINT.json (aggregates all metrics)
```

