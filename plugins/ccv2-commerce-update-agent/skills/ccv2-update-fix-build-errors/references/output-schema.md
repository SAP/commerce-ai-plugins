# Output Schema — ccv2-update-fix-build-errors

## Full Output JSON

```json
{
  "errorsFixed": 456,
  "errorsRemaining": 12,
  "fixesByCategory": {
    "import_error": 234,
    "symbol_not_found": 123,
    "compilation_error": 45,
    "dependency_error": 54,
    "annotation_error": 8,
    "spring_config_error": 2,
    "deprecated_api": 5,
    "unknown": 0
  },
  "manualReviewRequired": [
    {
      "file": "/custom/myext/src/ComplexClass.java",
      "line": 150,
      "error": "Complex Spring configuration issue",
      "reason": "Requires architectural decision",
      "suggestion": "Review @Bean configuration for circular dependency"
    }
  ],
  "journalEntry": {
    "summary": "Fixed <errorsFixed>/<totalErrors> build errors across <N> categories. <errorsRemaining> flagged for manual review.",
    "documentationConsulted": [
      "UPDATE_ANALYSIS.md §2, §5, §18 (build error patterns)",
      "buildResult from ccv2-update-build-sap-commerce"
    ],
    "decisions": [
      "Applied strategies in fixability order: import_error (95%) → symbol_not_found (80%) → dependency_error (70%) → ... → unknown (10%).",
      "Flagged <N> spring_config_error items for manual review — architectural decisions needed."
    ],
    "problems": [
      {
        "error": "<N> unknown-category errors could not be auto-fixed",
        "rootCause": "Error pattern didn't match any category regex.",
        "fix": "Listed in manualReviewRequired with file/line/suggestion for user review."
      }
    ]
  }
}
```

## Quick Reference

| Category | Auto-Fix Rate | Strategy |
|----------|---------------|----------|
| `import_error` | 95% | Add missing imports (package mapping doc-derived from plan.customCodeIssues) |
| `symbol_not_found` | 80% | Add missing imports based on symbol (lookup via plan.customCodeIssues) |
| `dependency_error` | 70% | Update pom.xml/gradle (bumps doc-derived from plan.dependencyChanges) |
| `annotation_error` | 60% | Fix annotation syntax/imports (doc-derived) |
| `spring_config_error` | 40% | Update Spring configs (limited) |
| `deprecated_api` | 50% | Replace with new API (case-by-case) |
| `compilation_error` | 30% | Context-specific fixes |
| `unknown` | 10% | Flag for manual review |
| `manual_review_binary` | 0% | **Never auto-fix.** Root cause is a compiled `.class` or a non-public jar — comment the failing usage, add a manual-review TODO (see phase-ccv2-update-fix-build-errors-0) |
