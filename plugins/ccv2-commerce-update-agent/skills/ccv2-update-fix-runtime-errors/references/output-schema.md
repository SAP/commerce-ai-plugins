# Output Schema — ccv2-update-fix-runtime-errors

## Full Output JSON

```json
{
  "iteration": 3,
  "errorsClassified": 2,
  "fixesApplied": [
    {
      "category": "SPRING_SECURITY_DENY_BY_DEFAULT",
      "error": "GET /hac → 403 Forbidden; security rules not applied",
      "rootCause": "Spring Security 6 removed .antMatchers(); old calls compiled via a deprecated shim but rules were not applied, causing silent 403s",
      "fix": {
        "description": "Renamed .antMatchers(...) to .requestMatchers(...) in the SecurityFilterChain config",
        "files": ["myextension/src/com/example/security/SecurityConfig.java"],
        "changes": "Replaced .antMatchers( with .requestMatchers( (authorization intent preserved, nothing weakened)",
        "strategy": "spring_security_antmatcher_migration"
      },
      "applied": true,
      "commit": "abc123"
    }
  ],
  "fixesNotApplied": [
    {
      "category": "SPRING_SECURITY_DENY_BY_DEFAULT",
      "strategy": "spring_security_permitall",
      "error": "GET /backoffice → 403 after antMatchers migration",
      "applied": false,
      "requiresManualReview": true,
      "requiresHITL": true,
      "securityImpact": "adds-permitall",
      "rootCause": "GET blocked by Spring Security 6 deny-by-default authorization",
      "service": "backoffice",
      "affectedPath": "/backoffice/**",
      "manualAction": "Manual security review required: a human must decide the correct authorization rule for this endpoint. This agent does not add permitAll() to any endpoint. No code change was generated."
    },
    {
      "category": "MISSING_DATA_PATCH_REQUIRED",
      "error": "UnknownIdentifierException: Cannot find BaseStore with uid 'electronics'",
      "reason": "Data fix requires patch extension — scaffold created, requires manual ImpEx completion and ant updatesystem re-run from the ant updatesystem step (ccv2-update-orchestrator)",
      "manualAction": "Complete patch extension ImpEx at bin/custom/<runId>-patch/resources/impex/patch_missing_data.impex and re-run from the ant updatesystem step (ccv2-update-orchestrator)"
    },
    {
      "category": "BEAN_CREATION_EXCEPTION",
      "error": "Error creating bean 'customCartService': circular dependency",
      "applied": false,
      "requiresManualReview": true,
      "reason": "Complex bean failure (customCartService) — Strategies A/B exhausted",
      "manualAction": "Review bean 'customCartService' at the logged location"
    }
  ],
  "nextIteration": {
    "shouldRetry": false,
    "requiresRebuild": true,
    "requiresUpdatesystem": false,
    "requiresHITL": true,
    "estimatedSuccess": 75,
    "reasoning": "antMatchers→requestMatchers rename applied (requires rebuild). A separate /backoffice 403 needs a permitAll/auth decision that is HITL-gated — not auto-applied; loop must break for human review."
  },
  "logRowAppended": true,
  "journalEntry": {
    "summary": "Iteration <N>: analyzed <errorsAnalyzed> runtime errors, applied <fixesApplied.length> fixes, <fixesFailed.length> require manual review.",
    "documentationConsulted": [
      "UPDATE_ANALYSIS.md §23 (runtime error patterns)",
      "validationResult from validate-commerce-runtime",
      "<logDir>/tomcat/console.log (error extraction)"
    ],
    "decisions": [
      "Root-caused each error to a specific upgrade step (not just symptom).",
      "For <N> errors traceable to Spring Security 6 deny-by-default: ported pre-upgrade intent explicitly, avoided blanket permitAll workaround.",
      "For <N> errors traceable to EhCache→Caffeine: completed cache config upgrade in stranded extension."
    ],
    "problems": [
      {
        "error": "<errorType> in <affectedSubsystem>",
        "rootCause": "<rootCause as identified from analysis>",
        "fix": "<description of what was changed and why it addresses root cause>"
      }
    ]
  }
}
```

**`requiresRebuild`** — `true` when any applied fix touched a `.java` file. The orchestrator MUST run `ant build` before re-booting the server for the next smoke-test iteration. Without a rebuild, the server boots stale `.class` files and the fix has no effect.

**`requiresUpdatesystem`** — `true` only when a patch extension scaffold was created for `MISSING_DATA_PATCH_REQUIRED`. The orchestrator must re-run the ant updatesystem step (ccv2-update-orchestrator) before ccv2-update-orchestrator:runtime-validation can continue.

**`requiresHITL`** — `true` when any error was routed to a security-weakening Spring Security strategy (B `spring_security_csrf` or C `spring_security_permitall`). Such a fix is **never auto-applied and never machine-generated**: the corresponding item appears in `fixesNotApplied[]` with `requiresManualReview: true`, `requiresHITL: true`, and a `securityImpact` (`"disables-csrf"` / `"adds-permitall"`), and carries **no** code snippet. When this flag is set, also set `shouldRetry: false` — the orchestrator surfaces the item to the user and breaks the runtime-validation loop; it must not auto-retry (SEC-381 / SEC-248, SSPF §5.2.9, OWASP AST03).

> **`securityImpact` invariant:** any entry carrying a `securityImpact` field is HITL-gated and MUST appear only in `fixesNotApplied[]` — never `fixesApplied[]` — and MUST NOT contain a ready-to-apply security-weakening change (`.csrf(...disable)` / `.requestMatchers(...).permitAll()`).

## Error Categories & Fix Strategies

| Category | Auto-Fix Rate | Primary Signal |
|----------|---------------|----------------|
| `SPRING_SECURITY_DENY_BY_DEFAULT` | Strategy A auto; B/C never (HITL) | 403 on HAC/Backoffice/storefront; Spring Security filterChain in log |
| `BEAN_CREATION_EXCEPTION` | 50% | BeanCreationException in log; 200 with exception trace in body |
| `SOLR_CORE_NOT_FOUND` | 40% | smokeTestResults.solr = FAIL; SolrException in log |
| `MISSING_DATA_PATCH_REQUIRED` | 0% auto / 100% scaffold | UnknownIdentifierException; ItemNotFoundException in log |
| `SERVLET_CONTEXT_INIT_FAILURE` | 35% | 000/404 on webapp; Context initialization failed in log |
