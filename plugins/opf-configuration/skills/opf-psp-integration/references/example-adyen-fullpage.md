# Example: Adyen — Full Page (Hosted Payment Page) Pattern

## Pattern: FULL_PAGE
## PSP: Adyen
## Capture Pattern: AUTO_CAPTURE

## Overview

Adyen's hosted payment page (Drop-in/Sessions) creates a session via API, then redirects the user to Adyen's hosted checkout. After payment, the user is redirected back. OPF verifies the result by calling Adyen's session status API.

For notifications, Adyen sends JSON webhooks with HMAC signature verification. Notifications may be encrypted (AES-GCM), requiring a preprocessing/decrypt step.

---

## Environment Variables

| Key | Sensitive | Purpose |
|-----|-----------|---------|
| themeID | false | Adyen checkout theme ID |
| merchantCode | false | Adyen merchant account code (e.g., SAPCOM_STAGE_GATEWAY) |
| checkoutPaymentHost | false | Adyen checkout API host (e.g., checkout-test.adyen.com) |
| hostedPaymentPageHost | false | Adyen hosted page host (e.g., test.adyen.com) |
| standardPaymentHost | false | Adyen standard payment API host (e.g., pal-test.adyen.com) |
| skinHmacKey | true | HMAC key for notification verification |
| apiVersion | false | Adyen API version (e.g., v67) |

---

## Authentications

### 1. Outbound API Key (id: 175)
Used for all outbound API calls to Adyen.
```json
{
  "method": "API_KEY",
  "headerName": "automationApiName",
  "headerValue": "<api-key-value>"
}
```

### 2. Inbound Basic Auth (id: 176)
For notification endpoint basic authentication.
```json
{
  "method": "BASIC_AUTH",
  "username": "<username>",
  "password": "<password>"
}
```

### 3. Inbound IP Allowlist (id: 174)
Restricts notification access to Adyen's IP ranges.
```json
{
  "method": "IP_ALLOWLIST",
  "ipAllowlist": {
    "ipAddress": ["192.0.2.0"],
    "ipRange": [{"ipStart": "192.0.2.0", "ipEnd": "192.0.2.15"}],
    "ipCidr": ["192.0.0.1/30"]
  }
}
```

### 4. Inbound Domain Allowlist (id: 173)
```json
{
  "method": "DOMAIN_ALLOWLIST",
  "domainAllowlist": "*.sap.com"
}
```

### 5. Inbound HMAC — Notification Signature (id: 285)
Verifies Adyen notification HMAC.
```json
{
  "method": "HMAC_SIGNATURE_CALCULATION",
  "algorithm": "HmacSHA256",
  "baseEncoding": "BASE64",
  "secretBaseEncoding": "BASE16",
  "charset": "UTF-8",
  "secretType": "SCRIPT",
  "source": "${input.pspReference}:${input.customFields.originalReference}:${input.customFields.merchantAccountCode}:${input.referenceId}:${input.customFields.value}:${input.customFields.currency}:${input.customFields.eventCode}:${input.customFields.success}",
  "target": "${input.targetSignature}"
}
```

---

## Preprocessing Method

Adyen encrypted notifications need decryption:
```json
{
  "name": "Preprocessing Method",
  "contentType": "application/json",
  "preprocessors": [{
    "preprocessorType": "DECRYPT",
    "algorithm": "AES",
    "baseEncoding": "BASE64",
    "charset": "UTF-8",
    "blockMode": "GCM",
    "padding": "NOPADDING",
    "initializationVector": "${input.headers.X-Initialization-Vector}",
    "authenticationTag": "${input.headers.X-Authentication-Tag}",
    "securityProvider": "BC",
    "secretType": "TEXT",
    "secret": "<decrypt-secret>"
  }]
}
```

---

## Authorization Mapping (FULL_PAGE)

```json
{
  "pattern": "FULL_PAGE",
  "requestType": "AUTHORIZATION",
  "destination": {
    "url": "${input.redirectUrl}",
    "method": "GET",
    "contentType": "text/plain",
    "authenticationIds": [],
    "form": []
  },
  "remoteApiOutboundMappings": [{
    "url": "https://checkout-test.adyen.com/v70/sessions",
    "authenticationIds": ["<outbound-api-key-id>"],
    "method": "POST",
    "requestContentType": "application/xml",
    "responseContentType": "application/xml",
    "headers": {"content-type": "application/json"}
  }],
  "verify": {
    "localVerifyMapping": null,
    "localVerifyAuthenticationId": null,
    "remoteVerifyMappings": [{
      "url": "https://checkout-test.adyen.com/v70/sessions/${input.customFields.sessionId}?sessionResult=${input.customFields.sessionResult}",
      "authenticationIds": ["<outbound-api-key-id>"],
      "method": "GET",
      "requestContentType": "application/xml",
      "responseContentType": "application/xml"
    }]
  }
}
```

**Key points:**
- `destination.url` = `${input.redirectUrl}` — comes from the session creation response
- `remoteApiOutboundMappings` creates the Adyen session before redirect
- `remoteVerifyMappings` checks the session status after redirect back

---

## Refund Mapping

```json
{
  "requestType": "REFUND",
  "outboundMappings": [{
    "url": "https://${vars.standardPaymentHost}/pal/servlet/Payment/${vars.apiVersion}/refund",
    "authenticationIds": ["<outbound-api-key-id>"],
    "method": "GET",
    "requestContentType": "application/json",
    "responseContentType": "application/json",
    "requestMappingFields": {
      "mappings": [
        {"from": "$.originalReference", "to": "${input.authPspReference}"},
        {"from": "$.reference", "to": "${input.id}"},
        {"from": "$.merchantAccount", "to": "${vars.merchantCode}"},
        {"from": "$.modificationAmount.currency", "to": "${input.currency}"},
        {"from": "$.modificationAmount.value", "to": "${input.amountInExponent}"}
      ]
    },
    "responseMappingFields": {
      "mappings": [
        {"from": "errorCode", "to": "errorCode"},
        // fixed fields for logging
        {"from": "response", "to": null, "fixed": true},
        {"from": "pspReference", "to": null, "fixed": true},
        {"from": "status", "to": null, "fixed": true}
      ]
    }
  }]
}
```

---

## Notification Mapping

Rich notification mapping with per-transaction-type request mappings:
```json
{
  "requestType": "NOTIFICATION",
  "inboundMapping": {
    "preprocessingMethodId": "<preprocessing-method-id>",
    "authenticationIds": ["<basic-auth-id>", "<domain-allowlist-id>", "<ip-allowlist-id>", "<hmac-signature-id>"],
    "contentType": "application/json",
    "requestMapping": {
      "authorization": {
        "requestExample": "<full JSON example>",
        "requestMappingFields": {
          "mappings": [
            {"from": "notificationItems[*].NotificationRequestItem.pspReference", "to": "pspReference"},
            {"from": "notificationItems[*].NotificationRequestItem.merchantReference", "to": "referenceId"},
            {"from": "notificationItems[*].NotificationRequestItem.eventCode", "to": "requestType", "map": {"AUTHORISATION": "AUTHORIZATION", "CAPTURE": "SETTLEMENT", "REFUND": "REFUND"}},
            {"from": "notificationItems[*].NotificationRequestItem.success", "to": "transactionStatus", "map": {"true": "ACCEPTED", "false": "REJECTED"}},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.hmacSignature", "to": "targetSignature"},
            {"from": "notificationItems[*].NotificationRequestItem.paymentMethod", "to": "paymentMethod", "map": {"visa": "CREDIT_CARD"}},
            {"from": "notificationItems[*].NotificationRequestItem.paymentMethod", "to": "cardType", "map": {"visa": "VISA"}},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.expiryDate", "to": "cardExpiryDate"},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.cardSummary", "to": "cardLast4"},
            {"from": "notificationItems[*].NotificationRequestItem.additionalData.['recurring.shopperReference']", "to": "token"}
          ]
        }
      },
      "settlement": { /* similar but maps CAPTURE eventCode */ },
      "refund": { /* similar but maps REFUND eventCode */ }
    },
    "responseMapping": {"content": "[accepted]"}
  }
}
```

---

## Key Takeaways for FULL_PAGE Pattern
1. Session creation via `remoteApiOutboundMappings` before redirect
2. Simple GET redirect destination (URL comes from session response)
3. Remote verify — call PSP API to check payment status after redirect
4. Rich notification mapping — separate mappings per transaction type
5. Multiple inbound auth methods layered (Basic Auth + IP + Domain + HMAC)
6. May need preprocessing (decryption) for encrypted notifications
7. AUTO_CAPTURE means no separate settlement API call needed — notification confirms
