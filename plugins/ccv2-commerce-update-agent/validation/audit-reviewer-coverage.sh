#!/usr/bin/env bash
# audit-reviewer-coverage.sh — summarize reviewer-ledger.jsonl for a run.
#
# Usage:
#   validation/audit-reviewer-coverage.sh                       # auto-detect current run from .claude/RUN_ID
#   validation/audit-reviewer-coverage.sh <runId>               # audit a specific run
#   validation/audit-reviewer-coverage.sh --ledger <path>       # audit an explicit ledger file
#
# The script is read-only — it never mutates the ledger.
#
# Shipped scope (issue #48 Part 1 — review-in-subagent pattern wired at 6 call sites):
#   - plan_approval (ccv2-update-analyze-commerce-codebase)                — exactly 1
#   - work_validation (ccv2-update-transform-dynamic)                      — one per release with work in ccv2-update-transform-dynamic
#   - work_validation (ccv2-update-apply-guardrail-transformations)        — exactly 1 (ccv2-update-apply-guardrail-transformations)
#   - work_validation (ccv2-update-fix-build-errors)                       — one per ccv2-update-build-sap-commerce iteration
#   - work_validation (ccv2-update-fix-updatesystem-errors)                — one per ant updatesystem step iteration
#   - runtime_fix_approval (runtime-smoke-test-analysis role)  — one per ccv2-update-orchestrator:runtime-validation iteration with failures
#   - work_validation (ccv2-update-fix-runtime-errors)                     — one per ccv2-update-orchestrator:runtime-validation iteration that implements
#
# This audit cannot derive the exact expected counts for the per-iteration
# orchestrator stages (ccv2-update-transform-dynamic, ccv2-update-build-sap-commerce,
# the ant updatesystem step, ccv2-update-orchestrator:runtime-validation) without
# CHECKPOINT.json (phase-result aggregator). It performs TWO levels of check:
#   1. Hard: ccv2-update-analyze-commerce-codebase MUST have exactly 1 plan_approval line.
#   2. Soft: each known caller type SHOULD appear at least once; the script
#      lists which callers it saw and which are absent, so a human can
#      cross-check against the actual phase counts.

set -euo pipefail

LEDGER=""
RUN_ID=""

while [ $# -gt 0 ]; do
  case "$1" in
    --ledger)
      LEDGER="$2"
      shift 2
      ;;
    -h|--help)
      sed -n '2,25p' "$0"
      exit 0
      ;;
    *)
      RUN_ID="$1"
      shift
      ;;
  esac
done

if [ -z "$LEDGER" ]; then
  if [ -z "$RUN_ID" ]; then
    if [ ! -f ".claude/RUN_ID" ]; then
      echo "❌ No run id provided and .claude/RUN_ID not found."
      echo "   Pass a runId as the first arg, or --ledger <path>."
      exit 2
    fi
    RUN_ID="$(tr -d '[:space:]' < .claude/RUN_ID)"
  fi
  LEDGER=".claude/run-history/${RUN_ID}/reviewer-ledger.jsonl"
fi

if ! command -v jq >/dev/null 2>&1; then
  echo "❌ jq is required (brew install jq)."
  exit 2
fi

echo "=== Reviewer ledger audit ==="
echo "ledger: $LEDGER"
if [ ! -f "$LEDGER" ]; then
  echo ""
  echo "⚠️  Ledger file not found."
  echo "   Expected at: $LEDGER"
  echo "   This means no work skill invoked ccv2-update-reviewer during this run."
  echo "   At minimum, ccv2-update-analyze-commerce-codebase MUST invoke it with reviewType=plan_approval."
  exit 1
fi

TOTAL=$(wc -l < "$LEDGER" | tr -d '[:space:]')
echo "lines: $TOTAL"
echo ""

# Normalize schema drift: subagents sometimes write `callerSkill`/`timestamp`
# while orchestrator reconstruction writes `caller`/`ts`. Treat them as aliases.
# Define a jq helper that reads either shape.
NORMALIZE='{
  ts: (.timestamp // .ts),
  callerSkill: (.callerSkill // .caller),
  phase, reviewType, verdict, canProceed
}'

echo "--- by callerSkill ---"
jq -r "$NORMALIZE | .callerSkill" "$LEDGER" | sort | uniq -c | sort -rn

echo ""
echo "--- by (phase, reviewType) ---"
jq -r "$NORMALIZE | \"\(.phase)\t\(.reviewType)\"" "$LEDGER" | sort | uniq -c | sort -rn

echo ""
echo "--- by verdict ---"
jq -r "$NORMALIZE | .verdict" "$LEDGER" | sort | uniq -c | sort -rn

echo ""
echo "--- canProceed ---"
jq -r "$NORMALIZE | .canProceed | tostring" "$LEDGER" | sort | uniq -c | sort -rn

echo ""
echo "--- lines in order ---"
jq -c "$NORMALIZE" "$LEDGER"

echo ""
echo "=== Expected coverage (shipped scope — 6 self-review call sites) ==="

STATUS=0

# Hard check: analyze MUST have exactly one plan_approval line.
EXPECTED_PLAN=1
GOT_PLAN=$(jq -s "[.[] | $NORMALIZE | select(.callerSkill==\"ccv2-update-analyze-commerce-codebase\" and .reviewType==\"plan_approval\")] | length" "$LEDGER")
echo ""
echo "[HARD] plan_approval from ccv2-update-analyze-commerce-codebase: expected=$EXPECTED_PLAN, got=$GOT_PLAN"
if [ "$GOT_PLAN" -lt "$EXPECTED_PLAN" ]; then
  echo "  ❌ MISSING — ccv2-update-analyze-commerce-codebase did not self-review the plan."
  STATUS=1
elif [ "$GOT_PLAN" -gt "$EXPECTED_PLAN" ]; then
  echo "  ⚠️  More than expected ($GOT_PLAN). Either analyze ran twice, or the skill is calling the reviewer in a loop."
  STATUS=1
else
  echo "  ✅ OK"
fi

# Soft check: each known caller SHOULD appear at least once in a full run.
# (A partial run that errors out before ccv2-update-transform-dynamic will miss some callers — that's
# expected, hence SOFT. We list which were seen and which are absent, so a
# human can cross-check vs the phase counts in CHECKPOINT.json / RUN_JOURNAL.)
EXPECTED_CALLERS=(
  "ccv2-update-analyze-commerce-codebase"
  "ccv2-update-transform-dynamic"
  "ccv2-update-apply-guardrail-transformations"
  "ccv2-update-fix-build-errors"
  "ccv2-update-fix-updatesystem-errors"
  "runtime-smoke-test-analysis"  # role label for the ccv2-update-orchestrator:runtime-validation analysis subagent (inline prompt, no SKILL.md)
  "ccv2-update-fix-runtime-errors"
)

echo ""
echo "[SOFT] At least one line per known caller:"
for caller in "${EXPECTED_CALLERS[@]}"; do
  COUNT=$(jq -s "[.[] | $NORMALIZE | select(.callerSkill==\"$caller\")] | length" "$LEDGER")
  if [ "$COUNT" -ge 1 ]; then
    echo "  ✅ $caller: $COUNT line(s)"
  else
    echo "  ⚠️  $caller: 0 lines (either the run didn't reach this phase, or self-review was skipped)"
  fi
done

# Count lines whose caller is NOT in the known set — these are either role
# labels for new callers or genuinely unexpected.
KNOWN_JSON='["ccv2-update-analyze-commerce-codebase","ccv2-update-transform-dynamic","ccv2-update-apply-guardrail-transformations","ccv2-update-fix-build-errors","ccv2-update-fix-updatesystem-errors","runtime-smoke-test-analysis","ccv2-update-fix-runtime-errors"]'
UNKNOWN=$(jq -s "[.[] | $NORMALIZE | select(.callerSkill as \$c | $KNOWN_JSON | index(\$c) | not)] | length" "$LEDGER")
if [ "$UNKNOWN" -gt 0 ]; then
  echo ""
  echo "ℹ️  $UNKNOWN line(s) with unknown callerSkill (not in the shipped-set):"
  jq -c -s "[.[] | $NORMALIZE | select(.callerSkill as \$c | $KNOWN_JSON | index(\$c) | not)] | .[]" "$LEDGER"
fi

# canProceed must always be boolean (never null). Flag lines that violate.
NULL_CANPROCEED=$(jq -s "[.[] | $NORMALIZE | select(.canProceed == null)] | length" "$LEDGER")
if [ "$NULL_CANPROCEED" -gt 0 ]; then
  echo ""
  echo "⚠️  $NULL_CANPROCEED line(s) with canProceed=null — contract requires boolean. Lines:"
  jq -c -s "[.[] | $NORMALIZE | select(.canProceed == null)] | .[]" "$LEDGER"
  STATUS=1
fi

echo ""
echo "=== Enforcement grep (static) ==="
ORCH_PATH="skills/ccv2-update-orchestrator/SKILL.md"
if [ -f "$ORCH_PATH" ]; then
  # Count real spawn sites: "Use skill: ccv2-update-reviewer" lines that are NOT
  # (a) the self-references in the enforcement rule itself (two documentary bullets), or
  # (b) the inline-prompt instruction at Step 6 of the ccv2-update-orchestrator:runtime-validation analysis subagent
  #     (that's instructing the SUBAGENT to call the reviewer, not the orchestrator).
  ORCH_HITS_TOTAL=$(grep -c "Use skill: ccv2-update-reviewer" "$ORCH_PATH" || echo 0)
  # Allow-list: 2 documentary bullets (both appear in the enforcement paragraph)
  # + 1 Step 6 inline prompt. Anything beyond that is a real spawn.
  ALLOWED=3
  echo "'Use skill: ccv2-update-reviewer' total hits in orchestrator SKILL.md: $ORCH_HITS_TOTAL (allowed: $ALLOWED — 2 doc self-references + runtime-validation Step 6 inline prompt)"
  if [ "$ORCH_HITS_TOTAL" -gt "$ALLOWED" ]; then
    echo "  ❌ Orchestrator spawns ccv2-update-reviewer directly — review-in-subagent pattern violated."
    STATUS=1
  else
    echo "  ✅ OK (no direct Agent() spawns of ccv2-update-reviewer from orchestrator)"
  fi
else
  echo "⚠️  Orchestrator SKILL.md not found at $ORCH_PATH — skipping enforcement grep."
fi

exit $STATUS
