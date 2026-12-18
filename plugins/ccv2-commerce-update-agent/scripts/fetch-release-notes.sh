#!/bin/bash
#
# fetch-release-notes.sh — download the SAP Commerce markdown-docs bundle and
# extract ONLY the update_releases/ subtree into ${CLAUDE_PLUGIN_ROOT}/update_releases/.
#
# Usage: fetch-release-notes.sh [--refresh-notes|--force]
#   --refresh-notes / --force : ignore the cache and re-fetch now.
#
# Behaviour:
#   * TTL-based reuse: if update_releases/index.md exists AND is younger than
#     release.notes.max.age.days, reuse it without touching the network. Once the
#     cache is older than the TTL (or --refresh-notes is passed), re-fetch so SAP's
#     newly published releases are picked up. max.age.days=0 disables the TTL
#     (reuse forever once present).
#   * Deterministic: URL, max-retries and max-age come from the release.notes.* keys
#     in config/project.properties.
#   * Retries the download up to <max-retries> times on URL-down / partial / corrupt /
#     network errors, validating each attempt before accepting it.
#   * Resilient refresh: if a TTL/forced refresh is due but the download fails AND a
#     usable cached copy still exists, the stale copy is kept with a warning and the
#     run continues (exit 0). A failure with NO usable cache is fatal
#     (FETCH_RELEASE_NOTES_MARKER: FAILED, exit 1).
#
# Untrusted-data hygiene: the download and unzip happen in a dedicated temp dir;
# nothing from inside the archive is ever executed; only the known update_releases/
# subtree is moved into place.

set -u

# ─── Parse args ───────────────────────────────────────────────────────
FORCE_REFRESH=false
for arg in "$@"; do
    case "$arg" in
        --refresh-notes|--force) FORCE_REFRESH=true ;;
    esac
done

# ─── Resolve plugin root ──────────────────────────────────────────────
# Prefer CLAUDE_PLUGIN_ROOT when the harness exports it, but DON'T depend on it:
# that variable is a skill-text substitution, not a shell env var, so a bash block
# run via the Bash tool usually sees it unset. This script lives at
# <plugin>/scripts/fetch-release-notes.sh, so the plugin root is its own grandparent
# directory — derive it from BASH_SOURCE as the robust fallback.
if [ -n "${CLAUDE_PLUGIN_ROOT:-}" ]; then
    PLUGIN_ROOT="$CLAUDE_PLUGIN_ROOT"
else
    SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
    PLUGIN_ROOT="$(cd "$SCRIPT_DIR/.." 2>/dev/null && pwd)"
fi
if [ -z "${PLUGIN_ROOT:-}" ] || [ ! -d "$PLUGIN_ROOT" ]; then
    echo "❌ Could not resolve the plugin install dir (CLAUDE_PLUGIN_ROOT unset and"
    echo "   script path not resolvable)."
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
fi
TARGET_DIR="$PLUGIN_ROOT/update_releases"
PROPS_FILE="$PLUGIN_ROOT/config/project.properties"

# ─── Read config (url + max retries + max age) ────────────────────────
# Simple key=value parse; fall back to sane defaults only if the file is unreadable.
DEFAULT_URL="https://help.sap.com/doc/a93edc81fa434f768a737584d7aba94c/v2211/en-US"
DEFAULT_MAX_RETRIES=3
DEFAULT_MAX_AGE_DAYS=15

prop() {
    # prop <key> — echo the trimmed value of key=... (ignores # comments), or empty.
    [ -f "$PROPS_FILE" ] || return 0
    grep -E "^[[:space:]]*$1[[:space:]]*=" "$PROPS_FILE" 2>/dev/null \
        | head -1 | cut -d'=' -f2- | sed 's/^[[:space:]]*//; s/[[:space:]]*$//'
}

RELEASE_URL="$(prop 'release.notes.url')"
MAX_RETRIES="$(prop 'release.notes.max.retries')"
MAX_AGE_DAYS="$(prop 'release.notes.max.age.days')"
[ -z "$RELEASE_URL" ] && RELEASE_URL="$DEFAULT_URL"
case "$MAX_RETRIES" in
    ''|*[!0-9]*) MAX_RETRIES="$DEFAULT_MAX_RETRIES" ;;
esac
[ "$MAX_RETRIES" -lt 1 ] 2>/dev/null && MAX_RETRIES="$DEFAULT_MAX_RETRIES"
# max.age.days: non-negative integer; 0 means "TTL disabled" (reuse forever).
case "$MAX_AGE_DAYS" in
    ''|*[!0-9]*) MAX_AGE_DAYS="$DEFAULT_MAX_AGE_DAYS" ;;
esac

# ─── Reuse gate (TTL-aware) ───────────────────────────────────────────
# Reuse the cache when it exists, we're not forcing a refresh, and it's fresh enough.
# Freshness: index.md modified within the last MAX_AGE_DAYS days (0 ⇒ TTL disabled).
if [ -f "$TARGET_DIR/index.md" ] && [ "$FORCE_REFRESH" != true ]; then
    if [ "$MAX_AGE_DAYS" -eq 0 ]; then
        echo "      ✅ Release notes already present — reusing cached update_releases/ (TTL disabled, no download)."
        exit 0
    fi
    # `find -mtime +N` is true when the file is strictly OLDER than N days. If the
    # cache is NOT older than the TTL, it's still fresh → reuse.
    if [ -z "$(find "$TARGET_DIR/index.md" -mtime +"$MAX_AGE_DAYS" 2>/dev/null)" ]; then
        echo "      ✅ Release notes present and fresh (≤ ${MAX_AGE_DAYS}d) — reusing cached update_releases/ (no download)."
        exit 0
    fi
    echo "      ↻ Cached release notes are older than ${MAX_AGE_DAYS} days — refreshing from source."
fi

# ─── Release-set helper (for new-release detection) ───────────────────
# release_set <index.md> — echo the sorted, unique set of jdk21 minor numbers (N)
# declared in an index.md, one per line. Source of truth: the "Update Release
# 2211-jdk21.N" nodes (same signal the read-release-notes skill keys off). Numbering
# is irregular (gaps are normal), so detection is a SET comparison, never max/+1.
release_set() {
    [ -f "$1" ] || return 0
    grep -oE 'Update Release 2211-jdk21\.[0-9]+' "$1" 2>/dev/null \
        | grep -oE '[0-9]+$' | sort -n -u
}

# Capture the CACHED release set now, before the download overwrites it.
CACHED_RELEASES="$(release_set "$TARGET_DIR/index.md")"

echo "      Fetching SAP Commerce release notes (update_releases/)..."
echo "         Source:      $RELEASE_URL"
echo "         Max retries: $MAX_RETRIES"

# ─── Dedicated temp workspace (untrusted-data isolation) ──────────────
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ccv2-release-notes.XXXXXX")" || {
    echo "❌ Could not create a temp directory."
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
}
ZIP_FILE="$TMP_DIR/releases.zip"
EXTRACT_DIR="$TMP_DIR/extracted"
UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

# ─── Download + validate, with retry loop ─────────────────────────────
# A valid attempt must: curl succeed (follow 302), produce a non-empty file,
# and pass `unzip -t` (integrity test → catches partial/corrupt downloads).
download_ok=false
attempt=1
while [ "$attempt" -le "$MAX_RETRIES" ]; do
    echo "         Attempt $attempt/$MAX_RETRIES..."
    rm -f "$ZIP_FILE"
    if curl -fSL --connect-timeout 30 --max-time 1800 -A "$UA" \
            -o "$ZIP_FILE" "$RELEASE_URL" 2>/dev/null; then
        if [ -s "$ZIP_FILE" ] && unzip -tqq "$ZIP_FILE" >/dev/null 2>&1; then
            download_ok=true
            break
        else
            echo "         ⚠️  Download incomplete or corrupt — will retry."
        fi
    else
        echo "         ⚠️  Download failed (URL unreachable or network error) — will retry."
    fi
    attempt=$((attempt + 1))
    [ "$attempt" -le "$MAX_RETRIES" ] && sleep 3
done

if [ "$download_ok" != true ]; then
    # Resilient refresh: if a usable cached copy already exists (this was a TTL/forced
    # refresh, not a first-ever fetch), keep the stale copy and continue rather than
    # blocking the run on a transient network/URL problem.
    if [ -f "$TARGET_DIR/index.md" ]; then
        echo ""
        echo "⚠️  Could not refresh the SAP Commerce release notes (download failed after"
        echo "   $MAX_RETRIES attempt(s): URL down, incomplete, or network error)."
        echo "   An existing cached update_releases/ copy is still available, but it may be"
        echo "   out of date — a recently published SAP release could be missing."
        echo "   Re-run with --refresh-notes once connectivity is restored to update it."
        echo "   FETCH_RELEASE_NOTES_MARKER: STALE_REUSED"
        exit 0
    fi
    echo ""
    echo "⚠️  Could not fetch the SAP Commerce release notes."
    echo "   The agent failed to download/extract the update_releases documentation bundle"
    echo "   from the SAP Help Portal after $MAX_RETRIES attempt(s) (the URL may be down, the"
    echo "   download may be incomplete, or a network error occurred)."
    echo ""
    echo "   The update cannot start without these release notes. Please check your network"
    echo "   connection and that the SAP Help Portal is reachable, then re-run /ccv2-update-start."
    echo "   If the URL has changed, update the release.notes.url key in config/project.properties."
    echo ""
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
fi

# ─── Extract ONLY the update_releases/ subtree ────────────────────────
# SAP's zip places it at the archive root (no wrapping top folder), so match 'update_releases/*'. The second pattern
# '*/update_releases/*' also covers a wrapped layout, should the packaging change.
mkdir -p "$EXTRACT_DIR"

# Untrusted-data hygiene: the archive comes from a configurable URL (project.properties)
# and could be tampered with (compromised config, MITM). Before extracting, reject any
# entry whose name contains a ".." path component or an absolute path — unzip honours
# those and would write outside $EXTRACT_DIR (path traversal into the plugin tree).
if unzip -Z1 "$ZIP_FILE" 2>/dev/null \
        | grep -Eq '(^|/)\.\.(/|$)|^/|^[A-Za-z]:'; then
    echo "⚠️  Downloaded archive contains unsafe (path-traversal/absolute) entry names —"
    echo "   refusing to extract."
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
fi

unzip -qq "$ZIP_FILE" 'update_releases/*' '*/update_releases/*' -d "$EXTRACT_DIR" >/dev/null 2>&1
unzip_rc=$?
# exit 0 = ok, 11 = one pattern matched nothing but others may have succeeded.
# Any other code is a real failure. The index.md check below is the true success gate.
if [ "$unzip_rc" -ne 0 ] && [ "$unzip_rc" -ne 11 ]; then
    echo "⚠️  Could not extract the update_releases/ subtree from the downloaded archive."
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
fi

# Defence in depth: confirm nothing landed outside the jailed extract dir (covers any
# traversal the name-listing check above could miss, e.g. symlink entries).
REAL_EXTRACT="$(cd "$EXTRACT_DIR" 2>/dev/null && pwd -P)"
while IFS= read -r f; do
    real_f="$(cd "$(dirname "$f")" 2>/dev/null && pwd -P)/$(basename "$f")"
    case "$real_f" in
        "$REAL_EXTRACT"/*) ;;
        *)
            echo "⚠️  Extracted file escaped the sandbox ($f) — aborting."
            echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
            exit 1
            ;;
    esac
done < <(find "$EXTRACT_DIR" \( -type f -o -type l \) 2>/dev/null)

# Locate the extracted update_releases/ dir (one level under the archive top folder).
SRC_DIR="$(find "$EXTRACT_DIR" -type d -name update_releases -path '*/update_releases' 2>/dev/null | head -1)"
if [ -z "$SRC_DIR" ] || [ ! -f "$SRC_DIR/index.md" ]; then
    echo "⚠️  Extracted archive did not contain update_releases/index.md as expected."
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
fi

# ─── Swap into place (crash-safe) ─────────────────────────────────────
# Rename the old cache aside first, then move the new copy in, then delete the old.
# This avoids a window where TARGET_DIR doesn't exist (a plain `rm -rf` then `mv`
# would leave no cache at all if the process is killed in between, breaking concurrent
# skill reads). If the move fails, the old cache is restored.
STALE=""
if [ -d "$TARGET_DIR" ]; then
    STALE="${TARGET_DIR}.stale.$$"
    rm -rf "$STALE"
    mv "$TARGET_DIR" "$STALE"
fi
if ! mv "$SRC_DIR" "$TARGET_DIR"; then
    # Restore the previous cache so we never leave the plugin without release notes.
    # Prefer a rename; if that also fails, fall back to a copy, so the old copy is
    # preserved in place either way. Never leave the .stale aside-dir orphaned.
    if [ -n "$STALE" ] && [ -d "$STALE" ] && [ ! -d "$TARGET_DIR" ]; then
        mv "$STALE" "$TARGET_DIR" 2>/dev/null \
            || cp -R "$STALE" "$TARGET_DIR" 2>/dev/null
    fi
    [ -n "$STALE" ] && rm -rf "$STALE" 2>/dev/null
    echo "⚠️  Could not move the extracted release notes into $TARGET_DIR."
    if [ -f "$TARGET_DIR/index.md" ]; then
        echo "   The previous cached copy has been kept in place."
    fi
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
fi
[ -n "$STALE" ] && rm -rf "$STALE" 2>/dev/null

if [ ! -f "$TARGET_DIR/index.md" ]; then
    echo "⚠️  Release notes install incomplete — index.md missing after move."
    rm -rf "$TARGET_DIR"
    echo "   FETCH_RELEASE_NOTES_MARKER: FAILED"
    exit 1
fi

# Normalize mtimes to "now" so the TTL reuse gate measures time-since-download, not
# the SAP bundle's build date. unzip preserves the archive's internal timestamps
# (all docs carry SAP's packaging time), which would otherwise make a freshly fetched
# copy look stale the instant it lands and trigger a needless re-fetch next run.
find "$TARGET_DIR" -exec touch {} + 2>/dev/null || touch "$TARGET_DIR" "$TARGET_DIR/index.md"

DOC_COUNT="$(find "$TARGET_DIR" -type f -name '*.md' 2>/dev/null | wc -l | tr -d ' ')"
echo "      ✅ Release notes ready: $TARGET_DIR ($DOC_COUNT markdown docs)"

# ─── New-release detection (set comparison) ───────────────────────────
# Compare the freshly fetched release set against what the cache held before this
# fetch. Report any jdk21.N present now but absent before. On a first-ever fetch
# CACHED_RELEASES is empty, so nothing is reported as "new" (correct — there was no
# prior baseline to be newer than).
NEW_RELEASES_SET="$(release_set "$TARGET_DIR/index.md")"
if [ -n "$CACHED_RELEASES" ]; then
    ADDED="$(comm -13 <(printf '%s\n' "$CACHED_RELEASES") <(printf '%s\n' "$NEW_RELEASES_SET") 2>/dev/null)"
    if [ -n "$ADDED" ]; then
        ADDED_LIST="$(printf '%s\n' "$ADDED" | sed 's/^/2211-jdk21./' | paste -sd', ' -)"
        echo "      🆕 New SAP release(s) now available in the notes: $ADDED_LIST"
        echo "         FETCH_RELEASE_NOTES_MARKER: NEW_RELEASES=$(printf '%s' "$ADDED" | paste -sd',' -)"
    else
        echo "      ℹ️  No new releases since the previous copy (refreshed in place)."
    fi
fi
exit 0
