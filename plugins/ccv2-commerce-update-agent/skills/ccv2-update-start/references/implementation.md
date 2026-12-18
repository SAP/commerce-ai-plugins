# Implementation: ccv2-update-start

## Overview

Execute these 5 steps **in order**. STOP if any step fails or the user aborts — do NOT invoke the orchestrator until pre-flight completes successfully.

---

## Step 0: Initialize update infrastructure (idempotent)

```bash
#!/bin/bash
# Step 0 — scaffold update infrastructure (idempotent)

if [ ! -f "manifest.json" ] && [ ! -f "core-customize/manifest.json" ]; then
    echo "❌ Not in a SAP Commerce project root (no manifest.json found)"
    echo "   Navigate to the project root first."
    exit 1
fi

mkdir -p .claude/run-history

if ! grep -q "^# BEGIN ccv2-update-sap-commerce$" .gitignore 2>/dev/null; then
    cat >> .gitignore <<'EOF'

# BEGIN ccv2-update-sap-commerce
# Dev-only / client-sensitive update artifacts — do not ship to the client.
# all update run artifacts (reports, backups, snapshots, logs, diffs)
update-artifacts/
# update infrastructure, run id, run history — all dev-only
.claude/
# END ccv2-update-sap-commerce
EOF
    echo "      ✅ .gitignore updated with ccv2-update-sap-commerce block"
fi

echo "      ✅ Update infrastructure ready"
```

---

## Step 0.5: Fetch release notes

The SAP release-note corpus (`update_releases/`) is downloaded on demand into `${CLAUDE_PLUGIN_ROOT}/update_releases/`. Reused on later runs until it exceeds `release.notes.max.age.days` (default 15).

**Forced refresh:** pass `--refresh-notes` to bypass TTL when the user requested it. `--force` does NOT refresh notes.

```bash
REFRESH_FLAG=""
SCRIPT="${CLAUDE_PLUGIN_ROOT}/scripts/fetch-release-notes.sh"
if [ ! -f "$SCRIPT" ]; then
    SCRIPT="$(find "$HOME/.claude/plugins/cache" -type f \
        -path '*ccv2-commerce-update-agent*/scripts/fetch-release-notes.sh' 2>/dev/null \
        | sort | tail -1)"
fi
if [ -z "$SCRIPT" ] || [ ! -f "$SCRIPT" ]; then
    echo "❌ Could not locate scripts/fetch-release-notes.sh in the installed plugin."
    FETCH_EXIT=1
    FETCH_MARKER="FETCH_RELEASE_NOTES_MARKER: FAILED"
else
    FETCH_OUTPUT="$(bash "$SCRIPT" $REFRESH_FLAG 2>&1)"
    FETCH_EXIT=$?
    echo "$FETCH_OUTPUT"
    FETCH_MARKER="$(printf '%s\n' "$FETCH_OUTPUT" \
        | grep -oE 'FETCH_RELEASE_NOTES_MARKER: [A-Z_]+(=[0-9,]+)?' | tail -1)"
fi
echo "FETCH_EXIT=${FETCH_EXIT}"
echo "${FETCH_MARKER:-FETCH_RELEASE_NOTES_MARKER: (none)}"
```

---

## Step 0.6: Interpret fetch result

Branch on `FETCH_EXIT=<n>` and `FETCH_RELEASE_NOTES_MARKER: …` from the output above:

- **`STALE_REUSED`** (exit 0): re-fetch failed, cached copy kept. Surface the warning verbatim. **Ask user whether to continue on cached notes or stop** — WAIT for their answer.
  - Continue → Step 1. Stop → STOP (don't run pre-flight or orchestrator).
- **`NEW_RELEASES=<N,...>`** (exit 0): refresh pulled new SAP releases. Mention them to the user (they may now be in range). Continue to Step 1.
- **exit 0, no marker or `(none)`**: notes present and fresh. Continue to Step 1.
- **exit non-zero + `FAILED`**: download failed, no usable cache. Surface the warning verbatim. **STOP** — the update cannot proceed without release notes.

---

## Step 1: Pre-flight checks

Run this bash script exactly as written. **Must not be skipped.**

```bash
#!/bin/bash
set -e

echo "========================================"
echo "SAP Commerce Update — Pre-flight"
echo "========================================"
echo ""

set -- $ARGUMENTS
FORCE=false
for arg in "$@"; do
    case "$arg" in --force) FORCE=true ;; esac
done

# ─── Helper functions ────────────────────────────────────────────────

find_platform_dir() {
    find "$1" -maxdepth 6 -type d -name "platform" -path "*/bin/platform" 2>/dev/null | head -1
}

find_manifest() {
    local commerce_root="$1"
    local manifest="$commerce_root/manifest.json"
    [ -f "$manifest" ] || manifest="$commerce_root/core-customize/manifest.json"
    [ -f "$manifest" ] && echo "$manifest" || echo ""
}

detect_target_version() {
    local commerce_root="$1"
    local platform_dir
    platform_dir=$(find_platform_dir "$commerce_root")
    local build_file="$platform_dir/build.number"
    if [ -f "$build_file" ]; then
        grep "version=" "$build_file" | cut -d'=' -f2 | tr -d '\r\n'
        return 0
    fi
    echo "unknown"
    return 1
}

detect_source_versions_from_manifest() {
    local commerce_root="$1"
    local manifest
    manifest=$(find_manifest "$commerce_root")
    [ -z "$manifest" ] && { echo ""; echo ""; return; }
    local suite_ver iep_ver
    suite_ver=$(grep -o '"commerceSuiteVersion"[[:space:]]*:[[:space:]]*"[^"]*"' "$manifest" 2>/dev/null | cut -d'"' -f4)
    iep_ver=$(python3 -c "
import json, sys
try:
    d = json.load(open('$manifest'))
    packs = d.get('extensionPacks', [])
    iep = next((p['version'] for p in packs if 'integrations' in p.get('name','').lower()), '')
    print(iep)
except: print('')
" 2>/dev/null || grep -A2 '"hybris-commerce-integrations"' "$manifest" 2>/dev/null | grep '"version"' | cut -d'"' -f4 | head -1)
    echo "${suite_ver:-}"
    echo "${iep_ver:-}"
}

detect_source_solr_from_manifest() {
    local commerce_root="$1"
    local manifest
    manifest=$(find_manifest "$commerce_root")
    [ -z "$manifest" ] && { echo ""; echo ""; return; }
    local solr_ver solr_loc
    solr_ver=$(grep -o '"solrVersion"[[:space:]]*:[[:space:]]*"[^"]*"' "$manifest" 2>/dev/null | cut -d'"' -f4 | head -1)
    solr_loc=$(python3 -c "
import json
try:
    d = json.load(open('$manifest'))
    uc = (d.get('useConfig') or {}).get('solr') or {}
    print(uc.get('location') or '')
except: print('')
" 2>/dev/null || echo "")
    echo "${solr_ver:-}"
    echo "${solr_loc:-}"
}

detect_source_version() {
    local commerce_root="$1"
    local baseline_file="$commerce_root/.claude/pre-update-version"
    [ -f "$baseline_file" ] && sed -n '1p' "$baseline_file" | tr -d '\r\n' || echo ""
}

detect_source_iep_version() {
    local commerce_root="$1"
    local baseline_file="$commerce_root/.claude/pre-update-version"
    [ -f "$baseline_file" ] && sed -n '2p' "$baseline_file" | tr -d '\r\n' || echo ""
}

detect_target_iep_version() {
    local commerce_root="$1"
    local iep_build
    iep_build=$(find "$commerce_root" -maxdepth 8 \
        -path "*/integration-apis/integrationservices/resources/integrationservices.build.number" \
        2>/dev/null | head -1)
    [ -z "$iep_build" ] && { echo ""; return; }
    grep "^version=" "$iep_build" | cut -d'=' -f2 | tr -d '\r\n'
}

is_jdk21_version() {
    case "$1" in *jdk21*) echo "true" ;; *) echo "false" ;; esac
}

detect_platform_jdk() {
    local commerce_root="$1"
    local platform_dir
    platform_dir=$(find_platform_dir "$commerce_root")

    local util_says=""
    local util_xml="$platform_dir/resources/ant/util.xml"
    if [ -f "$util_xml" ]; then
        util_says=$(grep -oE 'required_java_version[^>]*value="[^"]+"' "$util_xml" 2>/dev/null | grep -oE '[0-9]+' | head -1)
    fi

    local jar_says="17"
    if [ -d "$platform_dir/../../modules" ]; then
        if find "$platform_dir/../../modules" -name "jakarta.*.jar" 2>/dev/null | grep -q .; then
            jar_says="21"
        fi
    fi

    [ -n "$util_says" ] && echo "$util_says" || echo "$jar_says"
}

detect_custom_update_status() {
    local commerce_root="$1"
    local custom_dir
    custom_dir=$(find "$commerce_root" -maxdepth 6 -type d -name "custom" -path "*/bin/custom" 2>/dev/null | head -1)
    [ -z "$custom_dir" ] && { echo "unknown"; return; }

    local javax_count jakarta_count
    javax_count=$(grep -r "import javax\." "$custom_dir" --include="*.java" 2>/dev/null | wc -l | tr -d ' ')
    jakarta_count=$(grep -r "import jakarta\." "$custom_dir" --include="*.java" 2>/dev/null | wc -l | tr -d ' ')

    if [ "$javax_count" -gt 0 ] && [ "$jakarta_count" -eq 0 ]; then
        echo "not-updated"
    elif [ "$javax_count" -eq 0 ] && [ "$jakarta_count" -gt 0 ]; then
        echo "updated"
    elif [ "$javax_count" -gt 0 ] && [ "$jakarta_count" -gt 0 ]; then
        echo "partial"
    else
        echo "unknown"
    fi
}

# ─── [1/8] Detect Commerce project ───────────────────────────────────
echo "[1/8] Detecting SAP Commerce project..."

COMMERCE_ROOT="$(pwd)"
PLATFORM_DIR=$(find_platform_dir "$COMMERCE_ROOT")

if [ -z "$PLATFORM_DIR" ]; then
    COMMERCE_ROOT="$(dirname "$COMMERCE_ROOT")"
    PLATFORM_DIR=$(find_platform_dir "$COMMERCE_ROOT")
fi

if [ -z "$PLATFORM_DIR" ]; then
    echo "      ❌ ERROR: No SAP Commerce project found."
    echo "         Expected directory structure: */bin/platform"
    echo "         Please run /ccv2-update-start from the Commerce project root."
    exit 1
fi

echo "      ✅ Project: $(basename "$COMMERCE_ROOT")"
echo "         Platform: $PLATFORM_DIR"
echo ""

# ─── [2/8] Detect TARGET version ────
echo "[2/8] Detecting target version (from on-disk platform binaries)..."
TARGET_VERSION=$(detect_target_version "$COMMERCE_ROOT")
if [ -z "$TARGET_VERSION" ] || [ "$TARGET_VERSION" = "unknown" ]; then
    echo "      ⚠️  hybris/bin/platform/build.number not found."
    echo "         The JDK 21 platform binaries do not appear to be extracted locally."
    echo ""
    echo "         PREFLIGHT_MARKER: PLATFORM_NOT_EXTRACTED"
    echo "         COMMERCE_ROOT=$COMMERCE_ROOT"
    exit 3
fi
TARGET_IS_JDK21_EARLY=$(is_jdk21_version "$TARGET_VERSION")
if [ "$TARGET_IS_JDK21_EARLY" = "true" ]; then
    echo "      ✅ Target version (on disk, JDK 21): $TARGET_VERSION"
else
    echo "      ⚠️  Target version (on disk, JDK 17): $TARGET_VERSION"
    echo "         Platform has not been swapped to JDK 21 yet."
fi

TARGET_IEP_VERSION=$(detect_target_iep_version "$COMMERCE_ROOT")
if [ -n "$TARGET_IEP_VERSION" ]; then
    echo "      ✅ Target IEP version (from integrationservices.build.number): $TARGET_IEP_VERSION"
else
    echo "      ⚠️  Could not detect target IEP version (integrationservices.build.number not found)."
    echo "         PREFLIGHT_MARKER: NEED_TARGET_IEP_INPUT"
fi

PLATFORM_JDK=$(detect_platform_jdk "$COMMERCE_ROOT")
echo "      Platform expects JDK: $PLATFORM_JDK"
echo ""

# ─── [3/8] Determine SOURCE versions ──
echo "[3/8] Determining source versions (pre-swap baseline)..."
mkdir -p "$COMMERCE_ROOT/.claude"
BASELINE_FILE="$COMMERCE_ROOT/.claude/pre-update-version"
SOURCE_VERSION=$(detect_source_version "$COMMERCE_ROOT")
SOURCE_IEP_VERSION=$(detect_source_iep_version "$COMMERCE_ROOT")

if [ -z "$SOURCE_VERSION" ]; then
    MANIFEST=$(find_manifest "$COMMERCE_ROOT")
    if [ -z "$MANIFEST" ]; then
        echo "      ❌ ERROR: No manifest.json found and no baseline recorded."
        echo "         Cannot determine source version. Ensure manifest.json exists."
        exit 1
    fi

    MANIFEST_VERSIONS=$(detect_source_versions_from_manifest "$COMMERCE_ROOT")
    MANIFEST_SUITE=$(echo "$MANIFEST_VERSIONS" | sed -n '1p')
    MANIFEST_IEP=$(echo "$MANIFEST_VERSIONS" | sed -n '2p')

    if [ "$PLATFORM_JDK" = "17" ]; then
        printf '%s\n%s\n' "$MANIFEST_SUITE" "$MANIFEST_IEP" > "$BASELINE_FILE"
        echo "      ✅ Baseline captured from manifest.json:"
        echo "         Platform: $MANIFEST_SUITE"
        [ -n "$MANIFEST_IEP" ] && echo "         IEP:      $MANIFEST_IEP"
        echo ""
        echo "========================================"
        echo "Baseline captured — swap platform to continue"
        echo "========================================"
        echo "  Your current on-disk platform is JDK 17 ($TARGET_VERSION)."
        echo "  Recorded manifest versions as the pre-update baseline."
        echo ""
        echo "  Next steps:"
        echo "    1. Download hybris-commerce-suite-2211-jdk21.<XX>.zip from SAP Help Portal."
        echo "    2. Extract on top of hybris/bin/{platform,modules}, preserving"
        echo "       hybris/bin/custom, hybris/config, hybris/data, hybris/log."
        echo "    3. Update manifest.json: set commerceSuiteVersion and extensionPacks"
        echo "       version to the new JDK 21 values."
        echo "    4. Re-run /ccv2-update-start."
        exit 0
    else
        echo "      ⚠️  No baseline recorded, and on-disk platform is already JDK 21."
        echo "         PREFLIGHT_MARKER: NEED_BASELINE_INPUT"
        echo "         Current on-disk (target): $TARGET_VERSION"
        exit 2
    fi
fi

echo "      ✅ Source version (baseline): $SOURCE_VERSION"
[ -n "$SOURCE_IEP_VERSION" ] && echo "      ✅ Source IEP version (baseline): $SOURCE_IEP_VERSION"

# Capture Solr evidence from manifest
SOLR_EVIDENCE=$(detect_source_solr_from_manifest "$COMMERCE_ROOT")
MANIFEST_SOLR_VERSION=$(echo "$SOLR_EVIDENCE" | sed -n '1p')
MANIFEST_SOLR_LOCATION=$(echo "$SOLR_EVIDENCE" | sed -n '2p')
MANIFEST_PATH=$(find_manifest "$COMMERCE_ROOT")
printf '%s\n' "${MANIFEST_SOLR_VERSION:-}"  > "$COMMERCE_ROOT/.claude/pre-update-solrVersion"
printf '%s\n' "${MANIFEST_SOLR_LOCATION:-}" > "$COMMERCE_ROOT/.claude/pre-update-solr-config-location"
printf '%s\n' "${MANIFEST_PATH:-}"          > "$COMMERCE_ROOT/.claude/pre-update-solr-manifest-path"
if [ -n "$MANIFEST_SOLR_VERSION" ];  then echo "      ✅ Manifest solrVersion:          $MANIFEST_SOLR_VERSION";  fi
if [ -n "$MANIFEST_SOLR_LOCATION" ]; then echo "      ✅ Manifest useConfig.solr.location: $MANIFEST_SOLR_LOCATION"; fi
if [ -n "$MANIFEST_PATH" ];          then echo "      ✅ Manifest path (resolved):       $MANIFEST_PATH";          fi
echo ""

# ─── [4/8] Sanity checks ───
echo "[4/8] Sanity checks..."

if [ "$SOURCE_VERSION" = "$TARGET_VERSION" ]; then
    echo "      ❌ ERROR: source and target versions are both $TARGET_VERSION."
    echo ""
    echo "         Nothing to update. This usually means you forgot to swap the"
    echo "         platform binaries. If you intended to update to JDK 21:"
    echo "           1. Download hybris-commerce-suite-2211-jdk21.<XX>.zip from SAP Help Portal."
    echo "           2. Extract on top of hybris/bin/{platform,modules}, preserving"
    echo "              hybris/bin/custom, hybris/config, hybris/data, hybris/log."
    echo "           3. Update manifest.json to the new JDK 21 versions."
    echo "           4. Re-run /ccv2-update-start."
    exit 1
fi

SOURCE_IS_JDK21=$(is_jdk21_version "$SOURCE_VERSION")
TARGET_IS_JDK21=$(is_jdk21_version "$TARGET_VERSION")

if [ "$SOURCE_IS_JDK21" = "false" ] && [ "$TARGET_IS_JDK21" = "false" ] && [ "$PLATFORM_JDK" = "17" ]; then
    echo "      ❌ ERROR: source is JDK 17 ($SOURCE_VERSION), and on-disk platform is still JDK 17 ($TARGET_VERSION)."
    echo ""
    echo "         You need to swap hybris/bin/{platform,modules} to the JDK 21 build first."
    exit 1
fi

if [ "$SOURCE_IS_JDK21" = "false" ] && [ "$TARGET_IS_JDK21" = "true" ]; then
    UPDATE_TYPE="MAJOR"
elif [ "$SOURCE_IS_JDK21" = "true" ] && [ "$TARGET_IS_JDK21" = "true" ]; then
    UPDATE_TYPE="MINOR"
else
    UPDATE_TYPE="MAJOR"
fi

echo "      ✅ Source ≠ Target: $SOURCE_VERSION → $TARGET_VERSION ($UPDATE_TYPE)"
echo ""

# ─── [5/8] Detect custom code update status ───
echo "[5/8] Detecting custom code status..."
CUSTOM_UPDATE=$(detect_custom_update_status "$COMMERCE_ROOT")
case "$CUSTOM_UPDATE" in
    "not-updated")
        echo "      ✅ Custom code uses javax.* — update required"
        ;;
    "updated")
        if [ "$FORCE" = "true" ]; then
            echo "      ⚠️  Custom code already uses jakarta.* — skipping abort (--force)"
            echo "         Continuing — orchestrator will handle remaining changes."
        elif [ "$UPDATE_TYPE" = "MINOR" ]; then
            echo "      ✅ Custom code already uses jakarta.* — expected for a within-JDK-21 update"
            echo "         Continuing — the analyzer derives from the in-range release docs which transformations apply."
        else
            # Source on the older JDK family but code already jakarta.* — a prior partial
            # migration pass likely ran. Downgrade to warning instead of hard abort; the
            # analyzer/orchestrator derive the remaining work from the in-range release docs.
            echo "      ⚠️  Custom code already uses jakarta.* — a prior migration pass may have already run."
            echo "         Continuing — the orchestrator applies remaining doc-mandated transformations per release."
            echo "         Pass --force to suppress this message in future runs."
        fi
        ;;
    "partial")
        echo "      ⚠️  Custom code is partially updated (mix of javax.* and jakarta.*)"
        echo "         Continuing — the orchestrator applies remaining doc-mandated transformations per release."
        ;;
    "unknown")
        echo "      ⚠️  Could not determine custom code state (no Java files found)"
        ;;
esac
echo ""

# ─── [6/8] Check git and create update branch ───
echo "[6/8] Checking version control..."
cd "$COMMERCE_ROOT"

BRANCH_NAME=""
USE_GIT=false
CURRENT_BRANCH=""
if [ -d ".git" ]; then
    CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)
    echo "      ✅ Git repo detected — current branch: $CURRENT_BRANCH"

    if [ -n "$(git status --porcelain)" ]; then
        echo "      ⚠️  Warning: Working tree has uncommitted changes."
        echo "         These will be included in update commits."
    fi

    BRANCH_NAME="commerceupdate/$(date '+%m-%d-%H-%M')"
    echo "      Creating branch: $BRANCH_NAME"
    git checkout -b "$BRANCH_NAME" 2>&1 | tail -3
    USE_GIT=true
else
    echo "      ⚠️  No git repo detected — using filesystem backup strategy only"
fi
echo ""

# ─── [7/8] Create backup ───
echo "[7/8] Creating backup..."
RUN_ID="$(date '+%m-%d-%H-%M')"

BACKUP_DIR="$COMMERCE_ROOT/update-artifacts/update-backups/backup-$RUN_ID"
mkdir -p "$BACKUP_DIR"

CUSTOM_DIR=$(find "$COMMERCE_ROOT" -maxdepth 6 -type d -name "custom" -path "*/bin/custom" 2>/dev/null | head -1)
if [ -d "$CUSTOM_DIR" ]; then
    echo "      Backing up bin/custom..."
    cp -R "$CUSTOM_DIR" "$BACKUP_DIR/custom"
fi

CONFIG_DIR=$(find "$COMMERCE_ROOT" -maxdepth 6 -type d -name "config" 2>/dev/null | grep -v "update-artifacts" | head -1)
if [ -d "$CONFIG_DIR" ]; then
    echo "      Backing up config..."
    cp -R "$CONFIG_DIR" "$BACKUP_DIR/config"
fi
echo "      ✅ Backup: $BACKUP_DIR"
echo ""

# ─── [8/8] Detect punchout addon ───
echo "[8/8] Detecting punchout addon..."
PUNCHOUT_ADDON_FOUND=false
if [ -d "$CUSTOM_DIR" ]; then
    if find "$CUSTOM_DIR" -maxdepth 4 -type d -iname "*punchaddon*" 2>/dev/null | grep -q .; then
        PUNCHOUT_ADDON_FOUND=true
    fi
fi

PUNCHOUT_ZIP="$COMMERCE_ROOT/punchout_test.zip"
if [ "$PUNCHOUT_ADDON_FOUND" = true ]; then
    if [ -f "$PUNCHOUT_ZIP" ]; then
        echo "      ✅ Punchout addon detected, Bruno zip found at $PUNCHOUT_ZIP"
    else
        echo "      ⚠️  Punchout addon detected but no Bruno zip at $PUNCHOUT_ZIP"
        echo "         Storefront smoke tests will fall back to plain HTTP GET."
        echo "         To enable full cXML punchout test:"
        echo "           1. Export your Bruno collection"
        echo "           2. Save it as: $PUNCHOUT_ZIP"
        echo "           3. Re-run /ccv2-update-start"
    fi
else
    echo "      No punchout addon detected — skipping."
fi
echo ""

# ─── Write RUN_ID + metadata ───
mkdir -p "$COMMERCE_ROOT/.claude"
mkdir -p "$COMMERCE_ROOT/update-artifacts"
echo "$RUN_ID" > "$COMMERCE_ROOT/.claude/RUN_ID"

cat > "$COMMERCE_ROOT/update-artifacts/UPDATE_RUN.md" <<EOF
# Update Run Metadata

**Run ID:** $RUN_ID
**Started:** $(date '+%Y-%m-%d %H:%M:%S')
**Status:** Initialized

## Environment
- Project: $(basename "$COMMERCE_ROOT")
- Source version: ${SOURCE_VERSION:-unknown}
- Source IEP version: ${SOURCE_IEP_VERSION:-unknown}
- Target version: ${TARGET_VERSION:-unknown}
- Target IEP version: ${TARGET_IEP_VERSION:-unknown}
- Update type: $UPDATE_TYPE
- Platform JDK (on-disk): $PLATFORM_JDK
- Backup: $BACKUP_DIR
- Git branch: ${BRANCH_NAME:-none}
- Custom code state: $CUSTOM_UPDATE
- Punchout addon: $PUNCHOUT_ADDON_FOUND

## Rollback

**Filesystem backup:**
\`\`\`bash
cp -R $BACKUP_DIR/custom "$CUSTOM_DIR"
cp -R $BACKUP_DIR/config "$CONFIG_DIR"
\`\`\`

**Git (if enabled):**
\`\`\`bash
git checkout ${CURRENT_BRANCH:-main}
git branch -D ${BRANCH_NAME:-<branch>}
\`\`\`
EOF

# ─── Detect plugin version ───
PLUGIN_VERSION="unknown"
PLUGIN_JSON="${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json"
if [ ! -f "$PLUGIN_JSON" ]; then
    PLUGIN_JSON="$(find "$HOME/.claude/plugins/cache" -type f \
        -path '*ccv2-commerce-update-agent*/.claude-plugin/plugin.json' 2>/dev/null \
        | sort | tail -1)"
fi
if [ -f "$PLUGIN_JSON" ]; then
    _V=$(grep -oE '"version"\s*:\s*"[^"]+"' "$PLUGIN_JSON" | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+[^"]*')
    [ -n "$_V" ] && PLUGIN_VERSION="$_V"
fi

# ─── Summary ───
echo "========================================"
echo "Pre-flight Complete — Ready to Update"
echo "========================================"
echo "  Project:           $(basename "$COMMERCE_ROOT")"
echo "  Version:           $SOURCE_VERSION → $TARGET_VERSION ($UPDATE_TYPE)"
[ -n "$SOURCE_IEP_VERSION" ] && echo "  IEP version:       $SOURCE_IEP_VERSION → ${TARGET_IEP_VERSION:-unknown}"
echo "  Platform JDK:      $PLATFORM_JDK"
echo "  Custom code:       $CUSTOM_UPDATE"
echo "  Git branch:        ${BRANCH_NAME:-none (backup only)}"
echo "  Backup:            $BACKUP_DIR"
echo "  Run ID:            $RUN_ID"
echo "  Plugin version:    $PLUGIN_VERSION"
echo "  Metadata:          update-artifacts/UPDATE_RUN.md"
echo "========================================"
echo ""
echo "Values for orchestrator invocation:"
echo "  COMMERCE_ROOT=$COMMERCE_ROOT"
echo "  RUN_ID=$RUN_ID"
echo "  CUSTOM_DIR=$CUSTOM_DIR"
echo "  SOURCE_VERSION=$SOURCE_VERSION"
echo "  SOURCE_IEP_VERSION=$SOURCE_IEP_VERSION"
echo "  TARGET_VERSION=$TARGET_VERSION"
echo "  TARGET_IEP_VERSION=$TARGET_IEP_VERSION"
echo "  UPDATE_TYPE=$UPDATE_TYPE"
echo "  PLUGIN_VERSION=$PLUGIN_VERSION"
```

---

## Step 2: Interpret bash exit code

Before showing the summary or invoking the orchestrator, check what the pre-flight bash script exited with:

- **exit 0** with "Baseline captured — swap platform to continue" heading: STOP — do not proceed to Step 3. Remind the user of the next steps the script printed.

- **exit 2** with `PREFLIGHT_MARKER: NEED_BASELINE_INPUT`: no baseline and platform already JDK 21. Ask:

  > "No pre-update baseline was found, and the on-disk platform is already JDK 21 (`<TARGET_VERSION>`). What was the previous Commerce Suite version (the JDK 17 version you started from)? Example: `2211.47`. Also provide the previous IEP version if applicable (e.g. `2211.37`), or leave blank if not used."

  Once answered: write platform version on line 1 and IEP version on line 2 to `<COMMERCE_ROOT>/.claude/pre-update-version`. Re-run the pre-flight bash script. If user declines, STOP.

- **exit 0** with `PREFLIGHT_MARKER: NEED_TARGET_IEP_INPUT`: ask:

  > "Could not detect the target IEP (Integration Extension Pack) version from disk. Is IEP installed in this project? If yes, what is the target IEP version? (e.g. `2211-jdk21.12`, or leave blank if not used)"

  Once answered, set `TARGET_IEP_VERSION` and continue to Step 3 — no need to re-run the pre-flight.

- **exit 3** with `PREFLIGHT_MARKER: PLATFORM_NOT_EXTRACTED`: ask:

  > "The SAP Commerce platform binaries were not found at `<COMMERCE_ROOT>/hybris/bin/platform/build.number`. Is this a cloud-only run where platform is never extracted locally? (yes/no)"

  - **Yes (cloud run)**: ask user for the target version explicitly (e.g. `2211-jdk21.15`), use it as `TARGET_VERSION`, and re-run the pre-flight bash script. The script will still exit 3 — skip the `build.number` check and proceed with the user-supplied value.
  - **No**: tell the user to extract the JDK 21 platform ZIP and re-run. Wait for confirmation before re-running.

- **exit 0** with "Pre-flight Complete — Ready to Update" heading: continue to Step 3.

---

## Step 3: Show summary and confirm

After "Pre-flight Complete — Ready to Update", **pause and ask the user** whether to proceed.

Summarize:
- Detected project name and source → target versions
- Where the backup was saved
- Git branch created (or filesystem-only fallback)
- Any warnings encountered

**Do not proceed to Step 4 without explicit user confirmation.**

---

## Step 4: Invoke the orchestrator

Once the user confirms, invoke using values from Step 1:

```
Use skill: ccv2-commerce-update-agent:ccv2-update-orchestrator

Inputs:
- codebasePath: <CUSTOM_DIR>
- commerceRoot: <COMMERCE_ROOT>
- sourceVersion: <SOURCE_VERSION>
- targetVersion: <TARGET_VERSION>
- sourceIepVersion: <SOURCE_IEP_VERSION>
- targetIepVersion: <TARGET_IEP_VERSION>
- updateType: <UPDATE_TYPE>
- runId: <RUN_ID>
- pluginVersion: <PLUGIN_VERSION>
```

If the user passed an explicit target version, log: `⚠️  Ignoring the provided target — version is auto-detected from platform binaries` and use the auto-detected value.

---

## Step 5: Report to user

After orchestrator completes, summarize:

- Where reports were generated (`update-artifacts/UPDATE_REPORT.md`)
- Which skill completed / which failed (based on `.claude/run-history/<RUN_ID>/CHECKPOINT.json` and `UPDATE_REPORT.md` Overall Status)
- Location of manual review items
- Whether `manifest.json` was updated (orchestrator makes a `[Commerce Update run-<id>] Manifest: bump …` commit on success)
