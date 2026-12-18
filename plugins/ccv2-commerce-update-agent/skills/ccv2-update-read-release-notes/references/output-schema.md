# Read Release Notes — Full Output Schema

## Return Value

```json
{
  "success": true,
  "sourceVersion": "2211.35",
  "targetVersion": "2211-jdk21.15",
  "updateType": "MAJOR",
  "jdkFrom": "JDK17",
  "jdkTo": "JDK21",
  "intermediateVersions": ["2211-jdk21.1", "2211-jdk21.2", "..."],
  "releasesInRange": [1, 2, 4, 5, 6],
  "releasesMissingFromDocs": [3],
  "metadataReleasesUsed": [1, 2, 4, 5, 6],
  "docsPerRelease": {
    "2211-jdk21.1": ["upgrading-to-2211-jdk21-1.md", "..."]
  },
  "xrefExpandedDocs": 3,
  "openRewriteRecipes": ["com.sap.cx.rewrite.java.SelectiveCommerceCloudFrameworkUpdate"],
  "resolvedVersions": {
    "springFramework": "6.2.19",
    "springSecurity": "6.3.11",
    "tomcat": "10.1.44",
    "jakartaAnnotationApi": "3.0.0",
    "jakartaServletApi": null,
    "jakartaPersistenceApi": null,
    "jakartaValidationApi": null,
    "tika": null,
    "chartJs": null,
    "solr": {
      "latest": "9.8.1",
      "default": "9.8.1",
      "deprecated": "9.4.1",
      "source": { "latest": null, "default": "9.4.1", "deprecated": null, "provenance": {...} },
      "target": { "latest": "9.8.1", "default": "9.8.1", "deprecated": "9.4.1", "provenance": {...} }
    },
    "tomcatResolution": {
      "source": "9.0.86",
      "target": "10.1.44",
      "status": "RESOLVED",
      "channel": "prose",
      "provenance": {
        "source": { "release": "jdk17.21", "docHref": "upgrading-to-tomcat-9.md", "docSection": "...", "channel": "prose" },
        "target": { "minor": "jdk21.15", "channel": "prose" }
      },
      "releaseNotesHint": { "version": "10.1.44", "file": "/path/to/RELEASE-NOTES" },
      "conflict": null
    }
  },
  "resolvedProvenance": {
    "springFramework": { "minor": "jdk21.15", "channel": "prose" },
    "springSecurity": { "minor": "jdk21.14", "channel": "prose" },
    "tomcat": { "minor": "jdk21.13", "channel": "prose" },
    "solr.target": { "minor": "jdk21.15", "channel": "prose", "docHref": "upgrading-to-solr-9.8.md" },
    "solr.source": { "minor": "jdk17.35", "channel": "prose", "docHref": "..." }
  },
  "solrTransitionDocs": [
    {
      "targetSolrVersion": "9.8",
      "commerceRelease": "2211-jdk21.1",
      "sourceContainerRelease": "jdk17.35",
      "docHref": "upgrading-to-solr-9.8.md",
      "docTitle": "Upgrading to Solr 9.8",
      "docSection": "Upgrading to Solr 9.8",
      "mandatoryEvidence": {
        "noLongerSupported": true,
        "unsupportedVersion": "9.4",
        "explicitlyRequired": false
      },
      "reindex": { "required": true, "wording": "..." },
      "order": 0,
      "channel": "upgrade-task"
    }
  ],
  "sectionsUpdated": 22,
  "lastUpdated": "2025-03-15T10:30:00.000Z",
  "warnings": []
}
```

## Key Fields

| Field | Description |
|-------|-------------|
| `releasesInRange` | Minors actually read from the bundle (present in index.md) |
| `releasesMissingFromDocs` | Minors in upgrade range with no release node in index.md (e.g. `[3, 8, 12, 16]`) |
| `docsPerRelease` | Map from `"2211-jdk21.N"` → array of doc hrefs loaded for that release |
| `xrefExpandedDocs` | Count of docs pulled in via `[text](x.md)` link expansion beyond index.md |
| `resolvedVersions` | Walk-back prose-resolved target library versions; `null` when not stated in docs |
| `tomcatResolution.status` | `RESOLVED` \| `NO_CHANGE` \| `UNKNOWN` \| `UNRESOLVED` |
| `solrTransitionDocs` | Explicit SAP Solr upgrade topics (e.g. "Upgrading to Solr 9.8") discovered across the range |
| `warnings` | Non-fatal issues: missing docs, missing releases, sanitization failures, null versions |

## resolvedVersions Contract

- All library values are **bare sanitized version strings** (e.g. `"6.2.19"`) or `null`
- `null` means: not stated in any in-range guide's prose → downstream skills treat as `manualReview`
- Downstream skills inject these directly into `<version>` tags in pom.xml/build.gradle — never add qualifiers
- `solr` is a compound object; top-level `latest/default/deprecated` are **transitional aliases** of `solr.target.*` (kept for backward compat)
- `tomcatResolution` is a sibling compound — `tomcat` (bare string) stays unchanged

## File Outputs

| File | Description |
|------|-------------|
| `update-artifacts/UPDATE_ANALYSIS.md` | Per-release blocks + 22 cross-cutting sections |
| `update-artifacts/version-update-metadata.json` | Full structured output (all fields above) |
