# Example: Adyen — Hosted Fields Pattern

## Pattern: HOSTED_FIELDS
## PSP: Adyen
## Capture Pattern: PARTIAL_CAPTURE

## Overview

Adyen's Hosted Fields (Drop-in) integration renders card fields via Adyen's JavaScript SDK (Web Components). The merchant page loads the Adyen JS/CSS, calls `/paymentMethods` to get available methods, then renders the Drop-in component. On submit, OPF calls `/payments` server-to-server with encrypted card data. For 3DS authentication, a `completeApiOutboundMappings` call to `/payments/details` handles the challenge flow.

The key differentiator from FULL_PAGE: no browser redirect. Instead, the payment form lives inline, and authorization happens via direct API call with the response mapped synchronously.

---

## Environment Variables

| Key | Sensitive | Purpose |
|-----|-----------|---------|
| checkoutPaymentHost | false | Adyen checkout API host (e.g., checkout-test.adyen.com) |
| mode | false | Adyen environment (test/live) — passed to JS SDK |
| notificationHmacKey | true | HMAC key for notification signature verification |
| clientKey | false | Adyen client key for JS SDK (e.g., test_7MSJX...) |
| channel | false | Channel identifier (e.g., web) |
| serviceVersion | false | Adyen API version (e.g., v71) |
| nativeThreeDS | false | 3DS preference (e.g., preferred) |
| checkoutShopperHost | false | Adyen CDN for JS/CSS SDK (e.g., checkoutshopper-test.cdn.adyen.com) |
| sdkVersion | false | Adyen SDK version (e.g., 6.10.0) |

---

## Authentications

### 1. Inbound HMAC — Notification Signature (id: 8)
Verifies Adyen notification HMAC (same as Full Page pattern).
```json
{
  "method": "HMAC_SIGNATURE_CALCULATION",
  "algorithm": "HmacSHA256",
  "baseEncoding": "BASE64",
  "secretBaseEncoding": "BASE16",
  "charset": "UTF-8",
  "secretType": "SCRIPT",
  "secret": "${vars.notificationHmacKey}",
  "source": "${input.pspReference}:${input.customFields.originalReference}:${input.customFields.merchantAccountCode}:${input.referenceId}:${input.customFields.value}:${input.customFields.currency}:${input.customFields.eventCode}:${input.customFields.success}",
  "target": "${input.targetSignature}"
}
```

### 2. Inbound Basic Auth — Notification (id: 520)
For notification endpoint basic authentication.
```json
{
  "method": "BASIC_AUTH",
  "username": "{{authentication_inbound_basic_auth_username_export_520}}",
  "password": "{{authentication_inbound_basic_auth_password_export_520}}"
}
```

### 3. Outbound API Key — Main Payment Operations (id: 515)
Used for authorization, capture, refund, reversal, paymentMethods, and payments/details.
```json
{
  "method": "API_KEY",
  "headerName": "x-API-key",
  "headerValue": "{{authentication_outbound_api_key_value_export_515}}"
}
```

### 4. Outbound API Key — Recurrent Authorization (id: 6)
Separate API key for recurring/tokenized payments.
```json
{
  "method": "API_KEY",
  "headerName": "x-API-key",
  "headerValue": "{{authentication_outbound_api_key_value_export_6}}"
}
```

---

## Condition Expressions

Condition expressions enable conditional inclusion of request mapping fields.

### 1. storeCardEnableAdyen
```json
{
  "name": "storeCardEnableAdyen",
  "requestType": "authorization",
  "script": "input.additionalData.storePaymentMethod || input.additionalData.storedPaymentMethodId"
}
```
**Usage:** Conditionally includes `$.recurringProcessingModel` in request only when card storage is active.

### 2. storePaymentMethodShown
```json
{
  "name": "storePaymentMethodShown",
  "requestType": "authorization",
  "script": "input.additionalData.storedPaymentMethodId==false"
}
```
**Usage:** Conditionally includes `$.storePaymentMethod` in request only when NOT using a stored card.

### 3. shipping-address
```json
{
  "name": "shipping-address",
  "requestType": "authorization",
  "script": "input.shippingAddress.country?has_content&&input.shippingAddress.city?has_content&&input.shippingAddress.postalCode?has_content"
}
```
**Usage:** Conditionally includes `$.deliveryAddress` object only when shipping address data is available.

---

## Authorization Mapping (HOSTED_FIELDS)

```json
{
  "pattern": "HOSTED_FIELDS",
  "requestType": "AUTHORIZATION",
  "outboundMappings": [{
    "url": "https://${vars.checkoutPaymentHost}/${vars.serviceVersion}/payments",
    "authenticationIds": ["<outbound-api-key-id>"],
    "method": "POST",
    "requestContentType": "application/json",
    "responseContentType": "application/json",
    "headers": {"Idempotency-Key": "${input.idempotencyKey}"},
    "requestMappingFields": {
      "mappings": [
        {"from": "$.paymentMethod", "to": "${input.additionalData.paymentMethod}", "isObject": true, "isScript": true},
        {"from": "$.authenticationData.threeDSRequestData.nativeThreeDS", "to": "${vars.nativeThreeDS}"},
        {"from": "$.amount.currency", "to": "${input.currency}"},
        {"from": "$.amount.value", "to": "${input.amountInExponent}"},
        {"from": "$.origin", "to": "${input.browserInfo.originUrl}"},
        {"from": "$.channel", "to": "${vars.channel}"},
        {"from": "$.shopperEmail", "to": "${input.emailAddress}"},
        {"from": "$.reference", "to": "${input.referenceId}"},
        {"from": "$.shopperName.firstName", "to": "${input.billingAddress.firstName}"},
        {"from": "$.shopperName.lastName", "to": "${input.billingAddress.lastName}"},
        {"from": "$.merchantAccount", "to": "${input.merchantId}"},
        {"from": "$.countryCode", "to": "${input.billingAddress.country}"},
        {"from": "$.shopperLocale", "to": "${input.contentLanguage}"},
        {"from": "$.billingAddress.country", "to": "${input.billingAddress.country}"},
        {"from": "$.billingAddress.stateOrProvince", "to": "${input.billingAddress.state}"},
        {"from": "$.billingAddress.city", "to": "${input.billingAddress.city}"},
        {"from": "$.billingAddress.street", "to": "${input.billingAddress.addressLine1}"},
        {"from": "$.billingAddress.postalCode", "to": "${input.billingAddress.postalCode}"},
        {"from": "$.deliveryAddress.country", "to": "${input.shippingAddress.country}"},
        {"from": "$.deliveryAddress.city", "to": "${input.shippingAddress.city}"},
        {"from": "$.deliveryAddress.street", "to": "${input.shippingAddress.addressLine1}"},
        {"from": "$.deliveryAddress.postalCode", "to": "${input.shippingAddress.postalCode}"},
        {"from": "$.browserInfo.acceptHeader", "to": "${input.browserInfo.acceptHeader}"},
        {"from": "$.browserInfo.language", "to": "${input.browserInfo.language}"},
        {"from": "$.browserInfo.userAgent", "to": "${input.browserInfo.userAgent}"},
        {"from": "$.browserInfo.screenWidth", "to": "${input.browserInfo.screenWidth}"},
        {"from": "$.browserInfo.screenHeight", "to": "${input.browserInfo.screenHeight}"},
        {"from": "$.browserInfo.timeZoneOffset", "to": "${input.browserInfo.timeZoneOffset}"},
        {"from": "$.browserInfo.colorDepth", "to": "${input.browserInfo.colorDepth}"},
        {"from": "$.browserInfo.javaEnabled", "to": "${input.browserInfo.javaEnabled?string}"},
        {"from": "$.shopperReference", "to": "${input.customerId}"},
        {"from": "$.storePaymentMethod", "to": "${input.additionalData.storePaymentMethod?string}", "isScript": true},
        {"from": "$.shopperInteraction", "to": "<#if input.additionalData.storedPaymentMethodId ==true >ContAuth<#else>Ecommerce</#if>", "isScript": true},
        {"from": "$.returnUrl", "to": "${input.additionalData.returnUrl}", "isScript": true},
        {"from": "$.recurringProcessingModel", "to": "CardOnFile", "fixed": true},
        {"from": "$.applicationInfo.merchantApplication.name", "to": "SAP OPF", "fixed": true},
        {"from": "$.applicationInfo.externalPlatform.name", "to": "SAP OPF", "fixed": true},
        {"from": "$.applicationInfo.externalPlatform.integrator", "to": "SAP", "fixed": true},
        {"from": "$.lineItems[0].quantity", "to": "${input.lineItems[*].quantity}", "arrayPath": "$.lineItems", "arrayMapping": true},
        {"from": "$.lineItems[0].amountExcludingTax", "to": "${input.lineItems[*].unitPriceInExponent}", "arrayPath": "$.lineItems", "arrayMapping": true},
        {"from": "$.lineItems[0].description", "to": "${input.lineItems[*].productName}", "arrayPath": "$.lineItems", "arrayMapping": true}
      ]
    },
    "requestMappingFieldsConditionAssignments": [
      {"path": "$.recurringProcessingModel", "type": "ATTRIBUTE", "conditionId": "{{condition_storeCardEnableAdyen_...}}"},
      {"path": "$.deliveryAddress", "type": "OBJECT", "conditionId": "{{condition_shipping-address_...}}"},
      {"path": "$.storePaymentMethod", "type": "ATTRIBUTE", "conditionId": "{{condition_storePaymentMethodShown_...}}"}
    ],
    "responseMappingFields": {
      "mappings": [
        {"from": "pspReference", "to": "pspReference"},
        {"from": "resultCode", "to": "transactionStatus", "map": {"Authorised": "ACCEPTED", "Refused": "REJECTED", "IdentifyShopper": "PENDING", "RedirectShopper": "PENDING", "ChallengeShopper": "PENDING", "Pending": "PENDING"}},
        {"from": "paymentMethod.brand", "to": "cardType", "map": {"visa": "VISA", "mc": "MASTERCARD", "amex": "AMEX", "discover": "DISCOVER"}},
        {"from": "paymentMethod.type", "to": "paymentMethod", "map": {"scheme": "CREDIT_CARD", "applepay": "APPLE_PAY", "googlepay": "GOOGLE_PAY"}},
        {"from": "errorCode", "to": "errorCode"},
        {"from": "refusalReason", "to": "reasonCode"},
        {"from": "additionalData.expiryDate", "to": "cardExpiryDate"},
        {"from": "additionalData.cardSummary", "to": "cardLast4"},
        {"from": "additionalData.cardHolderName", "to": "cardHolderName"},
        {"from": "additionalData.cardBin", "to": "cardBinNumber"},
        {"from": "additionalData.['recurring.recurringDetailReference']", "to": "token"},
        {"from": "additionalData.['threeds2.threeDS2ResponseData.threeDSServerTransID']", "to": "threeDSServerTransID"},
        {"from": "additionalData.['threeds2.threeDS2ResponseData.transStatus']", "to": "threeDSTransStatus"},
        {"from": "action.#object", "to": "action", "isCustom": true},
        {"from": "['details.#object']", "to": "detials", "isCustom": true},
        {"from": "resultCode", "to": "resultCode", "isCustom": true},
        {"from": "action.paymentData", "to": "paymentData", "isCustom": true, "persistCustomField": true}
      ]
    }
  }],
  "dynamicScript": { /* see Dynamic Script section */ },
  "remoteApiOutboundMappings": [{ /* /paymentMethods call */ }],
  "completeApiOutboundMappings": [{ /* /payments/details call */ }],
  "sessionUpdateOutboundMappings": [{ /* /paymentMethods refresh call */ }]
}
```

---

## Dynamic Script (JavaScript SDK)

The `dynamicScript` section loads Adyen's Web Components SDK and renders the Drop-in:

```json
{
  "dynamicScript": {
    "cssUrls": [{"url": "https://${vars.checkoutShopperHost}/checkoutshopper/sdk/${vars.sdkVersion}/adyen.css"}],
    "jsUrls": [{"url": "https://${vars.checkoutShopperHost}/checkoutshopper/sdk/${vars.sdkVersion}/adyen.js"}],
    "html": "<div id=\"dropin-container\"></div>",
    "htmlContentMode": "SEPARATE",
    "jsContextFields": [
      {"path": "${input.orderId}"},
      {"path": "${input.referenceId}"},
      {"path": "${input.amountInExponent}"},
      {"path": "${input.currency}"},
      {"path": "${input.resultURL}"},
      {"path": "${input.contentLanguage}"},
      {"path": "${vars.clientKey}"},
      {"path": "${vars.mode}"},
      {"path": "${input.billingAddress.country}"},
      {"path": "${input.customFields.responseBody}"}
    ],
    "jsContent": "/* Drop-in initialization script that: \n     1. Parses paymentMethodsResponse from OpfContext.customFields.responseBody\n     2. Creates AdyenCheckout configuration with clientKey, locale, environment\n     3. On submit: calls window.Opf.payments.checkout.submit() with payment data\n     4. On additional details: calls window.Opf.payments.checkout.submitComplete()\n     5. Handles success/pending/fail/cancel callbacks\n  */",
    "afterRedirectJsContent": "/* After-redirect script that:\n     1. Reads redirectResult/payload/MD/PaRes from URL params\n     2. Calls window.Opf.payments.redirect.submitCompleteRedirect() with details\n  */"
  }
}
```

**Key SDK callbacks:**
- `onSubmit` → calls `window.Opf.payments.checkout.submit()` with additionalData including paymentMethod, returnUrl, storePaymentMethod
- `onAdditionalDetails` → calls `window.Opf.payments.checkout.submitComplete()` for 3DS challenge resolution
- After redirect → calls `window.Opf.payments.redirect.submitCompleteRedirect()` with redirect details

---

## Remote API Outbound Mapping (Payment Methods)

Called before rendering the Drop-in to get available payment methods:

```json
{
  "url": "https://${vars.checkoutPaymentHost}/${vars.serviceVersion}/paymentMethods",
  "authenticationIds": ["<outbound-api-key-id>"],
  "method": "POST",
  "requestContentType": "application/json",
  "requestMappingFields": {
    "mappings": [
      {"from": "$.amount.currency", "to": "${input.currency}"},
      {"from": "$.amount.value", "to": "${input.amountInExponent}"},
      {"from": "$.merchantAccount", "to": "${input.merchantId}"},
      {"from": "$.countryCode", "to": "${input.billingAddress.country}"},
      {"from": "$.channel", "to": "${vars.channel}"},
      {"from": "$.shopperLocale", "to": "${input.contentLanguage}"},
      {"from": "$.shopperReference", "to": "${input.customerId}"}
    ]
  },
  "responseMappingFields": {
    "mappings": [
      {"from": "#object", "to": "responseBody", "isCustom": true}
    ]
  }
}
```

**Note:** The full response JSON is stored in `responseBody` custom field, then passed to the JS SDK via `OpfContext.customFields.responseBody`.

---

## Complete API Outbound Mapping (3DS — /payments/details)

Handles 3DS fingerprint/challenge resolution:

```json
{
  "url": "https://${vars.checkoutPaymentHost}/${vars.serviceVersion}/payments/details",
  "authenticationIds": ["<outbound-api-key-id>"],
  "method": "POST",
  "requestContentType": "application/json",
  "requestMappingFields": {
    "mappings": [
      {"from": "$.details", "to": "${input.additionalData.details}", "isObject": true},
      {"from": "$.paymentData", "to": "${input.customFields.paymentData}"}
    ]
  },
  "responseMappingFields": {
    "mappings": [
      {"from": "pspReference", "to": "pspReference"},
      {"from": "resultCode", "to": "transactionStatus", "map": {"Authorised": "ACCEPTED", "Refused": "REJECTED", "IdentifyShopper": "PENDING", "Cancelled": "CANCELLED", "ChallengeShopper": "PENDING"}},
      {"from": "additionalData.expiryDate", "to": "cardExpiryDate"},
      {"from": "additionalData.cardSummary", "to": "cardLast4"},
      {"from": "additionalData.paymentMethod", "to": "cardType", "map": {"visa": "VISA", "mc": "MASTERCARD", "amex": "AMEX"}},
      {"from": "additionalData.['recurring.recurringDetailReference']", "to": "token"},
      {"from": "action.#object", "to": "action", "isCustom": true},
      {"from": "['details.#object']", "to": "detials", "isCustom": true}
    ]
  }
}
```

---

## Settlement (Capture) Mapping

```json
{
  "requestType": "SETTLEMENT",
  "outboundMappings": [{
    "url": "https://${vars.checkoutPaymentHost}/${vars.serviceVersion}/payments/${input.pspReference}/captures",
    "authenticationIds": ["<outbound-api-key-id>"],
    "method": "POST",
    "requestContentType": "application/json",
    "headers": {"Idempotency-Key": "${input.idempotencyKey}"},
    "requestMappingFields": {
      "mappings": [
        {"from": "$.reference", "to": "${input.id}"},
        {"from": "$.amount.currency", "to": "${input.currency}"},
        {"from": "$.amount.value", "to": "${input.amountInExponent}"},
        {"from": "$.merchantAccount", "to": "${input.merchantId}"}
      ]
    },
    "responseMappingFields": {
      "mappings": [
        {"from": "paymentPspReference", "to": "pspReference"}
      ]
    }
  }]
}
```

---

## Refund Mapping

```json
{
  "requestType": "REFUND",
  "outboundMappings": [{
    "url": "https://${vars.checkoutPaymentHost}/${vars.serviceVersion}/payments/${input.authPspReference}/refunds",
    "authenticationIds": ["<outbound-api-key-id>"],
    "method": "POST",
    "requestContentType": "application/json",
    "headers": {"Idempotency-Key": "${input.idempotencyKey}"},
    "requestMappingFields": {
      "mappings": [
        {"from": "$.reference", "to": "${input.id}"},
        {"from": "$.amount.currency", "to": "${input.currency}"},
        {"from": "$.amount.value", "to": "${input.amountInExponent}"},
        {"from": "$.merchantAccount", "to": "${input.merchantId}"}
      ]
    },
    "responseMappingFields": {
      "mappings": [
        {"from": "paymentPspReference", "to": "pspReference"}
      ]
    }
  }]
}
```

---

## Authorization Reversal Mapping

```json
{
  "requestType": "AUTHORIZATION_REVERSAL",
  "outboundMappings": [{
    "url": "https://${vars.checkoutPaymentHost}/${vars.serviceVersion}/payments/${input.authorizationPspReference}/cancels",
    "authenticationIds": ["<outbound-api-key-id>"],
    "method": "POST",
    "requestContentType": "application/json",
    "headers": {"Idempotency-Key": "${input.idempotencyKey}"},
    "requestMappingFields": {
      "mappings": [
        {"from": "$.reference", "to": "${input.referenceId}"},
        {"from": "$.merchantAccount", "to": "${input.merchantId}"}
      ]
    },
    "responseMappingFields": {
      "mappings": [
        {"from": "paymentPspReference", "to": "pspReference"}
      ]
    }
  }]
}
```

---

## Recurrent Authorization Mapping

Server-to-server payment with stored token:
```json
{
  "requestType": "RECURRENT_AUTHORIZATION",
  "outboundMappings": [{
    "url": "https://${vars.checkoutPaymentHost}/${vars.serviceVersion}/payments",
    "authenticationIds": ["<recurrent-api-key-id>"],
    "method": "POST",
    "requestContentType": "application/json",
    "requestMappingFields": {
      "mappings": [
        {"from": "$.reference", "to": "${input.referenceId}"},
        {"from": "$.amount.currency", "to": "${input.currency}"},
        {"from": "$.amount.value", "to": "${input.amountInExponent}"},
        {"from": "$.merchantAccount", "to": "${input.merchantId}"},
        {"from": "$.paymentMethod.storedPaymentMethodId", "to": "${input.token}"},
        {"from": "$.shopperReference", "to": "${input.customerId}"},
        {"from": "$.recurringProcessingModel", "to": "UnscheduledCardOnFile", "fixed": true},
        {"from": "$.paymentMethod.type", "to": "scheme", "fixed": true},
        {"from": "$.shopperInteraction", "to": "ContAuth", "fixed": true}
      ]
    },
    "responseMappingFields": {
      "mappings": [
        {"from": "pspReference", "to": "pspReference"},
        {"from": "errorCode", "to": "errorCode"},
        {"from": "resultCode", "to": "transactionStatus", "map": {"Authorised": "ACCEPTED", "Refused": "REJECTED", "Error": "REJECTED", "Unknown": "REJECTED"}}
      ]
    }
  }]
}
```

---

## Notification Mapping

Same structure as other Adyen patterns — per-transaction-type request mappings:
```json
{
  "requestType": "NOTIFICATION",
  "inboundMapping": {
    "authenticationIds": ["<basic-auth-id>", "<hmac-signature-id>"],
    "contentType": "application/json",
    "requestMapping": {
      "authorization": {
        "requestMappingFields": {
          "mappings": [
            {"from": "notificationItems[*].NotificationRequestItem.pspReference", "to": "pspReference"},
            {"from": "notificationItems[*].NotificationRequestItem.merchantReference", "to": "referenceId"},
            {"from": "notificationItems[*].NotificationRequestItem.eventCode", "to": "requestType", "map": {"AUTHORISATION": "AUTHORIZATION"}},
            {"from": "notificationItems[*].NotificationRequestItem.success", "to": "transactionStatus", "map": {"true": "ACCEPTED", "false": "REJECTED"}},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.hmacSignature", "to": "targetSignature"},
            {"from": "notificationItems[*].NotificationRequestItem.paymentMethod", "to": "paymentMethod", "map": {"visa": "CREDIT_CARD", "mc": "CREDIT_CARD"}},
            {"from": "notificationItems[*].NotificationRequestItem.paymentMethod", "to": "cardType", "map": {"visa": "VISA", "mc": "MASTERCARD", "amex": "AMEX"}},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.expiryDate", "to": "cardExpiryDate"},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.cardSummary", "to": "cardLast4"},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.['recurring.recurringDetailReference']", "to": "token"}
          ]
        }
      },
      "settlement": {
        "requestMappingFields": { "mappings": [/* eventCode CAPTURE → SETTLEMENT */] }
      },
      "authorizationReversal": {
        "requestMappingFields": { "mappings": [/* eventCode CANCELLATION → AUTHORIZATION_REVERSAL */] }
      },
      "refund": {
        "requestMappingFields": { "mappings": [/* eventCode REFUND → REFUND */] }
      }
    },
    "responseMapping": {"content": "[accepted]"}
  }
}
```

---

## Apple Pay Mapping

```json
{
  "requestType": "APPLE_PAY",
  "configurationId": "{{applePayConfigId}}",
  "enabled": true,
  "outboundMappings": [{
    "url": "https://${vars.checkoutPaymentHost}/checkout/${vars.serviceVersion}/payments",
    "authenticationIds": ["<outbound-api-key-id>"],
    "method": "POST",
    "requestMappingFields": {
      "mappings": [
        {"from": "$.reference", "to": "${input.referenceId}"},
        {"from": "$.amount.currency", "to": "${input.currency}"},
        {"from": "$.amount.value", "to": "${input.amountInExponent}"},
        {"from": "$.merchantAccount", "to": "${input.merchantId}"},
        {"from": "$.paymentMethod.applePayToken", "to": "${input.encryptedToken}"},
        {"from": "$.shopperReference", "to": "${input.orderId}"},
        {"from": "$.recurringProcessingModel", "to": "CardOnFile", "fixed": true},
        {"from": "$.shopperInteraction", "to": "Ecommerce", "fixed": true},
        {"from": "$.paymentMethod.type", "to": "applepay", "fixed": true}
      ]
    },
    "responseMappingFields": {
      "mappings": [
        {"from": "pspReference", "to": "pspReference"},
        {"from": "resultCode", "to": "transactionStatus", "map": {"Authorised": "ACCEPTED"}},
        {"from": "additionalData.expiryDate", "to": "cardExpiryDate"},
        {"from": "additionalData.cardSummary", "to": "cardLast4"}
      ]
    }
  }]
}
```

---

## Google Pay Mapping

Same structure as Apple Pay but with `$.paymentMethod.type` = `"googlepay"` and uses `${input.encryptedToken}` for the Google Pay token data.

---

## Key Takeaways for HOSTED_FIELDS Pattern

1. **Direct API call** on authorization via `outboundMappings` (not redirect-based)
2. **Dynamic Script** loads PSP's JS SDK to render hosted card fields inline
3. **remoteApiOutboundMappings** fetches `/paymentMethods` before rendering the form — response stored in customField and passed to JS SDK
4. **completeApiOutboundMappings** handles 3DS challenge/fingerprint flow via `/payments/details`
5. **sessionUpdateOutboundMappings** refreshes payment methods on session update
6. **Condition expressions** enable conditional request fields (stored card, shipping address)
7. **requestMappingFieldsConditionAssignments** links conditions to specific JSON paths
8. **Browser info** fields passed from client to server for 3DS (screenWidth, colorDepth, etc.)
9. **Tokenization support** via `storePaymentMethod` flag and `storedPaymentMethodId` for returning customers
10. **Response maps `resultCode`** to OPF statuses: Authorised→ACCEPTED, Refused→REJECTED, IdentifyShopper/ChallengeShopper/RedirectShopper→PENDING
11. **afterRedirectJsContent** handles the case where 3DS redirects the browser (RedirectShopper)
