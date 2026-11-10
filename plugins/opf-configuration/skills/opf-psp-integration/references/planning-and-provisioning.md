# Planning and Provisioning Detail

Companion to `SKILL.md` Stages 5 and 6.

### Stage 5: Enterprise-Aware Planning

Compile everything gathered so far into a single plan and present it to the user **all at once** for confirmation. Do not call any state-changing OPF endpoint before the user confirms. This stage is the **plan-and-confirm gate** — the point where "human in control" is most visible, so make it count.

This is not generic configuration output. Show that you understand **OPF's specific resource model, its API conventions, and the platform's governance requirements**: resources are created in dependency order, authentications are scoped correctly (outbound to the PSP, inbound for webhook verification), mappings follow OPF standards, the PSP's outbound host must be allowlisted, and privileged steps (allow-list, transaction scopes) are flagged as prerequisites. That platform-specific awareness is what distinguishes this from a generic chatbot.

**Lead with a readable, business-legible summary box**, then offer the technical detail on request. The summary counts resources and names them at a glance so a reviewer can grasp the whole integration in a few seconds:

```
📋 Provisioning Plan — <PSP name> (<pattern, e.g. Hosted Payment Page>)
────────────────────────────────────────────────────────────
Target tenant:     <OPF base URL>
Account group:     opf-<psp>
Account:           opf-<psp>-account   (capture: <AUTO_CAPTURE|deferred/SINGLE_CAPTURE|...>)
Variables (<N>):   <key1>, <key2>, <key3>, …
Auth methods (<N>): <name1> (outbound, <method>), <name2> (inbound, <method>), …
Mappings (<N>):    Authorization, Settlement, Refund, Authorization Reversal, Notification[, Recurrent Authorization][, Authorization Adjustment]
Payment methods:   <as chosen in onboarding, e.g. creditcard, iDEAL>
Auth to OPF:       <Mode A, bearer token | Mode B, client credentials>
────────────────────────────────────────────────────────────
Sources this plan was built from:
  • <documentation URL>            → <what came from it, e.g. authorize + capture bodies>
  • pasted by you                  → <what came from it>
  • samples repo @ <short SHA>     → postman/<psp>/<pattern>/mapping_configuration.json
  • assumed, not documented        → <any field you inferred; say so plainly>

PSP terms on automated / AI-driven API use:
  <quote and link the clause, or: "nothing found either way — your call">
────────────────────────────────────────────────────────────
Total: <N> OPF resources will be created, in dependency order.

Prerequisites needing admin access (flagged, not done by this run):
  • Allowlist <psp API host> on OPF egress (/merchant/allow-lists)
  • <any other privileged step>

Everything is created via live OPF API calls — no code to run later.
Nothing is created until you approve.

Shall I proceed, or would you like to review any section in detail?
(yes / proceed  •  show <section> details  •  show JSON for <section>  •  no)
```

Reflect the actual choices from the AI-Guided Onboarding exchange (payment methods, tokenization/recurring, webhook verification, the agreed documentation domains) in this box so the reviewer sees their decisions carried through faithfully.

**The sources block is not optional.** A reviewer can only judge whether the documentation behind
this plan was genuine if they can see which pages it was. List every source, and list anything you
inferred without a source as exactly that — an assumption. One line per source is enough; put the
detail in the drill-down.

**Support drill-down for transparency.** If the user asks e.g. "show me the authorization mapping details", print the request/response mapping structure for that section in a readable form (source → destination fields, verify mode, the outbound host it calls). If they ask "show JSON for authorization", print the exact JSON body that will be sent to that endpoint so they can spot a field-name mistake before the call goes out. Answer as many such questions as they ask; the reviewer proceeds only when confident.

Below the summary box, keep the full technical plan available (print it on request, or immediately if the user prefers the detailed view):

```
=== Provisioning plan: <PSP name> on <OPF base URL> ===

1. Account group:
   - name: <opf-psp-name>
   - authorization timeout: <N> days

2. Account:
   - name: <opf-psp-name>-account
   - capture pattern: AUTO_CAPTURE | PARTIAL_CAPTURE | SINGLE_CAPTURE
   - enableOverCapture: <true|false>
   - enableCaptureReAuth: <true|false>

3. Variables (N):
   - <key1> = <value1 or "<sensitive>">
   - <key2> = ...

4. Authentications (N):
   - <name1> [method=OAUTH2, usage=outbound]
   - <name2> [method=HMAC_SIGNATURE_CALCULATION, usage=inbound]
   - ...

5. Preprocessing methods (N): (omit section if 0)
   - <name> [DECRYPT, AES-GCM]

6. Mapping configurations:
   - authorization        [pattern=FULL_PAGE, with remoteApiOutboundMappings + remoteVerifyAuthorizationMappings]
   - settlement           [explicit capture call]
   - refund               [refund-with-reference]
   - authorization_reversal [pre-capture cancel]
   - notification         [Enhanced Webhook, HMAC-verified]
   - authorization adjustment [incremental authorization — authorizationAdjustmentOutboundMappings ON the authorization config, only if applicable]
   - (recurrent_authorization, apple_pay, google_pay — only if applicable)

Total: ~N OPF API calls.

Idempotency check: I will GET the account group / account / each authentication by name first.
On conflict I will ask whether to reuse the existing resource, PATCH it, or stop.

Proceed? (yes / no / show JSON for <section>)
```

If the user asks "show JSON for authorization", print the exact JSON body that will be sent to that endpoint. The user can spot field-name mistakes before the call goes out.

Only proceed to Stage 6 after an explicit `yes`.

### Stage 6: Provision (live API calls)

Execute the plan in order. For each resource:

**A. Pre-check (best-effort).** Before POSTing, GET the corresponding list endpoint and check whether a resource with the same name already exists.

| Resource | List endpoint to GET |
|---|---|
| account group | `GET /opf/merchant/accountgroups` |
| account | `GET /opf/merchant/accountgroups/{groupId}/accounts` |
| variable | `GET /opf/merchant/accountgroups/{groupId}/accounts/{accountId}/variables` |
| authentication | `GET /opf/merchant/authentications` |
| preprocessing method | `GET /opf/merchant/preprocessing-methods` |
| mapping config | the PUT endpoint is itself idempotent — no pre-check needed |

**Pagination is mandatory and uses specific param names.** Default page size is 10 — tenants routinely have hundreds of records. Always page through *every* page; don't trust the first response.
- Pagination params are `pageNumber` (1-based) and `pageSize` (max 100), **NOT `page` / `size`**. Wrong names are silently ignored — the API just returns page 1 with default size.
- Loop: `pageNumber=1..page.totalPages` with `pageSize=100`. Read `page.totalElements` from the first response to size the loop.
- > ⛔ **Anti-pattern — relying on filter parameters.** Query filters such as `?name=...` are
  > silently ignored on at least the accountgroups endpoint, so a filtered list looks like a
  > successful match when it filtered nothing.

**Pre-check is best-effort, not authoritative.** List endpoints can have visibility scoping that hides newly-created records, and a default page size far smaller than `totalElements`. The pre-check is a courtesy to avoid the conflict response — do not assume "not in list" means "safe to create". The real authority is the POST response itself: a `400 bad_payload_syntax` with message like `"An integration with the same name already exists"` is the canonical signal of a conflict. Treat that response the same as a pre-check hit: ask the user to **reuse**, **PATCH**, or **stop**.

If the pre-check or the POST conflict response indicates a match:
- Tell the user, show the existing resource's ID (from whichever source you have it).
- Ask: **reuse** (skip create, use existing ID downstream), **PATCH** (update fields), or **stop** (abort the run, user investigates manually).

**B. Create.** Call the appropriate POST/PUT endpoint. Where the body carries a secret — any authentication, or a variable marked `sensitive` — build it with `jq -n` reading the value from the environment (`env.PSP_CLIENT_SECRET`) and pipe it in, as in "PSP Credential Handling" in SKILL.md. Never put a secret on the command line — and note that `jq --arg` *is* the command line, so it is not the way to do this. All requests need `Authorization: Bearer ${access_token}` and `Content-Type: application/json` (or `application/x-www-form-urlencoded` for the OAuth token request).

**C. Capture the ID — always from the `Location` header.** OPF POST endpoints return HTTP 201 with an empty body and a `Location: .../{id}` header. **Do not** try to capture the ID by listing afterwards — the new record may not appear in the default-page-size-10 list response, may be on a later page, or may be filtered out by visibility scoping. Parse the trailing path segment of the Location header. Example with curl:

```bash
# Body via stdin, token from the session file: the same secret-safe shape Stage 6
# mandates, because this step also creates authentications and sensitive variables.
RESP=$(printf '%s' "$PAYLOAD" | curl -sS -i -X POST "$URL" \
  -H @"$OPF_HEADER_FILE" \
  -H "Content-Type: application/json" --data @-)
STATUS=$(echo "$RESP" | head -1 | awk '{print $2}')
LOC=$(echo "$RESP" | grep -i '^location:' | tr -d '\r' | awk '{print $2}')
ID=$(echo "$LOC" | awk -F/ '{print $NF}')
```

For PUT endpoints (mapping configurations) the response is HTTP 200 with the stored configuration body — the resource is identified by its URL path (`{requestType}` under the account), so no separate ID needs to be captured. **Before building any mapping configuration body, query the smartfields endpoint** to learn the canonical `to:` destinations for each `(requestType, templateType)`:

```bash
GET /opf/merchant/accountgroups/{groupId}/accounts/{accountId}/{requestType}/smartfields/{templateType}
```

Use:
- `outbound_request` and `outbound_response` for FULL_PAGE / IFRAME create-payment / capture / refund / reversal mappings.
- `direct_outbound_response` for HOSTED_FIELDS / DIRECT synchronous authorization responses.
- `verify_request` for the verify call body, then **prefer `verify_authorization_response`** ("Verify Result And Confirm Authorization" mode — the default) for the verify response. Only fall back to `verify_response` ("Verification requires API call" mode) when the PSP can't supply enough data to populate `transactionStatus`. See Stage 3.
- `authorization_inbound_request`, `settlement_inbound_request`, `refund_inbound_request`, `authorization_reversal_inbound_request` for notification mappings per transaction type, plus `inbound_response` for the acknowledgment.
- `authorization_adjustment_outbound_request` / `authorization_adjustment_outbound_response` for incremental authorization. These live on the **`authorization`** requestType (the adjustment is a field on the authorization config, not its own requestType) and are absent from the swagger — see "Incremental Authorization (Authorization Adjustment)" under Mapping Concepts.

Each smartfields entry has a `path` field (the destination string for `to:` in your mapping) and a `mandatory` flag — every mandatory entry must be mapped, otherwise OPF fails the integration at runtime even if PUT accepts the body.

**D. Field-level gotchas to apply during create:**
- **Variables**: `value` cannot be empty even when the field semantically is optional. Use a placeholder string like `"OPTIONAL_REPLACE_OR_LEAVE"` for optional variables; the API rejects empty strings with `validation_violation: "must not be empty"`.
- **OAUTH2 authentication**: nest the OAuth fields under `oauth2`, not `oauth2Config` (see Stage 3 note above and Critical Rule 11 below).
- **Sensitive variables**: set `"sensitive": true` for secrets — they're hidden in subsequent GET responses.

**E. Report — print an on-screen prompt for every resource as it is provisioned, and one line per mapping.** This running feed is the visible "configuration, not code" moment: each line confirms a real OPF resource was created via API, in dependency order. After each call print one crisp line:
- `✓ Created account group "opf-<psp>"`
- `✓ Configured variable "apiHost" → api.<psp>.com`
- `✓ Created authentication "<psp>-bearer-token" (outbound)`
- `✓ Created authentication "<psp>-webhook-signature" (inbound verification)`

**For the mapping configurations specifically, print one prompt per mapping updated** — name the transaction type and, briefly, what it does, so the reviewer sees the whole mapping set land:
- `✓ Created mapping: Authorization (<pattern>, verify: <mode>)`
- `✓ Created mapping: Settlement (capture)`
- `✓ Created mapping: Refund`
- `✓ Created mapping: Authorization Reversal (pre-capture cancel)`
- `✓ Created mapping: Notification (signature-verified, per-type routing)`
- `✓ Created mapping: Authorization Adjustment (incremental authorization)` — only if applicable; note in the line that it was written onto the **authorization** config, and confirm with a GET that the field persisted (it is undocumented, so a silent drop is possible).
- (`✓ Created mapping: Recurrent Authorization` / `Apple Pay` / `Google Pay` — only if applicable)

Use `↺ Reused <resource> "<name>" (id=<id>)` for anything the user chose to reuse, and `↻ Updated mapping: <type>` when PATCH/PUT modifies an existing mapping rather than creating one. Keep the ID available (from the `Location` header) but lead each line with the human-readable name — the ID can trail in parentheses. When the run finishes, close with a single tally line, e.g. `✅ <PSP> integration fully provisioned — <N>/<N> resources created.`

**F. On error.** If a call returns 4xx/5xx (other than the conflict-on-POST case handled in A):
- Report the status code, the `error`/`error_code` field and a sanitized excerpt — not the raw body. An OPF error can echo the request it rejected, and the bodies this stage sends carry authentication secrets and sensitive variable values.
- If 401 with `error: "token_rejected"` or `error_id`: refresh the token (Stage 1 procedure) and retry the same call once. If the retry also returns 401, stop and ask the user to verify credentials.
- For other 4xx/5xx: stop the run — do not continue to the next resource.
- Report what was already created so the user can clean up or resume.
- Common gotchas to mention if relevant (see "OPF API Critical Rules" below).

The order of calls matters because later resources reference earlier resource IDs:

1. POST account group → captures `groupId`
2. POST account under that group → captures `accountId`
3. *(Usually unnecessary — see Rule 47.)* Both creates accept their settings inline: `capturePattern` / `enableOverCapture` / `enableCaptureReAuth` on the account POST, `authorizationTimeoutDays` on the group POST. Only PATCH here if you are **modifying an existing** group or account.
4. POST each variable (under groupId/accountId)
5. POST each authentication (note: authentications are tenant-level, not under the account)
6. POST each preprocessing method (also tenant-level)
7. PUT each mapping configuration (under groupId/accountId, keyed by requestType — `authorization`, `settlement`, `refund`, etc.)
8. **Allowlist the PSP's outbound host(s)** — see Critical Rule 26. Without this, every server-to-server call OPF makes (create-payment, verify, capture, refund, cancel, and any API-preprocessor fetch) is blocked at runtime even though the mappings are correct. Note in the plan that this step likely needs separate admin credentials.

After all calls succeed, print a final summary of every resource and its ID, plus the path to the OPF UI (if known) where the integration can be inspected.

