# Build SAP Commerce — Full Output Schema

```json
{
  "success": false,
  "duration": 125.5,
  "buildCommand": "ant clean all",
  "exitCode": 1,
  "errors": [
    {
      "file": "/custom/myext/src/MyClass.java",
      "line": 45,
      "column": 12,
      "message": "cannot find symbol: class HttpServletRequest",
      "category": "symbol_not_found",
      "severity": "error",
      "autoFixable": true
    }
  ],
  "warnings": [],
  "categorizedErrors": {
    "import_error": 456,
    "symbol_not_found": 123,
    "compilation_error": 45,
    "dependency_error": 12,
    "annotation_error": 5,
    "spring_config_error": 3,
    "deprecated_api": 8,
    "unknown": 2
  },
  "buildLog": "/path/to/build.log",
  "updateSystemExecuted": true,
  "updateSystemDuration": 245.8,
  "updateSystemSuccess": true,
  "updateSystemLog": "/path/to/updatesystem.log",
  "serverStarted": true,
  "serverStartDuration": 180.5,
  "serverPort": 9002,
  "serverLog": "<logDir>/tomcat/console.log",
  "hacStatus": {
    "accessible": true,
    "url": "https://localhost:9002",
    "responseTime": 1250,
    "statusCode": 200,
    "loginPageLoaded": true
  },
  "backofficeStatus": {
    "accessible": true,
    "url": "https://localhost:9002/backoffice",
    "responseTime": 2100,
    "statusCode": 200,
    "loginPageLoaded": true
  },
  "runtimeErrors": [],
  "journalEntry": {
    "summary": "Ran '<buildCommand>' — <success|failed>. <totalErrors> errors, <totalWarnings> warnings.",
    "documentationConsulted": [
      "UPDATE_ANALYSIS.md §18 (build error patterns)",
      "<platformHome>/build.xml",
      "<logDir>/build.log"
    ],
    "decisions": [
      "Categorized errors by pattern: <top-3-categories with counts>.",
      "Marked <N> errors as auto-fixable, <M> as manual-review."
    ],
    "problems": [
      {
        "error": "Ant build exited with code <exitCode>",
        "rootCause": "<top-category> errors dominate — likely <update-step> incomplete.",
        "fix": "Deferred to ccv2-update-fix-build-errors for iterative auto-fix."
      }
    ]
  }
}
```
