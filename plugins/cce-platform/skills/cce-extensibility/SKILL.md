---
name: cce-extensibility
description: >
  Explore bundled Core synchronous extension points in SAP Commerce Cloud, cloud ERP
  edition (CCE), explain their OpenAPI-defined contracts, and guide Commerce Serverless
  Function or custom side-by-side development. Use for CCE extension-point discovery,
  contract lookup, and implementation requests, including enhancing or modifying an
  existing CCE Commerce Serverless Function project or side-by-side service. Third-party
  integration requests receive a documentation handoff. Does not cover SAP Commerce Cloud
  v2 (CCv2).
license: Apache-2.0
metadata:
  author: SAP CX Commerce
allowed-tools: Read Glob Grep Write Edit Bash(node --check:*) Bash(node --test:*) Bash(node scripts/package-csf.mjs:*) Bash(npm run:*) Bash(npm test:*) Bash(mvn:*) Bash(./mvnw:*) Bash(gradle:*) Bash(./gradlew:*)
---

# CCE Extensibility

Use the bundled Core OpenAPI specs for contract evidence. Read supporting references
only as needed; do not fetch tenant specs or ask the developer to supply a bundled spec.
For unavailable or conflicting information, identify the coverage limit and link official
documentation. This skill supports offline development and provides tenant setup as a handover.
CSF scaffolding and packaging require only Node.js 22+ on the developer machine; no npm install.

## When to Use

Use this skill for CCE extension-point discovery, contract lookup, and Core synchronous
extension development. Bundled contracts live in `assets/core/`; the generated
[asset index](references/file-index.md) locates them.

Read the [overview](references/cce-extensibility-overview.md) for platform concepts and
scope. Read [Core implementation patterns](references/core-implementation-patterns.md)
for lifecycle, contract differences, implementation choices, and worked examples.
Read the [package setup reference](references/package-references.md) when creating a
new CSF project. The scaffold and the generated packager use only Node.js built-ins:
generated CSF projects have no package manifest, lockfile or npm dependencies.

CDC, Order Management, asynchronous implementation, detailed mappings, and CCE extensibility
plugin definitions receive a documentation handoff: state the coverage limit and link the
matching official page as a live URL in your answer — the
[CDC extensibility documentation](references/cce-extensibility-overview.md#official-documentation)
for Customer Data Cloud requests, and the
[CCE Extensibility Guide](references/cce-extensibility-overview.md#official-documentation) for
the other out-of-scope topics. Do not merely name the page; emit the actual link so the
developer can open it. Unrelated programming requests and SAP Commerce Cloud v2 (CCv2)
development do not use this skill.

## Mandatory Workflow

For discovery or contract questions, read the relevant index/specs and answer the question;
finish without generating a project or requesting an implementation choice. For an
implementation request, follow the numbered steps below and report progress as defined in
each step. Do not skip a step or reorder them.

### Step 1 — Identify and confirm the extension point

Read [file-index.md](references/file-index.md). Map the developer's goal to the matching
extension point and spec file. State the extension point name and spec path explicitly and
ask the developer to confirm before proceeding to Step 2.

**Address requests always cover both extension points.** Whenever the developer asks about
address validation or address extension, read both the validate and suggest spec files and
explain both extension points before asking for confirmation.

If the developer's goal does not map to a bundled spec, state that it is not covered by
this skill's bundled contracts, give the reason, link the relevant official documentation,
and stop.

### Step 2 — Confirm the implementation approach

Read [Core implementation patterns](references/core-implementation-patterns.md) Part:
"Implementation choices". Present the three options — Pattern A (Commerce Serverless
Function), Pattern B (side-by-side service), Pattern C (third-party integration) — with a
one-sentence description of each. Recommend the most appropriate pattern for the developer's
goal and ask for confirmation.

For Pattern C: provide a documentation handoff and stop after this step.

### Step 3 — Read the spec and state the contract

Read the spec file for the confirmed extension point. Extract and present:

- `extensionPointId` (the `sap.ccm.*` ID from the spec metadata, not the OpenAPI
  `operationId`)
- Request schema: the top-level fields the function receives and their types
- Response schema: what the function must return for pass-through, error, and enrichment
  cases
- HTTP status codes defined by the spec

Do not proceed to Step 4 until the developer has seen the contract.

### Step 4 — Scaffold or implement

**For a new project (Pattern A):** Copy the scaffold from `assets/csf-project/` into
the developer's chosen directory. Replace `__CSF_NAME__` in `cce-csf.json` with the
function name the developer provided (lowercase, hyphens, 3–50 characters). Write
`src/index.mjs` with the `handler` implementation derived from the confirmed spec.
Replace the failing test in `test/index.test.mjs` with functional tests that import
`src/index.mjs` and exercise the implemented business rule. Run
`node --check src/index.mjs` and `node --test` from the project directory and report
both outputs.

**For an existing project (Pattern A):** Read the existing `src/index.mjs` and
`test/index.test.mjs`. Apply the requested change to `src/index.mjs`. Update or extend
the tests to cover the change. Run `node --check src/index.mjs` and `node --test` and
report both outputs.

**For Pattern B:** Generate the service entry point (HTTP handler) with the endpoint
path, request/response types, and status codes from the spec. No scaffold copy is
needed; write the files the developer requests.

Do not run `node scripts/package-csf.mjs` during scaffolding or implementation; that
command is for the developer to run when their implementation is complete.

### Step 5 — Verify and hand over

Confirm that `node --check` and `node --test` both pass (Step 4 must have run them).
If either fails, fix the issue and re-run before continuing.

Provide the developer with:

- The confirmed extension-point ID and spec path
- Commands to package: `node scripts/package-csf.mjs` (Pattern A)
- Tenant next steps from `assets/csf-project/README.md` (Pattern A) or the equivalent
  for Pattern B
- Any coverage limitations or outstanding tenant validation

---

## Hard Constraints

1. **Only use extension points with a bundled spec in `assets/core/`.** Do not infer
   or extrapolate. If a goal does not map to a bundled spec, say so and link the CCE
   Extensibility Guide.
2. **Follow the HTTP status codes in the spec.**
3. **Pattern A functions must be self-contained.** No static imports, re-exports, or
   runtime `require`/`import()` calls. The packager enforces this; flag it at Step 4.
4. **Before-hooks can block; after-hooks cannot.** Never generate an error return for
   an after-hook.
5. **No CCv2 patterns.** Spring MVC controllers, ImpEx, Backoffice widgets, and CCv2
   Add-ons do not apply to CCE.
6. **No CDC bundled specs.** CDC extension points are not bundled; provide a
   documentation handoff.
