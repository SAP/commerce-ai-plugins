# cce-platform

Extends your AI coding agent with SAP Commerce Cloud, cloud ERP edition (CCE) platform
knowledge and capabilities.

## Capabilities

The `cce-extensibility` skill helps developers explore the bundled Core synchronous
extension points, understand their OpenAPI-defined contracts, and choose an approach
for Commerce Serverless Functions or custom side-by-side extensions. Implementation
guidance uses the selected contract and the developer's technology stack.
For new JavaScript CSFs, bundled scripts create project plumbing and verify packaging
after contract-specific logic and functional tests have been implemented.
During implementation requests the skill shows a checkbox progress checklist
(scaffolding, tests, packaging, handover) and updates it after every step.

See the [extension point reference](skills/cce-extensibility/references/file-index.md)
for supported Core hooks and their request and response specifications.
Third-party integration requests receive a recommendation and links to official
documentation. CDC, other components, asynchronous implementation, and detailed data
mappings are outside the current skill's implementation scope.

## Harness & model

The plugin was tested with:

- **Claude Code** with Claude Opus 4.8 (`claude-opus-4-8`)
- **OpenCode** with GPT 6.1 Sol
- **GitHub Copilot** with Claude Opus 5.5

Other harness and model combinations are not validated.

## Install

See [Download and Installation](../../README.md#download-and-installation) in the main README.
This plugin installs as `cce-platform@sap-commerce-ai-plugins`.

## Skills

| Skill | What it does | Example prompt |
|-------|--------------|----------------|
| [`cce-extensibility`](skills/cce-extensibility/) | Explores bundled Core extension points and guides synchronous extension development | "Explain how synchronous extensibility works in SAP Commerce Cloud, cloud ERP edition. What happens between a shopper adding a product to the cart and my extension running?" |

Other example prompts:

- "When should I use a Commerce Serverless Function and when a side-by-side extension?"
- "What can I extend in SAP Commerce Cloud, cloud ERP edition?"
- "Show me the request and response contract for Before Cart Operations, with an example of each."
- "I want to restrict the maximum quantity of certain products that a shopper can have in the cart."

Your AI coding agent uses this skill automatically when relevant. In Claude Code you can
also invoke it directly as `/cce-platform:cce-extensibility`.

## Requirements & setup

Contract discovery uses bundled specs and needs no tenant credentials. Local development
and testing require Node.js 22+ for the bundled CSF tooling, or the toolchain for your chosen
side-by-side stack. The bundled CSF tooling uses only Node.js built-ins; npm is not required.
These are developer-machine prerequisites, separate from the CSF runtime.

Tenant validation, upload, and configuration require access to an SAP Commerce Cloud,
cloud ERP edition tenant. Offline unit tests do not require tenant access.

## Ownership & support

Owned by **@SAP/frontliners**. For support, open an issue in this repository and mention
the owning team.
