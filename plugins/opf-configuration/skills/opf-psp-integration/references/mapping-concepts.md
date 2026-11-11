## Mapping Concepts (Quick Reference)

### Authorization Patterns

**FULL_PAGE:**
- `destination.url` = redirect URL (often from session creation response)
- `destination.method` = GET
- Usually needs `remoteApiOutboundMappings` for session creation
- Verify by calling the PSP's get-payment-status endpoint via **`remoteVerifyAuthorizationMappings`** (preferred — drives both `result` and `transactionStatus`) or `remoteVerifyMappings` (fallback — `result` only). Pick exactly one; they are mutually exclusive.

**IFRAME:**
- `destination.url` = PSP's embedded form URL
- `destination.method` = POST
- `destination.contentType` = `application/x-www-form-urlencoded`
- `destination.form` = array of form fields with `${input.*}` and `${vars.*}` placeholders
- Verify via `localVerifyMapping` with HMAC signature check

**HOSTED_FIELDS:**
- `outboundMappings` on authorization = direct API call to PSP's payment endpoint
- `dynamicScript` = JavaScript to load PSP's client-side SDK
- `completeApiOutboundMappings` = for 3DS or additional auth steps
- Verify via response mapping (synchronous result)

### Incremental Authorization (Authorization Adjustment)

**What it is.** Raising the amount held on an *existing, un-captured* authorization without taking a new authorization — the issuer extends the original hold. Standard in hotels (incidentals), car rental (fuel/damage), fuel-at-pump, and any "estimate now, final amount later" flow. It is **not** re-authorization (a fresh auth replacing an expired one) and **not** over-capture (settling for more than was authorized) — OPF models all three separately.

**Where it lives in OPF.** It is **not** a top-level `requestType`. It is the field **`authorizationAdjustmentOutboundMappings`** — an array, same entry shape as any `outboundMappings` — on the **authorization** mapping configuration:

```
PUT /opf/merchant/accountgroups/{groupId}/accounts/{accountId}/authorization
```

In the workbench it is the **"Authorization Adjustment Request"** tab under the Authorization configuration.

**Smart-field template types:**

| templateType | Purpose |
|---|---|
| `authorization_adjustment_outbound_request` | the request OPF sends the PSP to raise the hold |
| `authorization_adjustment_outbound_response` | the PSP's reply, mapped back onto the OPF transaction |

Query them before building the mapping, exactly as for any other context:

```
GET /opf/merchant/accountgroups/{groupId}/accounts/{accountId}/authorization/smartfields/authorization_adjustment_outbound_request
```

**Request-side inputs the adjustment context exposes** (verify live via the smartfields endpoint):
- `${input.pspReference}` — the PSP reference of the **held authorization** being raised; this is the id that goes in the adjust URL path.
- `${input.amountInExponent}` — the **new total** in minor units, *not* the delta. PSPs differ: if the PSP's API wants the increment amount, either compute it in FreeMarker with `isScript: true`, or store the original amount in a custom field at auth time (Rule 36) and subtract.
- `${input.currency}`
- `${vars.*}` as everywhere else.

**Response-side destinations:** see the verified table below. **`authorizationAmountInExponent` is the one that matters** — it writes the new held amount back onto the OPF authorization so a later capture is permitted to exceed the original amount. Omit it and capture stays bounded by the original auth even though the PSP raised the hold.

**Reading the increment out of the response.** PSPs commonly report the increment in an *array* (Revolut: `incremental_authorisations[]` with `old_amount` / `new_amount` / `state`), and the newest entry is the last one. JsonPath filters and positional indexes do not resolve in OPF response `from` paths (Rule 32) — use a FreeMarker `<#list>` with `isScript: true` that assigns on every iteration so the **last** value wins:

```
from: "<#list pspResponse.incremental_authorisations as ia><#assign v = (ia.new_amount)!''></#list>${(v)!''}"
to:   "authorizationAmountInExponent"   (isScript: true)
```

An enum `map` can be attached to the same entry — the script yields the raw state, the `map` translates it. Note the increment may be **asynchronous** (Revolut returns `state: "processing"`), so the order's own top-level `amount` can still show the *old* total in the immediate reply; read the array, not `amount`.

**How it is triggered at runtime.** `POST /opf/gateway/authorization/update` — *this one IS in the spec* (tag `Gateway Runtime`, "Adjust an approved authorization amount"). Body:

```json
{ "authorizationId": "<OPF authorization id from initiate>",
  "order": { "total": 150.00, "currency": "USD" } }
```

`order.total` is **major units** (the Rule 39 convention), and every `order` field is optional — omit `total` and the original authorization's amount is reused. OPF rejects the call once any part of the payment is captured or a capture is in progress. Optional `opf-idempotency-key` header. **This endpoint needs a gateway-scoped token (`opf-txn-mgt`), not the `opf-int-mgt` provisioning token** — an int-mgt bearer gets `403 insufficient_permissions`. Verify early that the merchant's OAuth client actually consumes `opf-txn-mgt`; decode the provisioning JWT and read its `ias_apis` claim (a client limited to `["opf-int-mgt"]` can provision the mapping but can never test it).

**Swagger drift — partial.** The *runtime endpoint* is documented, but the **mapping-config field `authorizationAdjustmentOutboundMappings` and both `authorization_adjustment_outbound_*` templateTypes are absent** from the live `/opf/api/swagger.yaml` (verified: zero occurrences). The deployed API still accepts and persists the field on PUT, and the smartfields endpoints still answer `200` for both templateTypes. Always confirm with a GET after the PUT. See Rule 35 for how to re-derive the names from the workbench SPA bundle if they change.

**Verified live** (OPF-Plus stage, Aug 2026). The request context is **not** a reduced set — it exposes ~158 inputs, essentially the full authorization context (billing/shipping address, browser info, line items, split payments, all `${vars.*}`). The response context is small and exact:

| `to:` destination | Notes |
|---|---|
| `pspReference` | |
| `transactionStatus` | enum — **only `ACCEPTED` / `REJECTED`**, so the `map` must collapse every PSP state into those two |
| `authorizationAmountInExponent` | minor units — the new held amount |
| `authorizationAmount` | major units |
| `currency` | |
| `errorCode`, `errorMessage` | surface the PSP's decline reason |

None are flagged `mandatory`, but `authorizationAmountInExponent` and `transactionStatus` are the two that make the feature work.

**Two things that are easy to get wrong:**

1. **The authorization usually has to be made eligible at creation time.** Most PSPs refuse to adjust an auth that was not opened as an incrementable pre-authorization. Add the required flag to the **create-authorization** mapping as a `fixed: true` literal:
   - **Stripe** — `payment_method_options[card][request_incremental_authorization] = if_available`
   - **Revolut** — `authorisation_type = pre_authorisation` **and** `capture_mode = manual`

   This cannot be retrofitted: an authorization already taken without the flag can never be incremented, so it must be in the mapping before the first test payment.

2. > ⛔ **Anti-pattern — routing this through `sessionUpdateOutboundMappings`.** That field is for
   > session / payment-session updates *during* authorization, such as a cart or address change
   > mid-checkout. It is a different feature and will not adjust an authorized amount.

**PSP constraints to capture in Stage 3 and carry into the E2E pack.** Every PSP caps this, and the caps are what QA actually trips over:

| Constraint | Revolut | Stripe |
|---|---|---|
| Eligible state | order `authorised` only | PaymentIntent `requires_capture` only |
| Payment methods | cards only | cards only |
| Max increments | 10 per order | no hard cap |
| Max cumulative amount | 5× the initial amount | issuer-dependent |
| Concurrency | strictly sequential — parallel increments are declined | sequential |

**Triggering it, and the ids involved** (verified live, Revolut on OPF-Plus stage, Aug 2026):
- `authorizationId` is the OPF **`transactionId` of the AUTHORIZATION transaction** — *not* the `paymentIntent` and not the `orderPaymentId`. Passing the paymentIntent returns `404 "Authorization is missing for tenant…"`, which reads like a config fault but is just the wrong id.
- The `opf-txn-mgt` token also reaches **`/gateway/initiate`** — so one gateway-scoped client can drive the whole lifecycle (initiate → capture → adjust → cancel) without a storefront. This **corrects Rule 34**, which claims initiate needs a distinct storefront/frontend token; `opf-txn-mgt` suffices.
- **`opf-txn-mgt` tokens can be very short-lived — 300 seconds observed**, against 3600 for `opf-int-mgt`. Re-mint before every step of a multi-stage test rather than reusing one token across a run.
- On `/gateway/initiate`, the address DTO field for postcode is **`zip`**, not `postalCode` (the smartfield is `${input.*.postalCode}`, but the runtime DTO is `BaseAddress.zip`). Sending `postalCode` leaves it empty and the PSP rejects the order — a confusing failure, because the mapping looks right.

**It mutates the AUTHORIZATION record in place — there is no adjustment transaction type.** After a successful adjustment, `GET /merchant/transactions?transactionId=<authId>` shows the *same* `AUTHORIZATION` row with its `amount` updated (verified: 537.99 → 650.00 EUR, status still `ACCEPTED`), and a later capture appears as a normal `SETTLEMENT` at the raised amount. Nothing new is created. So when writing validation steps, the assertion is **"the authorization's amount changed"**, not "a new transaction appeared" — QA looking for an `ADJUSTMENT` row will report a false failure. It also means the transaction list alone won't tell you *how many* increments happened; that history lives on the PSP side (Revolut's `incremental_authorisations[]`) and in the OPF request logs.

**⚠️ An unmapped PSP status silently diverges OPF from the PSP — and the money side wins.** This is the sharpest failure mode of the whole feature, found on the first live run. Revolut's docs sample shows the increment coming back `state: "processing"`; the sandbox actually returns **`state: "pending"`**, then settles to `authorised` asynchronously. With `pending` missing from the `transactionStatus` `map`, the field resolved to null and OPF returned:

```
400 business_error "Authorization adjustment not accepted by payment provider, status: null"
```

**But the PSP had already raised the hold.** The shopper was authorized for the higher amount while OPF believed the adjustment failed and kept the old figure. A later capture at the new total would then be refused by OPF even though the funds were there. So for adjustment mappings specifically:
- Enumerate **every** state the PSP can return, including ones only its sandbox emits, and map each to `ACCEPTED` or `REJECTED` (the enum has no third option — Rule 45).
- Treat an *asynchronous, accepted-but-not-yet-settled* state (`pending` / `processing`) as **`ACCEPTED`** — the operation was accepted, exactly as with async refunds. Note the async caveat for reconciliation.
- After any adjustment failure, **check the PSP side before retrying.** A retry after a "failure" that actually succeeded consumes another increment against the PSP's cap and can raise the hold twice.

**Interaction with capture pattern.** Incremental authorization only makes sense with **deferred capture** (`PARTIAL_CAPTURE` / `SINGLE_CAPTURE`); under `AUTO_CAPTURE` there is no open authorization to raise. It is also the *better* alternative to over-capture: `enableOverCapture` lets settlement exceed the authorized amount and relies on the issuer accepting it after the fact, whereas an adjustment obtains the issuer's agreement up front. When a PSP supports adjustment, prefer it over over-capture and say so in the plan.

### Chaining calls inside verify

`verify.remoteVerifyAuthorizationMappings` is an **array executed in order**, exactly like settlement's `outboundMappings` (Rule 37) — so the verify step can do more than one thing. This is how a redirect-pattern integration records a second payment leg, enriches the authorization, or recovers a field OPF's verify context does not expose.

A worked four-call chain (BTePOS card + loyalty split payment):

```
[0] POST <psp>/getOrderStatusExtended     the card payment            (always runs)
[1] POST <psp>/getOrderStatusExtended     the loyalty order           (conditional)
[2] GET  {opf}/merchant/transactions?orderPaymentId=${input.orderId}&expand=accountGroup
                                          -> accountGroup.id into a custom field
[3] POST {opf}/merchant/transactions      records the loyalty leg     (Rule 50)
```

Points that matter:

- **Gate the optional calls** with `outboundConditionAssignment {type:"API", conditionId}` (Rule 31) so an order without the second leg skips them entirely and behaves exactly as before.
- **Custom fields carry state between calls** — `isCustom:true` on a response mapping makes the value readable by later calls in the same chain via `${input.customFields.<name>}`, with `persistCustomField:false` (Rule 36).
- **The verify context is narrow.** `verify_request` exposes roughly 18 inputs — `orderId`, `pspReference`, `referenceId`, `currency`, `customFields`, `vars` — and notably **no `transactionId` and no `accountGroupId`**. Recover what you need with a chained GET rather than hardcoding it as a variable.
- **OPF can call its own API from a mapping**, but only with an `opf-txn-mgt`-scoped token. Since OPF's OAUTH2 authentication silently drops a `resource` field, append it to the token URL as a query parameter: `https://<ias>/oauth2/token?resource=urn:sap:identity:application:provider:name:opf-txn-mgt`.
- **Composite values need `isScript: true`** (Rule 33). A value like `LOY-${input.orderId}` is not a bare reference; without the flag it renders empty and the call silently targets nothing.

### Variable Placeholders

In mapping configurations, use these placeholder patterns:
- `${vars.variableName}` — references a stored variable
- `${input.amount}` / `${input.amountInExponent}` — payment amount
- `${input.currency}` — payment currency
- `${input.referenceId}` — OPF order reference
- `${input.resultURL}` — redirect result URL
- `${input.billingAddress.*}` / `${input.shippingAddress.*}` — address fields
- `${input.emailAddress}` — customer email
- `${input.languageCode}` — locale
- `${input.pspReference}` / `${input.authorizationPspReference}` / `${input.settlementPspReference}` / `${input.authPspReference}` — PSP references
- `${input.token}` — stored payment token
- `${input.requestBody}` — raw request body (for HMAC digest)
- `${input.headers.HeaderName}` — request header by name
- `${auth.hmac.signature}` / `${auth.hmac.digest}` / `${auth.hmac.hmacFields.*}` — HMAC primitives

### Request/Response Mapping Fields

For outbound mappings with `requestMappingFields`:
```json
{
  "from": "$.jsonPath.in.request",
  "to": "${input.opfField}",
  "map": null,
  "mappingFieldType": "BODY",
  "fixed": false,
  "isSensitive": false,
  "isObject": false,
  "isScript": false
}
```

For `responseMappingFields`:
- `"from": "pspField", "to": "pspReference"` — maps PSP's transaction ID
- `"from": "status", "to": "transactionStatus", "map": {"PSP_STATUS": "OPF_STATUS"}` — status mapping
- `"from": "httpStatusCode", "to": "transactionStatus", "mappingFieldType": "STATUS", "map": {"201": "ACCEPTED"}` — outcome taken from the **HTTP status** rather than the body, for a response that carries nothing mappable (Rule 56)

An empty success body — for example, `201` on a refund or `204` on tokenization detach — therefore does **not** mean the outcome is unmappable. Drive it from the status (Rule 56). Never substitute a fixed value (Rule 25), and never leave the outcome field unmapped on the grounds that the response cannot supply it: an unmapped `transactionStatus` leaves the transaction permanently non-terminal.

OPF transaction statuses: `ACCEPTED`, `REJECTED`, `PENDING`, `CANCELLED`, `UNAUTHORIZED`.

### Smart fields per response context

OPF defines different smart-field destinations depending on which response is being mapped. **They are NOT interchangeable** — a missing or wrong-context smart field is silently accepted at PUT time but breaks payment processing at runtime.

> ⛔ **Anti-pattern — inferring field names from OpenAPI schemas or examples.** The spec
> descriptions use human-readable labels such as "Verification Result" while the actual API path
> is `result`, so a name read from the schema will not resolve at runtime.

**Canonical source: query the smartfields endpoint at mapping-build time.** Call:

```
GET /opf/merchant/accountgroups/{groupId}/accounts/{accountId}/{requestType}/smartfields/{templateType}
```

`requestType` is the mapping URL path segment (`authorization`, `settlement`, `refund`, `authorization_reversal`, `notification`).

`templateType` selects the request/response template. Key values:

| templateType | When to use |
|---|---|
| `outbound_request` | Request body sent to the PSP (authorization create, capture, refund, reversal). Returns `${input.*}` and `${vars.*}` placeholders. |
| `outbound_response` | Response from the PSP for create/capture/refund/reversal (FULL_PAGE / IFRAME). Minimal set: `pspReference`, `redirectUrl`, `errorCode`, `errorMessage`, `pspCustomerId`. |
| `direct_outbound_response` | Response from the PSP when authorization completes synchronously (HOSTED_FIELDS / DIRECT). Full set: `transactionStatus`, `pspReference`, `paymentMethod`, `cardLast4`, `token`, plus 3DS fields. |
| `verify_request` | Request body for the verify call (get-payment-status). Returns `${input.*}` placeholders for `pspReference`, `referenceId`, etc. |
| `verify_response` | Response from the verify call when the merchant uses **"Verification requires API call"** mode (fallback only). Minimal set: `result` (enum AUTHORIZED / UNAUTHORIZED / CANCELLED / DELAYED), `pspReference`, `authorizationAmount`, `authorizationAmountInExponent`. **`result` is mandatory.** No `transactionStatus` here. |
| `verify_authorization_response` | **(Preferred)** Response from the verify call when the merchant uses **"Verify Result And Confirm Authorization With An API Call"** mode. Full set: `result` AND `transactionStatus` AND `paymentMethod`, plus `cardLast4`, 3DS fields, `token`, `pspReference`, `errorCode`, `reasonCode`, etc. Use this whenever the PSP returns enough data to populate `transactionStatus`; OPF persists the authorization downstream so no separate confirmation step is needed. |
| `inbound_request` (deprecated) / `authorization_inbound_request` / `settlement_inbound_request` / `refund_inbound_request` / `authorization_reversal_inbound_request` | Inbound notification payload mapping per transaction type. |
| `inbound_response` | Response body OPF should send back to the PSP after receiving a notification (acknowledgment). |
| `pre_inbound_request`, `pre_outbound_request`, `pre_outbound_response`, `session_update_outbound_request`, `session_update_outbound_response`, `stored_value_card_*` | Specialized templates — query smartfields when needed. |

**Critical distinction for FULL_PAGE / IFRAME flows:**

The verify-response template depends on the merchant's chosen verify mode. Confirm the mode with the user during Stage 3:

- **Verification requires API call** → `verify_response` template → mandatory smart field is `result`. There is no `transactionStatus` here. The verify call decides authorization.
- **Verify Result And Confirm Authorization With An API Call** → `verify_authorization_response` template → both `result` and `transactionStatus` exist; `transactionStatus` here is the final authorization outcome and is what OPF will report downstream.

If you map `transactionStatus` on a `verify_response` response, the API silently accepts it but OPF ignores it at runtime — payments stay unverified. Likewise, if you map only `result` on a `verify_authorization_response` and the merchant expected the second mode's full state, the integration won't surface the right status downstream. **Query smartfields and use the names exactly as returned (the `path` field of each entry).**

**Procedure when building any responseMappingFields:**
1. Call the smartfields endpoint for the appropriate `(requestType, templateType)`.
2. Read the response: each entry is `{name, path, mandatory, collection, values?, description}`. The `path` is the destination string for `to:` in your mapping.
3. Map every entry where `mandatory: true` (the API enforces them at runtime even if PUT accepts the mapping without them).
4. Map the rest as needed based on what the PSP returns.

### Custom Fields (free-form named values)

Smart fields are the canonical typed slots OPF understands. **Custom fields** are everything else — free-form named values that the integration carries through but OPF doesn't interpret structurally. They are how you capture PSP-specific data that doesn't have a smart-field equivalent (e.g., PSP-specific reference numbers, wallet IDs returned in the response, fraud-score values, anything you want to surface back to the merchant or store on the OPF transaction).

> ⛔ **Anti-pattern — reaching for a custom field when a direct expression already works.**

For HMAC auth that reads signature / timestamp from headers, use `${input.headers['Header-Name']}` directly in `source` / `target` (Rule 19) — no custom-field hop, no preprocessor. The custom-field pattern is for *persisting* a value into the OPF transaction record or *reusing* it across multiple downstream stages.

To create a custom field on an inbound or outbound mapping, add a mapping entry with:
- `mappingFieldType:` `HEADER` / `BODY` / `PARAMETER` (whichever locates the source value in the request/response)
- `from:` the source path (header name, JSONPath into body, or query parameter name)
- `to:` your chosen custom-field name (free string — pick something descriptive)
- `isCustom: true` (marks this entry as a custom field, not a smart field)
- `persistCustomField:` `true` **only if** the value must be retained on the OPF transaction record; use `false` for values only reused *within* the transaction, and **always `false` for PII** (see Rule 36 — `isCustom:true` alone makes it readable by later mappings in the same transaction; persistence is a separate, additive concern).

The value is then accessible via `${input.customFields.<name>}` from any FreeMarker context.

Example — capture a PSP-specific fraud-score from a notification body for storage on the OPF transaction:

```json
{
  "from": "fraudResult.score",
  "to": "fraudScore",
  "fixed": false,
  "mappingFieldType": "BODY",
  "isCustom": true,
  "persistCustomField": true
}
```

### Notification Transaction Linking (authoritative)

**Source: SAP Help — *Notification Handling*, Open Payment Framework service guide.** This is the documented contract; prefer it over any behaviour inferred from debugging.

When a notification arrives, OPF evaluates identifiers **in priority order** and stops at the first match:

| Priority | Authorization | Authorization Reversal | Settlement | Refund |
|---|---|---|---|---|
| P1 | `referenceId` | `referenceId` | *not used* | *not used* |
| P2 | `transactionId` | `transactionId` | `transactionId` | `transactionId` |
| P3 | `merchantReference` | `merchantReference` | `merchantReference` | `merchantReference` |
| P4 | `pspReference` validation | `pspReference` validation | `pspReference` validation | `pspReference` validation |
| P5 | `pspReference` fallback | `pspReference` fallback | `pspReference` fallback | `pspReference` fallback |
| P6 | no match → **DROPPED** | no match → **DROPPED** | no match → **DROPPED** | no match → **DROPPED** |

**The single most important row is P1.** `referenceId` is used **only** for authorization and authorization reversal. It is **not used at all** for settlement or refund — which is why a settlement notification carrying a correct `referenceId` and no `pspReference` is still dropped. For settlement and refund, correlation starts at `transactionId`, then `merchantReference`, then `pspReference`.

**P4 is a validation step, not a lookup.** Once a transaction is found by P1–P3, OPF checks that its stored PSP reference matches the notification's. A mismatch there can fail a notification that otherwise located its transaction — so keying a transaction by an operation-scoped id the webhook will never carry (Rule 46) breaks correlation even when `transactionId` matched.

**The four identifiers, and what they are scoped to:**

| Identifier | Scope | Supported notification types |
|---|---|---|
| **OPF Reference ID** | created with the authorization and copied to every downstream transaction, so it identifies the *authorization* only — not an individual capture or refund | Authorization, Authorization Reversal |
| **OPF Transaction ID** | unique per transaction (authorization, capture, cancellation, refund) | all types |
| **OPF Merchant Reference** | unique per transaction; 16-char alphanumeric (10 for stored value card) | all types |
| **PSP Reference** | assigned by the PSP and stored in OPF after its response | all types |

The reason `referenceId` cannot serve settlement or refund follows from its scope: one authorization can have many captures and refunds, so the reference is ambiguous for those types.

**Configuring correlation.** Outbound (OPF → PSP): include one or more OPF identifiers in the create/capture/cancel/refund request, choosing whichever the PSP's API will echo back. Inbound (PSP → OPF): map that identifier from the notification payload onto the corresponding OPF field so the lookup can find it.

**Practical rule:** for settlement and refund, make sure the PSP echoes `transactionId` or `merchantReference`, or that the transaction is keyed by a `pspReference` the webhook will actually carry. Relying on `referenceId` for those types cannot work.

### Notification Mapping

Notifications use `inboundMapping` with:
- `contentType` — the PSP's notification content type
- `authenticationIds` — inbound auth methods for verification
- `preprocessingMethodId` — if decryption, decoding or a remote API call is needed (see below)
- `requestMapping` — per transaction type (authorization, settlement, refund) with `requestExample` AND `requestMappingFields` inside each
- `responseMapping.content` — acknowledgment response (e.g., `"[accepted]"`)

### Pre-processing Methods for Notifications (documented procedure)

**Source: SAP Help — *Notification Handling*.** Use a pre-processing method when the PSP sends an encrypted or encoded notification, or when the webhook only signals an event and the detail must be fetched by an API call. Steps execute **top to bottom**.

- **Mapping the payload.** Map the whole message or a child attribute onto the pre-processing payload. **If the notification is not mapped, the pre-processing step consumes the whole notification message as the payload.**
- **Decoding.** OPF currently supports **UTF-8 charset and BASE64 encoding** only.
- **Decryption.** Algorithm AES, plus charset, block mode, security provider, padding, and the encoding used for the secret key. The **initialization vector** is supplied by a FreeMarker expression reading from the notification — usually a request header — and an optional **authentication tag** can be pulled from the header too.
- **API call.** Configure URL, authentication method, headers, and request/response mapping. The call can read the notification's **payload, headers, request parameters and custom fields**. **Once the API-call step maps a response payload, the original notification message is replaced by it** — which is why `${input.body}` at authentication time is the fetched document, not the PSP's raw webhook (the trap behind needing the raw body in a custom field for signature verification).
