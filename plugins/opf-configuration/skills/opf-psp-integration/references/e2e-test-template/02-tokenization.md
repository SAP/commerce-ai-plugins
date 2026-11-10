# 02 — Tokenization / Saved Card Management

> **Applicable only if the PSP under integration supports tokenization.** Skip this entire file if not.

End-to-end test cases for the consumer's "My Account → Saved Cards" management flows. Every operation must keep OPF's saved payment method records and the PSP-side stored tokens consistent.

For test case structure, see `01-authorization.md` test case `1.1.1` (canonical worked example).

**Business rules assumed in this file** (verify they hold for your deployment):
- `is_default` is persisted on the OPF saved payment method record.
- Deleting the default card does NOT automatically promote another card to default. The consumer's payment form will then have no pre-selected card.
- Saved cards are created only as a side effect of a purchase with "save card" opted in (no "add card without purchase" flow).

---

## 2.2 Delete Saved Card

### 2.2.1 Happy Path — Delete a Non-Default Card

**ID:** 2.2.1
**Title:** Consumer deletes a saved card; OPF deletes locally AND deletes the token at PSP

**Preconditions:**
- Consumer has >= 2 saved cards; one is default, one is not

**Steps:**
1. Consumer navigates to My Account → Saved Cards.
2. Consumer clicks "delete" on a non-default card and confirms.

**Expected OPF Response:**
- API returns success; the card disappears from the consumer's saved list.

**Expected PSP State:**
- The PSP-side token is deleted (verify via PSP dashboard / query API).

**Expected Webhook:**
- Token-delete notification received (if PSP sends one).

**Expected OPF State:**
- The corresponding saved payment method record is removed (or marked deleted per OPF contract).
- Default card unchanged.

**Pass/Fail:** [ ]
**Notes:**

---

## 2.3 Set Default Saved Card

### 2.3.1 Set a Non-Default Card as Default

**ID:** 2.3.1
**Title:** Consumer promotes a non-default card to default; previous default loses the flag

**Preconditions:**
- Consumer has >= 2 saved cards; one is default

**Steps:**
1. Consumer navigates to My Account → Saved Cards.
2. Consumer clicks "set as default" on a non-default card.

**Expected OPF Response:**
- API returns success; the chosen card is now flagged as default; the previous default is no longer flagged.

**Expected PSP State:**
- No change required at PSP (default is an OPF-level concept).

**Expected Webhook:**
- None.

**Expected OPF State:**
- Exactly one saved payment method record has `is_default = true`.
- The previously-default record's `is_default` is now `false`.

**Storefront UX:**
- Next checkout pre-selects the new default card.

**Pass/Fail:** [ ]
**Notes:**

