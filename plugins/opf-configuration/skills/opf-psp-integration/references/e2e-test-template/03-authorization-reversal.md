# 03 — Authorization Reversal

End-to-end test cases for reversing (voiding) an authorization that has not yet been captured.

For test case structure, see `01-authorization.md` test case `1.1.1` (canonical worked example).

**Key distinction from refund:** reversal applies to an **authorized-but-not-captured** payment. Once funds have been captured, a refund (see `05-refund.md`) is required instead.

---

## 3.1 Happy Path

### 3.1.1 Cancel Order Triggers Authorization Reversal

**ID:** 3.1.1
**Title:** Cancel an order to trigger authorization reversal; a new reversal transaction is created with status ACCEPTED

**Preconditions:**
- Successful authorization exists (run 1.1.1 first or seed an `AUTHORIZED` payment)
- Payment has not been captured

**Test Data:**
- The OPF payment reference of an existing `AUTHORIZED` payment

**Steps:**
1. Merchant / back-office user cancels the order, triggering an authorization reversal via OPF.
2. Wait for PSP to acknowledge.

**Expected OPF Response:**
- A new authorization reversal transaction is created.
- The reversal transaction status is `ACCEPTED`.

**Expected PSP State:**
- Transaction at PSP shows voided / reversed; the auth hold on the card is released.

**Expected Webhook:**
- Reversal notification received from PSP; authenticated.

**Expected OPF State:**
- New authorization reversal transaction visible in OPF Workbench with status `ACCEPTED`.
- Original `AUTHORIZED` transaction retained.

**Pass/Fail:** [ ]
**Notes:**
