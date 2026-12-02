# existing-cart-rule

Commerce Serverless Function project for SAP Commerce Cloud, cloud ERP edition.
The function is implemented in `functions/cart.mjs` and exposes a named two-argument
`handler(extensionPointRequest, functionConfiguration)` export.

## Local development

Use Node.js 22 or later. This is a local tool, not the CSF runtime. The project has no
dependencies and no install step: the packager uses only Node.js built-ins. `cce-csf.json`
holds the function name and entry module.

```sh
node --check functions/cart.mjs
node --test
node scripts/package-csf.mjs
```

Do not add npm packages to this project; the function must stay self-contained.
