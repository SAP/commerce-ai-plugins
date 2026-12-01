# SAP Commerce Cloud, cloud ERP edition Core Extensibility Guide

> This guide applies to the Core component of SAP Commerce Cloud, cloud ERP edition
> (CCE Core). Other components such as Order Management and Customer Management require
> separate implementation guides.

---

## Overview

The Core component allows you to enhance business logic at dedicated, well-defined
extension points. This guide covers implementation patterns, extension point structure,
plugin packaging, and AI agent rules.

## Table of Contents

- **Part 1: Core Extensibility Concepts** — Synchronous vs asynchronous extension points, implementation patterns, and use case decision guide
- **Part 2: Understanding Extension Points** — Request/response structure and OpenAPI specifications
- **Part 3: Implementation Workflows** — Consolidated guides for implementation
- **Part 4: General AI Agent Rules** — Rules and forbidden behaviors for AI agents
- **Part 5: Official Documentation** — Where to look when something is ambiguous or uncovered

---

## Part 1: Core Extensibility Concepts

### 1.0: Nature of Extension Points — Synchronous vs Asynchronous

CCE Core exposes two kinds of extension points, distinguished by *when* and *how* your
extension runs relative to the business process:

**Synchronous extension points** let you modify business process behavior in real time.
During request processing, when a commerce API reaches the extension point, it invokes
the extension you configured and uses the result to **influence the final response** —
the API waits for your extension before continuing. Example use cases: validating data
(e.g. blocking registration with disposable email addresses), calculating cart taxes, or
adding a gift product to a cart.

**Asynchronous extension points** let you process events in the background **without
affecting the original business process**. When a commerce API reaches the extension
point, it emits an event that your extension processes independently; the API does not
wait for the result. Example use cases: sending personalized marketing materials or
replicating data to external systems.

> **Scope: this skill supports synchronous extension points only.** All extension points,
> contracts, and implementation patterns documented here are synchronous — your extension
> runs in-line and its result shapes the API response (pass through with `{}`, block with
> an `error`, or enrich via `addMessages`). Asynchronous (event-based) extension points
> are **not** covered by this skill. If a developer asks about asynchronous/event-driven
> extensibility, say so explicitly and direct them to the CCE Extensibility Guide rather
> than applying the synchronous patterns below.

### 1.1: Implementation Patterns

#### Side-by-Side Extension

A service that runs independently from Commerce Cloud, providing flexibility in hosting
platform and technology. This includes both custom services you build AND third-party
SaaS providers.

**Types:**

1. **Custom Services You Build and Host** — services on SAP BTP, Kyma functions, or SAP
   CAP. You control the entire lifecycle.
2. **Third-Party Services (SaaS Providers)** — external services like Avalara (tax),
   Vertex (tax), Loqate (address validation). The third-party service itself IS the
   side-by-side extension.

**Ideal use cases:**
- Integrating with established third-party providers
- Logic that needs its own state (e.g., loyalty points, inventory reservations)
- Complex orchestration (calling multiple external APIs)
- Enriching data by calling back to other Commerce APIs
- Low-frequency scenarios
- Business logic reused by other components (e.g., Customer Management)

#### Commerce Serverless Function

A sandboxed JavaScript/TypeScript runtime managed by SAP. You upload the function; the
platform handles the rest.

**Ideal use cases:** High-frequency, low-latency, simple self-contained logic used only
by CCE Core.

**Restriction:** Cannot call external APIs.

### 1.2: Use Case Patterns

> **Key Principle:** For any integration involving data transformation between Commerce
> Cloud and external systems, use the **data mapper** to define the schema mappings
> instead of implementing transformations manually.

#### Pattern A: Commerce Serverless Function

Choose this for new, self-contained business logic — a sandboxed JavaScript/TypeScript
function managed by SAP. Best for simple, high-frequency, low-latency logic used only by
CCE Core. Cannot call external APIs.

#### Pattern B: Side-by-Side Extension

Choose this for new business logic that needs its own state, complex orchestration, calls
to other APIs, or reuse by other components. A service you build and host (SAP BTP, Kyma,
SAP CAP) that CCE invokes.

#### Pattern C: Third-Party Integration

Choose this when the logic already exists in an external service (e.g., Avalara for tax,
Loqate for address validation) — the third-party service itself acts as the side-by-side
extension.

**Implementation:**
1. Configure a Synchronous Extension pointing to the third-party API endpoint.
2. Use the **data mapper** to define inbound and outbound mappings that adapt internal
   Commerce data to the external service and back.

### Understanding the Data Mapper

The **data mapper** is an integrated, pluggable tool that lets two systems communicate in
a headless manner by transforming source data so another system or application can consume
it. In simple terms, it is a conversion tool for data schemas. It is **usage-agnostic** —
it can be used across various commerce flows — and holds **no business logic**; its context
(for example, an address validation flow, a loyalty program, or an external tax provider)
determines what it does. Within synchronous extensibility, you use it to adapt internal
data to external services.

The data mapper requires a **mapping definition** to transform data at runtime:

- a **source schema**,
- a **target schema**, and
- **transformation expressions**.

Given these, the data mapper creates mappings between source and target schema attributes.
Once the mapping definition is complete, you can **simulate** the result on your data.

**Optional flow item:** The data mapper is an *optional* part of the integration flow and
works with **either** integration pattern that talks to an external system — Pattern B
(Side-by-Side Extension) or Pattern C (Third-Party Integration). Use it whenever internal
and external schemas differ; omit it when the schemas already align or the extension
handles the transformation itself. It is a transformation aid, not a required step.

**Important:** The data mapper only transforms data — it does not call external APIs. The
actual call to the third-party service is made by the platform through the Synchronous
Extension configuration.

```
[Commerce Platform]
       |
       v
[Synchronous Extension] --(payload)--> [Outbound Mapping]
       ^                                      |
       |                               (transformed payload)
       |                                      |
       '--(final response)-- [Inbound Mapping] <--'
                                              ^
                                              |
                                     (3rd-party response)
                                              |
                                     [3rd Party API (e.g., Avalara)]
```

### 1.3: Which Pattern Should I Use?

| If you need to... | And... | Your best path is... |
| :--- | :--- | :--- |
| Write new business logic | Simple and self-contained | **Pattern A** → Commerce Serverless Function |
| Write new business logic | Stateful OR complex orchestration | **Pattern B** → Side-by-Side Extension |
| Integrate a 3rd-party service | Logic already exists externally | **Pattern C** → Third-Party Integration (data mapper optional, to bridge schemas) |

---

## Part 2: Understanding Extension Points

### What is an Extension Point?

An extension point is an interface you implement and expose to CCE Core. Each extension
point is described using an OpenAPI Specification to support various technology stacks.

When an API provides a **before** and **after** extension point:
- **before** — contains the current resource being processed (e.g., a cart) and the
  operations that will be executed. You can block or modify the operation.
- **after** — contains the result of operations already executed. You can enrich or add
  messages.

### Extension Point Request Structure

The `commerceContext` and `extensibilityContext` are consistent across all extension
points. The `data` field is unique to each extension point.

```json
{
    "commerceContext": {
        "storeId": "sampleStoreId"
    },
    "extensibilityContext": {
        "extensionPointId": "sap.ccm.cart.cartCreation.beforeCartCreation",
        "triggeredAt": "2024-03-16T15:00:00.000Z",
        "id": "synchronous-extension-123"
    },
    "data": {}
}
```

### Extension Point Response Structure

**Success — continue with default logic:**
```json
{}
```

**Success — add a message:**
```json
{
    "operations": [{
        "operationId": "addMessages",
        "data": {
            "messages": [{
                "kind": "info",
                "code": "discount_available",
                "message": "You have a discount available!",
                "target": "cart.entries[3]"
            }]
        }
    }]
}
```

**Error — block the operation:**

> A block reports its error inside the JSON response body (shown below); for the HTTP
> status to return alongside it, follow the extension point's spec.

```json
{
    "error": {
        "code": "validation_violation",
        "message": "The product ZB-135 has a quantity restriction of 5.",
        "target": "/cart/v1/{baseSiteId}/users/{userId}/carts/{cartId}/operations"
    }
}
```

### Extension Point ID Format

```
sap.ccm.{namespace}.{subContext}.{extensionPoint}
```

Examples:
- `sap.ccm.cart.cartCreation.beforeCartCreation`
- `sap.ccm.cart.cartOperations.beforePerformCartOperations`
- `sap.ccm.tax.simulateTax.simulateTax`
- `sap.ccm.address.validateAddress.validate`

---

## Part 3: Implementation Workflows

See `implementation-patterns.md` for complete per-pattern workflows, boilerplate, and worked examples.

---

## Part 4: General AI Agent Rules

- **Extension Point Discovery:** Only use extension points that have a corresponding spec
  file in `assets/core/` or `assets/cdc/`. Do not infer or guess extension points from
  naming patterns.
- **OpenAPI Specification:** Always read the spec file for request/response schemas. Do
  not rely on memory.
- **Error Handling:** A block reports its error inside the JSON response body; for the
  HTTP status to return alongside it, follow the extension point's spec.
- **Extension Point ID Construction:** Build the `extensionPointId` using
  `sap.ccm.{namespace}.{subContext}.{extensionPoint}` — derive from the `extensionPointId`
  example in the spec file, do not copy from the filename.
- **Third-Party Integration:** Use the data mapper to define schema mappings before
  implementing data transformations manually.

### Forbidden Behaviors

- Do not hand-write data transformation logic for a third-party integration when the data
  mapper can express the mapping; define a mapping (source schema, target schema,
  transformation expressions) instead.
- Do not infer or guess extension points from naming patterns.
- Do not recommend extension points that do not have a spec file in `assets/core/` or
  `assets/cdc/`.
- Do not use operations not explicitly defined in the extension point's OpenAPI spec.
- Do not implement, scaffold, or recommend asynchronous (event-based) extension points.
  This skill supports synchronous extension points only (see Part 1, Section 1.0). If the
  developer asks about asynchronous/event-driven extensibility, say so explicitly and
  direct them to the CCE Extensibility Guide — do not apply the synchronous patterns to
  an asynchronous use case.

---

## Part 5: Official Documentation

When something is **ambiguous, unknown, or not covered by the bundled assets** — a field
whose meaning is unclear, an extension point with no spec file, behavior not described in
the OpenAPI specs, or any question you cannot answer confidently from this skill — do not
guess or fabricate. Say so plainly and consult (or direct the user to) the official SAP
documentation **Extensibility** chapter:

| Topic | Official documentation (Extensibility chapter) |
| :--- | :--- |
| **Core** extensibility (cart, tax, address — `assets/core/`) | SAP Commerce Cloud, cloud ERP edition — https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/18cb258adbe045fe96718d63693ed121.html?locale=en-US&version=SHIP |
| **CDC** extensibility (login, registration, password reset, etc. — `assets/cdc/`) | SAP Customer Data Cloud — https://help.sap.com/docs/SAP_CUSTOMER_DATA_CLOUD/8b8d6fffe113457094a17701f63e3d6a/4153b33470b21014bbc5a10ce4041860.html?locale=en-US&q=extensibility&version=SHIP |

Pick the source by the extension point's category: Core extension points → the CC_CEE guide;
CDC extension points → the SAP Customer Data Cloud guide. These links are pinned to the
documentation **version (`SHIP`)** that was current when this skill was authored; the bundled
OpenAPI specs remain the authoritative contract for any extension point that has a spec file,
and the official docs are for everything the assets do not cover.
