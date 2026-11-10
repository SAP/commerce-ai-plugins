# Tenant connection: tokens, files and teardown

The mechanics of authenticating to OPF. The **rules** governing credentials are in `SKILL.md`
Stage 1 and are not relaxed by anything here: no credential value is ever entered into the
conversation, a missing variable is answered with export instructions rather than an offer to
accept a paste, and a pasted secret is refused and reported as needing rotation.

Which mode applies was agreed with the user in Stage 1. `OPF_TOKEN` set means Mode A.

## Variables and the token request

`OPF_TOKEN` takes precedence: if it is set, that is Mode A and the client-credential variables are
neither needed nor read. For Mode A the user mints a token with:

```bash
# Run by the USER, in their own shell — not by the skill.
# --config - reads the options from stdin, so the client secret never reaches
# curl's argv, where ps and /proc/<pid>/cmdline would expose it to any local
# user. Same reason as Mode B below; the rule does not relax because the
# command is the user's rather than the skill's.
umask 077
TOK=$(mktemp)
curl -sS --config - <<CFG
url = "$OPF_TOKEN_URL"
request = "POST"
header = "Content-Type: application/x-www-form-urlencoded"
data-urlencode = "grant_type=client_credentials"
data-urlencode = "client_id=$OPF_CLIENT_ID"
data-urlencode = "client_secret=$OPF_CLIENT_SECRET"
data-urlencode = "resource=urn:sap:identity:application:provider:name:opf-int-mgt"
output = "$TOK"
CFG
export OPF_TOKEN=$(jq -r .access_token "$TOK")
rm -f "$TOK"
unset OPF_CLIENT_ID OPF_CLIENT_SECRET
```

The skill also sets its own run-scoped working paths — the user does not supply these. Create one
private directory per run and derive every path from it. **This block is the first thing Stage 1
runs**, before the token request:

```bash
umask 077
# mktemp -d creates the directory 0700 already, so no chmod is needed here.
OPF_RUN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/opf-run.XXXXXX")"
OPF_SESSION_FILE="$OPF_RUN_DIR/session"
OPF_HEADER_FILE="$OPF_RUN_DIR/auth-header"
OPF_SESSION_RAW="$OPF_RUN_DIR/token-response.json"
OPF_SPEC_FILE="$OPF_RUN_DIR/opf-api-spec.yaml"
SAMPLES_DIR="$OPF_RUN_DIR/samples"
echo "run directory: $OPF_RUN_DIR"
```

| Variable | Purpose |
| --- | --- |
| `OPF_RUN_DIR` | The per-run private directory, mode 700, holding everything below. Created by `mktemp -d`, removed at teardown. |
| `OPF_SESSION_FILE` | Holds the current bearer token, mode 600. Read only inside `$(...)`; never printed. |
| `OPF_HEADER_FILE` | Holds the ready-made `Authorization` header, mode 600, passed as `-H @file` so the token never reaches argv. |
| `OPF_SESSION_RAW` | Scratch file for the raw token response. Deleted immediately after parsing. |
| `OPF_SPEC_FILE` | Where Stage 0 writes the freshly fetched OPF API spec. |
| `SAMPLES_DIR` | Where the pinned SAP-samples checkout lands (SKILL.md, "Authoritative external reference"). |

**Shell state does not survive between commands.** Each command runs in its own shell, so these
assignments are gone by the next one. Record the path `echo`ed above, and open every later block
that touches the session with this prelude, substituting the real directory:

```bash
umask 077
OPF_RUN_DIR=<the directory recorded in Stage 1>
OPF_SESSION_FILE="$OPF_RUN_DIR/session"
OPF_HEADER_FILE="$OPF_RUN_DIR/auth-header"
OPF_SESSION_RAW="$OPF_RUN_DIR/token-response.json"
OPF_SPEC_FILE="$OPF_RUN_DIR/opf-api-spec.yaml"
SAMPLES_DIR="$OPF_RUN_DIR/samples"
```

A block that relies on an unset `$OPF_RUN_DIR` does not fail loudly — it writes the session token
to a relative path in whatever the working directory happens to be, outside the 700 directory. If
a path is empty, stop and re-run the prelude rather than improvising a location.


## Securing the session

Both modes finish the same way, so it is written once here. A shell function does not survive
between commands any more than a variable does, so paste the definition into the **same** command
that calls it, after the prelude:

```bash
# Secures the run-scoped files and derives the Authorization header the rest of
# the run uses. umask 077 already creates them 0600; the explicit mode covers a
# file that existed beforehand.
opf_secure_session() {
  printf 'Authorization: Bearer %s\n' "$(cat "$OPF_SESSION_FILE")" > "$OPF_HEADER_FILE"
  for f in "$OPF_SESSION_FILE" "$OPF_HEADER_FILE"; do chmod 600 "$f"; done
}
```

**Mode A — `OPF_TOKEN` is set.** Use it and skip the token request entirely. The skill never sees
the client secret, so the worst case is a token that expires within the hour rather than a
long-lived credential being exposed:

```bash
# Prelude first — see "Variables and the token request".
printf '%s' "$OPF_TOKEN" > "$OPF_SESSION_FILE"
opf_secure_session
```

Say the trade-off out loud once, at the start: the skill cannot refresh this token, so if the run
outlasts it the next call fails and the user exports a fresh one. An OPF token is valid for
**60 minutes** (`expires_in: 3600`), which covers a typical single-PSP provisioning run — but not
always a long iterative session, so tell them what to expect rather than letting it surprise them.

**Handling expiry in Mode A.** On the first `401` from an OPF call, do not retry, do not ask for a
client secret, and above all do not ask the user to paste a token into the chat. Stop at that step
and say:

> Your `OPF_TOKEN` has expired, so that call was rejected. Nothing was left half-written — the last
> successful step was *&lt;name it&gt;*.
>
> Mint a fresh one in your own shell and export it, then tell me to continue and I'll resume from
> there:
>
> ```bash
> # The same commands you used at the start — see "Mode A" in the README.
> ```
>
> A new token only reaches me on a fresh session, so I'll need you to restart me. If the
> interruptions get tiresome, Mode B (client credentials) refreshes itself.

Because resuming needs a restart, **keep a running record of what has been created** — every
resource id, as Stage 6 requires — so the user can pick up exactly where they left off rather than
re-provisioning blind.

**Mode B — client credentials.** Request a bearer token. The shell expands each variable inside the curl process, so no secret
value is rendered into the transcript. The result is stored mode-600 and read back only inside a
command substitution — never printed:

```bash
# Prelude first — see "Variables and the token request".
# --config reads the options from stdin, so the secret never appears in this
# process's argv and cannot be read from ps or /proc/<pid>/cmdline.
curl -sS --config - <<CFG
url = "$OPF_TOKEN_URL"
request = "POST"
header = "Content-Type: application/x-www-form-urlencoded"
data-urlencode = "grant_type=client_credentials"
data-urlencode = "client_id=$OPF_CLIENT_ID"
data-urlencode = "client_secret=$OPF_CLIENT_SECRET"
data-urlencode = "resource=urn:sap:identity:application:provider:name:opf-int-mgt"
output = "$OPF_SESSION_RAW"
write-out = "http=%{http_code}\n"
CFG
```

Parse it as a separate step — the response is never piped into an interpreter, and the token value
is written straight to the session file rather than echoed:

```bash
python3 -c '
import json, os
d = json.load(open(os.environ["OPF_SESSION_RAW"]))
open(os.environ["OPF_SESSION_FILE"], "w").write(d["access_token"])
print("expires_in:", d["expires_in"])
'
opf_secure_session
rm -f "$OPF_SESSION_RAW"
```

The run directory is torn down as the last action of the run — a bearer token left on disk stays
valid for the rest of its hour. `rm -rf`, not `rmdir`: the directory also holds the ~70 MB samples
checkout, and `rmdir` cannot remove a non-empty directory, so the earlier `rmdir … || true` left
the token file behind whenever the samples had been fetched.

```bash
rm -rf "$OPF_RUN_DIR"
```

**Teardown is an obligation on every exit path, not just the happy one** — a run that stops on a
production tenant, a refused credential, a failed provisioning step or the user changing their
mind clears the directory before reporting. A shell trap cannot do this for you: each command runs
in its own shell, so a `trap` registered in one is gone by the next. Two things bound the damage
when a run is abandoned mid-way and no teardown happens: the directory is mode 700 under
`$TMPDIR`, and the token inside expires within the hour. Neither is a substitute for removing it.

Every later OPF call reads it the same way, so the value never reaches the transcript:

```bash
curl -sS "$OPF_BASE_URL/opf/merchant/accountgroups" \
  -H @"$OPF_HEADER_FILE"
```

> ⛔ **Anti-pattern — anything that puts a tenant secret on screen.** These are not stylistic
> preferences. Each one leaks a credential into the transcript, where it persists.
> - Running `echo`, `printenv`, `env`, or `cat` against any `OPF_*` variable or the session file.
> - Copying a secret value into a mapping, variable, README, commit message, or PR body.
> - Running a command that would print a secret. Rewrite the command instead.
> - Putting a secret in a command's arguments. The process table is a disclosure
>   surface as real as the transcript: argv is readable through `ps` and, on Linux,
>   `/proc/<pid>/cmdline`. Pass secrets through stdin (`curl --config -`), a mode-600
>   file (`-H @file`), or the environment (`jq 'env.X'`) — never as an argument.
> - Echoing a rendered request body from `/merchant/request-logs/details`, or a PSP response,
>   into the transcript. Those carry in-body auth material (`tranKey`, `signature`, `apiKey`,
>   `login`) and shopper PII. Summarise instead: status, error code, and which paths rendered
>   empty. Quote a redacted fragment only when the user asks for it.

## Token lifetime

**An OPF token is valid for 60 minutes (`expires_in: 3600`)** — measured, not assumed. A long iterative
session can outlast it. What to do depends on the mode the user chose:

- **Mode B (client credentials)** — refresh without involving the user.
  - **Proactive**: if more than ~50 minutes have passed since the last fetch, refresh first.
  - **Reactive on 401**: if any OPF call returns `401 token_rejected`, refresh once and retry that
    call. If the retry also returns 401, treat it as an auth failure (the client identifier or
    secret is wrong) and stop.
- **Mode A (`OPF_TOKEN`)** — there is nothing to refresh from. Follow "Handling expiry in Mode A"
  above: stop at the failed step, report the last thing that succeeded, and ask the user to export a
  fresh token and restart. Never fall back to asking for a client secret, and never accept a token
  pasted into the conversation.

If the token request fails:
- 400/401: tell the user the values or URL are likely wrong, and ask them to re-export and re-run.
- Network error: tell the user to verify the OPF host is reachable from their machine.
