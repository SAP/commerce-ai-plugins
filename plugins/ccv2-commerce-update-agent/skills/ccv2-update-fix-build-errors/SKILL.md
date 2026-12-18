---
name: ccv2-update-fix-build-errors
description: Use when ccv2-update-build-sap-commerce completes with errors, need to automatically fix categorized compilation errors by applying targeted strategies per category (import fixes, symbol resolution, dependency updates) based on auto-fixability rates, flag complex errors for manual review, iterate until build succeeds or max attempts reached.
allowed-tools: Bash Read Write Edit Skill Agent
metadata:
  version: "1.0"
---

# Fix Build Errors

## Overview

Automatically fixes categorized build errors from ccv2-update-build-sap-commerce output. Applies targeted fix strategies per error category with 20-95% success rates. Handles import errors, missing symbols, dependency issues, annotation errors. Flags complex errors for manual review.

## When to Use

Use when:
- ccv2-update-build-sap-commerce completed with errors
- In build-fix iteration loop (max 10 iterations)
- Errors are categorized and ready for auto-fix

Do NOT use for:
- Runtime errors (only compilation errors)
- Errors without categories
- Manual-only fixes without attempting automated solutions

## Input

- **buildResult**: JSON from ccv2-update-build-sap-commerce with categorized errors
- **codebasePath**: Path to SAP Commerce codebase
- **commerceRoot**: Path to SAP Commerce project root; used to locate `update-artifacts/transformation-plan.json`

## Output

<!-- Load full output schema when preparing to return results or when the output contract matters -->
<!-- Reference: references/output-schema.md -->

See `references/output-schema.md` for the full output JSON schema and quick-reference table.

## Gotchas

- **Never edit `.class` files or decompile jars**: phase-ccv2-update-fix-build-errors-0 reclassifies these as `manual_review_binary` — comment the failing usage + add a TODO; never attempt bytecode edits (see `references/implementation.md` phase-ccv2-update-fix-build-errors-0).
- **Binary root cause detection runs first**: `isBinaryRootCause()` must run before any fix category is processed — phase-ccv2-update-fix-build-errors-0 is not optional.
- **Leaf-first build order**: Always follow phase-ccv2-update-fix-build-errors-7's `buildOrder` topo sort — fix a leaf extension before its dependants so upstream fixes eliminate downstream errors in the next build iteration.
- **Mandatory reviewer spawn**: After committing fixes, you MUST spawn `ccv2-update-reviewer` as a separate Task (not a self-written ledger line). Skipping it produces a false `APPROVED` in the ledger. See `references/iteration-strategy.md`.

## Implementation

<!-- Load full implementation when you need to execute fix phases -->
<!-- Reference: references/implementation.md -->

See `references/implementation.md` for all phases (phase-ccv2-update-fix-build-errors-0–7) and the example usage snippet.

## Iteration Strategy and Completion

<!-- Load when you need iteration stop conditions, error handling, success criteria, and the mandatory reviewer step -->
<!-- Reference: references/iteration-strategy.md -->

See `references/iteration-strategy.md` for iteration stop conditions, common mistakes, error handling, success criteria, and the mandatory final reviewer step.
