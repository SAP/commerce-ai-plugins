# 05 — Refund

End-to-end test cases for refunding a captured payment.

For test case structure, see `01-authorization.md` test case `1.1.1` (canonical worked example).

**Key distinction from reversal:** refund applies to a **captured** payment (funds have been settled). For not-yet-captured auths, use reversal (see `03-authorization-reversal.md`).

---

## 5.1 Full Refund

### 5.1.1 Full Refund of Captured Payment

**ID:** 5.1.1
**Title:** Refund the entire captured amount; a new refund transaction is created with status ACCEPTED

**Preconditions:**
- A successfully captured payment exists (run 1.1.1 then 4.1.1)

**Test Data:**
- The OPF payment reference of a `CAPTURED` payment
- Refund amount equal to the captured amount

**Steps:**
1. Merchant / back-office user initiates a full refund via OPF.
2. Wait for PSP acknowledgement.

**Expected OPF Response:**
- A new refund transaction is created with status `ACCEPTED`.

**Expected PSP State:**
- PSP transaction shows refunded for the full captured amount.

**Expected Webhook:**
- Refund notification received from PSP; authenticated.

**Expected OPF State:**
- New refund transaction visible in OPF Workbench with status `ACCEPTED`.
- Capture history preserved.

**Pass/Fail:** [ ]
**Notes:**

---

## 5.2 Multi-Refund

### 5.2.1 Two Sequential Partial Refunds Summing to Capture Amount

**ID:** 5.2.1
**Title:** Refund in two installments that together equal the captured amount; each creates a new refund transaction with status ACCEPTED

**Preconditions:**
- A captured payment of 100.00 USD

**Test Data:**
- First refund: 30.00 USD
- Second refund: 70.00 USD

**Steps:**
1. Initiate first refund of 30.00.
2. After first refund acknowledged, initiate second refund of 70.00.

**Expected OPF Response:**
- After first refund: a new refund transaction is created with status `ACCEPTED`; refunded = 30.00, remaining refundable = 70.00.
- After second refund: a second new refund transaction is created with status `ACCEPTED`; refunded total = 100.00.

**Expected PSP State:**
- Two refund transactions recorded summing to 100.00.

**Expected Webhook:**
- Two refund notifications, one per refund event.

**Expected OPF State:**
- Both refund transactions visible in OPF Workbench with status `ACCEPTED`; final refunded total = 100.00.

**Pass/Fail:** [ ]
**Notes:**
