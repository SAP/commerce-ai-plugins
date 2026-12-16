# CCE Extensibility Overview

SAP Commerce Cloud, cloud ERP edition (CCE) exposes defined extension points so
developers can extend business processes. Capabilities and contracts belong to the
component that publishes each extension point; one component's implementation options
or payloads are not guarantees for other components.

## Synchronous and asynchronous extensibility

With synchronous extensibility, a business process waits for a configured extension's
result before continuing. The extension point defines how that result can affect the
process. With asynchronous extensibility, events can be processed independently and
their results do not change the original request's response. Availability and setup
depend on the component.

## Coverage in this skill

This skill covers the bundled **Core synchronous** contracts and development guidance
for Commerce Serverless Functions and custom side-by-side services. Read
[Core implementation patterns](core-implementation-patterns.md) for Core-specific
lifecycle, contract representations, and implementation choices. Use the generated
[asset index](file-index.md) to find a contract, then read its YAML for details.

CDC, Order Management, asynchronous implementations, detailed third-party mappings,
tenant-aware spec retrieval, and CCE extensibility plugin definitions are outside the
current implementation scope. A topic absent from the bundled specs is not evidence
that the platform lacks that capability. State the coverage limit and use the official
documentation rather than extrapolating Core behavior.

## Official documentation

- [CCE Extensibility Guide](https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/18cb258adbe045fe96718d63693ed121.html?locale=en-US&version=LATEST)
- [SAP Customer Data Cloud extensibility](https://help.sap.com/docs/SAP_CUSTOMER_DATA_CLOUD/8b8d6fffe113457094a17701f63e3d6a/4153b33470b21014bbc5a10ce4041860.html?locale=en-US&q=extensibility&version=LATEST) — handoff for CDC requests

Bundled YAMLs provide the local contract evidence. If they conflict with an official
sample or current documentation, identify the discrepancy for the component owner;
do not silently rewrite the contract or claim unverified runtime behavior.
