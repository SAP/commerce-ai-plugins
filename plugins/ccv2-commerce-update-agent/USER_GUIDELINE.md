# User Guideline — What To Do When the Update Agent Is Blocked

**Audience:** The engineer supervising a SAP Commerce JDK 21 update run (2211.x → 2211-jdk21.x).
**Purpose:** A field guide for recognizing *that* the agent is blocked, understanding *why*, and knowing *what action you (the user) must take* to unblock it.
 
---

## The one thing to understand first

The orchestrator is **designed to run unattended end-to-end.** With the single exception of the **version-confirmation gate**, it does **not** pause to ask you when a build/updatesystem/runtime step fails. Instead it:

- retries inside a fix loop (default **cap = 10 iterations** per skill), then
- converts anything it can't deterministically and safely fix into a **manual-review item**, then
- **continues to the next skill** and finishes with a `⚠️ Completed with manual review items` verdict.

**So "blocked" almost never looks like a crash. It looks like one of these three things:**

| Symptom | What it actually is |
|---|---|
| The agent **asks you a question** (presents options) | A genuine decision gate — it needs your call to proceed. **Answer it.** |
| The agent **keeps iterating** on the same skill (iter 8, 9, 10…) or hits a cap | A convergence problem — decide whether to let it continue, pause, or accept partial. |
| The agent **finishes "green" but with manual-review items** | Deferred blockers — the real work you must do *after* the run. Read them. |

The rest of this guide tells you which is which and what to do.

---

## Decision gates — when the agent stops and asks you

These are the moments the agent **will** (or **should**) hand control to you. 

### 1. Version confirmation — ALWAYS happens

**What you see:** SOURCE → TARGET, update type (MAJOR), the incremental release range, and any in-range releases.
**Options:** `Confirm & proceed` / `Edit source` / `Edit target` / `Abort`.

**Your action:**
- Verify SOURCE matches your real starting platform (the agent reads `manifest.json`, which can be **stale/wrong**).

- `Abort` makes **zero changes** — safe to use if the detected versions look wrong and you're not ready.

> **Every pilot confirmed & proceeded.** This is the one gate you can't skip; treat the missing-releases list as informational (those minors simply have no SAP docs to apply).

### 2. Mid-run decision gates — a fix needs a human call

When functional scope, touched a vendor/3rd-party boundary, or had more than one defensible resolution. Expect a question like these and answer per the guidance:
 
The agent escalates when the fix is *irreversible, scope-reducing, or genuinely ambiguous*. Your job is to pick the option that **preserves functional scope and reversibility** and never the one that destroys data.

---

## Convergence problems — "it keeps iterating"

Build, updatesystem, and runtime each run a **fix loop capped at 10 iterations**. When a cap is reached the orchestrator does **not** ask you — it records a manual-review item and moves on. So *you* must watch the trajectory and intervene if needed.

---

## Absolute rules the agent will never break — and neither should you

These are hard-coded refusals. If a blocker *looks* solvable by one of these, the answer is still **no** — stop and resolve it another way.

- **NEVER `ant initialize`.** It wipes the database irreversibly. The agent will refuse it even if you ask. The only permitted DB target is `ant updatesystem`.
- **No direct DB changes / no loose ImpEx.** All data/schema changes go through a **patch extension** (`@SystemSetup(process=Process.UPDATE)`), committed and reviewed. If the agent scaffolds a patch extension and stops (`MISSING_DATA_PATCH_REQUIRED`), your job is to fill in the ImpEx.
- **No binary/source edits to compiled artifacts.** The agent will not edit `.class` files or decompile non-public jars; it comments the usage and flags it.
- **Customer code only.** It never edits `bin/platform/` or `bin/modules/` — those come fresh from SAP.

---

## Hard external blockers — when you genuinely cannot proceed

Some blockers cannot be fixed inside this project at all. 

**How to recognize a hard external blocker:**
- `NoSuchMethodError` (not `ClassNotFound`) originating in a **binary-only vendor jar**.
- The fix would require **modifying a 3rd-party proprietary binary**, or disabling an extension that **cascades across your whole dependency graph**.

**Expected agent behavior when an external integration blocks the transformation:**
When an external integration (a vendor jar, a 3rd-party SDK, or any dependency the agent cannot transform) blocks the transformation process, the agent must **not** force a change, edit the binary, or disable the integration to make the step pass. Instead it should:
- **Comment out the failing part of the code** (the call site / usage that depends on the un-transformable integration), leaving the rest compiling, and
- **Add it as a manual-review item** in `UPDATE_REPORT.md`, with the integration name, the commented location, and what the operator/vendor must do to restore it.

This keeps the build green and the application honest — the blocked integration is visibly deferred, not silently broken — and the operator (or vendor) picks it up from the manual-review list.

---

## After the run — the manual-review items ARE the remaining work

A green/partial verdict does **not** mean "done." Every non-deterministic or unsafe item was deferred into `update-artifacts/UPDATE_REPORT.md`. These are **your** tasks.

---

## Quick reference — "I'm watching a run, what do I do?"

```
Agent presents an options list?
   └─ It's a real gate. Pick the reversible / scope-preserving / data-safe option.
     
Agent keeps iterating on one skill?
   ├─ Error count trending down, clearing categories  → let it run / "continue"
   └─ Same error repeating, or errorsFixed=0 / no commit → pause, inspect, stop 

Agent says "no viable fix" / NoSuchMethodError in a vendor jar?
   └─ Hard external blocker. Accept it, continue to docs, raise with vendor.   
                       
Run finished ⚠️ with manual-review items?
   └─ Open UPDATE_REPORT.md. Those items are your remaining work.                
```