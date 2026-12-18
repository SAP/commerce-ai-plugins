#!/usr/bin/env bash
# assert-segmentsof-identity.sh — compare the canonical Markdown segmenter against its copy.
#
# Usage:
#   validation/assert-segmentsof-identity.sh            # report drift (warn-only by default)
#   STRICT=1 validation/assert-segmentsof-identity.sh   # exit 1 on any drift
#
# WHY: ccv2-update-transform-dynamic holds the CANONICAL segmenter (`segmentsOf`); ccv2-update-
# analyze-commerce-codebase carries a copy (named `stripDita`) that must emit the SAME {tag,text}
# segments so the Phase 5.6 coverage sweep and the transform engine agree on how a release doc is
# tokenized. The reviewer is instructed to assert this by eye; this script makes drift visible.
#
# The two functions are intentionally compared with their NAMES normalized (the copy is named
# stripDita, the canonical segmentsOf) — the invariant is identical LOGIC, not identical headers.
#
# NOTE: default is WARN-ONLY. The two bodies carry a known pre-existing divergence that predates
# the any-to-any refactor; promote to STRICT=1 (hard fail) once they are reconciled. The check is
# read-only either way.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CANON="$ROOT/skills/ccv2-update-transform-dynamic/references/implementation.md"
COPY="$ROOT/skills/ccv2-update-analyze-commerce-codebase/references/implementation.md"
STRICT="${STRICT:-0}"

fail() { echo "❌ $*" >&2; exit 1; }

[ -f "$CANON" ] || fail "missing canonical file: $CANON"
[ -f "$COPY" ]  || fail "missing copy file: $COPY"

# Extract a named function body (brace-balanced) from a file and normalize: strip trailing
# whitespace, and rename the function identifier to a common placeholder so the header name
# difference (segmentsOf vs stripDita) is not counted as drift.
extract_fn() {
  python3 -I - "$1" "$2" <<'PYEOF'
import sys, re
path, fname = sys.argv[1], sys.argv[2]
text = open(path, encoding='utf-8').read()
m = re.search(r'function\s+' + re.escape(fname) + r'\s*\(', text)
if not m:
    sys.stderr.write(f"{fname} not found in {path}\n"); sys.exit(2)
i = text.index('{', m.start())
depth = 0; end = None
for j in range(i, len(text)):
    if text[j] == '{': depth += 1
    elif text[j] == '}':
        depth -= 1
        if depth == 0: end = j + 1; break
if end is None:
    sys.stderr.write("unbalanced braces\n"); sys.exit(3)
body = text[m.start():end]
body = body.replace(fname, 'SEGMENTER', 1)           # normalize the function name
body = "\n".join(line.rstrip() for line in body.splitlines())
sys.stdout.write(body)
PYEOF
}

CANON_BODY="$(extract_fn "$CANON" segmentsOf)" || fail "could not extract segmentsOf from canonical $CANON"
COPY_BODY="$(extract_fn "$COPY" stripDita)"    || fail "could not extract stripDita from copy $COPY"

if [ "$CANON_BODY" = "$COPY_BODY" ]; then
  echo "✅ segmenter logic is identical across analyze (stripDita) ↔ transform-dynamic (segmentsOf)"
  exit 0
fi

echo "⚠️  segmenter DRIFT between:" >&2
echo "   canonical: $CANON (segmentsOf)" >&2
echo "   copy:      $COPY (stripDita)" >&2
echo "--- diff (canonical → copy, names normalized) ---" >&2
diff <(printf '%s' "$CANON_BODY") <(printf '%s' "$COPY_BODY") >&2 || true
echo "Fix: make the identical edit in BOTH (canonical is transform-dynamic's segmentsOf)." >&2

if [ "$STRICT" = "1" ]; then
  exit 1
fi
echo "(warn-only — set STRICT=1 to fail on drift once the two are reconciled)" >&2
exit 0

