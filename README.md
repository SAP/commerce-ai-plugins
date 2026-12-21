# SAP Commerce Cloud AI Plugins

[![REUSE status](https://api.reuse.software/badge/github.com/SAP/commerce-ai-plugins)](https://api.reuse.software/info/github.com/SAP/commerce-ai-plugins)

## Description

`commerce-ai-plugins` is a collection of plugins for AI coding agents to help build
projects faster on SAP Commerce Cloud solutions.

The plugins bundle agent assets that extend AI coding agents with
product-specific workflows and domain knowledge. Skills follow the open
[Agent Skills](https://agentskills.io) format, which can be loaded by Claude Code,
Cursor, GitHub Copilot, OpenAI Codex, and [other clients](https://agentskills.io/clients).
See each plugin's README for its tested harness and model.

## Available Plugins

| Plugin | Description |
| --- | --- |
| [cce-platform](plugins/cce-platform/README.md) | Extends your AI coding agent with SAP Commerce Cloud, cloud ERP edition (CCE) platform knowledge and capabilities. |
| [ccv2-commerce-update-agent](plugins/ccv2-commerce-update-agent/README.md) | Automates the SAP Commerce Cloud custom-code update across any supported release range: major (JDK 17 → JDK 21) or minor (JDK 21.X → JDK 21.Y). |

## Download and Installation

This repository is also a plugin marketplace. A **plugin** is a collection of one or more skills.

The setup depends on which AI agent you use:

- **For Claude Code**: in your terminal, run `claude plugin marketplace add SAP/commerce-ai-plugins` to add the marketplace, then install a selected plugin, for example `claude plugin install cce-platform@sap-commerce-ai-plugins`

- **For other AI agents**: Skills follow the [Agent Skills](https://agentskills.io) open standard. Consult your agent's documentation for how to load them:

  - [Claude Code](https://code.claude.com/docs/en/skills)
  - [Cursor](https://cursor.com/docs/context/skills)
  - [GitHub Copilot / VS Code](https://code.visualstudio.com/docs/copilot/customization/agent-skills)
  - [OpenAI Codex](https://developers.openai.com/codex/skills/)
  - [Gemini CLI](https://geminicli.com/docs/cli/skills/)
  - [Other supported agents](https://agentskills.io/clients)

## How to obtain support

This project is open to feature requests, bug reports, and feedback via
[GitHub issues](https://github.com/SAP/commerce-ai-plugins/issues).

## Contributing

External pull requests are not accepted; please open a
[GitHub issue](https://github.com/SAP/commerce-ai-plugins/issues) instead. See our
[Contribution Guidelines](CONTRIBUTING.md) for details.

## Security / Disclosure

See our [security policy](https://github.com/SAP/.github/blob/main/SECURITY.md) on how
to report potential security issues. Please do not create GitHub issues for
security-related doubts or problems.

## Code of Conduct

We as members, contributors, and leaders pledge to make participation in our community a
harassment-free experience for everyone. By participating in this project, you agree to
abide by its [Code of Conduct](https://github.com/SAP/.github/blob/main/CODE_OF_CONDUCT.md)
at all times.

## License

Copyright 2026 SAP SE or an SAP affiliate company and commerce-ai-plugins contributors.
Please see our [LICENSE](LICENSE) for copyright and license information. Detailed
information including third-party components and their licensing/copyright information is
available [via the REUSE tool](https://api.reuse.software/info/github.com/SAP/commerce-ai-plugins).
