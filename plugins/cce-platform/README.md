# SAP Commerce Cloud, cloud ERP edition

This is an AI plugin for **SAP Commerce Cloud, cloud ERP edition (CCE)**. It bundles an agent
skill for exploring CCE extension points and implementing synchronous extensions
end-to-end.

## Capabilities

The `cce-extensibility` skill covers:

- **Discovery** — lists all supported extension points (Core + CDC) and explains the
  HTTP contract for each.
- **Pattern guidance** — helps choose between Commerce Serverless Function,
  Side-by-Side Extension (Spring Boot), and Third-Party Integration patterns.
- **Implementation** — scaffolds complete working code (JavaScript `index.mjs` or
  Spring Boot project) from the bundled OpenAPI specs.
- **Core extension points** — cart (before/after creation, before/after operations),
  tax (simulateTax), address (validate, suggest).
- **CDC identity hooks** — login, registration, password reset, SMS, account info,
  org info, social login, SAML enrichment.

## Harness & model

Tested with:

- **Harness:** Claude Code
- **Model:** `claude-opus-4-8`

## Install

See [Download and Installation](../../README.md#download-and-installation) in the main README.
This plugin installs as `cce-platform@sap-commerce-ai-plugins`.

## Skills

| Skill | What it does | Example prompt |
|-------|--------------|----------------|
| [`cce-extensibility`](skills/cce-extensibility/) | Explores CCE extension points, understands contracts, implements Serverless Functions and Side-by-Side Extensions | "Scaffold a serverless function for beforePerformCartOperations" |

Your AI coding agent uses this skill automatically when relevant. In Claude Code you can
also invoke it directly as `/cce-platform:cce-extensibility`.

## Requirements & setup

No additional setup is required. The plugin is self-contained — all 15 OpenAPI YAML
specs are bundled in `skills/cce-extensibility/assets/`. No external API calls or
credentials are needed to explore extension points or generate boilerplate.

For testing generated code against a live environment, you need access to an SAP
Commerce Cloud, cloud ERP edition tenant.

## Ownership & support

Owned by **@SAP/frontliners**. For support, open an issue in this repository and mention
the owning team.
