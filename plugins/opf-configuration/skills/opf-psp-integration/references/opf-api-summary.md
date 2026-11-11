# OPF API Summary

## Overview

OPF-Plus (Omnichannel Payment Framework) is a payment gateway orchestration service. It allows merchants to configure PSP integrations via API without writing code. The configuration is done through:

1. **Account Groups** — top-level container for a PSP integration
2. **Accounts** — a specific payment configuration within a group
3. **Variables** — PSP-specific key/value pairs (credentials, hosts, etc.)
4. **Authentications** — auth methods for outbound (to PSP) and inbound (from PSP notifications)
5. **Mapping Configurations** — request/response mappings per transaction type
6. **Preprocessing Methods** — transformations applied to inbound notifications before processing
7. **Condition Expressions** — conditional logic for mappings

## Verb asymmetries

Each of these returns **405** if you guess wrong:

| Resource | Create | Update |
| --- | --- | --- |
| Account group, account | `POST` | **`PATCH`** |
| Variable | `POST` | **`PATCH`** |
| Authentication | `POST` (201, id in `Location`) | **`PATCH`** — `PUT` is 405 |
| Mapping configuration | **`PUT`** — there is no `POST` | **`PUT`**, which *replaces* the whole object |

Two more that cost a round trip to discover: `GET /merchant/authentication-methods` requires
`usageType=inbound|outbound` and answers 400 without it, and the tenant identity lives on
`/opf-tenant-management-service/tenants/current`, not under `/opf/merchant`.

## Key API Endpoints

### Variables
- `POST /merchant/accountgroups/{groupId}/accounts/{accountId}/variables` — Create variable
- `PATCH /merchant/accountgroups/{groupId}/accounts/{accountId}/variables/{variableId}` — Update
- `DELETE` `/merchant/accountgroups/{groupId}/accounts/{accountId}/variables/{variableId}` — Delete

### Account Configuration
- `PATCH /merchant/accountgroups/{groupId}/accounts/{accountId}` — Update account settings (capturePattern, enableOverCapture, enableCaptureReAuth)
- `PATCH /merchant/accountgroups/{groupId}` — Update group settings (authorizationTimeoutDays)

### Authentications
- `POST /merchant/authentications` — Create authentication method
- `PATCH /merchant/authentications/{authenticationId}` — Update
- `DELETE` `/merchant/authentications/{authenticationId}` — Delete

**Authentication Methods:**
- `API_KEY` — header name + value
- `BASIC_AUTH` — username + password
- `HMAC_SIGNATURE_CALCULATION` — inbound signature verification
- `HMAC_OUTBOUND_SIGNATURE_CALCULATION` — outbound signature generation
- `IP_ALLOWLIST` — trusted IP addresses
- `DOMAIN_ALLOWLIST` — trusted domains
- `ENCRYPTED_SESSION_AUTH` — encrypted session-based auth

### Mapping Configurations
- `PUT /merchant/accountgroups/{groupId}/accounts/{accountId}/{requestType}` — Create/update mapping

**Request Types:**
- `authorization` — main payment authorization
- `settlement` — capture/settlement
- `refund` — refund
- `authorization_reversal` — cancel/void
- `notification` — inbound webhooks
- `recurrent_authorization` — recurring/tokenized payments
- `apple_pay` — Apple Pay
- `google_pay` — Google Pay
- `tokenization` — card tokenization

### Preprocessing Methods
- `POST /merchant/preprocessing-methods` — Create preprocessing method (DECRYPT, etc.)

### Condition Expressions
- `POST /merchant/accountgroups/{groupId}/accounts/{accountId}/{requestType}/condition-expressions` — Create condition

## Authorization Patterns

### FULL_PAGE
User is redirected to PSP's hosted page. OPF renders a redirect destination.
- Requires `remoteApiOutboundMappings` for session/payment creation
- `destination.method` = GET, `destination.url` = redirect URL
- Verification via `remoteVerifyMappings` (call back to PSP to check status)

### IFRAME
PSP's payment form is embedded in an iframe. OPF POSTs form data to the PSP's embedded endpoint.
- `destination.method` = POST
- `destination.contentType` = application/x-www-form-urlencoded
- `destination.form` = array of name/value pairs
- Verification via `localVerifyMapping` (HMAC check on redirect response)

### HOSTED_FIELDS
Card fields rendered by PSP's JS SDK. Encrypted card data submitted server-to-server.
- `outboundMappings` on authorization = direct API call
- `dynamicScript` = JavaScript for loading PSP SDK
- `completeApiOutboundMappings` = for 3DS/additional auth steps
- Verification via synchronous response mapping

## Capture Patterns
- `AUTO_CAPTURE` — funds captured at authorization (settlement notification confirms)
- `PARTIAL_CAPTURE` — manual capture required via settlement API call
- `SINGLE_CAPTURE` — one capture per authorization

## Variable Placeholder Syntax

Used in mapping templates:
- `${vars.name}` — stored variable
- `${input.field}` — OPF payment context field
- `${auth.hmac.signature}` — computed HMAC signature
- `${auth.hmac.digest}` — computed digest value
- `${auth.hmac.hmacFields.key}` — HMAC custom fields

## Common Input Fields
- `input.amount` — payment amount
- `input.amountInExponent` — amount in smallest currency unit
- `input.currency` — ISO currency code
- `input.referenceId` — order reference
- `input.resultURL` — return URL after payment
- `input.billingAddress.*` — firstName, lastName, addressLine1, city, state, country, postalCode
- `input.shippingAddress.*` — same fields
- `input.emailAddress` — customer email
- `input.languageCode` — locale
- `input.pspReference` — PSP reference (for capture)
- `input.authorizationPspReference` — auth PSP reference (for reversal)
- `input.settlementPspReference` — settlement PSP reference (for refund)
- `input.authPspReference` — original auth reference
- `input.token` — stored payment token
- `input.requestBody` — raw request body
- `input.redirectUrl` — session redirect URL (from remote API response)

## API Gotchas & Critical Rules

### 1. `requestExample` and `responseExample` are REQUIRED

The API **silently drops** `requestMappingFields` if no `requestExample` is provided on POST-method outbound mappings. Similarly, always include `responseExample` for completeness.

- **Always** include `requestExample` (a JSON string of a sample request body) on any outbound mapping with `method: POST`
- **Always** include `responseExample` (a JSON string of a sample response body) on all outbound mappings
- Without these, the API returns 200 but stores `"mappings": []` — no error is raised

### 2. `remoteApiOutboundMappings` is PLURAL (array)

The field name is `remoteApiOutboundMappings` (plural), and the value is an **array** of mapping objects.

- WRONG: `"remoteApiOutboundMapping": { ... }` (singular, object)
- CORRECT: `"remoteApiOutboundMappings": [{ ... }]` (plural, array)

If you use the singular form, the API silently ignores it — no error, no storage.

### 3. HMAC authentication requires `isHmacSignature` and `secretBaseEncoding`

When creating an authentication with method `HMAC_SIGNATURE_CALCULATION`:
- `"isHmacSignature": true` is mandatory
- `"secretBaseEncoding"` is mandatory — valid values: `BASE16_LOWERCASE`, `BASE16`, `BASE64`, `BASE32`, `BASE32HEX`, `BASE64_URL`
- Both `secret` and `secretBaseEncoding` must be present together

### 4. Notification mappings require mandatory smart fields

Authorization notification type MUST map these smart fields:
- `requestType` — **always derived** from the payload with `from:` + `map:`, never a fixed value
- `transactionStatus` — **always derived** from the PSP status with `from:` + `map:`
- `paymentMethod` — the one field where a fixed value is legitimate, e.g. `{"from": "CREDIT_CARD", "to": "paymentMethod", "fixed": true}`, because a card integration's method does not vary per notification (Rule 22)

> ⛔ **Anti-pattern — a fixed `requestType` or `transactionStatus` on a notification.** OPF accepts
> the `PUT` with HTTP 200, so nothing catches it at provisioning time, and every inbound webhook
> then stamps the same outcome: a shopper who abandons or is declined at the PSP is recorded as
> authorized. See Rule 25, which states this in full.

Without all three, the API returns 400.

### 5. OAuth token for OPF API requires `resource` parameter

When obtaining an OAuth token for the OPF Integration Management API:
- Grant type: `client_credentials`
- Additional parameter: `resource=urn:sap:identity:application:provider:name:opf-int-mgt`
- Token is valid for ~1 hour

### 6. API path prefix

The OPF API base path is `/opf/merchant/...` (not `/api/opf/` or other variations).

### 7. Pattern field behavior

- `pattern` is required for authorization mappings (e.g., `HOSTED_FIELDS`, `FULL_PAGE`, `IFRAME`)
- Other mapping types (settlement, refund, authorization_reversal) do not use `pattern` — omit it or use `DEFAULT`

### 8. HOSTED_FIELDS 3DS redirect must be handled in JavaScript

For HOSTED_FIELDS pattern, unless the PSP's SDK natively handles 3DS redirects (like Adyen's Drop-in does via `action` object), **the jsContent must explicitly redirect the browser** to the 3DS challenge URL.

- Map the PSP's redirect URL from the response to a custom field (e.g., `redirectURL`)
- In the `jsContent`, after `window.Opf.payments.checkout.submit()`, handle the response and redirect:
  ```javascript
  window.Opf.payments.checkout.submit({
    additionalData: { ... },
    onComplete: function(response) {
      if (response.customFields && response.customFields.redirectURL) {
        window.location.href = response.customFields.redirectURL;
      }
    }
  });
  ```
- The `afterRedirectJsContent` then handles the customer returning from the 3DS challenge page
- OPF does NOT automatically redirect for HOSTED_FIELDS — it's the JS's responsibility

### 9. Always pass returnUrl in payment creation for 3DS

When calling the PSP's payment/authorization endpoint, **always map a return URL** so the PSP knows where to redirect the customer after the 3DS challenge:

- Map `${input.resultURL}` to the PSP's return/redirect URL field in the request
- This ensures the customer is redirected back to the OPF checkout page after completing 3DS
- Example: `{"from": "$.cardPaymentMethodSpecificInput.returnUrl", "to": "${input.resultURL}", ...}`
- Without this, the customer will be stuck on the PSP's 3DS page with no way back

### 10. Notification mapping requires `requestExample` per transaction type and `responseMapping`

The notification `inboundMapping` has a different structure from outbound mappings:

- **`requestExample`** goes **inside each transaction type** (authorization, settlement, refund, authorizationReversal), NOT at the top level of `inboundMapping`
- **`responseMapping`** is required to acknowledge the webhook — without it, the PSP may retry the notification
  ```json
  "responseMapping": {
    "content": "[accepted]",
    "contentType": "text/plain",
    "statusCode": "200"
  }
  ```
- The `requestExample` also causes the API to auto-generate additional field mappings from the example JSON structure
- Structure:
  ```json
  "inboundMapping": {
    "authenticationIds": [...],
    "contentType": "application/json",
    "responseMapping": { "content": "[accepted]", ... },
    "requestMapping": {
      "authorization": {
        "requestExample": "{...}",
        "requestMappingFields": { "mappings": [...] }
      },
      "settlement": { "requestExample": "{...}", ... },
      ...
    }
  }
  ```
