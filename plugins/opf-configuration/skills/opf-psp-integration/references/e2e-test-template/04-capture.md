# 04 — Capture

End-to-end test cases for capturing (settling) an authorized payment.

For test case structure, see `01-authorization.md` test case `1.1.1` (canonical worked example).

---

## 4.1 Full Capture

### 4.1.1 Full Capture Immediately After Auth

**ID:** 4.1.1
**Title:** Capture the full authorized amount right after auth; payment moves to CAPTURED

**Preconditions:**
- Successful authorization exists (run 1.1.1 first or seed an `AUTHORIZED` payment)

**Test Data:**
- The OPF payment reference of an `AUTHORIZED` payment
- Capture amount equal to the authorized amount

**Steps:**
1. Merchant / back-office user (or automated process) initiates a full capture on the authorized payment via OPF.
2. Wait for PSP acknowledgement.

**Expected OPF Response:**
- Payment status transitions to `CAPTURED`.

**Expected PSP State:**
- PSP transaction shows captured / settled.

**Expected Webhook:**
- Capture notification received from PSP; authenticated.

**Expected OPF State:**
- Payment transaction updated to `CAPTURED`.
- Capture audit log entry present.
- `AUTHORIZED` history preserved.

**Pass/Fail:** [ ]
**Notes:**

---

## 4.2 Multi-Capture *(only if PSP supports multi-capture)*

> **Applicable only if the PSP under integration supports multiple captures against a single authorization.** Skip this section if the PSP only allows one capture per auth.

### 4.2.1 Two Sequential Partial Captures Summing to Auth Amount

**ID:** 4.2.1
**Title:** Capture in two installments that together equal the authorized amount

**Preconditions:**
- An `AUTHORIZED` payment of 100.00 USD; PSP supports multi-capture

**Test Data:**
- First capture: 40.00 USD
- Second capture: 60.00 USD

**Steps:**
1. Initiate first capture of 40.00.
2. After first capture acknowledged, initiate second capture of 60.00.

**Expected OPF Response:**
- After first capture: a new capture transaction is created with status `ACCEPTED`; captured amount = 40.00, remaining = 60.00.
- After second capture: a second new capture transaction is created with status `ACCEPTED`; captured total = 100.00.

**Expected PSP State:**
- Two capture transactions recorded summing to 100.00.

**Expected Webhook:**
- Two capture notifications, one per capture event.

**Expected OPF State:**
- Both capture transactions visible in OPF Workbench with status `ACCEPTED`; final captured total = 100.00.

**Pass/Fail:** [ ]
**Notes:**
