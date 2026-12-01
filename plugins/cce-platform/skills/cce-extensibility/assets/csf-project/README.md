# __CSF_NAME__

Unfinished Commerce Serverless Function project for SAP Commerce Cloud, cloud ERP edition.
Implement the selected Core contract and business rule before using this function.
The initial test deliberately fails; packaging is blocked until functional tests pass.

## Local development

Use Node.js 22 or later. This is a local tool, not the CSF runtime. The project has no
`package.json`, no dependencies and no install step: the packager uses only Node.js
built-ins. `cce-csf.json` holds the function name and entry module.

```sh
node --check src/index.mjs
node --test
node scripts/package-csf.mjs
```

Do not add npm packages to this project; the function must stay a single self-contained module.

Implement `src/index.mjs` with a named two-argument `handler(extensionPointRequest,
functionConfiguration)` export. The request and returned response follow the selected
OpenAPI contract; configuration is a separate string-valued key-value map. Return business
errors as the contract's response object. Replace the failing test with meaningful tests
of the actual handler and realistic fixtures.

The packaging command checks the entry syntax with `node --check`, imports it in an isolated
process to confirm the named two-argument `handler` export, runs `node --test` against
`test/**/*.test.mjs`, creates `dist/__CSF_NAME__.zip`, verifies its single root `index.mjs`,
and reruns the tests against the extracted handler. During the import and test runs a loader
hook rejects every module the entry requests, so static imports, re-exports and dynamic
imports reached by tests fail. Dynamic imports in code paths your tests never execute are
not detected. The entry's top-level code runs during this check. TypeScript or multi-file
sources require a separately verified bundling step producing that single module.

The packager runs these checks with an allow-listed environment (path, home, temp,
locale, terminal and Windows system variables only). Tokens, cloud credentials, registry
auth settings and other variables from your shell are not passed to the module or tests.
Stopping packaging (Ctrl+C or SIGTERM) terminates the running command and its
child processes, removes temporary verification workspaces, writes no ZIP, and exits
non-zero with "Packaging cancelled; no ZIP produced."

Verification replaces a temporary copy of the configured entry with the extracted handler
and runs the same tests. Tests must import the configured entry so they exercise it.
The docs describe ECMAScript built-in APIs and exclude Node.js/browser APIs and external
resource calls. They do not establish that the runtime supports every syntax feature
accepted by your local Node.js version. Review the function's APIs and verify runtime behavior in the tenant.
The packager enforces a conservative 2,000,000-byte source/ZIP ceiling against the
documented 2 MB limits; execution time and memory limits require tenant validation.

## Implementation handover

Before presenting this project as complete, replace this section with:

- Implemented behavior and selected extension-point IDs, with the selection rationale.
- Configuration examples and missing/invalid-value policy; no credentials in the project.
- Actual check/test commands and results, plus project and verified ZIP paths.
- Coverage limitations and outstanding tenant validation.

## Tenant next steps

Follow the [CSF deployment and configuration guide](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/27b28915eb1b4ce3816dc8976ae8c2bc.html?locale=en-US&version=LATEST)
to upload the ZIP, configure function key-values, and connect the function to the selected
Synchronous Extension. For a shared cart validation rule, configure each selected
before-hook separately. Test the draft configuration in the tenant before activation.

Review [JavaScript function requirements](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/89778d18aebe46ae911693bfe84598c9.html?locale=en-US&version=LATEST),
[CSF usage policy](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/af2a27e856c04aab83689c50d31b05bc.html?locale=en-US&version=LATEST),
and the [CCE Extensibility Guide](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/18cb258adbe045fe96718d63693ed121.html?locale=en-US&version=LATEST).
