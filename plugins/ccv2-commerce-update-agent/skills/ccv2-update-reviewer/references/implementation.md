# Implementation

## phase-ccv2-update-reviewer-1: Plan Review (Post-Analysis)

The reviewer reads and cross-references:
1. **UPDATE_ANALYSIS.md** — Human-readable summary of the SAP release notes (a report, not the completeness source of truth)
2. **transformation-plan.json** — What the analyzer identified (its phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep reads the raw `update_releases/` Markdown docs directly — those are the completeness source of truth)
3. **Release notes sections** — For version-specific requirements


```javascript
async function reviewPlan(input) {
  // 1. Read the update analysis (human-readable summary; completeness is enforced
  //    against the plan's phase-ccv2-update-analyze-commerce-codebase-5.6 coverageLedger, which swept the raw update_releases docs)
  const updateAnalysis = await read(input.updateAnalysisPath);

  // 2. Read the transformation plan
  const plan = JSON.parse(await read(input.transformationPlanPath));
  
  // 3. Extract all required changes from UPDATE_ANALYSIS.md
  //
  // DOC-GATING AWARENESS: detection flows uniformly through the analyzer's phase-5.6 coverage
  // sweep into `customCodeIssues[]`. Only the `deprecatedExt` signal exists in `plan.docSignals`. Rules:
  //   - Do NOT treat a category as "required" just because updateType === 'MAJOR'.
  //     `requiredChanges` must be derived from what UPDATE_ANALYSIS.md's per-release
  //     blocks actually mandate.
  //   - For `deprecated-extension` requirements: when `plan.docSignals.deprecatedExt === null`,
  //     no in-range release mandates removal — drop that requirement (not a gap).
  //   - All other requirements (source-code namespace/API changes, framework API renames,
  //     dependencies, config) are expected to land as `customCodeIssues[]` / `dependencyChanges[]`
  //     items — the reviewer verifies them there. A `2211-jdk21.1` stamp on a range that does
  //     not start there is a defect to flag.
  const docSignals = plan.docSignals || {};
  const requiredChanges = extractRequiredChanges(updateAnalysis, input.updateType)
    .filter(req => {
      // Only the deprecated-extension signal is still doc-gated at the signal level.
      if (req.category === 'deprecated-extension') {
        return docSignals.deprecatedExt !== null && docSignals.deprecatedExt !== undefined;
      }
      return true; // all other requirements flow through customCodeIssues[] unconditionally
    });

  // 4. Cross-reference with transformation plan
  const modifications = [];
  const removals = [];
  const warnings = [];

  // 4a. Check for MISSING items in plan
  for (const required of requiredChanges) {
    const inPlan = findInPlan(plan, required);
    if (!inPlan) {
      modifications.push({
        type: 'addition',
        category: required.category,
        item: required,
        reason: `Missing from plan but required per ${required.section}`
      });
    }
  }

  // 4b. Check for INCORRECT items in plan
  // Reporting-only arrays never contain expected transformations — they document findings,
  // not planned edits. Do NOT run item validation over them (they'd produce false positives
  // like "wrong pattern" against JAR filenames or env-customize inventory rows).
  const REPORTING_ONLY_ARRAYS = new Set([
    'binaryFindings',
    'envInventory',
    'duplicateFindings',
    'projectSpecificApplication',
    'manualReviewItems',
  ]);
  for (const category of Object.keys(plan)) {
    if (REPORTING_ONLY_ARRAYS.has(category)) continue;
    if (Array.isArray(plan[category])) {
      for (const item of plan[category]) {
        const validation = validatePlanItem(item, updateAnalysis);
        if (!validation.valid) {
          if (validation.shouldRemove) {
            removals.push({
              category,
              item,
              reason: validation.reason
            });
          } else if (validation.shouldModify) {
            modifications.push({
              type: 'modification',
              category,
              originalItem: item,
              correctedItem: validation.correctedItem,
              reason: validation.reason
            });
          }
        }
      }
    }
  }

  // 4c. Flag HIGH-RISK items for human attention.
  //
  // Severity is sourced from the plan itself, not from a version-specific pattern list:
  //   - plan.customCodeIssues[].severity  (set by the phase-5.6 coverage sweep from the
  //     per-release doc's own prose, incl. the HttpServletRequestWrapper high override)
  //   - item.risk / item.severity on the typed buckets, if present
  // This keeps the reviewer doc-driven: a release whose docs flag a new concern as HIGH
  // severity surfaces here automatically, with no reviewer code change.
  const HIGH_SEVERITIES = new Set(['HIGH', 'CRITICAL']);
  const severityOf = (it) =>
    String(it.severity || it.risk || it.riskLevel || '').toUpperCase();

  for (const category of Object.keys(plan)) {
    if (REPORTING_ONLY_ARRAYS.has(category)) continue;
    if (!Array.isArray(plan[category])) continue;
    for (const item of plan[category]) {
      if (!HIGH_SEVERITIES.has(severityOf(item))) continue;
      const where = item.file || item.path || item.extension || 'unknown';
      const label = item.category || item.kind || category;
      const section = item.release || item.section || '';
      warnings.push(`High-risk: ${label}${section ? ` [${section}]` : ''} in ${where}`);
    }
  }

  // 4d. Validate the documentation-driven coverage ledger (phase-ccv2-update-analyze-commerce-codebase-5.6).
  //     The analyzer records, per in-range release, whether every doc-mandated change was either
  //     covered by a fast-path scan or swept into customCodeIssues. We do NOT block on this —
  //     we FLAG gaps so a human can eyeball releases whose mandates produced no scannable candidates.
  if (Array.isArray(plan.summary?.coverageLedger)) {
    const ledger = plan.summary.coverageLedger;
    const ledgerReleases = new Set(ledger.map(e => e.release));
    const releasesInRange = plan.summary?.releasesInRange || [];

    // 4d-i. Every in-range release must have a ledger entry (proves the sweep ran for it).
    for (const release of releasesInRange) {
      if (!ledgerReleases.has(release)) {
        warnings.push(
          `Coverage: release ${release} is in range but has no coverageLedger entry — ` +
          `the documentation-driven sweep did not run for it (manual review recommended).`
        );
      }
    }

    // 4d-ii. Any release whose mapped docs all failed to load = the sweep had no raw
    //         content to scan for it (docsScanned === 0). Flag for human eyes.
    for (const entry of ledger) {
      if ((entry.docsScanned || 0) === 0 && (entry.scanned || 0) === 0) {
        warnings.push(
          `Coverage: release ${entry.release} scanned 0 release-notes docs ` +
          `— the documentation-driven sweep had no readable raw docs for it. Verify manually ` +
          `against ${getExpectedChangesForRelease(plan, entry.release).length} planned item(s).`
        );
      }
    }
  } else if ((plan.summary?.releasesInRange || []).length > 0) {
    // Ledger entirely absent though releases are in range — analyzer predates phase-ccv2-update-analyze-commerce-codebase-5.6.
    warnings.push(
      'Coverage: transformation-plan.json has no summary.coverageLedger — the documentation-driven ' +
      'coverage sweep (phase-ccv2-update-analyze-commerce-codebase-5.6) did not run. Doc-mandated changes outside ' +
      'the hardcoded fast-path scans may be missing from the plan.'
    );
  }

  // 5. Apply modifications to plan if any
  if (modifications.length > 0 || removals.length > 0) {
    const updatedPlan = applyModifications(plan, modifications, removals);
    await write({
      file_path: input.transformationPlanPath,
      content: JSON.stringify(updatedPlan, null, 2)
    });
  }

  // 6. Derive the approval verdict (do NOT hardcode — this is a real gate the
  //    orchestrator blocks on; see orchestrator phase-implementation.md and
  //    SKILL.md § Output). Two conditions force human sign-off:
  //    (a) the reviewer auto-removed planned items (destructive), or
  //    (b) high-risk security changes were detected (OAuth2/SAML/
  //        WebSecurityConfigurerAdapter/filter-chain/datasource — see §4c) and
  //        not yet human-acknowledged.
  //    Mirrors the conditional gates in validateWork (approved = result !== 'FAIL')
  //    and reviewRuntimeFix (approved derived from reviewResult). A plan that only
  //    received auto-applied modifications/additions (no removals, no high-risk)
  //    is still auto-approved.
  const highRiskWarnings = warnings.filter(w => /^High-risk:/.test(w));
  const requiresManualReview = removals.length > 0 || highRiskWarnings.length > 0;
  const reviewResult =
    removals.length > 0         ? 'REJECTED' :
    highRiskWarnings.length > 0 ? 'APPROVED_WITH_WARNINGS' :
                                  'APPROVED';

  // 7. Return review result
  return {
    approved: !requiresManualReview,     // conditional gate — parity with validateWork/reviewRuntimeFix
    reviewResult,                        // APPROVED | APPROVED_WITH_WARNINGS | REJECTED
    requiresManualReview,                // true => orchestrator must get human sign-off, not auto-proceed
    canProceedWithoutReview: !requiresManualReview, // plan_approval alias for `approved` (sibling parity)
    modifications,
    removals,
    warnings,
    highRiskWarnings,                    // the subset that triggered sign-off (so the human sees exactly what)
    approvalNotes: generateApprovalNotes(modifications, removals, warnings),
    reviewedAt: new Date().toISOString()
  };
}
```

## phase-ccv2-update-reviewer-2: Work Validation (Post-Subagent)

Each subagent MUST call this before returning to the orchestrator:

```javascript
async function validateWork(input) {
  // 1. Read the transformation plan
  const plan = JSON.parse(await read(input.transformationPlanPath));

  // 2. Get expected changes.
  //    Release-driven `ccv2-update-transform-dynamic`: scope to THIS release's slice (release === filter || 'all').
  //    Legacy per-skill callers: scope by subagent name across the whole plan.
  const expectedChanges = input.releaseFilter
    ? getExpectedChangesForRelease(plan, input.releaseFilter)
    : getExpectedChangesForSubagent(plan, input.subagentName);

  const scopeLabel = input.releaseFilter || input.subagentName;

  // 3. Compare with actual work report
  const discrepancies = [];
  const missingChanges = [];
  const unexpectedChanges = [];

  // 3a. Check all expected changes were applied
  for (const expected of expectedChanges) {
    const applied = findInWorkReport(input.workReport, expected);
    if (!applied) {
      missingChanges.push({
        expected,
        reason: 'Change not found in work report'
      });
    }
  }

  // 3b. Check for unexpected changes (drift from plan)
  for (const change of input.workReport.changesApplied || []) {
    const wasExpected = findInExpected(expectedChanges, change);
    if (!wasExpected) {
      unexpectedChanges.push({
        change,
        reason: 'Change not in transformation plan'
      });
    }
  }

  // 3c. Provenance assertion (ccv2-update-transform-dynamic is doc-derived — every applied edit MUST cite a doc).
  //     The dynamic engine returns provenance[] = [{ file, oldPattern, newPattern, kind, docHref, docSection }].
  //     Any applied change (in provenance[] or changesApplied[]) lacking a non-empty docHref AND
  //     docSection is a discrepancy: a rule with no citation must never have been applied.
  const provenanceViolations = [];
  const provenanceEntries = input.workReport.provenance || [];
  for (const p of provenanceEntries) {
    if (!p.docHref || !p.docSection) {
      provenanceViolations.push({
        change: p,
        reason: 'Applied transform lacks documentation provenance (docHref/docSection) — doc-derived rules must cite their source doc'
      });
    }
  }
  // Belt-and-suspenders: if the report shipped applied changes but NO provenance array at all,
  // that itself is a violation for a ccv2-update-transform-dynamic step.
  if (provenanceEntries.length === 0 &&
      (input.workReport.changesApplied || []).length > 0 &&
      /ccv2-update-transform-dynamic/i.test(input.subagentName || '')) {
    provenanceViolations.push({
      change: null,
      reason: 'ccv2-update-transform-dynamic reported applied changes but no provenance[] — cannot verify any edit cites a source doc'
    });
  }

  // 3d. Solr-specific validation gate. Applies to every reviewer invocation that
  //     scopes a Solr-touching step (ccv2-update-transform-dynamic, ccv2-update-apply-guardrail-transformations).
  // Read solrUpgrade (and all plan sub-objects below) from the plan loaded at
  // the top of this function via input.transformationPlanPath. Reading from
  // `input.transformationPlan` (which the orchestrator does not pass) would
  // leave the gate vacuously satisfied with solrPlan = {}, allowing invalid
  // Solr work through.
  const solrPlan = plan.solrUpgrade || {};
  const envSolrPaths = new Set((solrPlan.configurationSources || [])
    .filter(s => s.processingMode === 'REPORT_ONLY')
    .map(s => s.canonicalPath || s.path));
  const solrViolations = [];

  for (const p of provenanceEntries) {
    // (i) No env-Solr file is allowed in provenance[].
    for (const env of envSolrPaths) {
      if (p.file && p.file.startsWith(env)) {
        solrViolations.push({ change: p,
          reason: `Applied edit under ENVIRONMENT_SPECIFIC_SOLR (${env}) — env Solr is REPORT_ONLY and must never be transformed` });
      }
    }
    // (ii) No binary edits in Solr provenance.
    if (p.file && /\.(jar|class)$/i.test(p.file) && /^(xml-replace|xml-attribute-set|config|manifest)$/.test(p.kind || '')) {
      solrViolations.push({ change: p,
        reason: 'Applied edit targets a binary artifact — binaries are PRESERVED, never patched' });
    }
    // (iii) baseline-copy kind is forbidden (we never auto-copy baseline files).
    if (p.kind === 'baseline-copy') {
      solrViolations.push({ change: p,
        reason: 'Target-baseline comparison must never produce file edits — baselineFindings[] is informational only' });
    }
  }

  // (iv) manifestEdit.required cross-check — if the plan says required=true, the
  //      work report MUST carry a kind:"manifest" entry editing manifest.json's
  //      solrVersion key (unless manifestEdit was applied in a different release's
  //      slice; validators receive the aggregated release-scope so this check
  //      applies when releaseFilter matches the manifestEdit's owner release).
  //
  //      Idempotency: on a second run the transform correctly performs no
  //      write (the manifest already carries the target solrVersion), so
  //      `provenance[]` carries no `kind: "manifest"` entry — but the
  //      desired state IS satisfied. Validate the resulting manifest state;
  //      only FAIL when neither applied-this-run NOR already-satisfied.
  if (solrPlan.manifestEdit?.required && solrPlan.manifestEdit?.normalizedFormat === 'major.minor') {
    // Accept the explicit executionOwnerRelease emitted by phase-ccv2-update-analyze-commerce-codebase-2.6.6
    // when the mandatory evidence originates from a JDK17 container's doc.
    // Legacy branches (no-releaseFilter, docHref lookup, no-docHref first-
    // release fallback) are unchanged; this adds one additive branch at the
    // front. provenance.docHref is NOT cleared (audit intact).
    const ownerIsThisScope =
      !input.releaseFilter ||
      (solrPlan.manifestEdit.executionOwnerRelease && input.releaseFilter === solrPlan.manifestEdit.executionOwnerRelease) ||
      (solrPlan.manifestEdit.provenance?.docHref &&
       (plan.docsPerRelease?.[input.releaseFilter] || []).includes(solrPlan.manifestEdit.provenance.docHref)) ||
      (!solrPlan.manifestEdit.provenance?.docHref && input.releaseFilter &&
       input.releaseFilter === `${String(input.releaseFilter).replace(/\.\d+$/, '')}.${(plan.summary?.releasesInRange || [])[0]}`);
    if (ownerIsThisScope) {
      const manifestEditFound = provenanceEntries.some(p => p.kind === 'manifest' && /manifest\.json$/i.test(p.file || ''));
      // Read the current manifest to check already-satisfied state. Treat an
      // unreadable manifest as "not satisfied" (defensive — we never silently
      // pass when we cannot prove the state).
      let alreadySatisfied = false;
      // H1 — solrPlan.manifestEdit.manifestPath is the resolved absolute path
      // produced by the orchestrator's find_manifest sidecar (propagated via
      // phase-ccv2-update-analyze-commerce-codebase-2.6). Use it directly; do NOT concat
      // with input.codebasePath or default to the bare filename — the real
      // CCv2 layout places manifest.json at
      // <COMMERCE_ROOT>/core-customize/manifest.json while codebasePath
      // typically points to a nested bin/custom directory, so concatenation
      // produced an unreadable path and the reviewer's "already satisfied"
      // branch silently returned alreadySatisfied = false, failing the gate
      // on retry. The catch below remains conservative: if the resolved
      // manifest cannot be read, alreadySatisfied stays false.
      const manifestPath = solrPlan.manifestEdit.manifestPath;
      try {
        const manifestText = await read({ file_path: manifestPath });
        const curMatch = manifestText.match(/"solrVersion"\s*:\s*"([^"]+)"/);
        if (curMatch && curMatch[1] === solrPlan.manifestEdit.to) alreadySatisfied = true;
      } catch { /* unreadable manifest — treat as not satisfied */ }
      if (!manifestEditFound && !alreadySatisfied) {
        solrViolations.push({ change: null,
          reason: `solrUpgrade.manifestEdit.required=true but manifest.solrVersion is not ${JSON.stringify(solrPlan.manifestEdit.to)} and no kind:"manifest" entry found in provenance[] for release ${input.releaseFilter || 'all'}` });
      }
    }
  }

  // (v) The decision case SUPPORTED_PRESERVE forbids a version change.
  if (solrPlan.decisionCase === 'SUPPORTED_PRESERVE' && solrPlan.versionChangeRequired) {
    solrViolations.push({ change: null,
      reason: 'solrUpgrade.decisionCase=SUPPORTED_PRESERVE forbids versionChangeRequired=true — a supported current Solr version must be preserved, never auto-migrated' });
  }

  // (vi) Reindex requirement MUST have a corresponding manualReviewItems[] TODO —
  //      the reviewer never allows a reindex to be auto-executed.
  if (solrPlan.reindex?.required === true) {
    const reindexTodoFound = (plan.manualReviewItems || [])
      .some(m => /re[- ]?index/i.test(m.reason || '') || /re[- ]?index/i.test(m.todo || ''));
    if (!reindexTodoFound) {
      solrViolations.push({ change: null,
        reason: 'solrUpgrade.reindex.required=true but no manualReviewItems[] TODO references re-indexing — reindex must be reported, never executed' });
    }
  }

  // 4. Verify git commits exist
  const gitCommitsVerified = await verifyGitCommits(input.workReport.gitCommits || []);

  // 5. Determine validation result
  const hasBlockingIssues = missingChanges.length > 0 ||
    provenanceViolations.length > 0 ||
    solrViolations.length > 0 ||
    unexpectedChanges.some(u => isBlockingUnexpectedChange(u));

  const validationResult = hasBlockingIssues ? 'FAIL' :
    (unexpectedChanges.length > 0 ? 'PASS_WITH_WARNINGS' : 'PASS');

  // 5b. Assign solrUpgrade.status based on the aggregated outcome.
  // APPLIED                   — all required DETERMINISTIC_AUTO_TRANSFORM applied, no manualReview Solr items
  // APPLIED_WITH_WARNINGS     — all required applied, but one or more Solr manualReviewItems[] remain
  // UNCHANGED                 — no required Solr changes (SUPPORTED_PRESERVE + 0 instructions applied)
  // MANUAL_REVIEW             — source Solr version UNKNOWN, or decisionCase=UNKNOWN
  // PARTIAL                   — some required DETERMINISTIC_AUTO_TRANSFORM applied, some missing (not in provenance)
  // FAILED                    — any solrViolations[] blocked the step
  if (solrPlan && Object.keys(solrPlan).length > 0) {
    const requiredSolr = (solrPlan.migrationInstructions || [])
      .filter(i => i.classification === 'DETERMINISTIC_AUTO_TRANSFORM');
    const appliedSolr = provenanceEntries
      .filter(p => /^(xml-replace|xml-attribute-set|config|manifest)$/.test(p.kind || ''))
      .filter(p => p.docHref && (solrPlan.migrationInstructions || []).some(i => i.docHref === p.docHref));
    const solrManualItems = (plan.manualReviewItems || [])
      .filter(m => /solr/i.test(JSON.stringify(m)));

    let status;
    if (solrViolations.length > 0)                                        status = 'FAILED';
    else if (solrPlan.decisionCase === 'UNKNOWN')                         status = 'MANUAL_REVIEW';
    else if (requiredSolr.length === 0 && solrPlan.decisionCase === 'SUPPORTED_PRESERVE')
                                                                           status = 'UNCHANGED';
    else if (appliedSolr.length < requiredSolr.length)                    status = 'PARTIAL';
    else if (solrManualItems.length > 0)                                  status = 'APPLIED_WITH_WARNINGS';
    else                                                                   status = 'APPLIED';
    solrPlan.status = status;

    // Persist the reviewed solrUpgrade.status back to transformation-plan.json
    // so downstream consumers (ccv2-update-generate-documentation reads
    // `allResults.transformationPlan.solrUpgrade`, sourced from the on-disk
    // plan) observe the authoritative post-review status rather than the stale
    // analyzer-era value. The reviewer already loaded `plan` from
    // `input.transformationPlanPath` at the top of validateWork; solrPlan is a
    // reference into plan.solrUpgrade, so the in-memory mutation above is
    // already reflected in `plan`. Serialize the whole plan back under the
    // same path. The reviewed status is also returned as `solrStatus` for
    // callers that consume the reviewer return directly — do NOT remove the
    // return field; the two channels remain
    // consistent because they come from the same mutation.
    try {
      await write({ file_path: input.transformationPlanPath, content: JSON.stringify(plan, null, 2) });
    } catch (e) {
      // Non-fatal: persistence failure is logged into notes below so the
      // orchestrator sees it. The reviewer still returns solrStatus so the
      // in-run decision logic remains correct even if the on-disk plan
      // could not be refreshed.
      provenanceViolations.push({ change: null,
        reason: `plan persistence: failed to write reviewed status to ${input.transformationPlanPath}: ${e?.message || e}` });
    }
  }

  // 6. Generate notes
  let notes = '';
  if (validationResult === 'PASS') {
    notes = `All ${scopeLabel} transformations applied correctly. ` +
            `${input.workReport.filesModified} files modified as expected.`;
  } else if (validationResult === 'PASS_WITH_WARNINGS') {
    notes = `${scopeLabel} completed with ${unexpectedChanges.length} unexpected changes. ` +
            `Review recommended but non-blocking.`;
  } else {
    notes = `${scopeLabel} FAILED validation. ` +
            `${missingChanges.length} required changes missing` +
            (provenanceViolations.length > 0
              ? `; ${provenanceViolations.length} applied change(s) lack documentation provenance (docHref/docSection).`
              : `.`);
  }

  return {
    approved: validationResult !== 'FAIL',
    validationResult,
    discrepancies,
    missingChanges,
    unexpectedChanges,
    provenanceViolations,
    solrViolations,
    solrStatus: solrPlan?.status || null,
    gitCommitsVerified,
    notes,
    canReturnToOrchestrator: validationResult !== 'FAIL'
  };
}

// Release-scoped expectation: every plan item attributed to this release (or the
// cross-cutting "all" sentinel) is expected to have been applied in this release's step.
// This is what keeps per-release validation from false-failing on LATER releases'
// not-yet-applied changes.
//
// IMPORTANT — the following analyzer output arrays are REPORTING-ONLY and MUST NOT be
// treated as expected source transformations. They describe findings the update
// documents, not edits that should have been made:
//   - binaryFindings[]             (.jar / .class — PRESERVED)
//   - envInventory[]               (files under ENV_CUSTOMIZE — REPORT_ONLY)
//   - duplicateFindings[]          (same relative path across customize sources)
//   - projectSpecificApplication[] (detected _CUSTOMIZE_ lifecycle evidence — NEVER executed)
//   - manualReviewItems[]          (TODO notes)
// Only the CHANGE arrays below are validated against the work report.
function getExpectedChangesForRelease(plan, releaseFilter) {
  const inScope = (it) => it.release === releaseFilter || it.release === 'all';
  // Additionally, items tagged sourceRoot === 'env-customize' are REPORT_ONLY origin —
  // even if an item slipped into a change array with that tag, it must not be considered
  // an expected transformation. Analyzer must not emit such items; guard here defensively.
  const isTransformable = (it) => it.sourceRoot !== 'env-customize';
  return [
    ...(plan.dependencyChanges || []),
    ...(plan.deprecatedExtensions || []),
    ...(plan.customCodeIssues || []),       // primary detection channel (phase-5.6 sweep)
  ].filter(inScope).filter(isTransformable);
}

async function verifyGitCommits(commits) {
  if (!commits || commits.length === 0) {
    return false; // Subagents MUST commit their work
  }

  for (const commit of commits) {
    const result = await bash({
      command: `git show --stat ${commit} 2>/dev/null | head -5`
    });
    if (result.exitCode !== 0) {
      return false;
    }
  }
  return true;
}
```

## phase-ccv2-update-reviewer-3: Runtime Fix Approval (runtime-analysis subagent — `runtime-smoke-test-analysis`)

The runtime-analysis subagent (`runtime-smoke-test-analysis`) MUST get approval BEFORE implementing any fix. This ensures:
1. Root cause is correctly identified (not just symptoms)
2. Fix actually addresses the update gap
3. No unnecessary or harmful changes are made
4. Complete update is achieved, not just "server runs"

```javascript
async function reviewRuntimeFix(input) {
  const { iteration, proposal, codebasePath } = input;

  // 1. Read UPDATE_ANALYSIS.md for context
  const updateAnalysis = await read(input.updateAnalysisPath);

  // 2. Validate each error's root cause analysis
  const approvedFixes = [];
  const rejectedFixes = [];
  const modifications = [];
  const warnings = [];

  for (const error of proposal.errorsFound || []) {
    // 2a. Verify root cause is update-related
    const rootCauseValid = validateRootCause(error, updateAnalysis);

    if (!rootCauseValid.valid) {
      warnings.push({
        error: error.error,
        issue: rootCauseValid.reason,
        suggestion: 'Re-analyze the error to find true root cause'
      });
    }

    // 2b. Check if error is documented in UPDATE_ANALYSIS.md
    const documentedIssue = findInUpdateAnalysis(error, updateAnalysis);
    if (documentedIssue) {
      console.log(`✓ Error matches documented issue: ${documentedIssue.section}`);
    }
  }

  // 3. Review each proposed fix
  for (const fix of proposal.proposedFixes || []) {
    const fixReview = reviewProposedFix(fix, updateAnalysis, proposal.errorsFound);

    if (fixReview.approved) {
      approvedFixes.push({
        ...fix,
        approved: true,
        reviewerNotes: fixReview.notes
      });
    } else if (fixReview.needsModification) {
      modifications.push({
        originalFix: fix,
        requiredChanges: fixReview.requiredChanges,
        reason: fixReview.reason
      });
    } else {
      rejectedFixes.push({
        ...fix,
        approved: false,
        reason: fixReview.reason,
        suggestion: fixReview.suggestion
      });
    }
  }

  // 4. Determine overall result
  let reviewResult;
  let requiresManualIntervention = false;

  if (rejectedFixes.length === proposal.proposedFixes?.length) {
    // All fixes rejected
    reviewResult = 'REJECTED';
    if (rejectedFixes.some(f => f.reason.includes('complex') || f.reason.includes('manual'))) {
      requiresManualIntervention = true;
      reviewResult = 'MANUAL_INTERVENTION_REQUIRED';
    }
  } else if (modifications.length > 0) {
    reviewResult = 'APPROVED_WITH_MODIFICATIONS';
  } else if (warnings.length > 0 && approvedFixes.length > 0) {
    reviewResult = 'APPROVED'; // Approved with warnings
  } else if (approvedFixes.length > 0) {
    reviewResult = 'APPROVED';
  } else {
    reviewResult = 'NEEDS_MORE_ANALYSIS';
  }

  // 5. Generate feedback
  let feedback = '';
  if (reviewResult === 'APPROVED') {
    feedback = `Root cause analysis is correct. Proposed fix addresses the actual update gap.`;
  } else if (reviewResult === 'APPROVED_WITH_MODIFICATIONS') {
    feedback = `Fix concept is correct but needs modifications: ${modifications.map(m => m.reason).join('; ')}`;
  } else if (reviewResult === 'REJECTED') {
    feedback = `Fix does not address root cause: ${rejectedFixes.map(f => f.reason).join('; ')}`;
  } else if (reviewResult === 'NEEDS_MORE_ANALYSIS') {
    feedback = `Root cause not properly identified. Please investigate further.`;
  } else {
    feedback = `Issue requires manual intervention by a developer.`;
  }

  return {
    approved: reviewResult === 'APPROVED' || reviewResult === 'APPROVED_WITH_MODIFICATIONS',
    reviewResult,
    feedback,
    modifications,
    warnings,
    approvedFixes,
    rejectedFixes,
    requiresManualIntervention,
    canProceedWithImplementation: reviewResult === 'APPROVED' || reviewResult === 'APPROVED_WITH_MODIFICATIONS'
  };
}

function validateRootCause(error, updateAnalysis) {
  // The root cause must be anchored in THIS run's documentation, not in a keyword list.
  // We require both:
  //   (a) an explicit relatedUpdateSection pointer into UPDATE_ANALYSIS.md, AND
  //   (b) a rootCause string that textually overlaps with content actually present in
  //       the loaded UPDATE_ANALYSIS.md for this run.
  // Both make the check doc-driven: a release introducing brand-new vocabulary is covered
  // automatically as long as its docs mention it.
  const rootCause = (error.rootCause || '').toLowerCase();

  // Gate 1: a cited section is mandatory.
  if (!error.relatedUpdateSection) {
    return {
      valid: false,
      reason: 'No related update section specified — root cause must cite an UPDATE_ANALYSIS.md section'
    };
  }

  // Gate 2: doc-overlap. Pick non-trivial tokens (len>=4, alphanum) from the rootCause and
  // require at least one to appear in UPDATE_ANALYSIS.md. Intentionally permissive — the
  // real gate is relatedUpdateSection; this only guards against a cited section with
  // completely unrelated prose.
  const analysisLower = String(updateAnalysis || '').toLowerCase();
  const tokens = rootCause.match(/[a-z0-9][a-z0-9_.-]{3,}/g) || [];
  const hasDocOverlap = tokens.length === 0 || tokens.some(t => analysisLower.includes(t));

  if (!hasDocOverlap) {
    return {
      valid: false,
      reason: 'Root cause vocabulary does not overlap with UPDATE_ANALYSIS.md — re-analyze against the loaded release docs'
    };
  }

  return { valid: true };
}

function reviewProposedFix(fix, updateAnalysis, errors) {
  // Check fix addresses root cause, not symptom

  // 1. Fix should modify source files, not add workarounds
  // Note: the arm64 Tanuki xattr/chmod pre-flight is handled in orchestrator Step 0
  // behind an exact-literal allowlist + human-approval gate (see validation-rules.md
  // § Environment Prerequisites). Do NOT keyword-skip proposals that merely mention
  // xattr/chmod/quarantine/Tanuki/Gatekeeper/arm64. If such a proposal does not EXACTLY
  // match an allowlisted literal, review it like any other privileged change below.
  const workaroundPatterns = [
    /suppress/i, /ignore/i, /skip/i,
    /compatibility.*shim/i, /bridge/i, /adapter.*legacy/i
    // NOTE: "disable" intentionally NOT listed — a doc-mandated interim toggle (e.g. a
    // security framework's use-authorization-manager=false during migration) is a valid
    // update step, not a workaround. The pattern list is anti-workaround semantics only;
    // it encodes NO version-specific migration vocabulary.
  ];

  const isWorkaround = workaroundPatterns.some(p =>
    p.test(fix.description) || p.test(fix.rationale || '')
  );

  if (isWorkaround) {
    return {
      approved: false,
      reason: 'Fix appears to be a workaround, not a proper update fix',
      suggestion: 'Address the actual update requirement instead of suppressing the error'
    };
  }

  // 2. Risk assessment
  if (fix.risk === 'HIGH' && !fix.rollbackPlan) {
    return {
      approved: false,
      needsModification: true,
      requiredChanges: ['Add rollback plan for high-risk fix'],
      reason: 'High-risk fix requires a rollback plan'
    };
  }

  // 3. Check fix targets the correct files
  if (!fix.files || fix.files.length === 0) {
    return {
      approved: false,
      reason: 'No target files specified',
      suggestion: 'Specify which files will be modified'
    };
  }

  // 4. Verify fix aligns with UPDATE_ANALYSIS.md guidance
  // (In real implementation, parse updateAnalysis for relevant section)

  return {
    approved: true,
    notes: 'Fix correctly addresses update requirement'
  };
}
```

## Runtime-Analysis Subagent Integration Pattern

The runtime-analysis subagent (`runtime-smoke-test-analysis`) has a DIFFERENT pattern than other subagents. They get approval BEFORE implementing:

```javascript
// === Pattern: Get approval BEFORE implementing ===

// Step 1: Analyze errors and prepare proposal (NO implementation yet)
const proposal = {
  iteration: currentIteration,
  errorsFound: analyzedErrors,
  proposedFixes: proposedFixList,
  alternativeApproaches: alternatives
};

// Step 2: Submit to reviewer for approval
const reviewerApproval = await Agent({
  subagent_type: "general-purpose",
  description: "Get approval for runtime fix",
  prompt: `Use skill: ccv2-update-reviewer

  Input:
  - reviewType: runtime_fix_approval
  - iteration: ${currentIteration}
  - proposal: ${JSON.stringify(proposal)}
  - codebasePath: ${codebasePath}

  Review the proposed runtime fix and approve/reject before implementation.`
});

// Step 3: Only implement if approved
if (reviewerApproval.canProceedWithImplementation) {
  console.log('✅ Reviewer approved. Implementing fix...');

  // Apply the approved fixes (with any modifications)
  const fixesToApply = reviewerApproval.approvedFixes;
  for (const fix of fixesToApply) {
    await implementFix(fix);
  }

  // Commit changes
  await bash({
    command: `git add -A && git commit -m "[Commerce Update run-${runId}] Runtime fix ${currentIteration}: ${fixSummary}"`
  });

} else {
  console.log('❌ Reviewer did not approve. Returning without changes.');
  // Return to orchestrator with feedback for potential manual review
}

return {
  ...result,
  reviewerApproval
};
```

## Subagent Integration Pattern (all work subagents)

Every subagent skill MUST include this pattern at the end:

```javascript
// === MANDATORY: Report to Update Reviewer ===
// Subagents MUST NOT return directly to orchestrator.
// Instead, report to reviewer for validation first.

const reviewerValidation = await Agent({
  subagent_type: "general-purpose",
  description: "Validate work with update reviewer",
  prompt: `Use skill: ccv2-update-reviewer

  Input:
  - reviewType: work_validation
  - subagentName: ${SKILL_NAME}
  - workReport: ${JSON.stringify(result)}
  - transformationPlanPath: update-artifacts/transformation-plan.json

  Validate that all assigned transformations were completed according to the plan.
  Return validation result.`
});

if (!reviewerValidation.canReturnToOrchestrator) {
  // Validation failed — need to fix issues
  console.log('❌ Reviewer validation failed. Addressing issues...');
  // Address missing changes or fix discrepancies
  // Then re-submit for validation
} else {
  console.log('✅ Reviewer approved. Returning to orchestrator.');
}

return {
  ...result,
  reviewerValidation
};
```
