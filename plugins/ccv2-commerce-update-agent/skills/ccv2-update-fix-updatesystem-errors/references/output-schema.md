# Output Schema — ccv2-update-fix-updatesystem-errors

## Full Output JSON

```json
{
  "iteration": 3,
  "errorsAnalyzed": 2,
  "fixesApplied": [
    {
      "errorType": "TYPE_SYSTEM_CONFLICT",
      "error": "Type 'Product' has conflicting attribute definitions",
      "rootCause": "Custom extension redefines existing 'code' attribute with different type",
      "fix": {
        "description": "Remove conflicting attribute redefinition from items.xml",
        "files": ["customextension/resources/customextension-items.xml"],
        "changes": "Removed duplicate 'code' attribute from CustomProduct",
        "strategy": "type_system_conflict_resolution"
      },
      "applied": true,
      "commit": "def456abc"
    }
  ],
  "updatesystemSucceeded": false,
  "nextIteration": {
    "shouldRetry": true,
    "estimatedSuccess": 70,
    "reasoning": "Fixed major type system conflict, retry likely to succeed"
  },
  "manualReviewItems": [
    {
      "id": "updatesystem-error-essential-data-user-impex",
      "error": "Essential data import failed: user.impex line 45",
      "requiresManualReview": true,
      "reason": "Impex syntax error - needs manual correction",
      "suggestion": "Correct the ImpEx syntax at user.impex line 45, then re-run the ant updatesystem step (ccv2-update-orchestrator)",
      "priority": "high"
    }
  ],
  "journalEntry": {
    "summary": "Iteration <N>: analyzed <errorsAnalyzed> updatesystem errors, applied <fixesApplied.length> fixes, <manualReviewItems.length> require manual review. updatesystem <succeeded|failed>.",
    "documentationConsulted": [
      "UPDATE_ANALYSIS.md §14 (type system / essential data)",
      "<logDir>/updatesystem.log",
      "updatesystemResult from prior ant updatesystem invocation"
    ],
    "decisions": [
      "Applied fixes in category order by fixability: MISSING_TYPE_DEPENDENCY (80%) → TYPE_SYSTEM_CONFLICT (70%) → ESSENTIAL_DATA_IMPORT_ERROR (60%) → ... → CIRCULAR_TYPE_DEPENDENCY (30%).",
      "For type system conflicts, resolved via items.xml edit; NEVER via 'ant initialize' — per CLAUDE.md database safety rule.",
      "For essential data changes, routed via patch extension @SystemSetup — no loose ImpEx files."
    ],
    "problems": [
      {
        "error": "<errorType>: <error>",
        "rootCause": "<rootCause>",
        "fix": "<what was done in the patch extension or items.xml>"
      }
    ]
  }
}
```

## Error Categories & Fix Strategies

| Category | Auto-Fix Rate | Strategy |
|----------|---------------|----------|
| `TYPE_SYSTEM_CONFLICT` | 70% | Remove conflicting attribute, fix deployment order |
| `MISSING_TYPE_DEPENDENCY` | 80% | Add parent type, fix type hierarchy |
| `ESSENTIAL_DATA_IMPORT_ERROR` | 60% | Fix impex syntax, add missing data |
| `SCHEMA_UPDATE_ERROR` | 50% | Fix column types, add missing indexes |
| `INITIALIZATION_SCRIPT_ERROR` | 40% | Fix Groovy/BSH scripts |
| `CIRCULAR_TYPE_DEPENDENCY` | 30% | Reorder type definitions |
