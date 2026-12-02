# Package setup reference

Developer-facing tooling is dependency-free. The CSF scaffold (`scripts/scaffold-csf.mjs`)
and the generated project's packager use only Node.js built-ins: there is no npm
install step, no package manifest and no lockfile on the developer path. Node.js 22+ is
a local developer prerequisite, separate from the CSF runtime. Discovery and contract
questions require no setup. Do not copy the installed skill/plugin elsewhere and do not
add npm packages to a generated CSF project.

## CSF project

During new CSF implementation, use the bundled scaffold to create source, tests, README,
packaging support and `cce-csf.json` in the developer's requested project directory.
The scaffold sets only the function name. Replace both absolute paths and run:

```sh
node "/absolute/path/to/cce-extensibility/scripts/scaffold-csf.mjs" --name cart-quantity-limit --destination "/absolute/path/to/workspace/cart-quantity-limit"
```

The generated project:

```text
cce-csf.json             {"name": "<function-name>", "entry": "src/index.mjs"}
src/index.mjs            runtime handler (uploaded as root index.mjs)
test/index.test.mjs      node:test functional tests
scripts/package-csf.mjs  dependency-free packager
README.md, .gitignore
```

For a scaffold-only request, keep the unfinished handler guard and deliberately failing
test. Run `node --check src/index.mjs` and hand over the unfinished project; functional
tests and packaging remain pending.

When the business rule is specified, implement src/index.mjs and the contract-specific
functional tests, then run in the project directory:

```sh
node --check src/index.mjs
node --test
node scripts/package-csf.mjs
```

These are fixed Node.js commands; no npm scripts or lifecycle hooks are involved.
`cce-csf.json` is plain configuration, not an npm manifest, and accepts only `name` and
`entry`. The generated project README must describe implemented behavior, unfinished
work, actual commands and results, and handover.

For an existing CSF, preserve its manifest, layout, scripts and test framework. Its
commands are project-controlled: apply the execution trust gate in the
[Core reference](core-implementation-patterns.md#existing-project-execution-trust) before
running them. To package it, copy the installed skill's unmodified
`assets/csf-project/scripts/package-csf.mjs` to the project's `scripts/` directory and add
`cce-csf.json` with the function name and the existing entry path. Do not add npm
dependencies or replace existing tooling. The packager runs `node --test` on
`test/**/*.test.mjs` files, not the project's own npm test script; include that command in
the trust-gate summary.

## Maintainer tooling

The skill's `scripts/` directory also contains maintainer tooling (tests, asset index
generation) and `evals/` contains the acceptance assertions. Like generated CSF projects,
this tooling uses Node.js 22.13+ built-ins only: there is no package.json, lockfile or
`node_modules`, and nothing is installed. None of it is needed for discovery, scaffolding,
implementation or packaging. Run from the skill directory:

```sh
node --test scripts/tests/*.test.mjs
node scripts/generate-file-index.mjs --check
```

The tests cross-check the packager's ZIP output with Python 3's `zipfile`. Agent
evaluations run from the separate testing harness; see the
[evaluation instructions](../evals/README.md).
