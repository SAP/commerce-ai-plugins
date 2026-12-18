## Output

JSON transformation plan:

```json
{
  "updateType": "MAJOR|MINOR",
  "docSignals": {
    "deprecatedExt": null
  },
  "summary": {
    "totalFiles": 0,
    "totalJavaFiles": 0,
    "totalXMLFiles": 0,
    "customExtensions": ["customext1", "customext2"],
    "coverageLedger": [
      { "release": "2211-jdk21.14", "docsScanned": 4, "candidatesDerived": 19, "coveredByFastPath": 12, "scanned": 7, "hits": 3 }
    ],
    "buildOrder": ["leafExt", "midExt", "rootExt"],
    "extensionDependencies": { "rootExt": ["midExt"], "midExt": ["leafExt"] },
    "customizeSources": [
      { "path": "core-customize/hybris/config/customize", "type": "STANDARD_CONFIG_CUSTOMIZE", "lifecycle": "KNOWN_STANDARD",           "processingMode": "TRANSFORM_AND_APPLY",  "fileCount": 12 },
      { "path": "core-customize/_CUSTOMIZE_",              "type": "CUSTOMIZE_OVERLAY",        "lifecycle": "PROJECT_SPECIFIC",         "processingMode": "TRANSFORM_AND_REPORT", "fileCount": 34 },
      { "path": "env/dev/customize",                       "type": "ENV_CUSTOMIZE",            "lifecycle": "UNKNOWN_PROJECT_SPECIFIC", "processingMode": "REPORT_ONLY",          "fileCount": 3 }
    ],
    "tomcatSources": [
      { "path": "core-customize/hybris/config/tomcat", "canonicalPath": "/abs/path", "type": "STANDARD_CONFIG_TOMCAT", "lifecycle": "KNOWN_STANDARD",           "processingMode": "TRANSFORM_IN_PLACE",   "logicalRoles": ["STANDARD_CONFIG_TOMCAT"], "fileCount": 8, "inventoryFiles": ["conf/server.xml", "conf/web.xml"] },
      { "path": "core-customize/_CUSTOMIZE_/config/tomcat", "canonicalPath": "/abs/path", "type": "TOMCAT_OVERLAY",     "lifecycle": "PROJECT_SPECIFIC",         "processingMode": "TRANSFORM_AND_REPORT", "logicalRoles": ["TOMCAT_OVERLAY"],         "fileCount": 2, "inventoryFiles": ["conf/server.xml"] },
      { "path": "env/dev/config/tomcat",               "canonicalPath": "/abs/path", "type": "ENV_TOMCAT",            "lifecycle": "UNKNOWN_PROJECT_SPECIFIC", "processingMode": "REPORT_ONLY",          "logicalRoles": ["ENV_TOMCAT"],             "fileCount": 1, "inventoryFiles": ["conf/server.xml"] }
    ]
  },
  "dependencyChanges": [...],
  "deprecatedExtensions": [...],
  "customCodeIssues": [
    {
      "file": "path/to/File.java",
      "lineNumber": 42,
      "issue": "Description of the issue",
      "changeType": "import_replacement|class_replacement|property_change|annotation_change|method_replacement|architectural",
      "oldPattern": "old code pattern",
      "newPattern": "new code pattern (if known)",
      "severity": "high|medium|low",
      "section": "provenance: 'update_releases/<file>.md' — the raw doc the phase-ccv2-update-analyze-commerce-codebase-5.6 sweep swept",
      "sectionTitle": "the doc's nearest title/section text (e.g. 'Tomcat 10.1 Migration') — used by downstream (e.g. transform-dynamic Step 4.7 SSL) to filter semantically via regex",
      "fileClass": "build-deps|tomcat-config|java|xml|properties|other — derived from the hit file path",
      "release": "2211-jdk21.4"
    }
  ],
  "resolvedVersions": "— parsed from UPDATE_ANALYSIS.md '## Resolved Target Versions' table by parseResolvedVersions() — see phase-ccv2-update-analyze-commerce-codebase-0",
  "docsPerRelease": {
    "2211-jdk21.1": ["update-release-2211-jdk21-1.md", "upgrading-to-2211-jdk21-1.md", "..."],
    "2211-jdk21.N": ["..."]
  },
  "solrUpgrade": {
    "sourceSolrVersion": "9.8",
    "sourceVersionSource": "MANIFEST_EXPLICIT | SAP_IMPLICIT_DEFAULT | UNKNOWN",
    "sourceVersionConfidence": "HIGH | MEDIUM | NONE",
    "sourceVersionProvenance": { "manifestPath": "manifest.json", "jsonKey": "solrVersion", "originalValue": "9.8" },
    "decisionCase": "SUPPORTED_PRESERVE | UNSUPPORTED_SOURCE | SAP_EXPLICIT_MIGRATION_REQUIREMENT | UNKNOWN",
    "versionDecisionSource": "TARGET_TPC_DEFAULT | SAP_EXPLICIT_MIGRATION_REQUIREMENT",
    "versionChangeRequired": false,
    "selectedSolrVersion": "9.8",
    "targetSolrVersion": "9.8",
    "optionalLatestAvailable": "9.10",
    "migrationInstructions": [
      {
        "docHref": "upgrading-to-solr-9-8.md",
        "docSection": "Upgrading to Solr 9.8",
        "commerceRelease": "2211-jdk21.1",
        "order": 1,
        "classification": "DETERMINISTIC_AUTO_TRANSFORM | MANUAL_REVIEW | BINARY_PRESERVE | NOT_APPLICABLE | ALREADY_APPLIED",
        "kind": "xml-replace | xml-attribute-set | config",
        "oldPattern": "<lib dir=\"${solr.install.dir:../../../..}/custom_lib_dir_1/lib\" regex=\".*\\.jar\" />",
        "newPattern": "<str name=\"modules\">${solr.modules:analysis-extras,hybris,custom_lib_dir_1}</str>"
      }
    ],
    "configurationSources": [
      { "path": "core-customize/hybris/config/solr", "canonicalPath": "/abs/path", "type": "LOCAL_RUNTIME_SOLR", "processingMode": "TRANSFORM_IN_PLACE", "logicalRoles": ["LOCAL_RUNTIME_SOLR"], "inventoryFiles": [], "binaryFiles": [] },
      { "path": "resources/dev/config/solr",        "canonicalPath": "/abs/path", "type": "ENVIRONMENT_SPECIFIC_SOLR", "processingMode": "REPORT_ONLY", "logicalRoles": ["ENVIRONMENT_SPECIFIC_SOLR"], "envSolrInventory": [] }
    ],
    "baselineFindings": [
      { "file": "configsets/default/conf/solrconfig.xml", "classification": "CUSTOMER_MODIFIED_OR_DIVERGENT", "baselinePath": "<target solrserver path>", "customerPath": "<customer solr path>" }
    ],
    "manifestEdit": {
      "required": false,
      "from": "9.8",
      "to": "9.8",
      "jsonKey": "solrVersion",
      "manifestPath": "manifest.json",
      "normalizedFormat": "major.minor | REJECTED",
      "provenance": { "docHref": "<file>.md", "docSection": "<section title>" }
    },
    "environmentTodos": [
      { "source": "ENVIRONMENT_SPECIFIC_SOLR", "path": "resources/dev/config/solr", "reason": "Env-specific Solr detected — never auto-transformed.", "action": "NOT PERFORMED", "todo": "Review manually and apply the changes per the project's deployment process." }
    ],
    "binaryFindings": [
      { "file": "configsets/default/lib/custom-plugin.jar", "source": "CCV2_SOLR", "type": "jar", "action": "PRESERVED", "compatibility": "UNKNOWN", "manualReview": true }
    ],
    "reindex": { "required": true, "reason": "SAP postrequisite in 'Upgrading to Solr 9.8' recommends re-indexing after upgrade.", "provenance": [{ "docHref": "upgrading-to-solr-9-8.md", "docSection": "Upgrading to Solr 9.8" }] },
    "informationalEvidence": {
      "comment": "The following values are NOT Solr server version evidence.",
      "schemaXmlVersion": [ { "file": "configsets/default/conf/schema.xml", "value": "1.6" } ],
      "luceneMatchVersion": [ { "file": "configsets/default/conf/solrconfig.xml", "value": "9.12" } ],
      "solrClientJar":    [ { "file": "bin/platform/ext-tools/solr-solrj-9.2.1.jar", "version": "9.2.1" } ]
    },
    "status": "PENDING | APPLIED | APPLIED_WITH_WARNINGS | UNCHANGED | MANUAL_REVIEW | PARTIAL | FAILED"
  },
  "binaryFindings": [
    {
      "file": "core-customize/hybris/config/customize/hybris/bin/platform/ext-tools/sonar-ant-task-2.1.jar",
      "source": "STANDARD_CONFIG_CUSTOMIZE",
      "sourceRoot": "config-customize",
      "type": "jar",
      "action": "PRESERVED",
      "compatibility": "UNKNOWN",
      "manualReview": true,
      "metadata": { "sizeBytes": 402877, "sha256": "…" },
      "todo": "Validate compatibility manually."
    }
  ],
  "tomcatTemplateComparison": {
    "status": "COMPARED | PARTIAL | UNAVAILABLE | NO_CUSTOMER_CONFIG",
    "baselines": [
      { "templateRole": "develop", "path": "/abs/.../configtemplates/develop/tomcat", "present": true },
      { "templateRole": "production", "path": "/abs/.../configtemplates/production/tomcat", "present": true }
    ],
    "comparedSources": [
      { "type": "STANDARD_CONFIG_TOMCAT", "path": "core-customize/hybris/config/tomcat", "fileCount": 8 }
    ],
    "findings": [
      {
        "templateRole": "develop",
        "source": "STANDARD_CONFIG_TOMCAT",
        "relativePath": "conf/server.xml",
        "level": "file | element | property",
        "identity": "Connector@port=8443",
        "classification": "TARGET_STANDARD_NEW | CUSTOMER_ADDED | CUSTOMER_MODIFIED_OR_DIVERGENT | MANUAL_REVIEW",
        "detail": "present-in-customer-only | present-in-target-only | differs | ambiguous | unreadable | malformed | target-unreadable | target-malformed | duplicate-key | web.xml-structural-compare-unsupported | structural-scope-unsupported"
      }
    ]
  },
  "tomcatUpgrade": {
    "__comment": "B5 analysis-time PROJECTION (planning language, never executed state). Mirror of solrUpgrade. Built by buildTomcatUpgradeProjection(); rendered by phase-ccv2-update-analyze-commerce-codebase-5.9 into UPDATE_ANALYSIS.md § Tomcat Configuration Migration and consumed by ccv2-update-generate-documentation for the customer-facing Tomcat section. Compound tomcatResolution is read verbatim from version-update-metadata.json — never re-derived, never guessed, never from the target install.",
    "sourceTomcatVersion": "10.1.44 | null (never guessed)",
    "targetTomcatVersion": "10.1.44 | null",
    "resolutionStatus": "RESOLVED | UNKNOWN | NO_CHANGE | UNRESOLVED",
    "resolutionProvenance": { "source": { "release": "jdk17.N", "docHref": "…md", "docSection": "…", "channel": "prose" }, "target": { "minor": "jdk21.N", "channel": "prose" } },
    "versionChangeRequired": false,
    "discoveredSources": [
      { "type": "STANDARD_CONFIG_TOMCAT", "path": "core-customize/hybris/config/tomcat", "processingMode": "TRANSFORM_IN_PLACE", "fileCount": 8, "deploymentOutstanding": false },
      { "type": "TOMCAT_OVERLAY", "path": "core-customize/_CUSTOMIZE_/config/tomcat", "processingMode": "TRANSFORM_AND_REPORT", "fileCount": 2, "deploymentOutstanding": true },
      { "type": "ENV_TOMCAT", "path": "env/dev/config/tomcat", "processingMode": "REPORT_ONLY", "fileCount": 1, "deploymentOutstanding": false }
    ],
    "plannedSsl": [ { "file": "config/tomcat/conf/server.xml", "issue": "Custom server.xml uses Tomcat 9 SSL format - needs SSLHostConfig", "release": "2211-jdk21.1", "projectedState": "PLANNED" } ],
    "customConfigNotes": [ { "category": "tomcat-custom-config", "issue": "…", "file": "…", "severity": "medium" } ],
    "binaries": [ { "file": "…/some.jar", "source": "TOMCAT_OVERLAY", "type": "jar", "action": "PRESERVED", "compatibility": "UNKNOWN" } ],
    "templateComparison": { "status": "COMPARED | PARTIAL | UNAVAILABLE | NO_CUSTOMER_CONFIG", "findings": [] },
    "manualReview": [ { "source": "TOMCAT_TEMPLATE_COMPARISON | TOMCAT_OVERLAY | ENV_TOMCAT | TOMCAT_SSL", "path": "…", "reason": "…" } ],
    "projectedStatus": "DETECTED | PLANNED | NOT_APPLICABLE | UNRESOLVED"
  },
  "duplicateFindings": [
    {
      "relativePath": "hybris/bin/platform/some.properties",
      "kind": "IDENTICAL_DUPLICATE",
      "occurrences": [
        { "source": "STANDARD_CONFIG_CUSTOMIZE", "path": "…", "sha256": "…" },
        { "source": "CUSTOMIZE_OVERLAY",         "path": "…", "sha256": "…" }
      ],
      "action": "REPORT"
    }
  ],
  "envInventory": [
    { "file": "env/dev/customize/config/local.properties", "source": "ENV_CUSTOMIZE", "sourceRoot": "env-customize", "sizeBytes": 812, "sha256": "…", "isBinary": false }
  ],
  "projectSpecificApplication": [
    {
      "source": "CUSTOMIZE_OVERLAY",
      "sourcePath": "core-customize/_CUSTOMIZE_",
      "evidence": "target name=\"customize_local\"",
      "definition": "core-customize/hybris/bin/platform/buildcallbacks.xml",
      "automaticExecution": "NOT PERFORMED",
      "todo": "Validate and execute the project's customization/application procedure manually."
    }
  ],
  "manualReviewItems": [
    {
      "source": "ENV_CUSTOMIZE",
      "path": "env/dev/customize",
      "reason": "Environment-specific customization detected; the update/application lifecycle is project/environment-specific.",
      "action": "NOT PERFORMED",
      "todo": "Review this environment-specific customization manually and apply the changes according to the project's deployment process."
    }
  ]
}
```

### Return value (what the orchestrator sees)

The plan JSON above is written to `update-artifacts/transformation-plan.json`. The skill returns:

```json
{
  "transformationPlan": { /* the plan JSON above */ },
  "planSummary": {
    "totalItems": 0,
    "dependencies": 0,
    "deprecatedExtensions": 0,
    "customCodeIssues": 0,
    "solrDecisionCase": "..."
  },
  "reviewResult": {
    "approved": true,
    "modifications": [],
    "additions": [],
    "removals": [],
    "warnings": [],
    "approvalNotes": "Plan approved with 2 additions.",
    "journalEntry": { /* see ccv2-update-reviewer SKILL.md */ }
  }
}
```

The orchestrator inspects `reviewResult.approved` and throws if false.

## Quick Reference

| Analysis Phase | Tool | Pattern/Command |
|----------------|------|-----------------|
| Find extensions (Signal A) | Glob | `**/extensioninfo.xml` |
| Find extensions (Signal B) | Read | `localextensions.xml` — entries pointing into `bin/custom/` |
| Find extensions (Signal C) | Bash | dirs under `bin/custom/` with a `src/**/*.java` subtree |
| In-scope list (Signal D) | — | All `bin/custom` extensions in scope |
| Doc-mandated identifiers (code changes) | phase-ccv2-update-analyze-commerce-codebase-5.6 coverage sweep | Reads raw `update_releases/*.md` for the in-range releases, derives per-release scan patterns at runtime (no hardcoded tables), greps them against custom code |
| Check dependencies | Read | `pom.xml`, `build.gradle` (versions resolved from the per-release docs; no hardcoded library list) |
| Find custom Tomcat config | Bash | `find <commerceRoot> -maxdepth 8 -name "server.xml" -path "*/tomcat/conf/server.xml" -not -path "*/update-artifacts/*"` |

