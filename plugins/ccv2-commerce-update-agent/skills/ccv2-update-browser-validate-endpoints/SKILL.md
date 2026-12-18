---
name: ccv2-update-browser-validate-endpoints
description: Authoritative real-browser validation of running SAP Commerce web apps via the chrome-devtools MCP server. Navigates each key page (HAC, Backoffice, SmartEdit, storefront, OCC) in a real Chrome (render-only, no login), inspects actual network status codes (including same-origin XHR/fetch), collects console errors, and confirms the page rendered real content. Forces FAIL on any HTTP >= 500 — catching server errors that HTTP-status-only or body-string smoke tests miss (e.g. a 200-status error page, or an SPA whose XHR 500s). Degrades gracefully (returns available:false) when Chrome / chrome-devtools MCP is unavailable, so the update falls back to the orchestrator's inline curl checks and never hard-blocks on a missing browser.
allowed-tools: Bash Read mcp__chrome-devtools__navigate_page mcp__chrome-devtools__list_network_requests mcp__chrome-devtools__get_network_request mcp__chrome-devtools__list_console_messages mcp__chrome-devtools__take_snapshot mcp__chrome-devtools__take_screenshot
metadata:
  version: "1.0"
---

# Browser Validate Endpoints

## Overview

Validates that the deployed SAP Commerce web apps actually work in a real browser, using the **chrome-devtools MCP** server (`chrome-devtools`). Unlike the orchestrator's inline runtime-validation curl checks (HTTP status + body-trace grep) — which remain the automatic fallback whenever Chrome / the MCP is unavailable — this skill renders each page in Chrome, so it sees:

- The **true HTTP status** of the main document (a 500 is a 500, regardless of the error page's wording).
- The status of every **same-origin XHR/fetch** the page fires — an SPA that returns 200 for its shell but 500 on a data call is caught here.
- **Console errors** — client-side breakage that never shows up in an HTTP status.
- Whether the page **rendered real content** vs an error shell.

This is the **authoritative endpoint gate** for the runtime-validation stage. The orchestrator's inline curl checks remain as defense-in-depth and as the fallback when Chrome is unavailable.

**Graceful degradation:** If the `chrome-devtools` MCP server is not reachable — including air-gapped environments where its pinned `npx` fetch cannot run — this skill returns `{ "available": false }` and the caller falls back to the inline curl checks. It never hard-fails the update on a missing browser.

## When to Use

Use when:
- A Commerce server is running after the update and you need proof the web apps actually serve real pages.
- You must distinguish a genuinely working endpoint from one that returns 200 but renders a 500/error page.

Do NOT use:
- Before the server has started.
- As a replacement for deep system health checks (type system, FlexibleSearch introspection) — this skill only confirms that web app pages render; it does not query the type system or run FlexibleSearch. The plugin covers runtime health through the orchestrator's inline runtime-validation `curl` reachability checks and the `ccv2-update-fix-runtime-errors` remediation loop, not through this skill.
- As a test-generation tool — this plugin validates the running server with inline `curl` reachability checks plus this browser render gate; it does not generate a unit/integration test suite (e.g. JUnit) for service code.

## Prerequisites

- Server running and reachable at `baseUrl`.
- The `chrome-devtools` MCP server. It ships **with this plugin** — declared in the plugin's `.mcp.json` (also referenced from `.claude-plugin/plugin.json`'s `mcpServers`), pinned to `chrome-devtools-mcp@1.10.1` for reproducibility. On first use it is fetched via `npx`, which requires network access and a local Chrome. In an **air-gapped** environment (common for customer updates) the fetch will fail and the skill returns `available:false`, degrading cleanly to the orchestrator's inline curl checks — the update never hard-blocks on a missing browser.

## Input

- **baseUrl**: Base URL of the running server (e.g. `http://localhost:9001`).
- **paths**: Array of `{ path, name }` to validate. Caller supplies the detected set, e.g.:
  - `{ "path": "/hac", "name": "HAC" }`
  - `{ "path": "/backoffice", "name": "Backoffice" }`
  - `{ "path": "/smartedit", "name": "SmartEdit" }` (only if smartedit/cmssmartedit present)
  - `{ "path": "/<storefront>", "name": "Storefront" }` (each detected storefront landing page)
- **artifactsDir** (optional): Directory to save failure screenshots. Default `<commerceRoot>/.claude/run-history/<runId>/browser-evidence/`.

Validation is **render-only** — pages are navigated and inspected without submitting credentials. For auth-gated pages (HAC, Backoffice) the login page itself is the render target; a login form that renders cleanly (no main-document ≥500, no error console) is a PASS.

## Output

```json
{
  "available": true,
  "anyFailure": false,
  "results": [
    {
      "name": "Storefront",
      "path": "/customshop",
      "mainStatus": 200,
      "rendered": true,
      "failingRequests": [],
      "consoleErrors": [],
      "verdict": "PASS",
      "screenshotPath": null
    },
    {
      "name": "HAC",
      "path": "/hac",
      "mainStatus": 500,
      "rendered": false,
      "failingRequests": [
        { "url": "http://localhost:9001/hac", "status": 500, "type": "document" }
      ],
      "consoleErrors": [],
      "verdict": "FAIL",
      "screenshotPath": ".claude/run-history/<runId>/browser-evidence/hac-FAIL.png"
    }
  ]
}
```

When Chrome/MCP is unavailable:

```json
{ "available": false, "reason": "chrome-devtools MCP server not reachable", "results": [], "anyFailure": false }
```

## Pass / Fail Rule

The failure boundary is a **server error (HTTP >= 500)**, consistent across this rule and the skill description. Client responses (`4xx`) and redirects (`3xx`) are NOT failures — on login-gated endpoints they are the expected secure behavior (see note below).

A page's `verdict` is **PASS** iff **all** hold:
1. `mainStatus < 500` — the main document did not return a server error. A `200`/`302`/`401`/`403` all satisfy this rule.
2. No same-origin request (document, XHR, fetch, script) returned status **>= 500**.
3. No `error`-level console messages.
4. `rendered == true` — the a11y snapshot shows real content, a login form, or a normal redirect target — not an empty page or a rendered server-error/exception shell.

Any page failing → `anyFailure: true`. **A rendered HTTP >= 500 always makes the run FAIL**, regardless of what the HTTP-based smoke suite reported.

### Auth-gated endpoints (HAC, Backoffice, SmartEdit)

Validation is render-only; no credentials are submitted. Login-gated endpoints therefore respond in one of three correct ways *before* authentication, and **all three are a PASS**:
- `200` serving the login page itself,
- `302`/`303` redirecting to a login URL,
- `401`/`403` auth challenge.

A `401`/`403`/`302` on a login-gated endpoint is the security layer working as intended and MUST NOT be scored as a FAIL. Only a `>= 500` (or an error-level console message / unrendered error shell) fails these endpoints.

**Scope limit — render-only cannot see post-login SPA failures.** For HAC/Backoffice/SmartEdit the render target is the *unauthenticated* login page. A broken *authenticated* SPA — precisely the Spring Security 6 / `BeanCreationException` failure class this plugin targets — can still serve a clean login page and produce no pre-login console error, yielding a **false PASS** here. A PASS on an auth-gated endpoint means only "the login entry point renders without a server error"; it is NOT evidence that the authenticated application works. Deeper post-login validation is out of scope for this skill and must be covered by the orchestrator's other runtime-validation signals (startup-window `ERROR`/`BeanCreationException` scan, system-update success) and by manual review.

## Gotchas

- If the chrome-devtools MCP is unavailable, return `{ available: false }` — this is NOT an update failure. The pipeline falls back to inline curl checks and continues.
- `4xx` and `3xx` responses on auth-gated endpoints (HAC, Backoffice, SmartEdit) are PASS — they are the login redirect working as intended. Only `>= 500` fails the endpoint.
- A rendered `200` that contains a server-error/exception shell (the page body shows an exception trace) is a FAIL via the `rendered=false` rule — the a11y snapshot detects this.
- Only same-origin sub-requests count as failures — third-party CDN/analytics 5xx must NOT fail the update.
- A PASS on an auth-gated endpoint means ONLY "the login entry point renders without a server error" — it does NOT confirm the authenticated application works.

## Steps

### Step 0: Availability probe

Attempt one chrome-devtools MCP call (e.g. `navigate_page` to `baseUrl`). If the `chrome-devtools` server/tools are not available or the call errors on connection, STOP and return `{ "available": false, "reason": "<message>" }`. Do not treat this as an update failure — the caller falls back to the inline curl checks.

### Step 1: Validate each page

Use a single browser session, reused across pages. For each entry in `paths`:
1. `navigate_page` → `${baseUrl}${path}`.
2. `list_network_requests` — identify the main document request and all same-origin sub-requests. For any candidate failure, `get_network_request` to confirm the exact status. Record every request with `status >= 500` (and note the main document's status).
3. `list_console_messages` — collect `error`-level messages.
4. `take_snapshot` — inspect the a11y tree; set `rendered=false` if it is empty or clearly an error/exception page.
5. Apply the Pass/Fail rule. If FAIL, `take_screenshot` and save to `artifactsDir` (create it if needed); record `screenshotPath`.

### Step 2: Aggregate and return

Set `anyFailure = results.some(r => r.verdict === "FAIL")`. Return the JSON in the Output contract. The orchestrator's runtime-validation gate uses `anyFailure` as a hard gate: if `available && anyFailure`, `smokeTestsPassing` MUST be false.

## Notes

- Keep the browser session single-tab and reuse it across pages.
- Only count **same-origin** sub-requests as failures — third-party analytics/CDN 5xx must not fail the update.
- This skill does not fix anything; it reports. Remediation is proposed by the runtime-validation review loop / `ccv2-update-fix-runtime-errors`.
