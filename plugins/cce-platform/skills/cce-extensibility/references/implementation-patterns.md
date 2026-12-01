# CCE Extension Implementation Patterns

This reference provides complete patterns and workflows for implementing SAP Commerce
Cloud synchronous extensions. It covers both implementation approaches and how to package
extensions as deployable plugins.

## Contents

- How CCE Synchronous Extensions Work — before/after hooks and the response contract
- How the spec maps to your function — the OpenAPI spec IS the function's contract
- Request Structure — the four top-level request fields
- Response Patterns — pass-through, block with error, add a message
- Implementation Pattern A: Commerce Serverless Function — JavaScript `index.mjs`,
  self-contained, no external calls
- Implementation Pattern B: Side-by-Side Extension — an HTTP service you host (e.g.
  Spring Boot); contract and response shape
- Implementation Pattern C: Third-Party Integration — Synchronous Extension +
  data mapper
- Example 1: Cart Quantity Restriction (Serverless Function)
- Example 2: Custom Tax Calculation (Side-by-Side Extension)

---

## How CCE Synchronous Extensions Work

When a commerce operation is triggered, CCE invokes your extension and uses its response
to influence the operation. A Commerce Serverless Function (Pattern A) is called by the
runtime as `handler(extensionPointRequest, functionConfiguration)`; a side-by-side
extension (Pattern B) is called as an HTTP webhook:

```
[Customer action] → [CCE Core] → invoke your extension → [your response] → [CCE continues]
```

**Before-hooks** fire before the operation executes. Your response can:
- **Pass through** (`{}`) — let the operation proceed normally
- **Block** (return an `error`) — halt the operation
- **Modify** (return `operations`) — add messages or data

**After-hooks** fire after the operation executes. Your response can:
- **Pass through** (`{}`) — no change
- **Enrich** (return `operations`) — add messages or metadata

**Response contract:**
- Your extension returns a JSON response payload — pass-through (`{}`), block (`error`), or modify (`operations`).
- **Serverless Function (Pattern A):** everything — including errors — is conveyed in the return JSON body.
- **Side-by-Side (Pattern B):** business/validation errors are returned in the JSON body (a normal response), while other failures (`4xx`) use standard HTTP status codes per the extension point's spec.

---

## How the spec maps to your function

Each extension point is documented as an OpenAPI specification (in `../assets/core/*.yaml`
and `../assets/cdc/*.yaml`; in the Extensibility UI it is also visible via the extension
point card's **... > View Metadata**). The spec describes a request and a response, and
that is exactly the function's contract:

- The spec's **request** payload → the **input your function receives** (the
  `extensionPointRequest` argument).
- The spec's **response** payload → the **value your function must return**.

The same mapping applies to a side-by-side extension, at the HTTP layer: the request
payload is the HTTP request body sent to your endpoint, and the response payload is the
HTTP response body your endpoint returns.

So the workflow is always: read the target extension point's spec, model your input from
its request schema, and return exactly what its response schema allows. **Do not assume
fields** — different extension points carry different data.

---

## Request Structure

Every extension point request contains four top-level fields:

```json
{
  "commerceContext": {
    "storeId": "my-store"
  },
  "apiContext": {
    "operations": [
      // the pending operations the API wants to perform (e.g. addToCart,
      // updateCartEntry, deleteCartEntry) — shape is per extension point; see the spec
    ]
  },
  "extensibilityContext": {
    "extensionPointId": "sap.ccm.cart.cartCreation.beforeCartCreation",
    "triggeredAt": "2024-06-15T10:30:00.000Z",
    "id": "sync-ext-abc123"
  },
  "data": {
    // unique per extension point — see the OpenAPI spec
  }
}
```

## Response Patterns

### Pass-through (do nothing)
```json
{}
```

### Block with error
```json
{
  "error": {
    "code": "validation_violation",
    "message": "Human-readable error message",
    "target": "/cart/v1/{baseSiteId}/users/{userId}/carts/{cartId}/operations"
  }
}
```

### Add an informational message
```json
{
  "operations": [{
    "operationId": "addMessages",
    "data": {
      "messages": [{
        "kind": "info",
        "code": "my_info_code",
        "message": "Something useful for the user"
      }]
    }
  }]
}
```

---

## Implementation Pattern A: Commerce Serverless Function

Use this for **simple, self-contained logic** that does not need to call external APIs.
High-frequency, low-latency scenarios.

### Function structure (`index.mjs`)

```javascript
export const handler = (extensionPointRequest, functionConfiguration) => {
    const { commerceContext } = extensionPointRequest;

    // Example: block cart operations if store is restricted
    if (commerceContext.storeId === 'restricted-store') {
        return {
            error: {
                code: "store_restricted",
                message: "Operations are not allowed for this store.",
                target: "/cart/v1/operations"
            }
        };
    }

    // Pass through
    return {};
};
```

**Key rules:**
- Must be a named ES6 export: `export const handler = (extensionPointRequest, functionConfiguration) => { ... }`
- Cannot call external APIs
- Return the response object directly (the runtime handles delivery)

### Workflow
1. Create `index.mjs` with handler logic
2. Write unit tests for the handler before uploading — the function is pure JS and has no external dependencies
3. Upload as a Commerce Serverless Function in CCE
4. Create a Synchronous Extension draft referencing the function
5. Test with a realistic payload from the extension point's OpenAPI spec

---

## Implementation Pattern B: Side-by-Side Extension

Use this for **custom services you build and host** — when you need external API calls,
stateful logic, or reuse across components.

A side-by-side extension is any HTTP service you host (a Spring Boot app on SAP BTP, a
Kyma function, or SAP CAP are all common choices — the pattern does not prescribe a
framework). The contract is at the HTTP layer:

- It exposes an endpoint whose path matches the extension point spec's `path`.
- It receives the extension point's **request payload** as the HTTP request body.
- It returns the extension point's **response payload** as the HTTP response body —
  pass-through (`{}`), block (`error`), or modify (`operations`) — using the HTTP status
  codes defined in the spec.

The response payload has the same shape for every pattern (see *Response Patterns*
above). Represented as data, that is:

```
response = {}                                  // pass-through
         | { error: { code, message, target } } // block
         | { operations: [ { operationId, data } ] } // modify / enrich
```

---

## Implementation Pattern C: Third-Party Integration

Use this when the business logic **already exists in a third-party service** (e.g.,
Avalara for tax, Loqate for address validation). The third-party service itself IS the
side-by-side extension — you configure CCE to call it directly.

### Flow

```
[CCE] → [Outbound Mapping] → [Third-party API] → [Inbound Mapping] → [CCE]
```

### Steps

1. Configure a Synchronous Extension pointing to the third-party API endpoint
2. Use the **data mapper** to define the schema mappings (source schema, target schema,
   transformation expressions)
3. Define the outbound mapping (Commerce → third-party request) as an EXPRESSION mapping
4. Define the inbound mapping (third-party response → Commerce) as an EXPRESSION mapping
5. Simulate the mappings on sample data, then test end-to-end

**EXPRESSION mapping** — field-to-field transformations between the source and target
schemas, defined declaratively in the mapping (no code).

---

## Example 1: Cart Quantity Restriction (Serverless Function)

**Extension point:** `sap.ccm.cart.cartOperations.beforePerformCartOperations`
**Spec file:** `assets/core/spi-cart-cartOperations-beforePerformCartOperations-api-v1/spi-cart-cartOperations-beforePerformCartOperations-api-v1.yaml`
**Use case:** Block cart operations if any entry exceeds quantity 5.

```javascript
// index.mjs
export const handler = (extensionPointRequest, functionConfiguration) => {
    const operations = extensionPointRequest.apiContext?.operations ?? [];
    const maxQty = Number(functionConfiguration?.["MAX-QTY"] ?? 5);

    for (const op of operations) {
        if (op.operationId === 'updateCartEntry' && op.data?.quantity > maxQty) {
            return {
                error: {
                    code: "quantity_limit_exceeded",
                    message: `Maximum quantity per item is ${maxQty}. Requested: ${op.data.quantity}.`,
                    target: "/cart/v1/operations"
                }
            };
        }
    }

    return {};
};
```

---

## Example 2: Custom Tax Calculation (Side-by-Side Extension)

**Extension point:** `sap.ccm.tax.simulateTax.simulateTax`
**Spec file:** `assets/core/spi-tax-simulateTax-simulateTax-api-v1/spi-tax-simulateTax-simulateTax-api-v1.yaml`
**Use case:** Route tax calculation to an external tax service.

The extension exposes an HTTP endpoint that receives the `simulateTax` request payload
and returns the `simulateTax` response payload over HTTP 200. The contract shapes (modelled
from `spi-tax-simulateTax-simulateTax-api-v1.yaml`):

```
// Request payload (fields per spi-tax-simulateTax-simulateTax-api-v1.yaml)
{ commerceContext, extensibilityContext, data: { cart } }

// Response payload — the shared response contract
{}                                           // pass-through
{ error: { code, message, target } }          // block
{ operations: [ { operationId, data } ] }      // return calculated tax
```

The endpoint reads the cart from the request `data`, calls the external tax service, and
maps the result into the response `operations`. Hosting framework and HTTP wiring are left
to the implementer (see Pattern B).
