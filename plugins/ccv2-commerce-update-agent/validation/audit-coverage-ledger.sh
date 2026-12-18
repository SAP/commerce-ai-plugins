#!/usr/bin/env bash
# audit-coverage-ledger.sh — per-release detection→application coverage reconciliation.
#
# Usage:
#   validation/audit-coverage-ledger.sh [commerce-root]
#     commerce-root defaults to $PWD. Reads update-artifacts/ under it.
#
# WHY: "works for all update ranges" requires that a within-JDK release producing zero changes
# is a PROVEN zero, not a silent miss. The analyzer emits summary.coverageLedger[] per release
# (docsScanned / candidatesDerived / scanned / hits). The transform engine returns per-release
# rulesDerived / rulesApplied / manualReview. This script joins the two sides per release so an
# incomplete-coverage release surfaces as a NUMBER, not a silent fallthrough.
#
# Data sources (best-effort — the join degrades gracefully when a side is absent):
#   - SHARED  update-artifacts/transformation-plan.json          → summary.coverageLedger[]
#   - PER-RELEASE  update-artifacts/transformation-plan-<tag>.json → customCodeIssues count
#   - OPTIONAL  update-artifacts/transform-workreports.jsonl       → one {release,rulesDerived,
#                 rulesApplied,manualReview} line per release, if the orchestrator wrote it.
#
# Exit codes:
#   0 — reconciliation printed; no hard inconsistency
#   1 — missing/invalid shared plan
#   3 — a hard inconsistency (a release with docs scanned + candidates derived but NO plan
#       items AND no manualReview — i.e. a candidate silently vanished)
#
# Read-only.

set -euo pipefail

ROOT="${1:-$PWD}"
ARTIFACTS="$ROOT/update-artifacts"
SHARED="$ARTIFACTS/transformation-plan.json"
WORKREPORTS="$ARTIFACTS/transform-workreports.jsonl"   # optional

if [[ ! -f "$SHARED" ]]; then
  echo "FAIL: shared plan not found: $SHARED" >&2
  exit 1
fi
if ! python3 -I -c "import json,sys; json.load(open(sys.argv[1]))" "$SHARED" 2>/dev/null; then
  echo "FAIL: shared plan is not valid JSON: $SHARED" >&2
  exit 1
fi

python3 -I - "$SHARED" "$ARTIFACTS" "$WORKREPORTS" <<'PYEOF'
import json, os, sys

shared_path, artifacts, workreports_path = sys.argv[1], sys.argv[2], sys.argv[3]
shared = json.load(open(shared_path, encoding='utf-8'))
summary = shared.get('summary') or {}
ledger = summary.get('coverageLedger') or []

# Optional transform-side work reports: {release, rulesDerived, rulesApplied, manualReview(count or list)}
work = {}
if os.path.isfile(workreports_path):
    for line in open(workreports_path, encoding='utf-8'):
        line = line.strip()
        if not line:
            continue
        try:
            r = json.loads(line)
        except Exception:
            continue
        rel = r.get('release')
        if not rel:
            continue
        mr = r.get('manualReview')
        mr_count = len(mr) if isinstance(mr, list) else (mr or 0)
        work[rel] = {
            'rulesDerived': r.get('rulesDerived', 0),
            'rulesApplied': r.get('rulesApplied', 0),
            'manualReview': mr_count,
        }

def per_release_cci(tag):
    p = os.path.join(artifacts, f'transformation-plan-{tag}.json')
    if not os.path.isfile(p):
        return None
    try:
        d = json.load(open(p, encoding='utf-8'))
    except Exception:
        return None
    return len(d.get('customCodeIssues') or [])

if not ledger:
    print("WARN: no summary.coverageLedger[] in shared plan — cannot reconcile (analysis may predate the ledger).")
    sys.exit(0)

print(f"{'release':<20} {'docs':>4} {'cand':>5} {'scan':>5} {'hits':>5} {'planCCI':>8} {'applied':>8} {'manual':>7}  verdict")
print("-" * 86)

hard_fail = []
for e in ledger:
    rel   = str(e.get('release', '?'))
    docs  = e.get('docsScanned', 0)
    cand  = e.get('candidatesDerived', 0)
    scan  = e.get('scanned', 0)
    hits  = e.get('hits', 0)
    cci   = per_release_cci(rel)
    w     = work.get(rel, {})
    applied = w.get('rulesApplied', '-')
    manual  = w.get('manualReview', '-')
    cci_disp = '-' if cci is None else cci

    # Verdict heuristic:
    #   - docs==0            → release has no bundled docs; nothing to detect (OK, informational)
    #   - cand>0 & hits==0   → candidates derived but none matched the codebase (OK: proven zero)
    #   - hits>0 & cci==0    → a sweep hit produced no plan item AND (if known) no manualReview
    #                          → candidate silently vanished → HARD FAIL
    verdict = 'ok'
    if docs == 0:
        verdict = 'no-docs'
    elif hits == 0:
        verdict = 'proven-zero'
    elif cci is not None and cci == 0 and (manual in ('-', 0)):
        verdict = 'SILENT-GAP'
        hard_fail.append(rel)

    print(f"{rel:<20} {docs:>4} {cand:>5} {scan:>5} {hits:>5} {str(cci_disp):>8} {str(applied):>8} {str(manual):>7}  {verdict}")

print("-" * 86)
if not work:
    print("note: no transform-workreports.jsonl found — 'applied'/'manual' columns unavailable;")
    print("      detection-side reconciliation only. Provide the file for a full detected→applied join.")

if hard_fail:
    print(f"\nFAIL: {len(hard_fail)} release(s) had coverage-sweep hits that produced neither a plan item "
          f"nor a manual-review entry (silent gap): {', '.join(hard_fail)}", file=sys.stderr)
    sys.exit(3)

print("\nRESULT: coverage reconciliation OK (no silent gaps detected)")
PYEOF
