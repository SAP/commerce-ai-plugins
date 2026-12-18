---
name: ccv2-update-build-sap-commerce
description: Use when code transformations complete and need to execute SAP Commerce Ant build, parse build output, categorize compilation errors by type (import, symbol, dependency, annotation, Spring config), determine auto-fixability percentage per category for iterative fixing workflow, run ant updatesystem to synchronize database schema, start the server, and verify HAC and Backoffice are accessible.
allowed-tools: Bash Read Write
compatibility: Requires JDK 21 with JAVA_HOME pointing to it, Apache Ant on PATH, and git. ~5 GB free disk space recommended. Runs the SAP Commerce Ant build against an already-swapped target platform.
metadata:
  version: "1.0"
---

# Build SAP Commerce

## Overview

Executes SAP Commerce build using Ant, captures output, parses and categorizes errors into 8 categories (import_error, symbol_not_found, compilation_error, dependency_error, annotation_error, spring_config_error, deprecated_api, unknown) with auto-fixability rates for automated fixing workflow. After successful build, runs `ant updatesystem` to synchronize the database schema with code changes, starts the SAP Commerce server, and verifies that HAC (Hybris Administration Console) and Backoffice are accessible and responding correctly.

> **⛔ ABSOLUTE DATABASE SAFETY RULE** — `ant initialize` MUST NEVER be referenced, selected, or executed by this skill under any circumstances (not for first-time setup, not to fix errors, not even if explicitly asked). It drops and recreates the entire database and causes irreversible total data loss on any real or shared environment. **The only permitted database Ant target is `ant updatesystem`.** If the system appears un-initialized (e.g. `hybris.properties` is missing), this skill STOPs and defers to the user — it never initializes.

## When to Use

Use when:
- Code transformations completed (per release docs)
- Ready to test if updated code compiles
- Need to synchronize database schema after the update
- Need to verify runtime functionality after the update
- In build-fix iteration loop

Do NOT use for:
- Initial codebase analysis (use ccv2-update-analyze-commerce-codebase)
- Non-SAP Commerce projects

## Input

- **codebasePath**: Path to SAP Commerce root (contains `/bin/platform`)
- **platformHome** (optional): Path to `bin/platform`. If omitted, detected via `find` — see Path Resolution.
- **configDir** (optional): Path to the config dir (holds `localextensions.xml`). If omitted, detected — see Path Resolution.
- **dataDir** (optional): Path to the data dir. If omitted, detected.
- **logDir** (optional): Path to the log dir (holds `tomcat/console.log`). If omitted, detected.
- **antTarget** (optional): Ant target to run — `clean all` (full compile) or `all` (incremental). Defaults to `clean all`. The orchestrator passes `all` on build-loop iterations after the first, so only the extensions that `ccv2-update-fix-build-errors` touched get recompiled. Use `all` only when a prior full build already succeeded in this run; on stale/confusing incremental errors, fall back to `clean all`.

## Path Resolution (layout-agnostic)

**Path resolution rule**: when `platformHome`, `configDir`, `dataDir`, or `logDir` are provided as inputs, use them directly — do NOT run `find` to re-derive them. The orchestrator resolves these once at startup with a robust canonical algorithm; re-deriving them in the skill introduces divergence. A `find` fallback is only a last resort for direct/isolated skill invocations.

**Never assume a `hybris/` directory exists.** SAP Commerce projects vary — CCv2/composable has `<root>/config`, `<root>/log`, `<root>/data`; classic has `<root>/hybris/config`, etc. Fallback detection (only when inputs are missing — logs a warning):

```bash
if [ -n "${platformHome}" ]; then
  PLATFORM_HOME="${platformHome}"
else
  echo "⚠️  platformHome not provided — falling back to find (should not happen in normal orchestration)"
  PLATFORM_HOME=$(find "$codebasePath" -maxdepth 6 -type d -path '*/bin/platform' 2>/dev/null | grep -v update-artifacts | head -1)
fi
# configDir fallback excludes env/ paths (same algorithm as orchestrator)
CONFIG_DIR="${configDir:-$(dirname "$(find "$codebasePath" -maxdepth 6 -name localextensions.xml 2>/dev/null | grep -v update-artifacts | grep -v '/env/' | head -1)")}"
LOG_DIR="${logDir:-$(dirname "$(find "$codebasePath" -maxdepth 6 -type d -path '*/log/tomcat' 2>/dev/null | grep -v update-artifacts | head -1)")}"
DATA_DIR="${dataDir:-$(dirname "$(dirname "$PLATFORM_HOME")")/data}"
```

Use `${PLATFORM_HOME}`, `${CONFIG_DIR}`, `${DATA_DIR}`, `${LOG_DIR}` in all commands below — never build `hybris/...` paths directly.

## Output

Top-level shape:

```json
{
  "success": false,
  "duration": 125.5,
  "buildCommand": "ant clean all",
  "exitCode": 1,
  "errors": [ { "file": "...", "line": 45, "category": "symbol_not_found", "autoFixable": true } ],
  "warnings": [],
  "categorizedErrors": { "import_error": 456, "symbol_not_found": 123, ... },
  "buildLog": "/path/to/build.log",
  "updateSystemExecuted": true,
  "updateSystemSuccess": true,
  "serverStarted": true,
  "hacStatus": { "accessible": true, "statusCode": 200 },
  "backofficeStatus": { "accessible": true, "statusCode": 200 },
  "runtimeErrors": [],
  "journalEntry": { ... }
}
```

For the full build result JSON schema, read `references/output-schema.md`.

## Quick Reference

| Error Category | Pattern | Auto-Fix Rate |
|----------------|---------|---------------|
| `import_error` | `package X does not exist` (any package — namespace mapping doc-derived) | 95% |
| `symbol_not_found` | `cannot find symbol: class` | 80% |
| `dependency_error` | `Could not resolve dependencies` | 70% |
| `annotation_error` | Annotation processing errors | 60% |
| `spring_config_error` | Spring bean/config errors | 40% |
| `deprecated_api` | Deprecated method usage | 50% |
| `compilation_error` | Generic Java errors | 30% |
| `unknown` | Other errors | 10% |

## Gotchas

- `ant initialize` is ABSOLUTELY FORBIDDEN — it destroys all database data. The only permitted DB target is `ant updatesystem`.
- The Ant binary is at `<PLATFORM_HOME>/apache-ant-<version>/bin/ant` — resolve dynamically, never hardcode the version.
- Run `ant` from `<PLATFORM_HOME>`, not from the project root.
- If `hybris.properties` is missing (un-initialized system), STOP and defer to the user — never initialize.
- First build in a run uses `ant clean all`; subsequent build-loop iterations use `ant all` (incremental) — the orchestrator passes `antTarget` explicitly; respect it.
- `jarResolvable: false` on an error means the jar cannot be resolved from a public repository — the fix skill will flag it for manual review rather than attempt auto-fix.
- The build log is at `${platformHome}/build.log` (not `${logDir}`) — do not confuse with the Tomcat console log.
- A build that exits 0 but has `[ERROR]` lines in the log is still a failure — check the log content.

Before running the build, read `references/implementation.md`.

If the build succeeded and you need to start the server or run updatesystem, read `references/server-management.md`.
