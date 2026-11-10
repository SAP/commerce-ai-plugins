# E2E Test Template for New PSP Integration

This directory is a structural-skeleton template that a developer copies and fills when onboarding a new Payment Service Provider (PSP) onto OPF-Plus. It defines 35 shipped test cases that exercise the integration through the **storefront → OPF → PSP → webhook → DB** chain, not just the OPF API surface.

Tests are written in business / end-to-end language. Execute them through the storefront unless the case explicitly calls for direct API invocation.

> **Coverage.** 35 cases ship today. Cross-cutting concerns (idempotency, retries, timeouts,
> concurrency) are a known gap, not a silent omission — that file is not yet written.

---

## How to Use This Template

1. **Copy the entire `e2e-test-template/` directory** to a working location for the specific PSP onboarding (a new doc set in your tracking Confluence space, a branch in the PSP project, etc.). Do not edit this template directly.
2. **Identify PSP capabilities** before starting. Skip non-applicable files / subsections entirely (see "PSP-Capability Skip Guide" below).
3. **Fill the "Test Data" field** in every applicable test case with PSP-specific sandbox values (test cards, amounts, currencies, redirect-APM choices, etc.) before execution.
4. **Execute end-to-end through the storefront** unless a test case explicitly calls for direct API invocation.
5. **Verify all four channels** for every applicable test case:
    - **OPF response** — payment status, error shape, returned references
    - **PSP-side state** — verifiable via PSP dashboard or PSP query API
    - **Webhook delivery** — notification received, signature verifies, payload references the right transaction
    - **OPF state (via OPF Workbench)** — payment transaction status, saved payment method records, audit log entries — all verified in OPF Workbench, not by querying the database directly
6. **Record `Pass/Fail` and `Notes`** in each test case as you run it. Attach screenshots / payloads / Jira links in `Notes` for any failure.
7. **Complete the Sign-Off Checklist** at the bottom of this README before declaring the PSP integration ready.

The canonical worked example of the 11-field test case structure used throughout this template is **`01-authorization.md` → test case `1.1.1`**. Read it first.

---

## PSP-Capability Skip Guide

Before starting, determine which capabilities your PSP supports and skip the corresponding sections.

| Capability | If supported, run | If not supported, skip |
|---|---|---|
| Tokenization (saved cards) | `01-authorization.md` §1.6 and the entire `02-tokenization.md` | Both of the above |
| Redirect APMs (iDEAL / Sofort / Bancontact / Trustly / similar) | `01-authorization.md` §1.3 (pick one representative APM) | §1.3 |
| Apple Pay / Google Pay | `01-authorization.md` §1.1.3 (run once per wallet) | §1.1.3 |
| Multi-capture against a single auth | `04-capture.md` §4.3 | §4.3 |
| Incremental authorization (authorization adjustment) | the entire `06-incremental-authorization.md` | that whole file |

If the PSP supports tokenization, also verify the business rule for "deleting the default card" matches the assumption stated in `02-tokenization.md`: deleting the default does NOT auto-promote another card; next checkout pre-selects nothing.

---

## Coverage Index

All test cases. Tick `Pass` / `Fail` as you go, or `Skip` for cases that do not apply to your PSP. Conditional cases are marked.

### 01 — Authorization

| ID | Title | Conditional |
|---|---|---|
| 1.1.1 | Card auth, no 3DS, USD (baseline happy path; **canonical worked example**) | |
| 1.1.2 | Card auth with stored wallet token | if tokenization |
| 1.1.3 | Apple Pay / Google Pay auth | if wallet supported |
| 1.2.1 | 3DS frictionless flow | |
| 1.2.2 | 3DS challenge — consumer completes successfully | |
| 1.2.3 | 3DS challenge — consumer fails / cancels | |
| 1.3.1 | Redirect APM happy path | if redirect APM |
| 1.3.2 | Consumer cancels at PSP | if redirect APM |
| 1.3.3 | Consumer abandons (closes browser / times out) | if redirect APM |
| 1.3.4 | Verification failure (local HMAC or remote verify) | if redirect APM |
| 1.4.1 | Invalid card (expired / wrong CVV / wrong PAN) | |
| 1.4.2 | Fraud review | |
| 1.5.1 | Long-running auth — slow PSP response / retry with idempotency | |
| 1.5.2 | Complex cart with tax + line-level + header-level discounts | |
| 1.5.3 | Payment session update — cart or address change mid-checkout | |
| 1.6.1 | First-time purchase — save card | if tokenization |
| 1.6.2 | Subsequent purchase — select saved card | if tokenization |
| 1.6.3 | Subsequent purchase — default saved card pre-selected | if tokenization |
| 1.6.4 | Saved card requires 3DS step-up | if tokenization |

### 02 — Tokenization / Saved Card Management *(only if PSP supports tokenization)*

| ID | Title |
|---|---|
| 2.2.1 | Delete non-default card — OPF + PSP both clear |
| 2.3.1 | Set non-default card as default |

### 03 — Authorization Reversal

| ID | Title |
|---|---|
| 3.1.1 | Cancel order triggers reversal; reversal transaction created with status ACCEPTED |

### 04 — Capture

| ID | Title | Conditional |
|---|---|---|
| 4.1.1 | Full capture immediately after auth | |
| 4.2.1 | Two sequential partial captures summing to auth | if multi-capture |

### 05 — Refund

| ID | Title |
|---|---|
| 5.1.1 | Full refund of captured payment |
| 5.2.1 | Two sequential partial refunds summing to capture |

### 06 — Incremental Authorization *(only if PSP supports authorization adjustment + deferred capture)*

| ID | Title | Conditional |
|---|---|---|
| 6.1.1 | Single increment raises the held amount | if incremental auth |
| 6.1.2 | Capture above the original authorized amount | if incremental auth |
| 6.2.1 | Two sequential increments | if incremental auth |
| 6.2.2 | Concurrent increments are not double-applied | if sequential-only PSP |
| 6.3.1 | Increment beyond the cumulative cap is rejected | if incremental auth |
| 6.3.2 | Increment past the max increment count is rejected | if a count limit exists |
| 6.3.3 | Increment on an already-captured payment is rejected | if incremental auth |
| 6.3.4 | Increment on an authorization not flagged incrementable is rejected | if incremental auth |
| 6.4.1 | Reversal after increment releases the full incremented amount | if incremental auth |

---

## Sign-Off Checklist

Complete before declaring the PSP integration ready.

- [ ] All applicable test cases (per the PSP-Capability Skip Guide above) are **Pass** in their respective files.
- [ ] Any failures have linked Jira tickets recorded in the test case's `Notes` field.
- [ ] No orphan saved payment method records left in OPF Workbench after the tokenization tests (check the saved card listing in OPF Workbench and the PSP dashboard manually).
- [ ] Storefront-level UX verified for all consumer-facing flows: saved card list, redirect APM return page, decline error messages, 3DS challenge UI.
- [ ] If incremental authorization is in scope: OPF's recorded authorized amount matches the PSP's held amount after every increment (case 6.1.1), and a capture above the original authorized amount succeeds (case 6.1.2).
