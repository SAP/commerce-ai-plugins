# Output schema, git commit & return format

Load this when you need the full Input field list, the Output JSON shape, the
mandatory git-commit snippet, or the final Return Format.

## Input

- **codebasePath**: Path to customer custom code (`/bin/custom`)
- **commerceRoot**: Path to SAP Commerce root (used to read `upgrade-artifacts/transformation-plan.json` and for git operations).
- **transformationPlan**: The transformation plan JSON (passed inline from the orchestrator)
- **transformResults**: Array of per-release results from ccv2-update-transform-dynamic (used for Solr provenance dedup)
- **upgradeType** / **updateType**: `"MAJOR"` or `"MINOR"`

## Output

```json
{
  "filesModified": 8,
  "changesApplied": 12,
  "errors": [],
  "gitCommits": ["abc123def"],
  "summary": {
    "customCodeIssuesResolved": 5,
    "newPatternChanges": 3,
    "versionSpecificFixes": 2,
    "manualReviewRequired": 2
  },
  "unhandledItems": [
    {
      "file": "/bin/custom/myext/src/SomeClass.java",
      "issue": "Cannot determine upgrade path for custom Charon usage",
      "changeType": "unknown"
    }
  ],
  "manualReviewItems": [
    {
      "id": "remaining-<category>-<filename-slug>",
      "file": "<path>",
      "reason": "<why it needs manual review>",
      "suggestion": "<what to do>",
      "priority": "high|medium|low"
    }
  ]
}
```

## Git Commit (MANDATORY)

Every transformation MUST be committed to git.

```javascript
// Read run ID from .claude/RUN_ID (created by the orchestrator); falls back to 'unknown'
let runId = 'unknown';
try {
  const runIdContent = await read('.claude/RUN_ID');
  runId = runIdContent.split('\n')[0]?.trim() || 'unknown';
} catch (e) {
  // Not in a run branch - the orchestrator should have passed RUN_ID in the prompt
}

await bash({
  command: `cd ${codebasePath} && git add -A && git commit -m "[Commerce Update run-${runId}] Guardrail: ${changesApplied} catch-all changes" && git rev-parse HEAD`
});
const commitResult = await bash({ command: 'git rev-parse HEAD' });
const gitCommits = [commitResult.stdout.trim()];
```

Descriptive multi-line form:

```bash
git add -A
git commit -m "[Commerce Update run-${RUN_ID}] Guardrail transformations: Apply ${COUNT} catch-all changes

Changes:
- customCodeIssues resolved: ${CUSTOM_COUNT}
- New pattern changes: ${PATTERN_COUNT}
- Version-specific fixes: ${VERSION_COUNT}
- Manual review items flagged: ${MANUAL_COUNT}

Plan section: customCodeIssues + remaining
Files modified: ${FILES_COUNT}"
```

## Return Format

After completing work, return this JSON structure:

```javascript
return {
  workReport: {
    filesModified,
    changesApplied,
    errors,
    gitCommits,  // Array of commit hashes - REQUIRED
    summary,
    unhandledItems,
    manualReviewItems
  },
  reviewResult   // from the ccv2-update-reviewer Task spawn (see references/self-review.md)
};
```

The orchestrator inspects `reviewResult.approved` to decide whether to continue
or surface issues. If `reviewResult` is missing (contract violation), the
orchestrator logs a warning and continues.
