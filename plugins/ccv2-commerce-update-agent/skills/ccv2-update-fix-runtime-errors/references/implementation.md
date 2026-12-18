# Implementation — ccv2-update-fix-runtime-errors

### phase-ccv2-update-fix-runtime-errors-0: Guards

```javascript
// GUARD 1: Never run while the server is running.
// This skill applies code changes — if the server is up it may lock files.
// The runtime analysis subagent (runtime-smoke-test-analysis) is responsible for stopping the server before returning.
// If analysisResult.serverStarted is true and no stop was confirmed, abort with an error.

// GUARD 2: Never edit compiled .class files or non-public jars.
// If errorsFound references a .class or .jar as the fix target, add to fixesNotApplied
// with reason "binary artifact — cannot auto-fix" and flag for manual review.
const binaryPattern = /([^\s]+\.class)\b|([^\s]+\.jar)\b/gi;

// GUARD 3: Never edit files outside bin/custom/ or the config dir.
// OOTB platform/modules code is read-only from this skill's perspective.
// If a proposed fix targets a file outside these boundaries, reject it.
```

### phase-ccv2-update-fix-runtime-errors-1: Classify Errors

Read `analysisResult.errorsFound[]` and `analysisResult.smokeTestResults` to assign each error a category. Use the signal patterns below — a single error may match multiple categories; prefer the most specific.

```javascript
async function classifyErrors(analysisResult) {
  const classified = [];

  for (const err of (analysisResult.errorsFound || [])) {
    const msg = (err.error + ' ' + err.rootCause + ' ' + (err.location || '')).toLowerCase();

    if (/403|access.denied|authorizationdenied|accessdeniedhandler|spring.security.filterchain|csrf/i.test(msg)) {
      classified.push({ ...err, category: 'SPRING_SECURITY_DENY_BY_DEFAULT' });
    } else if (/beancreationexception|unsatisfieddependencyexception|nosuchbeandefinitionexception|could not be injected|context.*failed/i.test(msg)) {
      classified.push({ ...err, category: 'BEAN_CREATION_EXCEPTION' });
    } else if (/solrexception|solr.*core.*not.found|error.communicating.with.solr|solr.*failed/i.test(msg)) {
      classified.push({ ...err, category: 'SOLR_CORE_NOT_FOUND' });
    } else if (/unknownidentifierexception|itemnotfoundexception|cannot.find|no.result.for.query|required.*entry.*not.found/i.test(msg)) {
      classified.push({ ...err, category: 'MISSING_DATA_PATCH_REQUIRED' });
    } else if (/servletexception|context.initialization.failed|unable.to.start.*webapplicationcontext|dispatcherservlet|webapplicationinitializer/i.test(msg)) {
      classified.push({ ...err, category: 'SERVLET_CONTEXT_INIT_FAILURE' });
    } else {
      classified.push({ ...err, category: 'UNCLASSIFIED' });
    }
  }

  // Also check smokeTestResults for failed services not captured in errorsFound
  for (const [service, result] of Object.entries(analysisResult.smokeTestResults || {})) {
    if (result.startsWith('FAIL') && !classified.some(e => e.location?.includes(service))) {
      if (/403/.test(result)) {
        classified.push({ error: `${service}: ${result}`, location: service, rootCause: 'HTTP 403', category: 'SPRING_SECURITY_DENY_BY_DEFAULT' });
      } else if (/404|000/.test(result)) {
        classified.push({ error: `${service}: ${result}`, location: service, rootCause: 'Webapp not reachable', category: 'SERVLET_CONTEXT_INIT_FAILURE' });
      } else if (service === 'solr') {
        classified.push({ error: `${service}: ${result}`, location: service, rootCause: 'Solr not reachable', category: 'SOLR_CORE_NOT_FOUND' });
      }
    }
  }

  return classified;
}
```

### phase-ccv2-update-fix-runtime-errors-2: Fix — SPRING_SECURITY_DENY_BY_DEFAULT

Spring Security 6 switched from permit-by-default to deny-by-default. Three sub-strategies in priority order.

> **Security-weakening fixes are HITL-gated (flag-only).** Strategy A
> (`antMatchers`→`requestMatchers` rename) is the **only** Spring Security fix this skill applies
> automatically, because it preserves the existing authorization intent — it changes the API call,
> not who is allowed through. Strategies B (disable CSRF) and C (add `permitAll()`) **weaken
> authentication/CSRF** and are therefore **never auto-applied and never machine-generated**: the
> skill must not call `edit()`, must not stage/commit, and must not emit a ready-to-paste
> security-weakening snippet for them. It emits a `fixesNotApplied[]` entry flagged
> `requiresHITL: true` with a `securityImpact` and routes the decision to a human
> (SEC-381 / SEC-248, SSPF §5.2.9, OWASP AST03). See the Hard Constraints table in
> `references/completion.md`.

```javascript
// Technical path-scope guard. Used ONLY to recognize/label which known admin paths a 403
// relates to when describing the manual-review item — NEVER to construct a permitAll() edit.
const HITL_SECURITY_PATHS = ['/hac/**', '/backoffice/**'];
```

**Strategy A — delegate to the doc-driven transform**

Security-framework API migrations (deprecated matcher methods, removed base adapters, filter-chain bean shape) are **not** rewritten in this skill. There is NO in-skill `antMatchers→requestMatchers` rename, no `WebSecurityConfigurerAdapter` regex, no hardcoded deprecated-method list. The concrete old→new rename must be derived at runtime by `ccv2-update-transform-dynamic` from the owning release's `update_releases/` docs, or come from `plan.customCodeIssues[]` (which the phase-5.6 coverage sweep populated from those docs). When the classified error is API-shape (compiled under a deprecated shim but silently inert at runtime — manifests as an unexpected 403), do NOT grep/rewrite here. Report the hit so the orchestrator can re-invoke `ccv2-update-transform-dynamic` scoped to the owning release, or let `ccv2-update-fix-build-errors` resolve it on the next rebuild.

```javascript
async function reportSecurityApiMigration(err, plan) {
  // No in-skill symbolToPackage map, no namespace-specific .replace(), no hardcoded
  // deprecated-method list. The mapping (if any) lives in plan.customCodeIssues[] where
  // the analyzer sourced it from the release docs.
  const issue = (plan?.customCodeIssues || []).find(ci =>
    ci.file && err.location && err.location.includes(ci.file)
  );
  return {
    category: 'SPRING_SECURITY_DENY_BY_DEFAULT',
    error: err.error,
    applied: false,
    requiresManualReview: !issue,
    reason: issue
      ? 'Security-framework rename mandated by release docs — delegated to ccv2-update-transform-dynamic for the doc-derived rewrite'
      : 'Security-framework API change detected but no matching plan.customCodeIssues[] entry — manual review required',
    manualAction: issue
      ? `Re-run ccv2-update-transform-dynamic for release ${issue.release || 'in scope'} to apply the documented rewrite`
      : 'Open UPDATE_ANALYSIS.md for the owning release and consult the security-framework section'
  };
}
```

**Strategy B — `spring_security_csrf` (HITL-gated, flag-only)**

POST returning 403 that is not caught by Strategy A. Disabling or reconfiguring CSRF weakens the
security posture, so this skill **never applies it and never generates the change**. Do NOT locate
and rewrite the `SecurityFilterChain`; do NOT emit a `.csrf(AbstractHttpConfigurer::disable)`
snippet. Instead, add one entry to `fixesNotApplied[]` and move on:

```javascript
function flagCsrfForManualReview(err) {
  return {
    category: 'SPRING_SECURITY_DENY_BY_DEFAULT',
    strategy: 'spring_security_csrf',
    error: err.error,
    applied: false,
    requiresManualReview: true,
    requiresHITL: true,              // mandatory human-in-the-loop security gate
    securityImpact: 'disables-csrf', // presence of securityImpact ⇒ flag-only, never fixesApplied
    rootCause: err.rootCause || 'POST blocked by Spring Security 6 CSRF policy (deny-by-default)',
    service: err.location || null,
    manualAction:
      'Manual security review required: a human must decide whether/how to adjust CSRF for the '
      + 'affected SecurityFilterChain. This agent does not modify CSRF configuration. Never disable '
      + 'CSRF on storefront login/checkout endpoints.'
  };
  // NOTE: no code snippet is produced — "flag only, no proposal".
}
```

**Strategy C — `spring_security_permitall` (HITL-gated, flag-only)**

GET returning 403 after Strategies A and B are exhausted. Adding `permitAll()` admits requests
without authentication — a direct security regression (and a violation of the Hard Constraint
"Never add `permitAll()` to auth-gated endpoints" in `references/completion.md`). This skill
therefore **never adds `permitAll()`, not even as a suggestion**: no `edit()`, no commit, no
ready-to-paste matcher snippet. Add one entry to `fixesNotApplied[]` and move on:

```javascript
function flagPermitAllForManualReview(err) {
  // HITL_SECURITY_PATHS is used ONLY to label which known admin path the 403 touched —
  // it is never turned into a .requestMatchers(...).permitAll() edit.
  const knownPath = HITL_SECURITY_PATHS.find(p => (err.location || '').includes(p.replace('/**', '')));
  return {
    category: 'SPRING_SECURITY_DENY_BY_DEFAULT',
    strategy: 'spring_security_permitall',
    error: err.error,
    applied: false,
    requiresManualReview: true,
    requiresHITL: true,               // mandatory human-in-the-loop security gate
    securityImpact: 'adds-permitall', // presence of securityImpact ⇒ flag-only, never fixesApplied
    rootCause: err.rootCause || 'GET blocked by Spring Security 6 deny-by-default authorization',
    service: err.location || null,
    affectedPath: knownPath || null,
    manualAction:
      'Manual security review required: a human must decide the correct authorization rule for this '
      + 'endpoint. This agent does not add permitAll() to any endpoint. Do not assume storefront or '
      + 'admin routes are public.'
  };
  // NOTE: no code snippet is produced — "flag only, no proposal".
}
```

**Iteration signaling for HITL-gated items.** Whenever any error is routed through Strategy B or C
(i.e. the run produced a `fixesNotApplied[]` entry with `requiresHITL: true`), set
`nextIteration.requiresHITL = true` and `nextIteration.shouldRetry = false`. Like the patch-extension
case, the ccv2-update-orchestrator:runtime-validation loop must **not** auto-retry a
security-weakening decision — the orchestrator surfaces it to the user and breaks the loop. Retrying
would re-hit the same 403 every iteration with no legal auto-fix available.

### phase-ccv2-update-fix-runtime-errors-3: Fix — BEAN_CREATION_EXCEPTION

**Strategy A — `bean_interface_migration`**

Bean class was renamed or replaced in Spring 6 / JDK 21 upgrade. The replacement class must come from `UPDATE_ANALYSIS.md` — never guess.

```javascript
async function fixBeanInterfaceMigration(err, codebasePath) {
  // 1. Extract the failing bean class name from the error message
  const classMatch = err.error.match(/class\s+([\w.]+)|bean\s+'([\w.]+)'|'([\w.]+)'\s+could not/i);
  const failingClass = classMatch?.[1] || classMatch?.[2] || classMatch?.[3];
  if (!failingClass) return { applied: false, reason: 'Cannot extract failing class name from error' };

  // 2. Look up replacement in UPDATE_ANALYSIS.md
  const updateAnalysis = await read(`${input.commerceRoot}/update-artifacts/UPDATE_ANALYSIS.md`);
  const replacementMatch = updateAnalysis.match(
    new RegExp(`${escapeRegex(failingClass)}\\s*[→->]+\\s*([\\w.]+)`, 'i')
  );
  if (!replacementMatch) {
    return { applied: false, reason: `No replacement for '${failingClass}' in UPDATE_ANALYSIS.md — manual review required` };
  }
  const replacementClass = replacementMatch[1];

  // 3. Grep for usage sites in custom code
  const usages = await bash({
    command: `grep -rln '${failingClass}' "${codebasePath}" --include='*.java' --include='*-spring.xml' 2>/dev/null`
  });
  for (const file of usages.stdout.trim().split('\n').filter(Boolean)) {
    // Only edit files inside bin/custom/
    if (!file.includes('/bin/custom/') && !file.includes(codebasePath)) continue;
    const content = await read(file);
    const updated = content.replace(new RegExp(escapeRegex(failingClass), 'g'), replacementClass);
    if (content !== updated) {
      await edit({ file_path: file, old_string: content, new_string: updated });
    }
  }
  return { applied: true, strategy: 'bean_interface_migration', replacedClass: failingClass, newClass: replacementClass };
}
```

**Strategy B — `deprecated_adapter_delegation`**

Deprecated/removed framework base-classes (interceptor adapters, configurer adapters, request-wrapper adapters, deprecated-annotation removals) must NOT be rewritten in this skill. The exact old→new mapping is version-specific and lives in the owning release's `update_releases/` docs — `ccv2-update-transform-dynamic` derives it there. This skill's role is only to detect the signal and delegate. No in-skill `extends X → implements Y` regex, no namespace rewrite.

```javascript
async function reportDeprecatedAdapter(err, plan) {
  // No in-skill rewrite rule, no hardcoded `extends X → implements Y`, no namespace regex.
  // The mapping (if any) lives in plan.customCodeIssues[] where the analyzer sourced it
  // from the release docs.
  const issue = (plan?.customCodeIssues || []).find(ci =>
    ci.file && err.location && err.location.includes(ci.file)
  );
  return {
    category: 'BEAN_CREATION_EXCEPTION',
    error: err.error,
    applied: false,
    requiresManualReview: !issue,
    reason: issue
      ? 'Deprecated framework adapter — doc-derived rewrite delegated to ccv2-update-transform-dynamic'
      : 'Deprecated adapter signal but no matching plan.customCodeIssues[] entry — manual review required',
    manualAction: issue
      ? `Re-run ccv2-update-transform-dynamic for release ${issue.release || 'in scope'} to apply the documented adapter rewrite`
      : 'Open UPDATE_ANALYSIS.md for the owning release and consult the framework-adapter section'
  };
}
```

**Strategy C — Flag complex bean failures for manual review**

Circular bean dependency, factory-method failures, profile-gated beans, or `@Autowired` constructor injection with non-nullable required params that Strategies A/B could not resolve. These require an architectural decision, so they are not auto-fixed — add one entry to `fixesNotApplied[]` (bean name + log location preserved) and move on.

```javascript
function flagBeanCreationForManualReview(err) {
  const springFile = err.file || (err.sourceFiles && err.sourceFiles[0]) || '';

  return {
    category: 'BEAN_CREATION_EXCEPTION',
    error: err.error,
    applied: false,
    requiresManualReview: true,
    reason: `Complex bean failure (${err.beanName || 'unknown bean'}) — Strategies A/B exhausted`,
    manualAction: `Review bean '${err.beanName || ''}' at ${err.logLocation || springFile}`
  };
  // No item.fix → routed to fixesNotApplied by the caller.
}
```

### phase-ccv2-update-fix-runtime-errors-4: Fix — SOLR_CORE_NOT_FOUND

**Strategy A — `solr_config_property`**

Mismatch between configured Solr URL/port in `*.properties` and the running Solr process.

```javascript
async function fixSolrConfigProperty(err, commerceRoot) {
  // Detect configured port
  const configuredPort = await bash({
    command: `grep -rhoE '(solr[a-z]*\\.port|solr\\.[a-z.]*port)[[:space:]]*=[[:space:]]*[0-9]+' "${commerceRoot}" 2>/dev/null | grep -oE '[0-9]+$' | head -1`
  });
  // Detect running Solr port
  const runningPort = await bash({
    command: `ss -tlnp 2>/dev/null | grep java | grep -oE ':[0-9]+' | grep -oE '[0-9]+' | head -1 || lsof -i -P -n 2>/dev/null | grep java | grep LISTEN | grep -oE ':[0-9]+' | grep -oE '[0-9]+' | head -1`
  });
  // If mismatch and running port is detectable, update the property file
  // ... locate the property file and edit the port value
}
```

**Strategy B — `solr_schema_field_removal`**

A field referenced in a custom `solrconfig.xml` was removed in Solr 9. Only applies to files under `bin/custom/`.

**No-auto-fix cases** (flag for manual review):
- Solr process not started
- Solr cloud mode misconfiguration
- Core exists but not loaded (requires Solr admin API call — outside this skill's scope)

### phase-ccv2-update-fix-runtime-errors-5: Fix — MISSING_DATA_PATCH_REQUIRED

**Auto-fix rate: 0% (data application) / 100% (patch extension scaffold)**

This category NEVER applies data directly. The absolute rule from `CLAUDE.md` applies: all database changes go through a patch extension with `@SystemSetup(process = Process.UPDATE)`.

```javascript
async function scaffoldPatchExtension(err, codebasePath, commerceRoot, runId) {
  const patchExtName = `update-patch-${runId.replace(/\./g, '')}`;
  const patchExtRoot = `${codebasePath}/${patchExtName}`;

  // 1. Check if patch extension already exists for this run
  const exists = await bash({ command: `test -d "${patchExtRoot}" && echo yes || echo no` });
  if (exists.stdout.trim() === 'yes') {
    // Extension already scaffolded — add impex file for this specific error
    const impexPath = `${patchExtRoot}/resources/impex/patch_${Date.now()}.impex`;
    await write({
      file_path: impexPath,
      content: `# TODO: Patch ImpEx for: ${err.error}\n# Root cause: ${err.rootCause}\n# Add INSERT/UPDATE statements here\n`
    });
    return { scaffoldCreated: false, impexAdded: impexPath };
  }

  // 2. Scaffold the extension directory structure
  await bash({ command: `mkdir -p "${patchExtRoot}/src/com/update/patch/setup"` });
  await bash({ command: `mkdir -p "${patchExtRoot}/resources/impex"` });
  await bash({ command: `mkdir -p "${patchExtRoot}/resources"` });

  // 3. extensioninfo.xml
  await write({
    file_path: `${patchExtRoot}/extensioninfo.xml`,
    content: `<?xml version="1.0" encoding="UTF-8"?>
<extensioninfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="extensioninfo.xsd">
  <extension abstractclassprefix="Generated" classprefix="UpdatePatch" name="${patchExtName}">
    <requires-extension name="core"/>
  </extension>
</extensioninfo>
`
  });

  // 4. SystemSetup class
  const className = 'UpdatePatchSystemSetup';
  await write({
    file_path: `${patchExtRoot}/src/com/update/patch/setup/${className}.java`,
    content: `package com.update.patch.setup;

import de.hybris.platform.core.initialization.SystemSetup;
import de.hybris.platform.core.initialization.SystemSetup.Process;
import de.hybris.platform.core.initialization.SystemSetup.Type;
import de.hybris.platform.core.initialization.SystemSetupContext;
import de.hybris.platform.servicelayer.impex.ImportConfig;
import de.hybris.platform.servicelayer.impex.ImportResult;
import de.hybris.platform.servicelayer.impex.ImportService;
import org.springframework.beans.factory.annotation.Autowired;

@SystemSetup(extension = "${patchExtName}")
public class ${className} {

    @Autowired
    private ImportService importService;

    @SystemSetup(process = Process.UPDATE, type = Type.ALL)
    public void runUpdatePatch(final SystemSetupContext context) {
        // TODO: verify and complete the ImpEx before running ant updatesystem
        importImpex(context, "/${patchExtName}/import/impex/patch_missing_data.impex");
    }

    private void importImpex(final SystemSetupContext context, final String impexPath) {
        final ImportConfig config = new ImportConfig();
        config.setScript(impexPath);
        config.setRemoveOnSuccess(false);
        final ImportResult result = importService.importData(config);
        if (result.isError()) {
            throw new IllegalStateException("Update patch ImpEx failed: " + impexPath);
        }
    }
}
`
  });

  // 5. Placeholder ImpEx
  await write({
    file_path: `${patchExtRoot}/resources/impex/patch_missing_data.impex`,
    content: `# TODO: Update patch ImpEx
# Error: ${err.error}
# Root cause: ${err.rootCause}
#
# Add INSERT/UPDATE statements below.
# This file runs during 'ant updatesystem' via @SystemSetup(process=UPDATE).
# Review carefully before running.
#
`
  });

  // 6. Register in localextensions.xml
  // Use configDir from input (resolved by orchestrator) — avoids weaker find fallback.
  const localextensionsPath = configDir
    ? `${configDir}/localextensions.xml`
    : (await bash({ command: `find "${commerceRoot}" -maxdepth 6 -name 'localextensions.xml' 2>/dev/null | grep -v update-artifacts | grep -v '/env/' | head -1` })).stdout.trim();
  const localextensions = await read(localextensionsPath);
  if (!localextensions.includes(patchExtName)) {
    await edit({
      file_path: localextensionsPath,
      old_string: '</hybrisconfig>',
      new_string: `  <extension name="${patchExtName}"/>\n</hybrisconfig>`
    });
  }

  return { scaffoldCreated: true, patchExtRoot, requiresUpdatesystem: true };
}
```

After scaffolding, add to `fixesNotApplied` (not `fixesApplied`) with `manualAction` describing what the developer must do. Set `nextIteration.requiresUpdatesystem = true` and `nextIteration.shouldRetry = false` — the ccv2-update-orchestrator:runtime-validation loop cannot continue until the ant updatesystem step (ccv2-update-orchestrator) re-runs with the new extension.

### phase-ccv2-update-fix-runtime-errors-6: Fix — SERVLET_CONTEXT_INIT_FAILURE

**Strategy A — `servlet_api_rename` (delegated)**

Residual Servlet-API namespace imports that survived the transform loop are NOT rewritten in this skill. The old→new namespace mapping is release-specific and must come from the release docs via `ccv2-update-transform-dynamic` (which owns that transform, with provenance). This skill only detects the signal and reports a delegation entry — no `javax.* → jakarta.*` or any other namespace rewrite table lives here.

```javascript
async function reportServletApiResidual(err, plan) {
  // No namespace-specific grep/replace, no hardcoded rewrite table. If an API-namespace
  // rename is required, the rule lives in plan.customCodeIssues[] (seeded by the analyzer
  // from the release docs) and the actual edit is performed by ccv2-update-transform-dynamic.
  const issue = (plan?.customCodeIssues || []).find(ci =>
    ci.file && err.location && err.location.includes(ci.file)
  );
  return {
    category: 'SERVLET_CONTEXT_INIT_FAILURE',
    error: err.error,
    applied: false,
    requiresManualReview: !issue,
    reason: issue
      ? 'Servlet-API namespace residue — delegated to ccv2-update-transform-dynamic (doc-derived rule)'
      : 'Servlet context init failure but no matching plan.customCodeIssues[] entry — manual review required',
    manualAction: issue
      ? `Re-run ccv2-update-transform-dynamic for release ${issue.release || 'in scope'} to complete the namespace rewrite`
      : 'Open UPDATE_ANALYSIS.md for the owning release and consult the Servlet / webapp section'
  };
}
```

**Strategy B — `web_xml_schema` (delegated)**

Deployment-descriptor schema/namespace/version shifts are **config transforms**, owned by `ccv2-update-transform-dynamic` (its "properties / XML / server.xml config" rules, derived from the release docs). This skill does not maintain its own XML-rewrite table (no hardcoded `java.sun.com` → `jakarta.ee` or version bumps). Report the finding, delegate.

**Strategy C — `mvc_configurer_signature` (delegated)**

MVC configurer method-signature changes (removed overrides, renamed parameters, new default-method shapes) are derived per release from the upgrade docs. This skill keeps no inline list of changed method signatures. If `analysisResult.proposedFixes[]` carries an approved literal edit for a specific override, apply it exactly; otherwise record a `fixesNotApplied` entry with the location and delegate to `ccv2-update-transform-dynamic` / `ccv2-update-fix-build-errors`.

### phase-ccv2-update-fix-runtime-errors-7: Commit Fixes & Append RUNTIME_FIX_LOG.md

Commit the code fixes and the log row in a single commit.

```javascript
async function commitRuntimeFixes(fixesApplied, runId, iteration) {
  if (fixesApplied.length === 0) return null;

  const summary = fixesApplied
    .map(f => f.category.toLowerCase().replace(/_/g, '-'))
    .join(', ');

  const details = fixesApplied
    .map(f => `- ${f.fix.description}`)
    .join('\n');

  const message = `[Commerce Update run-${runId}] Runtime fix iter ${iteration}: ${summary}

${details}

Files modified: ${new Set(fixesApplied.flatMap(f => f.fix.files)).size}
RUNTIME_FIX_LOG.md (fix log entry)`;

  // Stage ONLY the files this skill changed plus the fix log — never `git add -A`,
  // which would sweep unrelated/sensitive working-tree files into the update commit.
  const changedFiles = [...new Set(
    fixesApplied.flatMap(f => f.fix.files).filter(Boolean)
  )];
  const logPath = `${input.commerceRoot}/RUNTIME_FIX_LOG.md`;
  const toStage = [...changedFiles, logPath]
    .map(p => `'${p.replace(/'/g, `'\\''`)}'`)   // shell-quote each path
    .join(' ');

  await bash({
    command: `git add -- ${toStage}`,
    description: `Stage runtime fixes + log (iteration ${iteration})`
  });
  await bash({
    command: `git commit -m "${message}"`,
    description: `Commit runtime fixes (iteration ${iteration})`
  });

  return (await bash({ command: 'git rev-parse --short HEAD' })).stdout.trim();
}
```
