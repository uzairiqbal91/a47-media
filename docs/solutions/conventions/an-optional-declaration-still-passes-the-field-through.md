---
title: "Removing a field from the two-layer tool-output contract — an optional declaration is still a declaration, and the two edits are not order-symmetric"
date: "2026-08-21"
category: "conventions"
module: "src/lib/agent/tool-output-contracts.ts, src/lib/agent/tool-registry.ts, src/lib/agent/effects/executor.ts"
problem_type: "convention"
component: "agent_tooling"
symptoms:
  - "A field stripped from a producer while either contract layer still declares it required: every call returns `INVALID_TOOL_RESULT` — no throw, no red test, no log line"
  - "A field left declared as `safeNullish(...)`: `renderSafeResult` keeps passing it to the model, so the removal is cosmetic"
  - "An absence assertion over a `z.looseObject` / optional pair that is green whether the producer edit, the contract edit, both, or neither landed"
  - "A narrowed `.strict()` safe-output schema makes a pre-deploy effect row unreplayable — the operator gets a 500 and an `indeterminate` ledger outcome that escalates and never refunds"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "high"
applies_when:
  - removing or renaming a field on any agent tool result
  - editing `TOOL_OUTPUT_SCHEMAS` or `TOOL_SAFE_OUTPUT_CONTRACTS`
  - narrowing any schema that an effect-ledger row is replayed back through
  - writing a test that asserts a key is absent from a projected tool result
tags: [agent-tooling, tool-output-contracts, two-layer-contract, fail-closed, effect-ledger, replay, vacuous-guard, eng-365]
---

# Removing a field from the two-layer tool-output contract

## Context

Every agent tool result crosses three validators before the model sees it, in `renderSafeResult`
(`src/lib/agent/tool-registry.ts:111-120`):

```ts
renderSafeResult: (output: unknown) => {
  const parsed = registeredOutputSchema.safeParse(output)                  // :112  layer 1
  if (!parsed.success) return INVALID_TOOL_RESULT
  const projected = safeContract.projectionSchema.safeParse(parsed.data)   // :114  layer 2a
  if (!projected.success) return INVALID_TOOL_RESULT
  const safe = safeContract.safeOutputSchema.safeParse(projected.data)     // :116  layer 2b
  if (!safe.success) return INVALID_TOOL_RESULT
  return Buffer.byteLength(JSON.stringify(safe.data), 'utf8') <= MAX_SAFE_RESULT_BYTES
    ? safe.data
    : INVALID_TOOL_RESULT
},
```

**It substitutes, it does not throw.** `INVALID_TOOL_RESULT` is a frozen
`{ success: false, error: 'Tool result did not match its registered output contract.' }`
(`tool-registry.ts:26-29`). A mismatch between what a producer emits and what a contract declares is
therefore a *silent* total failure of that tool — the model is handed a refusal string on every call.

`tool-output-contracts.ts` already documents the **adding** direction, repeatedly and by name: the
ENG-276 note at `:17-19`, the ENG-334 docblock at `:46-55`, the ENG-335 note at `:114-116`, the
ENG-298 note at `:145-147`, the ENG-179/ENG-217 note at `:161-166`. All of them say the same thing —
*a field declared in only one of the two layers is deleted before the model ever sees it, while the
prompt keeps pointing at it.*

Nothing said what happens on the way out. ENG-365 (**PR #622**, squash-merged to `main` as `a9ea79f2`
on 2026-08-20) removed `confidenceScore` from four tool-result producers and both contract layers, and
found that the removal direction has traps the addition direction does not.

## Guidance

### 1. Land the producer edit and the contract edit in one commit — the order is asymmetric

Layer 1 is a plain `z.object` (`tool-output-contracts.ts:155`), so it **silently drops** a key it was
not told about. That makes the two orderings behave completely differently:

| Order | What happens |
|---|---|
| Contract first, producer later | Safe. Layer 1 drops the now-undeclared producer key; the model just stops seeing it. |
| **Producer first, contract later** | **Fatal and silent.** While either layer still declares the field *required*, `safeParse` fails and every call returns `INVALID_TOOL_RESULT`. |

Do not read the safe direction as licence to split the work. `generate_full_pipeline` declared
`confidenceScore` **required** on both layers (at `:159` and `:609` before PR #622 deleted them), so the
producer-first order would have broken every generation in the product with nothing red anywhere.

### 2. An optional declaration is still a declaration — remove it too

`safeObject` builds both halves of layer 2 from one field map (`tool-output-contracts.ts:320-331`):

```ts
function safeObject(fields: Readonly<Record<string, SafeShape>>): SafeShape {
  const projection: Record<string, z.ZodTypeAny> = {}
  const strict: Record<string, z.ZodTypeAny> = {}
  for (const [key, field] of Object.entries(fields)) {
    projection[key] = field.projection
    strict[key] = field.strict
  }
  return {
    projection: z.object(projection),          // :328 — strips UNDECLARED keys
    strict: z.object(strict).strict(),         // :329 — REJECTS undeclared keys
  }
}
```

`z.object` strips what it was not told about. It does **not** strip what it *was* told about, and
`safeOptional(...)` / `safeNullish(...)` are told-about. They only relax the requirement.

ENG-365's implementation plan got this wrong in writing, twice — U1 step 3 said: *"Leave `safeFeedItem`
/ `safeRecentContent` untouched — they are already optional, so removing them buys nothing and only
widens the diff."* Both carried `confidenceScore: safeNullish(safeNumber)`. Had that instruction been
followed, `renderSafeResult` would have kept passing the field straight through to the model on
`get_workspace_status` and `list_content_feed` for as long as any producer still emitted one. The
removal would have been cosmetic on exactly the two surfaces the ticket was filed about.

PR #622 deleted both declarations. Current tree — `tool-output-contracts.ts:455-471`:

```ts
const safeFeedItem = safeObject({
  id: safeId, title: safeShortText, summary: safeOptional(safeShortText),
  format: safeStatus, status: safeStatus,
  createdAt: safeNullish(safeStatus), creator: safeNullable(safeCreator),   // no confidenceScore
})
const safeRecentContent = safeObject({
  id: safeId, title: safeShortText, format: safeStatus, status: safeStatus,
  createdAt: safeNullish(safeStatus), creator: safeNullable(safeCreator),   // no confidenceScore
})
```

**What caught it was the required test, not a review pass.** The plan's own U1 test scenario demanded a
strip assertion against an adversarial input — and that assertion cannot pass while the declaration
stands. The two instructions were in direct contradiction inside the same unit; writing the test made
the contradiction executable.

### 3. Guard the STRIP, not the absence

`get_workspace_status` and `list_content_feed` declare their items with `z.looseObject` on layer 1
(`:184`, `:198`) — passthrough, accepts anything. With layer 2 also optional, **neither a forgotten
producer edit nor a forgotten contract edit reds anything.** A test that feeds a fixture which never
carried the field and asserts it comes back absent proves nothing at all.

The non-vacuous form feeds `renderSafeResult` an item that *still carries the key* and asserts it comes
back clean. `src/lib/agent/__tests__/tool-registry.test.ts:695`:

```
it('strips confidenceScore off the feed and workspace-status items even when a producer still sends it')
```

It sends `confidenceScore: 45` on both `recentContent[0]` and `items[0]`, then asserts
`.not.toHaveProperty('confidenceScore')` on the rendered output plus a neighbouring key
(`status`, `summary`) to prove the item was projected rather than emptied. Its sibling at `:667`,
`'accepts a pipeline result with no confidenceScore, and never projects one'`, covers the loud tool —
`generate_full_pipeline`, whose required declarations make a fixture edit a real tripwire.

### 4. Check the effect ledger before narrowing any `.strict()` schema

`src/lib/agent/effects/executor.ts:444-448` replays a **persisted** result — a Postgres row in
`agent_runtime.effects`, possibly written by the *previous* deployment — back through the registered
strict schema:

```ts
return projectRegisteredValue(
  claim.effect.safeResult,      // :445 — a stored row, not a fresh handler return
  input.safeOutputSchema,       // :446 — registration.safeOutputSchema, i.e. safeObject(...).strict()
  (value) => value,
)
```

and `projectRegisteredValue` throws on a parse miss (`:338-341`):

```ts
const parsed = schema.safeParse(value)
if (!parsed.success) {
  throw new AgentEffectExecutorError('INVALID_HANDLER_RESULT', 500)
}
```

Removing a key from `safeObject` narrows the `.strict()` half at `:329`, so a row stored *with* the key
and re-commanded *after* the deploy no longer validates. The operator gets a 500 instead of their
article, and an `indeterminate` ledger outcome escalates for a human and never refunds — the credit
stays held.

**The input-side precedent does not transfer.** (session history — ENG-334, 2026-08-17) Widening a tool
*input* is replay-safe: old recorded calls still validate, and the registry versions input schemas
anyway (`replayInputSchemas`, `tool-registry.ts:74,124`). There is no output equivalent. Removing a
declared key from an output contract is a *narrowing*, and the rows it narrows against were written
before the deploy.

ENG-365 measured the exposure rather than guessing at it: all 181 stored `generate_full_pipeline`
results carried the field, all 181 belonged to already-`completed` tasks, and effect-success to
task-finish ran avg 26s / p95 35s / max 182s. That made the window ~3 minutes per deploy, which is
short enough to gate on a check instead of shipping a dead optional-for-compatibility field that a
follow-up ticket would never come back for. Run immediately before merging; **must return 0**:

```sql
select count(*) as blocking_effects
from agent_runtime.effects ef
join public.agent_tasks t on t.id = ef.task_id
where ef.tool_name = 'generate_full_pipeline'
  and ef.state = 'succeeded'
  and t.status not in ('completed', 'failed', 'cancelled');
```

Reading its result needs one caveat, and it is about the **task** side of the join, not the effect
side. The filter already pins `ef.state = 'succeeded'`, so a mid-flight effect can never appear in the
count; what can is a *stalled* non-terminal task still holding a finished effect. ENG-365's production
run found 78 `paused` tasks from late July, none holding an effect row at all — so they contributed
nothing — but a future stall need not be so tidy. When the count is non-zero, read the task's status
and `updated_at` before treating it as a live generation you must wait for.

Residual risk, accepted on PR #622: a generation that begins *during* the deploy can still straddle,
because old and new instances coexist briefly. It fails loudly — a 500 and an escalation — not silently.

### 5. There is a third strict layer, on a different path

`src/lib/agent/tool-operation-checkpoints.ts` holds the durable **checkpoint** schemas, also `.strict()`
(`:106`, `:113`, `:155`, `:162`), and its own docblock at `:24` names the same
`INVALID_HANDLER_RESULT`. A field that travels on a checkpoint rather than a result is governed there,
not by `tool-output-contracts.ts` — and a plan's file list that names only the two output layers will
miss it. (session history — ENG-276 planning corrected a wrong pointer for exactly this file.)

### 6. This is NOT the provider-outage class — say so out loud

The origin ticket asserted that editing `tool-output-contracts.ts` was the change class that took chat
down on 2026-08-19
([`../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md`](../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md)).
It is not, and correcting it cost a planning round.

`tool-output-contracts.ts` governs what tools **return**. Only tool **input** schemas cross the wire,
through the single non-test `z.toJSONSchema` call — `tool-registry.ts:148`, fed by
`registration.inputSchema` at `:159`:

```ts
function modelParameters(schema: z.ZodType<unknown>): Record<string, unknown> {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema, { target: 'draft-7' })
  return parameters
}
```

Run `npx tsx scripts/check-tool-schemas-against-provider.ts` anyway when the registry is being edited —
it is cheap — but treat it as belt-and-braces. The load-bearing gates for an output-contract change are
§3 and §4 above.

### 7. Prove each guard non-vacuous, in the direction it is supposed to fail

PR #622's mutations:

| Mutation | Expected |
|---|---|
| Drop the field from the `generate_full_pipeline` round-trip fixtures **before** the contract edit | red — the required declarations still stand |
| …then make the contract edit | green |
| Restore one optional declaration (`safeFeedItem` or `safeRecentContent`) | reds the strip test at `tool-registry.test.ts:695` |
| Recreate the deleted module with any export | reds the module-absence probe in `auto-approve-removed.test.ts` |
| Re-add any second column to the finalize `content_outputs` update payload | reds the new behavioural pin |

The absence probe also ships with a **control** — it resolves a module that does exist
(`auto-approve-removed.test.ts:75`) through the same dynamic `import()`, so a rejection is known to
mean "absent" rather than "this probe never resolves anything". A mistyped specifier rejects forever,
green forever.

## Why This Matters

`renderSafeResult` is fail-closed **by substitution**. That is the right design — a malformed result
must never reach the model — but a contract mistake then produces no exception, no stack, and no failing
test. The only evidence is a refusal sentence inside a tool result the agent has to narrate around.

The optional-key trap is worse than the required-key one precisely because it is quiet in *both*
directions. A required declaration left behind breaks loudly and immediately. An optional declaration
left behind keeps working — it just keeps leaking the field you were asked to remove, on the exact
surfaces (`list_content_feed`, `get_workspace_status`) where an operator hears the agent read it aloud.
For ENG-365 that would have meant the reported defect — *"why does every article show 45% confidence"* —
surviving its own fix, with a green suite and a closed ticket.

The ledger risk is the one that costs money rather than credibility. A narrowed `.strict()` schema does
not fail at deploy time; it fails the first time a pre-deploy row is replayed, as a 500 to a live
operator plus an `indeterminate` effect that escalates and never refunds.

It is worth recording how the decision moved, because the first two answers were both wrong.
(session history — ENG-365 planning, 2026-08-20) The plan opened with *delete outright*, a feasibility
reviewer forced *keep an optional declaration for one release*, and the production measurement flipped
it back to *delete outright behind a pre-deploy check*. The compatibility declaration lost on the
grounds that it is itself a dead field waiting on a follow-up ticket — which is the disease the change
was fixing.

## When to Apply

- Removing or renaming **any** field on an agent tool result — not only a required one.
- Any edit to `TOOL_OUTPUT_SCHEMAS` or `TOOL_SAFE_OUTPUT_CONTRACTS`, in either direction.
- Before writing an "asserts the key is gone" test: check whether layer 1 is `z.looseObject` and layer 2
  is optional. If both, absence is vacuous and only a strip assertion counts.
- Before narrowing any schema reachable from `registration.safeOutputSchema` — the ledger replays
  through it across deploy boundaries.
- When a ticket claims a change is an instance of a documented outage class: verify the mechanism before
  planning around it.

## Examples

**The trap, as written in the plan**

```ts
// PLAN (wrong): "leave :462 / :471 — those shapes are already optional and removing them changes nothing"
const safeFeedItem = safeObject({
  …,
  confidenceScore: safeNullish(safeNumber),   // ← DECLARED. z.object passes it through.
})
```

The shipped shape is §2's — the declaration deleted, so the projection strips the key.

**The guard that can tell the difference** (`tool-registry.test.ts:695`)

```ts
const feedResult = {
  success: true,
  data: { items: [{ id: 'c', title: 't', summary: 's', format: 'text', status: 'draft',
                    confidenceScore: 45,          // ← adversarial: the producer still sends it
                    createdAt: '2026-08-20T00:00:00.000Z',
                    creator: { id: 'publisher-1', name: 'Publisher' } }], count: 1 },
}
const renderedFeed = feed.renderSafeResult(feedResult) as { data: { items: Array<Record<string, unknown>> } }
expect(renderedFeed.data.items[0]).not.toHaveProperty('confidenceScore')
expect(renderedFeed.data.items[0].summary).toBe('s')   // projected, not emptied
```

Restore the declaration and this reds. Assert absence against a fixture that never carried the key and
it stays green under every combination of the two edits.

## The checklist

1. Grep every producer of the field. ENG-365 had **four**, not the one the ticket named —
   `src/lib/agent/agent-tools.ts` (`generate_full_pipeline`, `get_workspace_status`,
   `list_content_feed`) and `src/lib/agent/effects/handlers/content.ts` (durable finalize).
   Production chat runs the durable handler, not `agent-tools.ts`, so a change that touches only
   the request-bound copy passes its own tests and fixes nothing
   live. (session history — ENG-334 / ENG-335)
2. Grep both contract layers, **including optional and nullish declarations**. `safeNullish` counts.
   Check `tool-operation-checkpoints.ts` too if the field rides a checkpoint.
3. Also drop the now-dead `.select()` columns the producer was mapping from — otherwise you leave a read
   nothing consumes.
4. Land producers + contracts in **one commit**. Never producer-first.
5. Write the strip test before the contract edit; watch it red, then green.
6. If the tool's layer 1 is `z.looseObject`, absence assertions are vacuous — strip assertions only.
7. Run the ledger check against production immediately before merge; expect 0.
8. Run **both** test trees (`npm run test:run`). A scoped `vitest run src/...` skips the top-level
   `__tests__/` tree.
9. Build the residual-reference sweep from every *spelling*, not just the camelCase one. ENG-365's first
   sweep pattern could not match the hyphenated module name, so a dangling pointer would have passed it.
   And a sweep that flags a comment is not cleaned by deleting the comment — that is usually the record
   the change exists to protect.
10. Record the mutation that would kill each new guard, in a comment next to the guard.

## Related

- [`one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md`](one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md) — the same
  two-validator skeleton on the *write* path. There the trap was one schema spreading the other's shape;
  here the two layers are independent, and the asymmetry is between adding and removing rather than
  between base and derived. That one fails **loud** (a thrown `ZodError`); this one fails **closed**.
- [`../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md`](../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md) — the class this
  is explicitly **not**. Tool *input* schemas cross the wire; output contracts do not. Worth reading
  first only to rule it out.
- [`a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md`](a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md) —
  `renderSafeResult` substituting instead of throwing is the same shape one layer up.
- [`a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md) — why the absence
  probe needs an adversarial input plus a control.
- [`a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md`](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md) — why the STRIP
  is pinned behaviourally rather than by module absence alone.
- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the repo's
  census of vacuity mechanisms. `looseObject` + optional is a clean instance: green under all four
  combinations of two independent edits.
- [`verify-a-provider-fix-by-replaying-the-failed-payload-twice.md`](verify-a-provider-fix-by-replaying-the-failed-payload-twice.md) — the general form of
  §4: validate against the consumer that will actually reject you, using a payload it already stored.
- [`a-module-absence-probe-needs-a-runtime-specifier-and-a-control.md`](a-module-absence-probe-needs-a-runtime-specifier-and-a-control.md) — the
  mechanism behind §7's absence probe and its control. Same PR, same test file: a literal dynamic-import
  specifier fails at transform time and takes every sibling test in the file with it.
