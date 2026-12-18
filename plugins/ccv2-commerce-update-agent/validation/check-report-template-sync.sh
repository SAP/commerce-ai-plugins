#!/usr/bin/env bash
# check-report-template-sync.sh — assert reports/_TEMPLATE.md and the report
# structure embedded in skills/ccv2-update-generate-documentation/SKILL.md stay in sync.
#
# Usage:
#   validation/check-report-template-sync.sh        # exit 0 = in sync, 1 = drift
#
# The script is read-only. It compares the authoritative H2 section list in two
# places that must agree (the hand-sync contract documented in _TEMPLATE.md):
#   A. The `orderedSections` array in ccv2-update-generate-documentation/SKILL.md
#      (what the pipeline actually emits).
#   B. The `## ` headings inside the fenced report-template example in that same
#      skill (the human-facing copy of the structure).
#   C. The `## ` headings in reports/_TEMPLATE.md (the standalone reference).
#
# All three H2 lists must be identical, in the same order. Subsection (`### `)
# drift is intentionally NOT checked — the Solr cases and token style ({count}
# vs {{token}}) legitimately differ between the runtime skill and the reference.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SKILL="$ROOT/skills/ccv2-update-generate-documentation/SKILL.md"
TEMPLATE="$ROOT/reports/_TEMPLATE.md"

fail() { echo "❌ $*" >&2; exit 1; }

[ -f "$SKILL" ]    || fail "missing $SKILL"
[ -f "$TEMPLATE" ] || fail "missing $TEMPLATE"

# A. orderedSections = the quoted strings between `const orderedSections = [` and `];`
list_ordered_sections() {
  sed -n "/const orderedSections = \[/,/\];/p" "$SKILL" \
    | grep -oE "'[^']+'" \
    | sed "s/^'//; s/'$//"
}

# B. H2 headings inside the fenced report-template example (between the
#    "### Report Template" doc heading and the "### Section Renderers" doc heading).
list_skill_block_h2() {
  sed -n "/^### Report Template/,/^### Section Renderers/p" "$SKILL" \
    | grep -E "^## " | sed "s/^## //; s/[[:space:]]*$//"
}

# C. H2 headings in the standalone reference (skip the leading how-to HTML comment —
#    grep for lines starting exactly with "## ").
list_template_h2() {
  grep -E "^## " "$TEMPLATE" | sed "s/^## //; s/[[:space:]]*$//"
}

A="$(list_ordered_sections)"
B="$(list_skill_block_h2)"
C="$(list_template_h2)"

echo "orderedSections : $(echo "$A" | wc -l | tr -d ' ') sections"
echo "skill template  : $(echo "$B" | wc -l | tr -d ' ') H2"
echo "_TEMPLATE.md    : $(echo "$C" | wc -l | tr -d ' ') H2"

status=0
if ! diff <(echo "$A") <(echo "$B") >/dev/null; then
  echo "--- orderedSections (<) vs skill template block (>) ---"
  diff <(echo "$A") <(echo "$B") || true
  status=1
fi
if ! diff <(echo "$A") <(echo "$C") >/dev/null; then
  echo "--- orderedSections (<) vs reports/_TEMPLATE.md (>) ---"
  diff <(echo "$A") <(echo "$C") || true
  status=1
fi

if [ "$status" -eq 0 ]; then
  echo "✅ report template in sync (H2 section set + order identical across all three)"
else
  echo "❌ report template DRIFT — reconcile the lists above (see the SYNC NOTE in reports/_TEMPLATE.md)" >&2
fi
exit "$status"
