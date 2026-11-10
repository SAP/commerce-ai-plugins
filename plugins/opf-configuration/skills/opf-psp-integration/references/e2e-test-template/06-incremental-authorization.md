# 06 — Incremental Authorization *(only if PSP supports authorization adjustment)*

End-to-end test cases for raising the amount held on an existing, un-captured authorization.

> **Applicable only if the PSP under integration supports incremental authorization / authorization
> adjustment, AND the account uses deferred capture.** Under `AUTO_CAPTURE` there is no open
> authorization to raise — skip this whole file. In OPF this flow is driven by the
> `authorizationAdjustmentOutboundMappings` field on the **authorization** mapping configuration
> ("Authorization Adjustment Request" in the workbench), not by a separate transaction type.

Before executing, fill in the PSP's limits — they decide which cases below are meaningful:

| PSP constraint | Value for this integration |
|---|---|
| Eligible authorization state | `<fill: e.g. authorised / requires_capture>` |
| Eligible payment methods | `<fill: e.g. cards only>` |
| Max number of increments | `<fill: e.g. 10>` |
| Max cumulative amount | `<fill: e.g. 5× the initial amount>` |
| Body carries new total or delta | `<fill: total | delta>` |
| Eligibility flag set at auth time | `<fill: e.g. authorisation_type=pre_authorisation + capture_mode=manual>` |

For test case structure, see `01-authorization.md` test case `1.1.1` (canonical worked example).

---

> **Before running 6.1.1, enumerate the PSP's increment states and check they are ALL in the
> mapping's `transactionStatus` map.** An unmapped state makes OPF report the adjustment as failed
> *while the PSP has already raised the hold* — OPF and the PSP then disagree about how much is
> authorized, and the money side is the one that's right. Sandbox-only states count: Revolut's docs
> show `processing`, its sandbox returns `pending`. After any adjustment failure, check the PSP
> before retrying — a retry consumes another increment against the cap and can raise the hold twice.

## 6.1 Happy Path

### 6.1.1 Single Increment Raises the Held Amount

**ID:** 6.1.1
**Title:** Increase an authorized payment from 100.00 to 150.00; OPF and PSP both show the raised hold

**Preconditions:**
- Account uses deferred capture (`PARTIAL_CAPTURE` or `SINGLE_CAPTURE`)
- The create-authorization mapping sets the PSP's incrementable-authorization flag
- A successful authorization of 100.00 exists and is un-captured (run 1.1.1 first)

**Test Data:**
- Original authorized amount: 100.00 `<fill: currency>`
- Increment to a new total of: 150.00

**Steps:**
1. Merchant / back-office user initiates an authorization adjustment to 150.00 on the authorized payment.
2. Wait for PSP acknowledgement.

**Expected OPF Response:**
- Adjustment accepted; `transactionStatus` `ACCEPTED`.

**Expected PSP State:**
- PSP shows the authorization/order held at 150.00, with one increment recorded.
- Authorization remains un-captured.

**Expected Webhook:**
- Any increment/authorization-updated notification the PSP sends is received and authenticated.
  *(Some PSPs send none for increments — record "n/a" rather than failing the case.)*

**Expected OPF State:**
- The **existing** authorization transaction's amount reads **150.00**, not 100.00. The adjustment
  updates the `AUTHORIZATION` record in place — there is **no** separate adjustment transaction
  type, so do not look for a new row; its absence is expected, not a failure.
  This is the single most important assertion in this file: it proves
  `authorizationAmountInExponent` is mapped on the adjustment response. If OPF still shows 100.00
  while the PSP shows 150.00, the mapping is incomplete and 6.1.2 will fail.
- Original `ACCEPTED` authorization history preserved.

**Pass/Fail:** [ ]
**Notes:**

---

### 6.1.2 Capture Above the Original Authorized Amount

**ID:** 6.1.2
**Title:** After incrementing to 150.00, capture 150.00 — capture is not bounded by the original 100.00

**Preconditions:**
- 6.1.1 passed; authorization held at 150.00

**Test Data:**
- Capture amount: 150.00

**Steps:**
1. Initiate a full capture of 150.00.

**Expected OPF Response:**
- Capture accepted; no "amount exceeds authorization" rejection.

**Expected PSP State:**
- PSP transaction captured/settled at 150.00.

**Expected Webhook:**
- Capture notification received and authenticated.

**Expected OPF State:**
- Payment `CAPTURED`, captured total 150.00.

**Pass/Fail:** [ ]
**Notes:** This case is the reason incremental authorization exists. If it fails while 6.1.1 passed,
the increment reached the PSP but OPF did not record the new held amount.

---

## 6.2 Sequential Increments

### 6.2.1 Two Sequential Increments

**ID:** 6.2.1
**Title:** Increment twice in sequence; each is accepted and the held amount accumulates

**Preconditions:**
- An un-captured authorization of 100.00

**Test Data:**
- First increment → new total 120.00
- Second increment → new total 135.00

**Steps:**
1. Initiate the first adjustment and wait for it to complete.
2. Only after the first is acknowledged, initiate the second.

**Expected OPF Response:**
- Both adjustments `ACCEPTED`.

**Expected PSP State:**
- Two increments recorded; held amount 135.00.

**Expected Webhook:**
- One notification per increment, if the PSP sends them.

**Expected OPF State:**
- Authorized amount 135.00; both adjustments visible in the transaction history.

**Pass/Fail:** [ ]
**Notes:**

---

### 6.2.2 Concurrent Increments Are Not Attempted

**ID:** 6.2.2
**Title:** Two adjustments fired simultaneously — confirm the documented sequential-only behaviour

**Preconditions:**
- An un-captured authorization of 100.00
- PSP documents increments as sequential-only

**Test Data:**
- Two adjustments issued without waiting for the first to acknowledge

**Steps:**
1. Fire both adjustment requests as close to simultaneously as the tooling allows.

**Expected OPF Response:**
- At most one succeeds; the other is rejected rather than silently double-applying.

**Expected PSP State:**
- Held amount reflects **one** increment, not two — and never a total larger than either request asked for.

**Expected Webhook:**
- No notification implying an amount the merchant never requested.

**Expected OPF State:**
- OPF's authorized amount matches the PSP's held amount exactly.

**Pass/Fail:** [ ]
**Notes:** A drift between OPF and PSP here is a reconciliation defect — record the exact amounts on
both sides. If the PSP allows concurrent increments, mark this case Skip.

---

## 6.3 Limits and Rejections

### 6.3.1 Increment Beyond the PSP's Cumulative Cap Is Rejected

**ID:** 6.3.1
**Title:** Request a new total above the PSP's maximum cumulative amount; adjustment is cleanly rejected

**Preconditions:**
- An un-captured authorization of 100.00
- PSP cap known (e.g. 5× initial ⇒ 500.00)

**Test Data:**
- Adjustment to a new total of `<fill: cap + 1, e.g. 501.00>`

**Steps:**
1. Initiate the adjustment.

**Expected OPF Response:**
- Adjustment rejected with the PSP's error surfaced — not a generic 500 and not a silent success.

**Expected PSP State:**
- Held amount **unchanged** at 100.00; no increment recorded.

**Expected Webhook:**
- None, or a decline notification.

**Expected OPF State:**
- Authorized amount still 100.00. The original authorization remains capturable.

**Pass/Fail:** [ ]
**Notes:**

---

### 6.3.2 Increment Past the Maximum Number of Increments

**ID:** 6.3.2
**Title:** Exceed the PSP's increment count limit; the next adjustment is rejected

**Preconditions:**
- An un-captured authorization
- PSP increment count limit known (e.g. 10)

**Test Data:**
- `<limit>` successful small increments, then one more

**Steps:**
1. Perform `<limit>` sequential increments, each acknowledged before the next.
2. Attempt one further increment.

**Expected OPF Response:**
- The final attempt is rejected with the PSP's limit error surfaced.

**Expected PSP State:**
- Exactly `<limit>` increments recorded.

**Expected Webhook:**
- No notification for the rejected attempt.

**Expected OPF State:**
- Authorized amount equals the total after `<limit>` increments.

**Pass/Fail:** [ ]
**Notes:** If `<limit>` is large, a reduced run is acceptable — record what was actually executed.

---

### 6.3.3 Increment on an Already-Captured Payment Is Rejected

**ID:** 6.3.3
**Title:** Attempt to increment after capture; rejected because the authorization is no longer open

**Preconditions:**
- A payment that has been fully captured (run 4.1.1 first)

**Test Data:**
- Adjustment to any higher total

**Steps:**
1. Initiate the adjustment against the captured payment.

**Expected OPF Response:**
- Rejected with an explicit invalid-state error.

**Expected PSP State:**
- Unchanged; no increment recorded.

**Expected Webhook:**
- None.

**Expected OPF State:**
- Captured amount unchanged; no adjustment transaction created.

**Pass/Fail:** [ ]
**Notes:** Repeat once against a **reversed/cancelled** authorization — same expectation.

---

### 6.3.4 Increment on an Authorization Not Flagged as Incrementable

**ID:** 6.3.4
**Title:** Authorization taken without the PSP's incrementable flag cannot be adjusted

**Preconditions:**
- An authorization deliberately created **without** the eligibility flag
  (e.g. temporarily remove `authorisation_type=pre_authorisation` from the create-authorization
  mapping, take one auth, then restore the mapping)

**Test Data:**
- Adjustment to any higher total

**Steps:**
1. Initiate the adjustment.

**Expected OPF Response:**
- Rejected by the PSP with an eligibility error.

**Expected PSP State:**
- Held amount unchanged.

**Expected OPF State:**
- Authorized amount unchanged.

**Pass/Fail:** [ ]
**Notes:** This case exists to prove the flag in the create-authorization mapping is what makes
increments work — it is not retrofittable, so a regression that drops it would otherwise only be
discovered in production. **Restore the mapping before running any other case.**

---

## 6.4 Interaction with Reversal

### 6.4.1 Reversal After Increment Releases the Full Incremented Amount

**ID:** 6.4.1
**Title:** Cancel an authorization that was incremented; the whole raised hold is released

**Preconditions:**
- An authorization of 100.00 incremented to 150.00 (6.1.1 passed), still un-captured

**Test Data:**
- Cancel / void the payment

**Steps:**
1. Cancel the order so OPF issues an authorization reversal.

**Expected OPF Response:**
- Reversal accepted.

**Expected PSP State:**
- Entire 150.00 hold released — not just the original 100.00, and not only the 50.00 increment.

**Expected Webhook:**
- Cancellation notification received and authenticated.

**Expected OPF State:**
- Reversal transaction `ACCEPTED`; no residual authorized amount on the payment.

**Pass/Fail:** [ ]
**Notes:** Confirm the released amount on the PSP dashboard explicitly — a partial release leaves the
shopper's funds held and is the highest-impact failure in this file.

---
