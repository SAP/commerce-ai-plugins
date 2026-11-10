# SAP Commerce Cloud, Open Payment Framework (OPF)

AI plugin for provisioning and validating **SAP OPF-Plus** payment service provider (PSP)
integrations. It drives an AI coding agent through a guided onboarding conversation, then
calls the OPF Integration Management API directly to create every resource a working PSP
integration needs — strictly against a pre-production tenant with sandbox PSP credentials.

## Capabilities

| Skill | What it does | Example prompt |
|-------|--------------|----------------|
| [`opf-psp-integration`](skills/opf-psp-integration/) | Provisions a complete PSP integration on a pre-production OPF-Plus tenant: opens with an AI-guided onboarding conversation, reads OPF connection details from the shell environment (never chat), gathers PSP details, presents an enterprise-aware plan for review, then creates the account group, account, variables, authentications, preprocessing methods, and mapping configurations via live OPF API calls — reporting each resource ID as it is created. Finally it generates a PSP-tailored end-to-end test template covering the full payment lifecycle (authorization incl. 3DS/redirect APMs, tokenization, reversal, capture, refund, incremental authorization). | "Provision a Mollie hosted-checkout integration on my OPF pre-prod tenant" |

**Scope guardrail — read before installing.** The skill is strictly scoped to a
pre-production OPF tenant with **sandbox** PSP credentials and **sandbox** PSP endpoints.
It verifies the tenant type against the tenant's own `env` (via
`opf-tenant-management-service/tenants/current`) and refuses a production tenant, an
unreadable tenant type, or a production PSP credential/endpoint outright — with no override.
Production payment credentials must never be handled by an AI coding tool. Secrets are read
from exported shell variables and never entered into the conversation. Nothing is created
until you approve a plan; a human stays in control at every state-changing step.

## Supported harness & model

- **Harness:** Claude Code
- **Model:** `claude-opus-5` (last validated 2026-09-22)

Skills built for one model may break on the next, so this pin is the model the skill was
actually exercised on, not a minimum. It follows the open
[Agent Skills](https://agentskills.io) standard so other agents can load it, but Claude Code
is the harness it is validated against — re-validate before relying on it elsewhere.

## Requirements and Setup

See [Download and Installation](../../README.md#download-and-installation) in the main README.
This plugin installs as `opf-configuration@sap-commerce-ai-plugins`.

Before invoking the skill, export the OPF tenant connection details (and any PSP sandbox
secrets) as shell environment variables — they are never pasted into chat. **Choose one of two
credential modes**; the skill asks which you want and supports both equally.

**Mode A — bearer token only.** You mint the token; the skill never handles your client secret.
An OPF token is valid for 60 minutes, which covers a typical provisioning run. If it expires
mid-run the skill stops, tells you what it had completed, and asks you to export a fresh one —
it will not fall back to asking for a client secret.

```bash
export OPF_BASE_URL="https://<tenant>.opf.commerce.<landscape>.context.cloud.sap"
export OPF_TOKEN_URL="https://<your-ias-host>/oauth2/token"
export OPF_CLIENT_ID="..." OPF_CLIENT_SECRET="..."   # used here, then unset

umask 077
TOK=$(mktemp)
curl -sS --config - <<CFG
url = "$OPF_TOKEN_URL"
request = "POST"
header = "Content-Type: application/x-www-form-urlencoded"
data-urlencode = "grant_type=client_credentials"
data-urlencode = "client_id=$OPF_CLIENT_ID"
data-urlencode = "client_secret=$OPF_CLIENT_SECRET"
data-urlencode = "resource=urn:sap:identity:application:provider:name:opf-int-mgt"
output = "$TOK"
CFG
export OPF_TOKEN=$(jq -r .access_token "$TOK")
rm -f "$TOK"
unset OPF_CLIENT_ID OPF_CLIENT_SECRET
```

The response goes to a mode-600 temporary file and is read back with `jq`, so the token is never
piped through an interpreter. `curl --config -` takes the options from stdin, so the secret never
appears in a command's arguments either — `ps` and `/proc/<pid>/cmdline` would otherwise expose it
to any local user. Unsetting the
client credentials afterwards is what makes this Mode A: only `OPF_TOKEN` is left in the
environment the skill inherits.

**Mode B — client credentials.** The skill mints and refreshes tokens itself, so a long session
is never interrupted. The secret stays in the environment and is passed to `curl` over stdin,
never in argv and never into the transcript.

```bash
export OPF_BASE_URL="https://<tenant>.opf.commerce.<landscape>.context.cloud.sap"
export OPF_TOKEN_URL="https://<your-ias-host>/oauth2/token"
export OPF_CLIENT_ID="..."
export OPF_CLIENT_SECRET="..."
```

`OPF_TOKEN` takes precedence — if it is set, the skill uses Mode A and never reads the
client-credential variables. Put these in `~/.zshenv` rather than `~/.zshrc`: non-interactive
shells never read `.zshrc`, so the skill would not see them.

Invoke the skill directly in Claude Code as `/opf-configuration:opf-psp-integration`, or let
the agent select it automatically when the task matches.

## Known limitations

Recorded here deliberately, because an auditor should find them declared rather than discover
them:

- **OPF audit records cannot attribute a change to an individual.** The skill authenticates as
  an OPF service client, so tenant-side audit entries show the client, not the person who ran
  the skill. This is a platform constraint, not a skill choice: the Integration Management API
  authenticates clients, not people, and offers no user-level sign-in to carry an identity
  through. Any route into OPF that uses a service client — including importing an exported
  collection by hand — has the same property. Until OPF can identify the individual,
  attribution has to come from the operator's own record
  of who ran what. Scope note: this applies only to pre-production tenants, since the skill
  refuses production outright.
- **The skill cannot verify that a PSP's documentation is genuine.** It agrees the documentation
  domains with the user at the start of a run, fetches only from those, asks before adding any
  other host, and lists every source in the plan it presents. Judging whether a domain really
  belongs to the PSP remains the user's call — as it is when they browse the same pages
  themselves.
- **No automated test execution.** The end-to-end template is a validation asset for manual and
  exploratory verification, not a test runner. The skill never executes the suite on its own.

## Maintenance

- **The samples-repository pin.** The skill reads SAP's published sample integrations from
  `SAP-samples/open-payment-framework-integration` at one pinned commit, so an altered upstream
  cannot reach a tenant's payment configuration. The pin lives in
  [`skills/opf-psp-integration/SKILL.md`](skills/opf-psp-integration/SKILL.md) under
  "Authoritative external reference". **Bump it on every release of this plugin**: new PSP
  integrations merged upstream are invisible to the skill until the pin moves, and reviewing the
  upstream diff before moving it is the point of pinning. Record the new commit and its date in
  the same place.
- **Model and harness revalidation.** The "Supported harness & model" pin above states what the
  skill was actually exercised against. Re-validate and update it when the model changes.
- **Versioning.** Internally this plugin is **versionless**: `plugin.json` carries no `version`
  and the skill front matter carries no `metadata.version`, so Claude Code falls back to the git
  commit SHA (see [SAP-CONTRIBUTING.md § Versioning](../../SAP-CONTRIBUTING.md#versioning)). That
  is a deliberate repository-wide choice by the owners — bumping a semver on every internal commit
  is churn for no reader — and it is why the eval results table below identifies the build it
  measured by commit rather than by version.
  **At publication the position inverts.** [PUBLISH.md](../../PUBLISH.md) § 6 stamps `1.0.0` into
  the publication copy, and from there the published plugin follows semver on every change:
  **patch** for a fix or a supporting-file edit, **minor** for a new capability, **major** for a
  breaking change to an asset's contract. Set it in two places and bump them together: `version`
  in [`.claude-plugin/plugin.json`](.claude-plugin/plugin.json), which is authoritative and wins
  over any value in `marketplace.json`, and `metadata.version` in the skill's own front matter,
  where the [Agent Skills](https://agentskills.io/specification) standard puts extension fields so
  the version travels with the skill into any harness that loads it.
  **Why this is written down.** FINDING-13 of the 2026-10-01 agentic security review (MEDIUM,
  SSPF-08 / AST07, "No version metadata") requires both declarations, its gap statement being that
  the artifact "cannot be pinned, inventoried, or drift-checked". The publication stamp is what
  closes it; internally the commit SHA is the pin. Anyone proposing to add or remove a version
  declaration should review the security finding that requires both; this has already been
  reversed twice.

## Ownership & support

Owned by **@cx-commerce/team-bamboo**, as declared in
[`CODEOWNERS`](../../CODEOWNERS). For support, open an issue in this repository and mention the
owning team.
