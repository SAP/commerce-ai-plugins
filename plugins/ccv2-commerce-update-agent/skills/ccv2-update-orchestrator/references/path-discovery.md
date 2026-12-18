# Path Discovery

## CRITICAL: Path Resolution (layout-agnostic)

**Do NOT assume a `hybris/` directory exists.** SAP Commerce projects use different layouts:
- CCv2 / composable: `core-customize/bin/platform`, `core-customize/config`, `core-customize/log`
- Classic: `core-customize/hybris/bin/platform`, `core-customize/hybris/config`, `core-customize/hybris/log`

**Detect each directory fresh at the start of every run** by its own marker — never hardcode `hybris/`, never persist paths to disk (absolute paths go stale when the project moves and leak machine-specific paths into git).

### Detect paths at start

Run this against `input.commerceRoot` and capture the results. All finds exclude `update-artifacts/` (stale copies of the tree).

```bash
COMMERCE_ROOT="<input.commerceRoot>"

PLATFORM_HOME=$(find "$COMMERCE_ROOT" -maxdepth 6 -type d -path '*/bin/platform' 2>/dev/null | grep -v update-artifacts | head -1)
CUSTOM_DIR=$(find "$COMMERCE_ROOT" -maxdepth 6 -type d -path '*/bin/custom' 2>/dev/null | grep -v update-artifacts | head -1)

# CONFIG_DIR — must resolve to the PROJECT config dir (parent of the SAP-standard
# localextensions.xml), NOT an environment-specific config dir. Some projects carry
# env/<env>/localextensions.xml alongside the canonical one; a plain
# `find … -name localextensions.xml … | head -1` picks whichever the filesystem returns
# first and can silently select an env config, which then propagates into the wrong
# STANDARD_CONFIG_CUSTOMIZE path.
#
# Resolution is deterministic:
#   1. Try canonical locations in order and take the first that exists.
#   2. Only fall back to a bounded discovery when no canonical location is present.
#      The fallback excludes update-artifacts and env/, and warns on ambiguity.
CONFIG_DIR=""
for CANDIDATE in \
    "$COMMERCE_ROOT/core-customize/hybris/config/localextensions.xml" \
    "$COMMERCE_ROOT/hybris/config/localextensions.xml" \
    "$COMMERCE_ROOT/config/localextensions.xml"; do
  if [ -f "$CANDIDATE" ]; then
    CONFIG_DIR=$(dirname "$CANDIDATE")
    break
  fi
done
if [ -z "$CONFIG_DIR" ]; then
  # Fallback: bounded discovery, excluding update-artifacts and any env/ path.
  # Report ambiguity when >1 candidate remains (do not silently pick the first).
  mapfile -t LE_CANDIDATES < <(find "$COMMERCE_ROOT" -maxdepth 6 -name localextensions.xml 2>/dev/null \
    | grep -v update-artifacts | grep -v '/env/')
  if [ "${#LE_CANDIDATES[@]}" -gt 1 ]; then
    echo "⚠️  CONFIG_DIR: multiple non-canonical localextensions.xml candidates found — please review:"
    printf '    %s\n' "${LE_CANDIDATES[@]}"
  fi
  if [ "${#LE_CANDIDATES[@]}" -ge 1 ]; then
    CONFIG_DIR=$(dirname "${LE_CANDIDATES[0]}")
  fi
fi

LOG_DIR=$(dirname "$(find "$COMMERCE_ROOT" -maxdepth 6 -type d -path '*/log/tomcat' 2>/dev/null | grep -v update-artifacts | head -1)")
HYBRIS_DIR=$(dirname "$(dirname "$PLATFORM_HOME")")   # parent of bin — resolves to core-customize OR core-customize/hybris
DATA_DIR="$HYBRIS_DIR/data"

# Customize sources — bounded, deterministic discovery. Three types, distinct lifecycles:
#   STANDARD_CONFIG_CUSTOMIZE  ${CONFIG_DIR}/customize                                       → TRANSFORM_AND_APPLY  (standard `ant customize`)
#   CUSTOMIZE_OVERLAY          ${COMMERCE_ROOT}/_CUSTOMIZE_
#                              ${COMMERCE_ROOT}/core-customize/_CUSTOMIZE_
#                              ${COMMERCE_ROOT}/core-customize/hybris/_CUSTOMIZE_          → TRANSFORM_AND_REPORT  (NO automatic application)
#   ENV_CUSTOMIZE              ${COMMERCE_ROOT}/env/<env>/customize                          → REPORT_ONLY          (detect + inventory only)
#
# Discovery is bounded — no unrestricted `find ... -name customize`, no unrestricted
# `find ... -name _CUSTOMIZE_`. Only the paths listed above are inspected.
CUSTOMIZE_SOURCES_JSON="[]"
{
  entries=()

  # STANDARD_CONFIG_CUSTOMIZE — the SAP-standard config/customize directory.
  if [ -n "$CONFIG_DIR" ] && [ -d "$CONFIG_DIR/customize" ]; then
    fc=$(find "$CONFIG_DIR/customize" -type f 2>/dev/null | grep -v update-artifacts | wc -l | tr -d ' ')
    entries+=("{\"path\":\"$CONFIG_DIR/customize\",\"type\":\"STANDARD_CONFIG_CUSTOMIZE\",\"lifecycle\":\"KNOWN_STANDARD\",\"processingMode\":\"TRANSFORM_AND_APPLY\",\"fileCount\":${fc:-0}}")
  fi

  # CUSTOMIZE_OVERLAY — check only the three known canonical locations.
  for OVERLAY in "$COMMERCE_ROOT/_CUSTOMIZE_" "$COMMERCE_ROOT/core-customize/_CUSTOMIZE_" "$COMMERCE_ROOT/core-customize/hybris/_CUSTOMIZE_"; do
    if [ -d "$OVERLAY" ]; then
      fc=$(find "$OVERLAY" -type f 2>/dev/null | grep -v update-artifacts | wc -l | tr -d ' ')
      entries+=("{\"path\":\"$OVERLAY\",\"type\":\"CUSTOMIZE_OVERLAY\",\"lifecycle\":\"PROJECT_SPECIFIC\",\"processingMode\":\"TRANSFORM_AND_REPORT\",\"fileCount\":${fc:-0}}")
    fi
  done

  # ENV_CUSTOMIZE — one entry per env/<env>/customize under COMMERCE_ROOT (bounded depth).
  while IFS= read -r ENVCUST; do
    [ -z "$ENVCUST" ] && continue
    fc=$(find "$ENVCUST" -type f 2>/dev/null | grep -v update-artifacts | wc -l | tr -d ' ')
    entries+=("{\"path\":\"$ENVCUST\",\"type\":\"ENV_CUSTOMIZE\",\"lifecycle\":\"UNKNOWN_PROJECT_SPECIFIC\",\"processingMode\":\"REPORT_ONLY\",\"fileCount\":${fc:-0}}")
  done < <(find "$COMMERCE_ROOT" -maxdepth 5 -type d -path '*/env/*/customize' 2>/dev/null | grep -v update-artifacts)

  if [ ${#entries[@]} -gt 0 ]; then
    CUSTOMIZE_SOURCES_JSON="[$(IFS=,; echo "${entries[*]}")]"
  fi
}

# Legacy convenience shim — the first CUSTOMIZE_OVERLAY (if any) is retained as CUSTOMIZE_DIR
# so unchanged references elsewhere in this doc keep working. All new logic MUST use
# CUSTOMIZE_SOURCES_JSON, not CUSTOMIZE_DIR.
CUSTOMIZE_DIR=$(echo "$CUSTOMIZE_SOURCES_JSON" | grep -o '"path":"[^"]*","type":"CUSTOMIZE_OVERLAY"' | head -1 | sed 's/"path":"\([^"]*\)".*/\1/')

# Solr sources — bounded, deterministic discovery. Three logical types, each with
# a distinct lifecycle, mirroring the customize-source classification:
#   LOCAL_RUNTIME_SOLR         ${CONFIG_DIR}/solr                                    → TRANSFORM_IN_PLACE
#   CCV2_SOLR                  manifest.useConfig.solr.location (relative to the    → TRANSFORM_IN_PLACE
#                              manifest's directory; a leading "/" denotes repo-
#                              root relative, NOT filesystem root)
#   ENVIRONMENT_SPECIFIC_SOLR  ${COMMERCE_ROOT}/resources/<env>/config/solr and     → REPORT_ONLY
#                              ${COMMERCE_ROOT}/env/<env>/config/solr (bounded)
#
# After collection, duplicates are canonicalized via `realpath`: entries that
# resolve to the same physical directory are merged (one surviving entry, with
# a `logicalRoles[]` carrying every original type). This enforces the
# "transform-once" invariant from the Solr task §11 before any transformation
# subagent sees the list.
SOLR_SOURCES_JSON="[]"
MANIFEST_SOLR_LOCATION=$(cat "$COMMERCE_ROOT/.claude/pre-update-solr-config-location" 2>/dev/null | head -1 | tr -d '\r\n')
{
  entries=()

  # LOCAL_RUNTIME_SOLR — ${CONFIG_DIR}/solr. KNOWN_STANDARD lifecycle.
  if [ -n "$CONFIG_DIR" ] && [ -d "$CONFIG_DIR/solr" ]; then
    cp=$(cd "$CONFIG_DIR/solr" 2>/dev/null && pwd -P || echo "$CONFIG_DIR/solr")
    fc=$(find "$CONFIG_DIR/solr" -type f 2>/dev/null | grep -vE 'migration-backups|update-backups' | wc -l | tr -d ' ')
    entries+=("{\"path\":\"$CONFIG_DIR/solr\",\"canonicalPath\":\"$cp\",\"type\":\"LOCAL_RUNTIME_SOLR\",\"lifecycle\":\"KNOWN_STANDARD\",\"processingMode\":\"TRANSFORM_IN_PLACE\",\"logicalRoles\":[\"LOCAL_RUNTIME_SOLR\"],\"fileCount\":${fc:-0}}")
  fi

  # CCV2_SOLR — manifest.useConfig.solr.location (resolve relative to the
  # manifest's directory; strip exactly one leading "/" treating CCV2 paths
  # as repo-root relative, NEVER as absolute FS roots; never auto-prepend
  # "config/"; never hardcode the literal "solr").
  if [ -n "$MANIFEST_SOLR_LOCATION" ]; then
    MANIFEST_FILE="$COMMERCE_ROOT/manifest.json"
    [ -f "$MANIFEST_FILE" ] || MANIFEST_FILE="$COMMERCE_ROOT/core-customize/manifest.json"
    [ -f "$MANIFEST_FILE" ] || MANIFEST_FILE=""
    MANIFEST_DIR=""
    [ -n "$MANIFEST_FILE" ] && MANIFEST_DIR=$(dirname "$MANIFEST_FILE")
    REL="${MANIFEST_SOLR_LOCATION#/}"
    CCV2_PATH="$MANIFEST_DIR/$REL"
    if [ -d "$CCV2_PATH" ]; then
      cp=$(cd "$CCV2_PATH" 2>/dev/null && pwd -P || echo "$CCV2_PATH")
      fc=$(find "$CCV2_PATH" -type f 2>/dev/null | grep -vE 'migration-backups|update-backups' | wc -l | tr -d ' ')
      entries+=("{\"path\":\"$CCV2_PATH\",\"canonicalPath\":\"$cp\",\"type\":\"CCV2_SOLR\",\"lifecycle\":\"KNOWN_STANDARD\",\"processingMode\":\"TRANSFORM_IN_PLACE\",\"logicalRoles\":[\"CCV2_SOLR\"],\"fileCount\":${fc:-0},\"manifestLocation\":\"$MANIFEST_SOLR_LOCATION\"}")
    fi
  fi

  # ENVIRONMENT_SPECIFIC_SOLR — one entry per env-scoped Solr directory under
  # COMMERCE_ROOT (bounded depth). Both the resources/<env> and env/<env>
  # layouts are checked. REPORT_ONLY lifecycle — these are never transformed.
  while IFS= read -r ENVSOLR; do
    [ -z "$ENVSOLR" ] && continue
    cp=$(cd "$ENVSOLR" 2>/dev/null && pwd -P || echo "$ENVSOLR")
    fc=$(find "$ENVSOLR" -type f 2>/dev/null | grep -vE 'migration-backups|update-backups' | wc -l | tr -d ' ')
    entries+=("{\"path\":\"$ENVSOLR\",\"canonicalPath\":\"$cp\",\"type\":\"ENVIRONMENT_SPECIFIC_SOLR\",\"lifecycle\":\"PROJECT_SPECIFIC\",\"processingMode\":\"REPORT_ONLY\",\"logicalRoles\":[\"ENVIRONMENT_SPECIFIC_SOLR\"],\"fileCount\":${fc:-0}}")
  done < <(find "$COMMERCE_ROOT" -maxdepth 6 -type d \( -path '*/resources/*/config/solr' -o -path '*/env/*/config/solr' \) 2>/dev/null | grep -vE 'migration-backups|update-backups')

  if [ ${#entries[@]} -gt 0 ]; then
    # Canonical deduplication — merge entries whose canonicalPath coincides.
    # Preserves the FIRST occurrence (so LOCAL_RUNTIME_SOLR wins over an aliased
    # CCV2_SOLR when they resolve to the same directory) and appends additional
    # roles to its `logicalRoles[]`. Also merges processingMode — if ANY of the
    # merged entries is REPORT_ONLY (env), the surviving entry must stay
    # REPORT_ONLY (env wins) because env lifecycle is strictly more conservative.
    SOLR_SOURCES_JSON=$(printf '%s\n' "${entries[@]}" | python3 -c "
import json, sys
seen = {}
order = []
for line in sys.stdin:
    line = line.strip().rstrip(',')
    if not line: continue
    e = json.loads(line)
    cp = e.get('canonicalPath') or e.get('path')
    if cp in seen:
        s = seen[cp]
        for r in e.get('logicalRoles', []):
            if r not in s['logicalRoles']: s['logicalRoles'].append(r)
        if e.get('processingMode') == 'REPORT_ONLY':
            s['processingMode'] = 'REPORT_ONLY'
            s['lifecycle']      = e.get('lifecycle', s.get('lifecycle'))
    else:
        seen[cp] = e
        order.append(cp)
print(json.dumps([seen[cp] for cp in order]))
" 2>/dev/null)
    [ -z "$SOLR_SOURCES_JSON" ] && SOLR_SOURCES_JSON="[$(IFS=,; echo "${entries[*]}")]"
  fi
}

# Tomcat configuration sources — bounded, deterministic, PATH-BASED discovery.
# Three logical types mirroring the customize/Solr classification. Unlike Solr,
# CCV2 manifests carry NO `useConfig.tomcat.location`, so there is NO manifest-driven
# Tomcat source — all three types are resolved purely from well-known paths:
#   STANDARD_CONFIG_TOMCAT     ${CONFIG_DIR}/tomcat                                   → TRANSFORM_IN_PLACE
#   TOMCAT_OVERLAY             ${COMMERCE_ROOT}/_CUSTOMIZE_/.../config/tomcat
#                              (the canonical _CUSTOMIZE_ roots, tomcat subtree)      → TRANSFORM_AND_REPORT
#   ENV_TOMCAT                 ${COMMERCE_ROOT}/resources/<env>/config/tomcat and     → REPORT_ONLY
#                              ${COMMERCE_ROOT}/env/<env>/config/tomcat (bounded)
#
# Discovery is read-only and bounded — no unrestricted `find ... -name tomcat`.
# Canonical deduplication reuses the SAME python merge as Solr (REPORT_ONLY wins,
# logicalRoles[] accumulated). SSL migration is planned by the analyzer's phase-5.6
# coverage sweep (a server.xml hit tagged fileClass: "tomcat-config") — this block never
# inspects server.xml contents, it only enumerates directories.
TOMCAT_SOURCES_JSON="[]"
{
  entries=()

  # STANDARD_CONFIG_TOMCAT — the SAP-standard config/tomcat directory. KNOWN_STANDARD lifecycle.
  if [ -n "$CONFIG_DIR" ] && [ -d "$CONFIG_DIR/tomcat" ]; then
    cp=$(cd "$CONFIG_DIR/tomcat" 2>/dev/null && pwd -P || echo "$CONFIG_DIR/tomcat")
    fc=$(find "$CONFIG_DIR/tomcat" -type f 2>/dev/null | grep -vE 'migration-backups|update-backups' | wc -l | tr -d ' ')
    entries+=("{\"path\":\"$CONFIG_DIR/tomcat\",\"canonicalPath\":\"$cp\",\"type\":\"STANDARD_CONFIG_TOMCAT\",\"lifecycle\":\"KNOWN_STANDARD\",\"processingMode\":\"TRANSFORM_IN_PLACE\",\"logicalRoles\":[\"STANDARD_CONFIG_TOMCAT\"],\"fileCount\":${fc:-0}}")
  fi

  # TOMCAT_OVERLAY — the tomcat subtree under each canonical _CUSTOMIZE_ root.
  # PROJECT_SPECIFIC lifecycle: transformed in place but NEVER auto-applied.
  for OVERLAY_ROOT in "$COMMERCE_ROOT/_CUSTOMIZE_" "$COMMERCE_ROOT/core-customize/_CUSTOMIZE_" "$COMMERCE_ROOT/core-customize/hybris/_CUSTOMIZE_"; do
    for TC in "$OVERLAY_ROOT/config/tomcat" "$OVERLAY_ROOT/hybris/config/tomcat"; do
      if [ -d "$TC" ]; then
        cp=$(cd "$TC" 2>/dev/null && pwd -P || echo "$TC")
        fc=$(find "$TC" -type f 2>/dev/null | grep -vE 'migration-backups|update-backups' | wc -l | tr -d ' ')
        entries+=("{\"path\":\"$TC\",\"canonicalPath\":\"$cp\",\"type\":\"TOMCAT_OVERLAY\",\"lifecycle\":\"PROJECT_SPECIFIC\",\"processingMode\":\"TRANSFORM_AND_REPORT\",\"logicalRoles\":[\"TOMCAT_OVERLAY\"],\"fileCount\":${fc:-0}}")
      fi
    done
  done

  # ENV_TOMCAT — one entry per env-scoped tomcat config dir under COMMERCE_ROOT
  # (bounded depth). Both resources/<env> and env/<env> layouts checked.
  # REPORT_ONLY lifecycle — these are never transformed.
  while IFS= read -r ENVTC; do
    [ -z "$ENVTC" ] && continue
    cp=$(cd "$ENVTC" 2>/dev/null && pwd -P || echo "$ENVTC")
    fc=$(find "$ENVTC" -type f 2>/dev/null | grep -vE 'migration-backups|update-backups' | wc -l | tr -d ' ')
    entries+=("{\"path\":\"$ENVTC\",\"canonicalPath\":\"$cp\",\"type\":\"ENV_TOMCAT\",\"lifecycle\":\"UNKNOWN_PROJECT_SPECIFIC\",\"processingMode\":\"REPORT_ONLY\",\"logicalRoles\":[\"ENV_TOMCAT\"],\"fileCount\":${fc:-0}}")
  done < <(find "$COMMERCE_ROOT" -maxdepth 6 -type d \( -path '*/resources/*/config/tomcat' -o -path '*/env/*/config/tomcat' \) 2>/dev/null | grep -vE 'migration-backups|update-backups')

  if [ ${#entries[@]} -gt 0 ]; then
    # Canonical deduplication — IDENTICAL merge policy to the Solr block above:
    # preserve the FIRST occurrence, accumulate logicalRoles[], and REPORT_ONLY
    # (env) wins the processingMode/lifecycle when any merged entry is REPORT_ONLY.
    TOMCAT_SOURCES_JSON=$(printf '%s\n' "${entries[@]}" | python3 -c "
import json, sys
seen = {}
order = []
for line in sys.stdin:
    line = line.strip().rstrip(',')
    if not line: continue
    e = json.loads(line)
    cp = e.get('canonicalPath') or e.get('path')
    if cp in seen:
        s = seen[cp]
        for r in e.get('logicalRoles', []):
            if r not in s['logicalRoles']: s['logicalRoles'].append(r)
        if e.get('processingMode') == 'REPORT_ONLY':
            s['processingMode'] = 'REPORT_ONLY'
            s['lifecycle']      = e.get('lifecycle', s.get('lifecycle'))
    else:
        seen[cp] = e
        order.append(cp)
print(json.dumps([seen[cp] for cp in order]))
" 2>/dev/null)
    [ -z "$TOMCAT_SOURCES_JSON" ] && TOMCAT_SOURCES_JSON="[$(IFS=,; echo "${entries[*]}")]"
  fi
}

echo "PLATFORM_HOME=$PLATFORM_HOME"
echo "CUSTOM_DIR=$CUSTOM_DIR"
echo "CONFIG_DIR=$CONFIG_DIR"
echo "LOG_DIR=$LOG_DIR"
echo "DATA_DIR=$DATA_DIR"
echo "CUSTOMIZE_SOURCES=$CUSTOMIZE_SOURCES_JSON"   # [] when the project has no customize sources
echo "CUSTOMIZE_DIR=$CUSTOMIZE_DIR"                # convenience shim: first _CUSTOMIZE_ overlay path (may be empty)
echo "SOLR_SOURCES=$SOLR_SOURCES_JSON"             # [] when the project has no Solr sources (dedup-canonicalized)
echo "TOMCAT_SOURCES=$TOMCAT_SOURCES_JSON"         # [] when the project has no Tomcat config sources (dedup-canonicalized)
```

Capture the echoed values into `platformHome`, `customDir`, `configDir`, `logDir`, `dataDir` and **pass them into every `Agent()` prompt** alongside `codebasePath` / `commerceRoot`. Skills use these variables instead of building `hybris/...` paths themselves.

### Commit Message Format

All subagents MUST use this commit message pattern:

```
[Commerce Update run-{RUN_ID}] {skill}: {summary}

Changes:
- {change1}
- {change2}

Files modified: {count}
```

Example:
```
[Commerce Update run-30.03.12.45] javax→jakarta: Transform 234 imports

Changes:
- javax.servlet → jakarta.servlet: 156
- javax.annotation → jakarta.annotation: 78

Files modified: 45
```

### Pass Run ID to Subagents

Every Agent() call must include the run ID:

```javascript
const result = await Agent({
  subagent_type: "general-purpose",
  description: "Transform release slice (doc-derived)",
  prompt: `Use skill: ccv2-update-transform-dynamic

  RUN_ID: ${runId}

  IMPORTANT: This skill does NOT commit — the orchestrator makes the single per-release commit
  in the format: [Commerce Update run-${runId}] Release <relTag>: <summary>

  Input:
  - codebasePath: ${input.codebasePath}
  - commerceRoot: ${input.commerceRoot}
  ...`
});
```

