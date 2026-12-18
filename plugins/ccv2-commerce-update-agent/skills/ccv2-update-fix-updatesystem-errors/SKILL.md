---
name: ccv2-update-fix-updatesystem-errors
description: Use when ant updatesystem fails in the ant updatesystem step (ccv2-update-orchestrator), analyzes updatesystem errors (type system conflicts, missing essential data, schema inconsistencies, initialization errors), applies targeted fixes based on error patterns, commits fixes to git, designed for iterative fixing (max 10 attempts) within the ant updatesystem step (ccv2-update-orchestrator) system update loop.
allowed-tools: Bash Read Write Edit Skill Agent
metadata:
  version: "1.0"
---

# Fix Updatesystem Errors

## Overview

Analyzes and fixes `ant updatesystem` errors iteratively. Handles 6 major error categories specific to SAP Commerce system initialization and type system updates. Designed for the ant updatesystem loop (ccv2-update-orchestrator) - analyzes updatesystem output, identifies root cause, applies fix, commits, re-runs updatesystem.

## When to Use

Use when:
- `ant updatesystem` command fails (non-zero exit code)
- The ant updatesystem step (ccv2-update-orchestrator) system update encounters errors
- After runtime validation passes (ccv2-update-apply-guardrail-transformations complete)
- Need to apply database schema updates

Do NOT use for:
- Build errors (use ccv2-update-fix-build-errors)
- Runtime errors before updatesystem (handled inline in the ccv2-update-orchestrator:runtime-validation runtime smoke test)
- Server startup errors (handled inline in the ccv2-update-orchestrator:runtime-validation runtime smoke test)

## Input

- **updatesystemResult**: Output from ant updatesystem attempt
- **codebasePath**: Path to customer custom code (/bin/custom)
- **commerceRoot**: Path to SAP Commerce root
- **platformHome** (optional): Path to `bin/platform`. If omitted, detect it — see Path Resolution.
- **configDir** (optional): Path to the SAP Commerce config directory. If omitted, detect it — see Path Resolution.
- **logDir** (optional): Path to the log dir. If omitted, detect it.
- **iteration**: Current updatesystem fix iteration number
- **fixHistory**: Array of previous fix attempts
- **runId**: Update run ID for commit messages

## Path Resolution (layout-agnostic)

**Path resolution rule**: when `platformHome`, `configDir`, or `logDir` are provided as inputs, use them directly — do NOT run `find` to re-derive them. The orchestrator resolves these once at startup with a robust canonical algorithm; re-deriving introduces divergence. A `find` fallback is only a last resort for direct/isolated skill invocations.

**Never assume a `hybris/` directory exists** (CCv2 has none; classic does). If inputs are not passed in, detect by marker (finds exclude `update-artifacts/`):

```javascript
let platformHome = input.platformHome;
if (!platformHome) {
  platformHome = (await bash({ command: `find "${input.commerceRoot}" -maxdepth 6 -type d -path '*/bin/platform' 2>/dev/null | grep -v update-artifacts | head -1` })).stdout.trim();
}
// configDir fallback excludes env/ paths (same as orchestrator canonical algorithm)
let configDir = input.configDir;
if (!configDir) {
  console.warn('⚠️  configDir not provided — falling back to find (should not happen in normal orchestration)');
  configDir = (await bash({ command: `dirname "$(find "${input.commerceRoot}" -maxdepth 6 -name 'localextensions.xml' 2>/dev/null | grep -v update-artifacts | grep -v '/env/' | head -1)"` })).stdout.trim();
}
let logDir = input.logDir;
if (!logDir) {
  logDir = (await bash({ command: `dirname "$(find "${input.commerceRoot}" -maxdepth 6 -type d -path '*/log/tomcat' 2>/dev/null | grep -v update-artifacts | head -1)"` })).stdout.trim();
}
```

Use `${platformHome}` / `${configDir}` / `${logDir}` in all commands below — never build `hybris/...` paths.

## Output

```json
{
  "iteration": 3,
  "errorsAnalyzed": 2,
  "fixesApplied": [
    {
      "errorType": "TYPE_SYSTEM_CONFLICT",
      "error": "Type 'Product' has conflicting attribute definitions",
      "rootCause": "Custom extension redefines existing 'code' attribute with different type",
      "fix": {
        "description": "Remove conflicting attribute redefinition from items.xml",
        "files": ["customextension/resources/customextension-items.xml"],
        "changes": "Removed duplicate 'code' attribute from CustomProduct",
        "strategy": "type_system_conflict_resolution"
      },
      "applied": true,
      "commit": "def456abc"
    }
  ],
  "updatesystemSucceeded": false,
  "nextIteration": {
    "shouldRetry": true,
    "estimatedSuccess": 70,
    "reasoning": "Fixed major type system conflict, retry likely to succeed"
  },
  "manualReviewItems": [
    {
      "id": "updatesystem-error-essential-data-user-impex",
      "error": "Essential data import failed: user.impex line 45",
      "requiresManualReview": true,
      "reason": "Impex syntax error - needs manual correction",
      "suggestion": "Correct the ImpEx syntax at user.impex line 45, then re-run the ant updatesystem step (ccv2-update-orchestrator)",
      "priority": "high"
    }
  ],
  "journalEntry": {
    "summary": "Iteration <N>: analyzed <errorsAnalyzed> updatesystem errors, applied <fixesApplied.length> fixes, <manualReviewItems.length> require manual review. updatesystem <succeeded|failed>.",
    "documentationConsulted": [
      "UPDATE_ANALYSIS.md §14 (type system / essential data)",
      "<logDir>/updatesystem.log",
      "updatesystemResult from prior ant updatesystem invocation"
    ],
    "decisions": [
      "Applied fixes in category order by fixability: MISSING_TYPE_DEPENDENCY (80%) → TYPE_SYSTEM_CONFLICT (70%) → ESSENTIAL_DATA_IMPORT_ERROR (60%) → ... → CIRCULAR_TYPE_DEPENDENCY (30%).",
      "For type system conflicts, resolved via items.xml edit; NEVER via 'ant initialize' — per the database safety rule.",
      "For essential data changes, routed via patch extension @SystemSetup — no loose ImpEx files."
    ],
    "problems": [
      {
        "error": "<errorType>: <error>",
        "rootCause": "<rootCause>",
        "fix": "<what was done in the patch extension or items.xml>"
      }
    ]
  }
}
```

See `references/output-schema.md` for the full output JSON schema and error-category table.

## Gotchas

- **NEVER run `ant initialize`**: This destroys all database data. The database safety rule in `CLAUDE.md` is absolute — no fix strategy may propose `ant initialize` under any circumstances.
- **Essential data changes need patch extensions**: All database data changes go through a `@SystemSetup(process = Process.UPDATE)` patch extension registered in `localextensions.xml`. No loose ImpEx files.
- **Binary artifacts are manual-only**: If the updatesystem log references a `.class` file or non-public jar as the failure cause, flag for manual review — do NOT auto-fix. The binary guard in phase-ccv2-update-fix-updatesystem-errors-1 runs before categorization.
- **`manualReviewItems` must have unique `id`s**: Every item needs `id: "updatesystem-error-{category}-{slug}"` for cross-iteration dedup.
- **UPDATESYSTEM_FIX_LOG.md is mandatory**: Append a row before committing every fix. See `references/completion.md`.
- **Mandatory reviewer spawn**: After committing, spawn `ccv2-update-reviewer` as a separate Task (not self-written ledger). See `references/completion.md`.

## Implementation

<!-- Load full implementation when you need to execute fix phases -->
<!-- Reference: references/implementation.md -->

See `references/implementation.md` for all phases (phase-ccv2-update-fix-updatesystem-errors-1–7): parse, type-system conflict, missing dependency, essential data, schema, circular dependency, commit.

## Usage, Success Criteria, and Completion

See `references/completion.md` for the ant updatesystem step orchestrator usage example, success criteria, the UPDATESYSTEM_FIX_LOG.md format, and the mandatory final self-review step.
