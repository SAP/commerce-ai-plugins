# 01 — Authorization

End-to-end test cases for the authorization flow of a new PSP integration.

Execute every applicable test case through the **storefront** (not direct API calls) and verify all four channels where applicable: OPF response, PSP-side state, webhook delivery, OPF Workbench state.

See `README.md` for how to use this template, the coverage index, and the sign-off checklist. **Test case 1.1.1 below is the canonical worked example** demonstrating the 11-field structure used throughout the entire template.

---

## 1.1 Happy Path

### 1.1.1 Card Auth, No 3DS, USD (Baseline Happy Path)

**ID:** 1.1.1
**Title:** Authorize a card payment in USD without 3DS challenge

**Preconditions:**
- PSP sandbox account is configured on the OPF tenant (per `references/example-<psp>.md`)
- Storefront points to the OPF tenant
- Consumer account exists and is logged in
- PSP sandbox returns "approved, no 3DS" for the test card chosen below

**Test Data:**
- Test card: <PSP-specific approved card without 3DS>
- Amount: 50.00
- Currency: USD
- Order: a cart with one item totalling 50.00

**Steps:**
1. Consumer navigates to checkout on the storefront.
2. Consumer selects the new PSP as the payment method.
3. Consumer enters the test card details in the payment form.
4. Consumer clicks "Place Order".
5. Wait for the order confirmation page.

**Expected OPF Response:**
- OPF returns payment status `AUTHORIZED` for the order.
- Order is created in the storefront backend with the OPF payment reference attached.

**Expected PSP State:**
- A transaction exists in the PSP sandbox dashboard with status equivalent to AUTHORIZED, amount 50.00 USD, matching the OPF payment reference.

**Expected Webhook:**
- OPF receives an authorization notification from the PSP within the PSP's normal SLA.
- Notification is authenticated successfully.
- Notification payload references the same transaction.

**Expected OPF State:**
- A new authorization transaction is visible in OPF Workbench with status `AUTHORIZED`, amount 50.00, currency USD.
- No saved payment method record created (consumer did not opt in to save).

**Pass/Fail:** [ ]
**Notes:**

---

### 1.1.2 Card Auth with Stored Wallet Token *(if PSP supports tokenization)*

**ID:** 1.1.2
**Title:** Authorize a card payment using a previously stored wallet token (no entering card details at checkout)

**Preconditions:**
- Consumer has at least one saved card on file (run 1.6.1 first if needed)
- PSP sandbox returns "approved" for the token

**Test Data:**
- Saved card: <token previously stored at PSP>
- Amount, currency: <PSP-supported defaults>

**Steps:**
1. Consumer navigates to checkout.
2. Consumer selects the new PSP as payment method.
3. Consumer selects a stored card from the saved card list (not entering new card details).
4. Consumer clicks "Place Order".

**Expected OPF Response:**
- Payment status `AUTHORIZED`; order created with OPF payment reference.

**Expected PSP State:**
- Transaction created at PSP referencing the stored token.

**Expected Webhook:**
- Authorization notification received; authenticated.

**Expected OPF State:**
- Payment transaction with status `AUTHORIZED`.
- saved payment method record referenced (no new token created).

**Pass/Fail:** [ ]
**Notes:**

---

### 1.1.3 Apple Pay / Google Pay Auth *(if PSP supports the wallet)*

**ID:** 1.1.3
**Title:** Authorize via Apple Pay or Google Pay (run once per wallet)

**Preconditions:**
- Test device or browser supports the wallet
- Wallet sandbox configured with at least one test card
- PSP sandbox accepts the wallet test card

**Test Data:**
- Wallet: Apple Pay or Google Pay (run twice if PSP supports both)
- Amount, currency: <PSP-supported defaults>

**Steps:**
1. Consumer navigates to checkout.
2. Consumer selects Apple Pay / Google Pay button.
3. Consumer confirms payment in the wallet UI (Touch ID / Face ID / device confirmation).
4. Wait for order confirmation page.

**Expected OPF Response:**
- Payment status `AUTHORIZED`.

**Expected PSP State:**
- Transaction recorded with wallet indicator (e.g., funding source type = APPLE_PAY).

**Expected Webhook:**
- Authorization notification received.

**Expected OPF State:**
- Payment transaction stores wallet type / network token reference if surfaced by PSP.

**Pass/Fail:** [ ]
**Notes:**

---

## 1.2 3D Secure

### 1.2.1 3DS Frictionless Flow

**ID:** 1.2.1
**Title:** 3DS challenge skipped (frictionless) — consumer never sees a challenge screen

**Preconditions:**
- Test card configured at PSP sandbox to trigger 3DS authentication with frictionless result

**Test Data:**
- Test card: <PSP-specific 3DS-frictionless card>
- Amount, currency: <PSP-supported defaults>

**Steps:**
1. Consumer reaches checkout, enters card details, clicks "Place Order".
2. No challenge UI appears.
3. Order confirmation page is reached.

**Expected OPF Response:**
- Payment status `AUTHORIZED`.
- 3DS result fields populated indicating frictionless / ECI value per PSP contract.

**Expected PSP State:**
- Transaction shows 3DS authenticated, no challenge.

**Expected Webhook:**
- Authorization notification with 3DS data.

**Expected OPF State:**
- Payment transaction with `AUTHORIZED` status; 3DS authentication metadata persisted.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.2.2 3DS Challenge Flow — Consumer Completes Successfully

**ID:** 1.2.2
**Title:** 3DS challenge presented; consumer authenticates successfully

**Preconditions:**
- Test card configured at PSP to require a 3DS challenge

**Test Data:**
- Test card: <PSP-specific 3DS-challenge-success card>
- Challenge credentials per PSP sandbox guide

**Steps:**
1. Consumer reaches checkout, enters card details, clicks "Place Order".
2. Storefront / PSP renders 3DS challenge UI (modal / iframe / redirect).
3. Consumer enters challenge credentials and submits.
4. Consumer returns to merchant context; order confirmation page reached.

**Expected OPF Response:**
- Payment status `AUTHORIZED` after challenge completes.

**Expected PSP State:**
- Transaction shows 3DS challenge completed successfully.

**Expected Webhook:**
- Authorization notification post-challenge.

**Expected OPF State:**
- Payment transaction `AUTHORIZED`; 3DS challenge metadata persisted.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.2.3 3DS Challenge — Consumer Fails or Cancels

**ID:** 1.2.3
**Title:** Consumer fails or cancels the 3DS challenge; auth must not complete

**Preconditions:**
- Test card configured to require 3DS challenge

**Test Data:**
- Test card: <PSP-specific card requiring challenge>
- Enter wrong challenge credentials OR cancel the challenge UI

**Steps:**
1. Consumer reaches checkout, enters card, clicks "Place Order".
2. Challenge UI appears.
3. Consumer enters wrong credentials and submits, OR cancels the challenge.
4. Consumer returns to merchant context.

**Expected OPF Response:**
- Payment status NOT `AUTHORIZED`; the order is not placed; consumer sees a proper error message indicating the payment has failed.

**Expected PSP State:**
- Transaction shows 3DS challenge failed or cancelled.

**Expected Webhook:**
- Failure / authorization-failed notification received.

**Expected OPF State:**
- No `AUTHORIZED` payment transaction; failed-attempt audit log entry present.

**Pass/Fail:** [ ]
**Notes:**

---

## 1.3 Redirect APM *(only if PSP supports redirect-based APMs)*

**Applicable only if the PSP under integration supports redirect-based APMs (e.g., iDEAL, Sofort, Bancontact, Trustly).** Skip this entire section if the PSP integration is card / wallet only. Pick **one representative APM** and execute every test case below against it.

**Verification step varies by PSP.** OPF supports two patterns after the consumer is redirected back from the PSP:
- **Local verification** — OPF verifies the redirect parameters locally using HMAC / signature.
- **Remote verification** — OPF calls the PSP's verify / retrieve API to confirm transaction state.

Identify which pattern your PSP uses from the mapping configuration. For verification-failure test cases (1.3.4), construct the failure scenario appropriate to your pattern.

---

### 1.3.1 Redirect APM Happy Path

**ID:** 1.3.1
**Title:** Consumer completes APM payment, returns to merchant, verify passes → AUTHORIZED

**Preconditions:**
- PSP sandbox configured with the chosen APM enabled

**Test Data:**
- APM: <chosen representative APM>
- Amount, currency supported by the APM

**Steps:**
1. Consumer reaches checkout, selects the APM, clicks "Place Order".
2. Consumer is redirected to the PSP / APM provider page.
3. Consumer completes the payment on the APM page (e.g., selects bank, authorizes).
4. Consumer is redirected back to the merchant.
5. Order confirmation page reached.

**Expected OPF Response:**
- Payment status `AUTHORIZED` after verification.

**Expected PSP State:**
- Transaction shows completed at PSP.

**Expected Webhook:**
- Final-state notification received.

**Expected OPF State:**
- Payment transaction `AUTHORIZED`.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.3.2 Consumer Cancels at PSP

**ID:** 1.3.2
**Title:** Consumer clicks "cancel" on the APM page; returns to merchant cleanly

**Preconditions:**
- Same as 1.3.1

**Steps:**
1. Consumer reaches checkout, selects APM, clicks "Place Order".
2. On the APM page, consumer clicks the cancel / back option.
3. Consumer is redirected back to the merchant.

**Expected OPF Response:**
- Payment status reflects cancellation (e.g., `CANCELLED` or no successful auth); consumer sees an appropriate message and can retry.

**Expected PSP State:**
- Transaction shows cancelled at PSP.

**Expected Webhook:**
- Cancellation / failure notification received.

**Expected OPF State:**
- No `AUTHORIZED` payment transaction.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.3.3 Consumer Abandons (Closes Browser / Times Out)

**ID:** 1.3.3
**Title:** Consumer never returns to merchant; terminal state confirmed via webhook

**Preconditions:**
- Same as 1.3.1

**Steps:**
1. Consumer reaches checkout, selects APM, clicks "Place Order".
2. Consumer reaches the APM page but closes the browser tab or lets it time out.

**Expected OPF Response:**
- The cart remains and no order is placed.

**Expected PSP State:**
- Depends on PSP; ensure there is no accepted transaction.

**Expected Webhook:**
- Final-state notification eventually received (timing per PSP contract); OPF processes it idempotently.

**Expected OPF State:**
- On the OPF side, the status remains waiting.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.3.4 Verification Failure

**ID:** 1.3.4
**Title:** Verification step fails after redirect return; OPF must not mark as AUTHORIZED

**Preconditions:**
- Same as 1.3.1
- Identify whether your PSP uses local or remote verification

**Steps:**
- **If local verification:** Complete the APM payment normally, but intercept the redirect URL coming back to OPF and tamper with the signature parameter (modify one character, drop the signature query param, or re-sign with a wrong key) before allowing OPF to receive it.
- **If remote verification:** Either use a PSP sandbox parameter that forces the verify / retrieve API to return failure, or simulate PSP-side failure (transaction-not-found, status=FAILED). If neither is feasible, block the verify API call at the network layer and observe behaviour.

**Expected OPF Response:**
- Payment NOT marked `AUTHORIZED`; consumer sees an error.

**Expected PSP State:**
- PSP-side state matches reality (consumer payment may have actually succeeded; OPF correctly distrusts because verification failed).

**Expected Webhook:**
- If a webhook eventually arrives, OPF reconciles correctly without silently authorizing.

**Expected OPF State:**
- No `AUTHORIZED` payment transaction; verification-failure audit log entry present.

**Pass/Fail:** [ ]
**Notes:**

---

## 1.4 Declines & Errors

### 1.4.1 Invalid Card (Expired / Wrong CVV / Wrong PAN)

**ID:** 1.4.1
**Title:** Card validation rejects the input

**Preconditions:**
- PSP sandbox cards for each invalid scenario

**Test Data:**
- Expired card / wrong CVV / wrong PAN — run all three sub-scenarios

**Steps:**
1. Consumer reaches checkout, enters the invalid card details, clicks "Place Order".

**Expected OPF Response:**
- Payment fails; consumer sees a clear validation / decline message.
- Reason code differentiates between expired / CVV / PAN error if possible.

**Expected PSP State:**
- Either no PSP transaction (rejected client-side) or a PSP transaction with the corresponding decline reason.

**Expected Webhook:**
- Notification (if any) matches the failure reason.

**Expected OPF State:**
- No `AUTHORIZED` payment transaction.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.4.2 Fraud Review

**ID:** 1.4.2
**Title:** PSP returns a fraud review status; OPF maps it correctly and sets authorization to fraud review

**Preconditions:**
- PSP sandbox supports returning a fraud review status (e.g., transaction flagged for manual review rather than outright declined)
- OPF status mapping is configured to map the PSP's fraud review code

**Test Data:**
- Test card / amount that triggers the PSP's fraud review response

**Steps:**
1. Consumer reaches checkout, enters the test card, clicks "Place Order".

**Expected OPF Response:**
- Payment is not `AUTHORIZED` in the normal approved sense; the authorization status is set to fraud review per the PSP's response.

**Expected PSP State:**
- Transaction flagged as fraud review at PSP (not outright declined).

**Expected Webhook:**
- Notification reflects the fraud review status.

**Expected OPF State:**
- Authorization status set to fraud review after the authorization flow; the status mapping is in place and no unhandled status is surfaced.

**Pass/Fail:** [ ]
**Notes:**

---

## 1.5 Edge Cases

### 1.5.1 Long-Running Auth — Slow PSP Response / Retry with Idempotency

**ID:** 1.5.1
**Title:** PSP responds slowly; OPF does not cause duplicate auths via internal retry / timeout; idempotency key behaviour verified

**Preconditions:**
- PSP sandbox supports artificial delay, OR introduce delay via proxy

**Steps:**
1. Initiate auth; force PSP to respond after a long delay (close to / beyond OPF's client timeout).
2. If the PSP can simulate a timeout followed by a successful retry (first call times out, second retry succeeds): observe the retry behaviour and verify the idempotency key was sent on retries and that the PSP received at most the expected number of attempts (max 3 retries).
3. If the PSP cannot simulate a first-call-timeout-then-success scenario: verify only that the expected number of retries occurred and that the idempotency key was included in each retry attempt.

**Expected OPF Response:**
- Either auth succeeds (if retry succeeds) or it times out cleanly; OPF does not create multiple PSP requests beyond the configured retry limit.

**Expected PSP State:**
- Exactly one auth transaction at PSP (no retry-induced duplicate, because the idempotency key deduplicates retries).

**Expected Webhook:**
- Notification consistent with the actual single transaction.

**Expected OPF State:**
- Single payment transaction; multiple request log entries prove OPF performed the proper retries and that the idempotency key was sent to the PSP correctly.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.5.2 Complex Cart with Tax and Discounts (Line-Level Financial Detail)

**ID:** 1.5.2
**Title:** Authorize a payment for a cart that exercises line items, tax, line-level discount, and header-level discount

*Especially important for PSPs / APMs that require itemized order lines (e.g., Klarna, PayPal, Affirm). These PSPs may validate that line totals + shipping + tax (± discounts) reconcile with the order grand total and reject the auth if they do not.*

**Preconditions:**
- PSP / APM under test is configured on the OPF tenant
- Storefront supports header-level (order-level) promo codes and line-level item discounts
- Consumer logged in

**Test Data:**
- Cart with at least 3 line items of different unit prices and quantities
- At least one line item has a line-level discount applied (e.g., "20% off this item")
- A header-level / order-level discount applied (e.g., promo code for fixed amount off or % off the whole order)
- Tax applied per line (verify whether the storefront / OPF uses tax-inclusive or tax-exclusive prices and document the choice)
- A non-zero shipping cost
- Order grand total = sum(line totals) + shipping ± discounts + tax

**Steps:**
1. Consumer adds 3+ line items to the cart with varying quantities.
2. Consumer applies a line-level discount on one item (if storefront supports it directly) or selects an item that already has one.
3. Consumer applies a header-level promo code at the cart / checkout summary.
4. Consumer proceeds to checkout, selects the PSP / APM, and clicks "Place Order".

**Expected OPF Response:**
- Payment `AUTHORIZED` for the grand total.

**Expected PSP State:**
- Transaction recorded at PSP with the correct grand total.
- If the PSP accepts line-level financial detail, the line items, line-level discount, header-level discount, shipping, and tax fields sent by OPF match the cart breakdown (verify via PSP dashboard or PSP API).
- If the PSP validates reconciliation, validation passes.

**Expected Webhook:**
- Authorization notification received; signature verifies.

**Expected OPF State:**
- Payment transaction is visible in OPF Workbench with the correct grand total and currency.

**Pass/Fail:** [ ]
**Notes:**
- Use this same cart shape as the underlying order when running multi-capture (4.2.1) and multi-refund (5.2.1) tests against a line-level-aware PSP.

---

### 1.5.3 Payment Session Update — Cart or Address Change Mid-Checkout

**ID:** 1.5.3
**Title:** Consumer changes cart line items or shipping / billing address after the payment session is created; OPF updates the session at PSP and the consumer continues checkout to a successful auth

**Preconditions:**
- PSP supports payment-session update (mapping configuration exposes the update endpoint per OPF contract)
- Consumer logged in, with a non-empty cart and a saved address

**Test Data:**
- Initial cart: 2 line items, total A
- Sub-case (a): change cart — add one line item, change quantity on another → new total B
- Sub-case (b): change address — change the shipping address to a different region (potentially altering tax / shipping cost) → new total C

**Steps (run both sub-cases, each as an independent test):**

*Sub-case (a) — cart change:*
1. Consumer reaches checkout, selects the PSP, the payment form / session is created at the PSP for total A.
2. Before submitting payment, consumer navigates back, modifies the cart (add line item; change quantity).
3. Consumer returns to checkout. OPF detects the change and updates the existing session at the PSP with the new line items and new total B.
4. Consumer submits payment for the updated cart.
5. Wait for the order confirmation page.

*Sub-case (b) — address change:*
1. Consumer reaches checkout, payment session created for total A.
2. Consumer changes the shipping or billing address.
3. OPF updates the session at PSP with the new address (and any recalculated tax / shipping / total C).
4. Consumer submits payment.
5. Wait for the order confirmation page.

**Expected OPF Response:**
- Auth completes successfully against the **updated** session.
- The payment status is `AUTHORIZED` for the post-update total (B or C), not the pre-update total A.

**Expected PSP State:**
- Single transaction at PSP, with the final amount and line items / address matching the consumer's last update (no charge at the original total A).
- The session at PSP reflects the post-update state (verify via PSP dashboard).

**Expected Webhook:**
- Authorization notification received once; signature verifies; payload reflects the updated amount.

**Expected OPF State:**
- Single payment transaction with the post-update amount.
- No orphan / stale payment transaction referencing total A.
- If OPF persists line-level breakdown or address, it matches the post-update state.

**Pass/Fail:** [ ]
**Notes:**
- This case validates that the storefront → OPF → PSP session-update plumbing keeps a single session in sync rather than creating multiple sessions / duplicate transactions.
- If the PSP under integration does not support session update, document the actual behaviour (e.g., session is abandoned and a new one created) and note whether the consumer experience remains clean (no double-charge, no stuck checkout).

---

## 1.6 Saved Card (Pay with Token) *(only if PSP supports tokenization)*

**Applicable only if the PSP under integration supports tokenization.** Skip this section if not.

These cases cover **using** saved cards during checkout. Management of saved cards (view / delete / set default) is covered in `02-tokenization.md`.

---

### 1.6.1 First-Time Purchase — Save Card for Future Use

**ID:** 1.6.1
**Title:** Consumer opts in to save the card during checkout; auth completes and token is persisted

**Preconditions:**
- Consumer logged in; has 0 saved cards (or fewer than the save limit)

**Test Data:**
- New test card (no token yet)

**Steps:**
1. Consumer reaches checkout, enters card details.
2. Consumer ticks "save this card for future use" option.
3. Consumer clicks "Place Order".

**Expected OPF Response:**
- Payment `AUTHORIZED`.
- Response indicates a saved card was created (or My Account page now shows the new card).

**Expected PSP State:**
- Transaction completed; PSP-side token created and linked to the consumer.

**Expected Webhook:**
- Authorization notification received; tokenization fields populated if PSP separates the two.

**Expected OPF State:**
- payment transaction `AUTHORIZED`.
- New saved payment method record tied to the consumer, referencing the PSP token, with masked PAN, brand, expiry.
- If this is the consumer's first saved card AND business rule auto-defaults the first card: `is_default = true`.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.6.2 Subsequent Purchase — Select Saved Card

**ID:** 1.6.2
**Title:** Saved cards rendered in payment form; consumer selects one; auth completes

**Preconditions:**
- Consumer has >= 2 saved cards on file (run 1.6.1 twice or seed test data)

**Steps:**
1. Consumer reaches checkout.
2. Saved cards are listed in the payment form with masked PAN, brand, expiry.
3. Consumer selects a non-default saved card.
4. Consumer clicks "Place Order".

**Expected OPF Response:**
- `AUTHORIZED` against the selected token.

**Expected PSP State:**
- Transaction created referencing the selected token (not a new tokenization).

**Expected Webhook:**
- Authorization notification.

**Expected OPF State:**
- payment transaction `AUTHORIZED`; references the existing saved payment method record; no new saved payment method record created.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.6.3 Subsequent Purchase Using Default Saved Card

**ID:** 1.6.3
**Title:** Default saved card is pre-selected at checkout (or listed first); consumer pays with it

**Preconditions:**
- Consumer has >= 2 saved cards; exactly one is default (`is_default = true` in OPF)

**Steps:**
1. Consumer reaches checkout.
2. Verify the default saved card is pre-selected (or listed first) in the payment form per OPF's `is_default` flag.
3. Consumer confirms and clicks "Place Order".

**Expected OPF Response:**
- `AUTHORIZED` against the default token.

**Expected PSP State:**
- Transaction referencing the default token.

**Expected Webhook:**
- Authorization notification.

**Expected OPF State:**
- payment transaction references the default saved payment method record; `is_default` flag unchanged.

**Pass/Fail:** [ ]
**Notes:**

---

### 1.6.4 Saved Card Requires 3DS Step-Up

**ID:** 1.6.4
**Title:** Issuer mandates 3DS challenge even on a saved card; challenge runs, auth completes

**Preconditions:**
- Saved card on file is associated with a test card that triggers per-transaction 3DS at the issuer

**Steps:**
1. Consumer reaches checkout, selects the saved card, clicks "Place Order".
2. 3DS challenge UI appears.
3. Consumer completes challenge successfully.

**Expected OPF Response:**
- `AUTHORIZED` after challenge.

**Expected PSP State:**
- Transaction shows 3DS challenge completed; saved-token reference intact.

**Expected Webhook:**
- Authorization notification post-challenge.

**Expected OPF State:**
- payment transaction `AUTHORIZED`; 3DS metadata persisted; saved payment method record reference unchanged.

**Pass/Fail:** [ ]
**Notes:**
