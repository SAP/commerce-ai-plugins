# __CSF_NAME__

A Commerce Serverless Function (CSF) for SAP Commerce Cloud, cloud ERP edition.

> **Status: unfinished.** The handler and its test are placeholders. Packaging stays blocked
> until the business rule and meaningful tests are implemented.

## Project layout

| Path | Purpose |
|---|---|
| `src/index.mjs` | The function. Exports `handler(extensionPointRequest, functionConfiguration)` and returns the extension point's response object. |
| `test/index.test.mjs` | Tests of the handler, run with `node --test`. |
| `cce-csf.json` | Function name and entry module. |
| `scripts/package-csf.mjs` | Runs the checks and tests, then builds and verifies `dist/__CSF_NAME__.zip`. |

## Develop and test

Requires Node.js 22 or later. There is nothing to install: the project has no
`package.json` and no dependencies.

```sh
node --check src/index.mjs     # syntax check
node --test                    # run the tests
node scripts/package-csf.mjs   # test, package and verify dist/__CSF_NAME__.zip
```

The function runs in a sandbox that supports ECMAScript built-ins only, without Node.js or
browser APIs and without external calls. Keep it in the single module `src/index.mjs`
without imports; the packager rejects them. `functionConfiguration` holds the string-valued
key-values you configure for the function in the tenant.

## Behavior

_Describe the extension point(s) this function serves, the business rule, its configuration
keys, and how missing or invalid values are handled._

## Deploy

1. Upload `dist/__CSF_NAME__.zip`, configure its key-values, and connect it to a
   synchronous extension for each extension point it serves, as described in the
   [CSF deployment guide](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/27b28915eb1b4ce3816dc8976ae8c2bc.html?locale=en-US&version=LATEST).
2. Assign stores, test, and activate each synchronous extension, as described in
   [implementing synchronous extensions](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/9817483152c0468f94aaa27b6d3a5f84.html?locale=en-US&version=LATEST).

See also the [JavaScript function requirements](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/89778d18aebe46ae911693bfe84598c9.html?locale=en-US&version=LATEST)
and the [CSF usage policy](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/af2a27e856c04aab83689c50d31b05bc.html?locale=en-US&version=LATEST).
