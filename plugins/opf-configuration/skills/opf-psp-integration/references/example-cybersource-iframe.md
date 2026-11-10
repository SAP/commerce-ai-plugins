# Example: Cybersource — iFrame Pattern

## Pattern: IFRAME
## PSP: Cybersource
## Capture Pattern: PARTIAL_CAPTURE

## Overview

Cybersource uses Secure Acceptance Embedded (iframe) for card capture. A signed form is POSTed into an embedded iframe. After payment, Cybersource redirects back with signed params that OPF verifies locally via HMAC.

For server-to-server operations (capture, refund, reversal, recurring), Cybersource uses REST APIs with HMAC-SHA256 signature authentication.

---

## Environment Variables

| Key | Sensitive | Purpose |
|-----|-----------|---------|
| hostedPageEndpoint | false | Cybersource secure acceptance host (e.g., testsecureacceptance.cybersource.com) |
| host | false | Cybersource API host (e.g., apitest.cybersource.com) |
| merchantId | false | Cybersource merchant ID |
| profileId | false | Secure Acceptance profile ID |
| accessKey | true | Secure Acceptance access key |
| apiKeyValue | true | API key value for HMAC |
| secretKey | true | Secret key for inbound signature verification |
| apiKeyId | false | API key ID for outbound signature header (an identifier, not a secret) |

The three keys marked sensitive are signing material: OPF encrypts them at rest and masks them in
later GETs. Supply each from an exported shell variable — see "PSP Credential Handling" in SKILL.md.

---

## Authentications

### 1. Outbound HMAC — Redirect Form Signature (id: 18)
Used to sign the iframe form submission.
```json
{
  "method": "HMAC_OUTBOUND_SIGNATURE_CALCULATION",
  "algorithm": "HmacSHA256",
  "baseEncoding": "BASE64",
  "secretBaseEncoding": "NONE",
  "charset": "UTF-8",
  "secretType": "SCRIPT",
  "source": "access_key=${vars.accessKey},profile_id=${vars.profileId},transaction_uuid=${input.referenceId},signed_field_names=...,signed_date_time=${auth.hmac.hmacFields.date},locale=${input.languageCode},transaction_type=authorization,create_payment_token,...",
  "hmacFields": {"date": "<#assign date = .now?iso('UTC')>${date}"}
}
```

### 2. Inbound HMAC — Verify Redirect Response (id: 19)
Verifies the signature on the redirect response from Cybersource.
```json
{
  "method": "HMAC_SIGNATURE_CALCULATION",
  "algorithm": "HmacSHA256",
  "baseEncoding": "BASE64",
  "secretBaseEncoding": "NONE",
  "charset": "UTF-8",
  "secretType": "SCRIPT",
  "secret": "${vars.secretKey}",
  "source": "<#assign signedFieldNames = input.signed_field_names?split(',')><#list signedFieldNames as name>${name}=${input[name]}<#if name_index != signedFieldNames?size-1>,</#if></#list>",
  "target": "${input.signature}"
}
```

### 3-6. Outbound HMAC — Server-to-Server API Calls (ids: 14, 15, 16, 17)
Each server-to-server operation (capture, refund, reversal, payment) needs its own HMAC signature with a different `(request-target)` path:
```json
{
  "method": "HMAC_OUTBOUND_SIGNATURE_CALCULATION",
  "algorithm": "HmacSHA256",
  "baseEncoding": "BASE64",
  "secretBaseEncoding": "BASE64",
  "charset": "UTF-8",
  "source": "host: ${vars.host}\ndate: ${auth.hmac.hmacFields.date}\n(request-target): post /pts/v2/payments/${input.pspReference}/captures\ndigest: SHA-256=${auth.hmac.digest}\nv-c-merchant-id: ${vars.merchantId}",
  "hmacFields": {"date": "<#assign date = .now?string[\"EEE, dd MMM yyyy hh:mm:ss 'GMT'\"]>${date}"},
  "digestFields": {"charset": "UTF-8", "baseEncoding": "BASE64", "source": "${input.requestBody}", "algorithm": "SHA-256"}
}
```

**Note:** The `source` path differs per operation:
- Payments: `post /pts/v2/payments`
- Captures: `post /pts/v2/payments/${input.pspReference}/captures`
- Refunds: `post /pts/v2/payments/${input.settlementPspReference}/refunds`
- Reversals: `post /pts/v2/payments/${input.authorizationPspReference}/reversals`

---

## Authorization Mapping (IFRAME)

```json
{
  "pattern": "IFRAME",
  "requestType": "AUTHORIZATION",
  "destination": {
    "url": "https://${vars.hostedPageEndpoint}/embedded/pay",
    "method": "POST",
    "contentType": "application/x-www-form-urlencoded",
    "authenticationIds": ["<redirect-form-hmac-id>"],
    "form": [
      {"name": "signature", "value": "${auth.hmac.signature}"},
      {"name": "access_key", "value": "${vars.accessKey}"},
      {"name": "profile_id", "value": "${vars.profileId}"},
      {"name": "amount", "value": "${input.amount}"},
      {"name": "currency", "value": "${input.currency}"},
      {"name": "reference_number", "value": "${input.referenceId}"},
      {"name": "transaction_type", "value": "authorization,create_payment_token"},
      {"name": "bill_to_forename", "value": "${input.billingAddress.firstName}"},
      {"name": "bill_to_surname", "value": "${input.billingAddress.lastName}"},
      {"name": "bill_to_email", "value": "${input.emailAddress}"},
      {"name": "override_custom_receipt_page", "value": "${input.resultURL}"}
      // ... more form fields
    ]
  },
  "verify": {
    "localVerifyMapping": {
      "mappings": [
        {"from": "decision", "to": "result", "map": {"ACCEPT": "AUTHORIZED", "REJECT": "UNAUTHORIZED", "CANCEL": "CANCELLED"}}
      ]
    },
    "localVerifyAuthenticationId": "<inbound-hmac-id>"
  }
}
```

---

## Settlement (Capture) Mapping

```json
{
  "requestType": "SETTLEMENT",
  "outboundMappings": [{
    "url": "https://${vars.host}/pts/v2/payments/${input.pspReference}/captures",
    "authenticationIds": ["<capture-hmac-id>"],
    "method": "POST",
    "requestContentType": "application/json",
    "responseContentType": "application/json",
    "headers": {
      "v-c-merchant-id": "${vars.merchantId}",
      "Date": "${auth.hmac.hmacFields.date}",
      "Host": "${vars.host}",
      "Digest": "SHA-256=${auth.hmac.digest}",
      "Signature": "keyid=\"${vars.apiKeyId}\",algorithm=\"HmacSHA256\",headers=\"host date (request-target) digest v-c-merchant-id\",signature=\"${auth.hmac.signature}\""
    }
  }]
}
```

---

## Refund Mapping

Same structure as Settlement but URL: `https://${vars.host}/pts/v2/payments/${input.settlementPspReference}/refunds`

---

## Authorization Reversal Mapping

Same structure but URL: `https://${vars.host}/pts/v2/payments/${input.authorizationPspReference}/reversals`

---

## Notification Mapping

Simple — Cybersource notifications use form-urlencoded:
```json
{
  "requestType": "NOTIFICATION",
  "inboundMapping": {
    "contentType": "application/x-www-form-urlencoded",
    "authenticationIds": [],
    "requestMapping": {},
    "responseMapping": {"content": "[accepted]"}
  }
}
```

---

## Recurrent Authorization

Server-to-server payment with stored token:
```json
{
  "requestType": "RECURRENT_AUTHORIZATION",
  "outboundMappings": [{
    "url": "https://${vars.host}/pts/v2/payments",
    "method": "POST",
    "requestMappingFields": {
      "mappings": [
        {"from": "$.clientReferenceInformation.code", "to": "${input.referenceId}"},
        {"from": "$.orderInformation.amountDetails.totalAmount", "to": "${input.amount}"},
        {"from": "$.orderInformation.amountDetails.currency", "to": "${input.currency}"},
        {"from": "$.paymentInformation.customer.id", "to": "${input.token}"},
        {"from": "$.processingInformation.commerceIndicator", "to": "recurring", "fixed": true}
      ]
    },
    "responseMappingFields": {
      "mappings": [
        {"from": "id", "to": "pspReference"},
        {"from": "status", "to": "transactionStatus", "map": {"AUTHORIZED": "ACCEPTED"}}
      ]
    }
  }]
}
```

---

## Key Takeaways for IFRAME Pattern
1. Form-based destination with HMAC signature in form fields
2. Local verify using HMAC signature comparison on redirect response
3. Server-to-server calls for capture/refund/reversal use REST + HMAC per operation
4. Each operation needs its own HMAC auth with different request-target path
5. Cybersource uses digest (SHA-256 of body) as part of HMAC source
