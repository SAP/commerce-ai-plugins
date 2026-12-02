# Progress Tracking for Implementation Requests

Use this numbered checklist (`N. [ ] step`) for every implementation request (new or enhanced CSF or side-by-side
service). Do not use it for discovery, contract questions, or documentation-handoff
topics; answer those directly.

## Rules

1. Post the full checklist for the selected path at the **start**, before the first
   action. If the path is undecided, post the shared steps and add the rest once it is chosen.
2. In between, do not repeat the full list. Announce only the active step when it starts
   (`▶ Step N/T: <title>`) and its outcome when it ends (`✔ Step N/T: <title> - <evidence>`,
   or `✖` with the cause). Do not batch several steps into one update.
3. Post the full checklist again at the **end**, in the handover, with the final marker
   and a one-line result on every step.
4. Mark `[x]` only with evidence: the command run and its outcome, the file/ZIP path, or
   the contract read. Never tick a step that was skipped, not executed, or failed.
5. If a step fails, set `[!]` or keep it in progress, state the cause, fix it, rerun, and
   report the outcome with the rerun result. Make at most **3** fix-and-rerun attempts
   per failing check. If it still fails, stop that loop, keep `[!]`, and report the
   cause, the attempts made and what the developer needs to decide.
6. Tenant steps (upload, configure, wire, activate, deploy) are handover items. Keep them
   `[ ]` pending in the final checklist; never mark them done from local work.
7. Add or remove steps to match the request (for example one test step per selected hook,
   or `[-]` for an enhancement that needs no scaffold). Do not invent unrelated steps.
8. For an existing project, the inspect step includes the
   [execution trust gate](core-implementation-patterns.md#existing-project-execution-trust):
   tick it only after the developer approved the summarized commands. Without approval,
   mark the dependent check/test/package steps `[!]` with the commands handed over.

## Stop, pause and resumption

The developer can stop, pause or cancel at any time, in a message or through the host's
cancel/interrupt control. When that happens:

1. Start no further step, command, file write, retry or packaging action.
2. Terminate commands that this workflow started and that are still running, or ask
   the host to cancel them; do not leave background processes. The bundled packager
   stops its child command, removes its temporary files and writes no ZIP when interrupted.
3. Post the full checklist with `[~]` on the interrupted step and `[ ]` on later ones,
   and list incomplete or partial effects (files written, outputs that may be stale,
   commands that did not finish).
4. Resume only on an explicit developer request. Before continuing, re-check the project
   state (files, scripts, previous outputs), restate the next step, and rerun any
   interrupted check rather than relying on its partial result. A changed command chain
   needs a new execution approval.

| Marker | Meaning |
|---|---|
| `[ ]` | Pending |
| `[~]` | In progress |
| `[x]` | Done, with evidence |
| `[-]` | Not applicable (state why) |
| `[!]` | Blocked (state what is needed) |

## CSF checklist

```markdown
**Progress: CSF for <rule>**
1. [ ] Understand the goal and project context
2. [ ] Select extension points and approach (CSF)
3. [ ] Read the contracts (<hook ids>)
4. [ ] Create the project (scaffold) / inspect the existing project and approve its commands
5. [ ] Implement the handler
6. [ ] Write business-logic tests (<hook ids>)
7. [ ] Syntax check (`node --check`)
8. [ ] Run the tests
9. [ ] Package the ZIP and verify its contents
10. [ ] Hand over results and tenant next steps
11. [ ] Tenant (pending, handover only): Upload the function and set its configuration
12. [ ] Tenant (pending, handover only): Create a Synchronous Extension per hook
13. [ ] Tenant (pending, handover only): Test and activate in the tenant
```

## Side-by-side checklist

```markdown
**Progress: side-by-side service for <rule>**
1. [ ] Understand the goal and project context
2. [ ] Select extension points and approach (side-by-side)
3. [ ] Confirm the stack (ask if not supplied or established)
4. [ ] Read the contracts (<hook ids>)
5. [ ] Create the project / inspect the existing project and approve its commands
6. [ ] Implement the route(s)
7. [ ] Write tests (route, status, body, mocked dependencies)
8. [ ] Build/check and run the tests
9. [ ] Hand over results and tenant next steps
10. [ ] Tenant (pending, handover only): Deploy the service over HTTPS
11. [ ] Tenant (pending, handover only): Configure the endpoint and authentication
12. [ ] Tenant (pending, handover only): Select the extension points and test
```

## Example updates

Middle of the run (active step only, no full list):

```markdown
▶ Step 6/13: Write business-logic tests (both hooks)
✔ Step 6/13: Write business-logic tests - test/index.test.mjs, 14 cases
```

End of the run (full checklist, final state):

```markdown
**Progress: CSF for cart quantity limits**
1. [x] Understand the goal and project context: new project, per-product limits
2. [x] Select extension points and approach: CSF, no external data needed
3. [x] Read the contracts: beforeCartCreation, beforePerformCartOperations
4. [x] Create the project: scaffolded at ./quantity-csf
5. [x] Implement the handler: src/index.mjs
6. [x] Write business-logic tests (both hooks): 14 cases
7. [x] Syntax check (`node --check`): passed
8. [x] Run the tests: 14 passed, 0 failed
9. [x] Package the ZIP and verify its contents: index.mjs at the ZIP root
10. [x] Hand over results and tenant next steps
11. [ ] Tenant (pending, handover only): Upload the function and set its configuration
12. [ ] Tenant (pending, handover only): Create a Synchronous Extension per hook
13. [ ] Tenant (pending, handover only): Test and activate in the tenant
```

Stopped by the developer during tests (full checklist, then wait for an explicit resume):

```markdown
**Progress: CSF for cart quantity limits (stopped)**
...
7. [x] Syntax check (`node --check`): passed
8. [~] Run the tests: interrupted on request; node --test terminated, no result
9. [ ] Package the ZIP and verify its contents: not started
...
Incomplete: test/index.test.mjs was updated; no ZIP was produced. Say "resume" to continue from step 8.
```
