#!/usr/bin/env bash
# assert-no-legacy-concepts.sh — fail if any removed/legacy architecture concept survives
# as LIVE text in the ccv2-update-* skills (SKILL.md + references/*.md).
#
# Usage:
#   validation/assert-no-legacy-concepts.sh      # exit 0 = clean, 1 = a legacy concept leaked
#
# WHY: the any-to-any refactor removed the fast-path typed buckets, the in-memory plan slicer,
# risk/effort heuristics, the tomcat-ssl-connector category tag, and all hardcoded version-
# specific transformation rules. Detection is now a single doc-driven channel. This guard stops
# any of those concepts creeping back when a skill file is edited — the check PR #363 lacked.
#
# It is deliberately conservative: a line that MENTIONS a banned token is allowed ONLY when it
# also carries a historical/negation marker (removed, replaces, legacy, no longer, former,
# previously, "not emit", "doc-derived", "why doc-derived", etc.) — i.e. prose explaining that
# the thing is gone. A live reference (a real code read/emit) has no such marker and fails.
#
# Read-only. Scans skills/ and the report template.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Banned tokens that must never appear as LIVE references again.
BANNED=(
  'javaxToJakartaChanges'
  'spring6Changes'
  'springSecurityChanges'
  'filterPlanByRelease'
  'JSON.stringify(releasePlan)'
  "category === 'tomcat-ssl-connector'"
  'symbolToPackage'
  'riskAssessment'
  'estimatedEffort'
  # Removed analyzer mechanisms — any reference describing these as live is stale, since
  # the analyzer has 0 occurrences of them (SSL is now detected by the phase-5.6 sweep).
  "mandated('tomcatSsl')"
  'phase-ccv2-update-analyze-commerce-codebase-4.5'
)

# Stale-narrative phrasings (regex). These describe a removed mechanism as live without
# naming a banned literal, so the fixed-string pass above misses them. Still subject to the
# EXEMPT_RE negation allow-list below. (The removed phase-4.5 detector and the
# `category === 'tomcat-ssl-connector'` literal are caught as fixed-string tokens above;
# here we only catch the "a tomcat-ssl-connector entry is the trigger" narrative.)
BANNED_RE=(
  'tomcat-ssl-connector entry'
)

# A line is EXEMPT (allowed) if it carries one of these historical/negation markers — the
# prose that documents the removal, or a scoped source-doc-layout exception. Case-insensitive.
EXEMPT_RE='removed|replaces|replaced|legacy|no longer|former|formerly|previously|instead of|deprecated|do not|does not|never|not emit|no in-skill|no hardcoded|doc-derived|why doc-derived|historical|post fast-path|fast-path removal|zombie|generation-source-layout'

SCAN_PATHS=( "skills" "reports/_TEMPLATE.md" )

fail=0
for token in "${BANNED[@]}"; do
  # Fixed-string match for the token across scanned markdown; filter out exempt lines.
  while IFS= read -r hit; do
    [ -z "$hit" ] && continue
    # hit format: path:lineno:content
    content="${hit#*:*:}"
    if printf '%s' "$content" | grep -qiE "$EXEMPT_RE"; then
      continue   # explanatory/historical mention — allowed
    fi
    if [ "$fail" -eq 0 ]; then
      echo "❌ Legacy concept(s) leaked as live references:" >&2
    fi
    echo "   [$token] $hit" >&2
    fail=1
  done < <(grep -rnF --include='*.md' "$token" "${SCAN_PATHS[@]}" 2>/dev/null || true)
done

# Regex-based stale-narrative pass (same EXEMPT_RE allow-list).
for rx in "${BANNED_RE[@]}"; do
  while IFS= read -r hit; do
    [ -z "$hit" ] && continue
    content="${hit#*:*:}"
    if printf '%s' "$content" | grep -qiE "$EXEMPT_RE"; then
      continue
    fi
    if [ "$fail" -eq 0 ]; then
      echo "❌ Legacy concept(s) leaked as live references:" >&2
    fi
    echo "   [/$rx/] $hit" >&2
    fail=1
  done < <(grep -rniE --include='*.md' "$rx" "${SCAN_PATHS[@]}" 2>/dev/null || true)
done

# Hardcoded release-generation used as a RULE (not an illustrative example). We allow the
# literal in prose examples, but flag it inside a template-literal tag construction
# `2211-jdk21.${...}` — that is the hardcode the refactor eliminated in favor of
# deriveBaseFromTarget().
while IFS= read -r hit; do
  [ -z "$hit" ] && continue
  content="${hit#*:*:}"
  # Honor the same exempt markers — a GENERATION-SOURCE-LAYOUT line is the bundle's real
  # source-doc key layout, not a transformation rule.
  if printf '%s' "$content" | grep -qiE "$EXEMPT_RE"; then
    continue
  fi
  if [ "$fail" -eq 0 ]; then
    echo "❌ Legacy concept(s) leaked as live references:" >&2
  fi
  echo "   [hardcoded 2211-jdk21 tag construction] $hit" >&2
  fail=1
done < <(grep -rnF --include='*.md' '2211-jdk21.${' skills 2>/dev/null || true)

if [ "$fail" -ne 0 ]; then
  echo "" >&2
  echo "Each line above references an architecture concept the any-to-any refactor removed." >&2
  echo "If a mention is genuinely historical, phrase it with a negation/removal marker." >&2
  exit 1
fi

echo "✅ No legacy fast-path / typed-bucket / hardcoded-rule concepts leaked as live references"
exit 0
