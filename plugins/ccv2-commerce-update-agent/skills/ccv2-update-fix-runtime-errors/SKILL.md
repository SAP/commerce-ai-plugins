---
name: ccv2-update-fix-runtime-errors
description: Use when ccv2-update-orchestrator:runtime-validation runtime smoke tests fail after SAP Commerce server startup, analyzes failure patterns (security-framework deny-by-default, BeanCreationException, Solr core not found, missing data patches, Servlet context init), applies only approved literal edits + patch-extension scaffolds (code rewrites are delegated to the doc-driven ccv2-update-transform-dynamic), commits, and spawns reviewer.
allowed-tools: Bash Read Write Edit Skill Agent
metadata:
  version: "1.0"
---

# Fix Runtime Errors

## Overview

Analyzes and fixes runtime smoke-test failures from the ccv2-update-orchestrator:runtime-validation stage. Operates exclusively on custom code (`bin/custom/`) — never on OOTB platform/modules. The server is **stopped** before this skill runs; the orchestrator restarts it after fixes + optional rebuild.

Handles 5 generic error categories that typically surface after any SAP Commerce platform update. No framework version, servlet-namespace, or deprecated-API rewrite table is hardcoded here — all old→new code rewrites are derived from the release's `update_releases/` docs by `ccv2-update-transform-dynamic`, and this skill delegates to it (or to `ccv2-update-fix-build-errors`) whenever a fix is a code transform:
1. `SPRING_SECURITY_DENY_BY_DEFAULT` — a security-framework deny-by-default change blocked an endpoint
2. `BEAN_CREATION_EXCEPTION` — missing interface implementation, changed/renamed API
3. `SOLR_CORE_NOT_FOUND` — Solr core config mismatch
4. `MISSING_DATA_PATCH_REQUIRED` — required data (types, catalogs) absent after update
5. `SERVLET_CONTEXT_INIT_FAILURE` — residual servlet-namespace import or MVC config issue

## When to Use

Use when:
- ccv2-update-orchestrator:runtime-validation smoke tests fail (HAC/Backoffice/Solr/Storefront return errors or exceptions)
- `ccv2-update-reviewer` has approved the fix proposal (pre-implementation gate passed)
- The orchestrator has already tried to start the server and got failures

Do NOT use for:
- Build errors (use `ccv2-update-fix-build-errors`)
- `ant updatesystem` errors (use `ccv2-update-fix-updatesystem-errors`)
- Failures not related to the SAP Commerce runtime (infrastructure, DB connectivity)

## Input

- **analysisResult**: Output from the runtime analysis subagent (`runtime-smoke-test-analysis`) — includes `errorsFound[]`, `smokeTestResults`, `proposedFixes[]`
- **codebasePath**: Path to customer custom code (`bin/custom/`)
- **commerceRoot**: Path to SAP Commerce root
- **platformHome** (optional): Path to `bin/platform`. If omitted, detect it — see Path Resolution.
- **configDir** (optional): Path to the SAP Commerce config directory. If omitted, detect it — see Path Resolution.
- **iteration**: Current fix iteration (1-based)
- **fixHistory**: Array of previous fix attempt summaries
- **runId**: Update run ID for commit messages

## Path Resolution (layout-agnostic)

Use inputs directly when provided. Fallback (only for direct/isolated invocations):

```javascript
let platformHome = input.platformHome;
if (!platformHome) {
  platformHome = (await bash({ command: `find "${input.commerceRoot}" -maxdepth 6 -type d -path '*/bin/platform' 2>/dev/null | grep -v update-artifacts | head -1` })).stdout.trim();
}
let configDir = input.configDir;
if (!configDir) {
  configDir = (await bash({ command: `dirname "$(find "${input.commerceRoot}" -maxdepth 6 -name 'localextensions.xml' 2>/dev/null | grep -v update-artifacts | grep -v '/env/' | head -1)"` })).stdout.trim();
}
```

## Output

<!-- Load full output schema when preparing to return results or when the output contract matters -->
<!-- Reference: references/output-schema.md -->

See `references/output-schema.md` for the full output JSON schema, `requiresRebuild`/`requiresUpdatesystem` semantics, and error-category table.

## Gotchas

- **Server is stopped**: The server must be stopped before this skill is invoked. Check `analysisResult.serverStarted` — if it's still true, the orchestrator made an error. Do NOT attempt HAC console scripting or FlexibleSearch.
- **`MISSING_DATA_PATCH_REQUIRED` never applies data directly**: Scaffold a patch extension with `@SystemSetup(process = Process.UPDATE)` in `bin/custom/`. The ImpEx goes in `<patch-ext>/resources/impex/`. Never deliver a loose ImpEx file. After scaffolding, set `requiresUpdatesystem: true`.
- **`requiresRebuild: true` when any `.java` is touched**: The orchestrator must rebuild before the next smoke test. Missing this flag causes failures in the next iteration that look like new bugs.
- **`requiresUpdatesystem: true` when patch extension scaffolded**: Orchestrator must re-run the ant updatesystem step (ccv2-update-orchestrator) before resuming ccv2-update-orchestrator:runtime-validation. Set this flag whenever a patch extension is created.
- **reviewType MUST be `work_validation`**: The mandatory reviewer spawn in the final step uses `reviewType: work_validation` — NOT `runtime_fix_approval`. That type is for the pre-implementation proposal gate. See `references/completion.md`.
- **Security-weakening fixes are never auto-applied and never machine-generated**: disabling CSRF or adding `permitAll()` is **flag-only** — the skill reports `requiresHITL: true` in `fixesNotApplied` with the root cause and a manual-security-review action, but emits no ready-to-paste snippet, never edits, never commits. Security-framework API renames (e.g. a deprecated matcher method) are NOT rewritten here either — they are delegated to `ccv2-update-transform-dynamic` for a doc-derived rewrite. This reconciles with the "Never add `permitAll()` to auth-gated endpoints" Hard Constraint (SEC-381 / SEC-248, SSPF §5.2.9, OWASP AST03).
- **Custom code only**: Never edit files outside `bin/custom/` — no OOTB platform or modules changes allowed.

## Implementation

<!-- Load full implementation phases when executing fixes -->
<!-- Reference: references/implementation.md -->

See `references/implementation.md` for all phases (phase-ccv2-update-fix-runtime-errors-0–7): guards, classification, Spring Security fix, BeanCreation fix, Solr fix, patch extension scaffold, Servlet fix, and commit.

## Usage, Constraints, and Completion

<!-- Load when you need the hard constraints table, usage example, success criteria, and mandatory reviewer steps -->
<!-- Reference: references/completion.md -->

See `references/completion.md` for the hard-constraints table, the ccv2-update-orchestrator:runtime-validation orchestrator usage example, success criteria, the RUNTIME_FIX_LOG.md format, and the mandatory self-review step.
