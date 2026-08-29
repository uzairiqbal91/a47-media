---
title: "A tool schema that passes ajv can still take chat down — a tool schema faces two validators, and only one of them was ever tested"
date: "2026-08-19"
category: "integration-issues"
module: "src/lib/agent/tool-registrations.ts, src/lib/agent/durable/tool-input-rejections.ts, src/lib/agent/__tests__/tool-schema-wire-contract.test.ts, scripts/check-tool-schemas-against-provider.ts"
problem_type: "integration_issue"
component: "agent_tooling"
symptoms:
  - "Every agent turn in every workspace failed on its first step for ~10 minutes — `agent_tasks` rows read `status='failed'`, `steps=[]`, error `Agent task failed`, with no assistant message and no step events"
  - "The provider's real sentence lived ONLY in the Vercel runtime log: `AI_APICallError: Provider returned error` at `doStreamStep`, 4 retries — nothing in the database named a schema"
  - "The refusal was `tools.0.custom.input_schema: input_schema does not support oneOf, allOf, or anyOf at the top level`, from one tool's top-level `allOf` — but the whole tool set ships as ONE payload, so one bad schema failed every tool call in the app"
  - "A dedicated 23-test, mutation-tested harness compiling every tool's `asSchema(inputSchema).jsonSchema` with a bare `new Ajv()` passed clean — it validates the model's arguments on the far side of the durable step, never the request the provider refuses"
  - "The same two-validator shape recurred hours later: the rejection recorder matched `startsWith('Invalid input for tool ')` while the SDK writes `getErrorMessage(error)` (`AI_InvalidToolInputError: …`), so it matched nothing in production"
root_cause: "wrong_api"
resolution_type: "code_fix"
severity: "critical"
framework_version: "ai 7.0.44, @ai-sdk/workflow 1.0.44"
related_components:
  - "src/workflows/agent-turn.ts"
  - "src/workflows/__tests__/workflow-agent-rejection-seam.test.ts"
  - "docs/runbooks/agent-workflow-runtime.md"
  - "docs/AGENT-ARCHITECTURE.md"
tags: [agent-tooling, tool-schema, input-schema, anthropic-provider, json-schema, ajv, agent-chat-outage, eng-343]
---

# A tool schema that passes ajv can still take chat down

## Problem

`generate_avatar`'s input schema shipped with a top-level `allOf` of two `if`/`then` blocks, expressing "a preset avatar needs `preset_id`, a generated one needs `portrait_url`". Anthropic refuses top-level composition keywords, and because the agent's whole tool set is sent as **one payload**, that single malformed schema failed every agent turn in every workspace for ~10 minutes — not just calls to `generate_avatar`.

## Symptoms

Every `agent_tasks` row created after the deploy read `status='failed'`, `steps=[]`, error `Agent task failed`. No assistant message, no step events, nothing in the database to diagnose from.

The real error existed only in the Vercel runtime log:

```
AI_APICallError: Provider returned error   ... at doStreamStep
[Workflow] Max retries reached, bubbling error to parent workflow   attempt: 4
```

and the provider's own sentence, one wrapper deeper:

```
tools.0.custom.input_schema: input_schema does not support oneOf, allOf, or anyOf at the top level
```

The generic top-level message plus `steps=[]` is the diagnostic signature: a task that dies before its first step records nothing, so the database has no evidence at all and the platform runtime log is the only place the cause exists.

A second defect of the same shape produced a quieter symptom an hour later: the `tool_input_rejected` recorder wrote **`couldNotObserve`** rows in production instead of named ones. That row is emitted when step telemetry shows a rejection the scan cannot explain, and it was the only reason anyone found out.

## What Didn't Work

**A purpose-built ajv harness — 23 tests, mutation-tested.** The branch validated every tool schema exactly the way the SDK does: `asSchema(inputSchema).jsonSchema` compiled with a bare `new Ajv()`. It passed, and it was looking at the wrong validator. A tool schema faces **two**: the model provider validates the request when it is sent, and ajv validates the model's *arguments* on the far side of the durable step. ajv is permissive about composition keywords; Anthropic is not. Reproducing our validator byte-for-byte cannot see a request the provider will refuse.

**Nobody asked the question, including seven reviewers.** (session history) Across the ENG-343 investigation, its plan, and the plan's seven-reviewer review, every validation claim is scoped to *our installed libraries* — the research agent "proved the working alternative on the actual installed libraries", the buildability reviewer "independently re-verified the plan's core mechanism against the installed libraries". The possibility that a schema our own validator accepts could be **refused by the provider** appears nowhere. The nearest adjacent instinct was a devil's-advocate note that the recorder "could silently break after a library update and look like success" — the same worry, aimed at the other half.

**Reasoning from precedent.** `generate_full_pipeline` had been a `z.discriminatedUnion` in production for weeks, which serializes to a top-level `oneOf`. If top-level `oneOf` was fine, `allOf` looked fine. It is not the same case — zod emitted it as a *bare* `oneOf` with no sibling `type`/`properties`, which the provider accepts (see the rule below).

**Reading the SDK source, for defect 2.** The recorder matched the SDK's error text with `startsWith('Invalid input for tool ')` — the `InvalidToolInputError` message template, which is exactly what the SDK source shows. But `createInvalidToolResult` does not write `.message`; it writes `getErrorMessage(error)`, which **stringifies** the error and therefore prepends the class name:

```
.message                    "Invalid input for tool X: AI_TypeValidationError: …"
what reaches the messages   "AI_InvalidToolInputError: Invalid input for tool X: …"
```

`startsWith` matched nothing. Every rejection was skipped, silently, in production.

**Hand-written fixtures.** A unit test pinned `error.message.startsWith(…)` — true, irrelevant, and a source of false confidence. The fixtures came from the same source reading as the code, so both agreed with each other and both were wrong.

## Solution

### The rule, probed against the live provider (2026-08-19)

| Shape | Verdict |
|---|---|
| Top-level `if` / `then` | accepted |
| Top-level `if` / `then` / `else` | accepted |
| `oneOf` / `allOf` / `anyOf` **nested inside a property** | accepted |
| A **bare** `{oneOf: […]}` with no sibling `type` / `properties` | accepted |
| `oneOf` / `allOf` / `anyOf` **beside `type: 'object'` and `properties`** | **rejected** |

Only the last row fails. The fourth row is why the old discriminated union survived for weeks.

### The fix

Express a two-branch requirement as `if`/`then` with a **nested** `if`/`then` inside `else`, never as a top-level `allOf` — `src/lib/agent/tool-registrations.ts:514-519` (the reasoning sits in the comment directly above, at `:500-513`):

```ts
// before — took production chat down
.meta({
  allOf: [
    { if: { properties: { avatar_source: { const: 'preset' } }, required: ['avatar_source'] },
      then: { required: ['preset_id'] } },
    { if: { properties: { avatar_source: { const: 'generated' } }, required: ['avatar_source'] },
      then: { required: ['portrait_url'] } },
  ],
})

// after
.meta({
  if: { properties: { avatar_source: { const: 'preset' } }, required: ['avatar_source'] },
  then: { required: ['preset_id'] },
  else: {
    if: { properties: { avatar_source: { const: 'generated' } }, required: ['avatar_source'] },
    then: { required: ['portrait_url'] },
  },
})
```

The nesting inside `else` is not decoration. A flat `else: { required: ['portrait_url'] }` answers a call that omitted `avatar_source` entirely with advice about `portrait_url` — a field for a source it never chose. Nested, that call is told about `avatar_source`, which is the thing that is actually missing. `src/lib/agent/__tests__/tool-schema-wire-contract.test.ts:274` pins that behaviour.

Shipped in **PR #610** (`fix(eng-343): a tool schema must satisfy the PROVIDER too, not only ajv`), which re-landed the reverted work with the cause fixed. The bad schema had shipped in **PR #609** and was backed out by the revert commit `81a9f85a` on `main`.

### Defect 2 — match with `includes`, not `startsWith`

`src/lib/agent/durable/tool-input-rejections.ts:42` defines the marker and `:197` does the matching:

```ts
const REJECTION_MARKER = 'Invalid input for tool '   // :42
…
if (!text.includes(REJECTION_MARKER)) continue        // :197 — was startsWith
```

Shipped in **PR #612** (`fix(eng-343): the recorder matched a string the SDK never writes`).

## Why This Works

The root cause of both defects is the same: **a tool schema crosses a boundary the tests never modelled.**

For defect 1, the boundary is the provider. Our suite reproduced the SDK's validator faithfully and asked nothing about what the API accepts, so a schema could be simultaneously valid (ajv) and unsendable (Anthropic). The `if`/`then`/`else` form works because draft-07 conditional keywords are accepted at the top level — the provider's restriction is specifically on the *composition* keywords `oneOf`/`allOf`/`anyOf` sitting alongside `type: 'object'` and `properties`, not on conditionals and not on composition generally.

For defect 2, the boundary is the SDK's own output. The scan modelled the error class's *template* rather than the *value the SDK writes*, and `getErrorMessage()` prepends the class name to that template. `includes` works because the template is still a substring of the emitted value; `startsWith` fails because the value no longer begins with it.

The blast radius comes from a separate fact worth stating on its own: **the agent's tool set is transmitted as a single payload**, so schema validity is not a per-tool property. One bad schema is a total outage, which is what promotes a one-tool typo into a stop-the-line event.

## Prevention

**1. Probe the real provider whenever a tool schema is added or reshaped.**

```bash
npx tsx scripts/check-tool-schemas-against-provider.ts
```

`scripts/check-tool-schemas-against-provider.ts` posts every registered tool schema to the live API — **one at a time first**, then the full set as the app actually sends it — and exits non-zero on any refusal (`:106`).

> **Known gap: the probe has no control.** It sends only our *current* schemas and asks whether they are accepted. It never sends a known-bad one — a top-level `allOf` beside `type: 'object'` and `properties`, the exact shape from the outage above — to confirm the provider still refuses it. So a green run is also what you would see if Anthropic relaxed the rule, or if the probe's own refusal-detection stopped working. That is this document's own thesis pointed at its remedy: a check that can only report success is not yet known to be able to report failure. Adding one deliberately-rejected payload and failing when it is *accepted* closes it. See
> [`../conventions/verify-a-provider-fix-by-replaying-the-failed-payload-twice.md`](../conventions/verify-a-provider-fix-by-replaying-the-failed-payload-twice.md)
> for the general form (**Live control**, in `CONCEPTS.md`). One at a time is load-bearing: with the whole set attached the provider names only the first offender (`:81-82`), so a second bad schema would hide behind the first and resurface on the next deploy. The whole-set pass then catches failures no single schema shows, such as a total size limit or a duplicate name (`:93-94`). It makes real API calls and needs a live key, which is why it is not in CI. Costs a few cents per run.

**2. Keep the offline guard exactly as wide as the probed rule.** `src/lib/agent/__tests__/tool-schema-wire-contract.test.ts:89-115`:

```ts
for (const registration of AGENT_TOOL_REGISTRY) {
  const schema = asSchema(registration.inputSchema).jsonSchema as Record<string, unknown>
  if (!schema.properties) continue
  for (const keyword of ['oneOf', 'allOf', 'anyOf']) {
    expect(schema[keyword], `${registration.name} has a top-level ${keyword}`).toBeUndefined()
  }
}
```

The `if (!schema.properties) continue` and the top-level-only read are deliberate — they preserve the three shapes that genuinely work. This is not hypothetical: `edit_carousel_image` carries a legitimate `allOf` **nested inside its `selection` property** (`src/lib/agent/tool-registrations.ts:318`), which the provider accepts. A blanket "no `allOf` anywhere" ban would red a working schema forever and train people to disable the guard.

**3. Keep at least one test that executes the real thing and reads the real output.** `src/workflows/__tests__/workflow-agent-rejection-seam.test.ts` is the only test in this repo that constructs a real `WorkflowAgent` (`:82`) against a stub `MockLanguageModelV4` with a genuinely registered schema, and asserts on the string the SDK actually produces rather than a hand-written guess. It pins the class-name prefix directly (`:122`):

```ts
expect(value.startsWith('Invalid input for tool ')).toBe(false)
```

**4. Watch two stub-model traps that fail SILENTLY.** In `MockLanguageModelV4`, `finishReason` is an object, not a string, and usage is nested (`workflow-agent-rejection-seam.test.ts:28`, `:49`):

```ts
const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 4, text: 4, reasoning: 0 },
  totalTokens: 14,
}
{ type: 'finish', finishReason: { unified: 'tool-calls' }, usage: USAGE }
```

Get either wrong and `finishReason` becomes `'other'`, the generator skips the tool-calls branch, no messages are pushed — and you get a green test that exercises nothing.

**5. Verify the guards are non-vacuous, not merely green.** Both were mutation-tested on 2026-08-19 against the current tree:

```bash
# restore the outage-shape allOf on generate_avatar → 1 failed | 22 passed (23)
npx vitest run src/lib/agent/__tests__/tool-schema-wire-contract.test.ts

# revert includes → startsWith in tool-input-rejections.ts:197 → 4 failed | 5 passed (9)
npx vitest run src/workflows/__tests__/workflow-agent-rejection-seam.test.ts
```

Note what the first result means: restoring the outage shape reds **only** the wire-contract guard. The `generate_avatar` legibility tests keep passing under both shapes, because ajv names `avatar_source` either way. The offline guard is the single thing standing between that schema and another outage — do not weaken it on the grounds that "the other tests still cover it".

**6. When a task fails with `steps=[]` and a generic message, go straight to the platform runtime log.** The database holds no evidence for a failure that occurs before the first step is recorded. The runbook procedure for the sibling case is [`docs/runbooks/agent-workflow-runtime.md`](../../runbooks/agent-workflow-runtime.md) → "Task at `running` With Zero Completed Steps".

**7. The transferable pattern.** Both defects share one shape: **a faithful reproduction of the half you can see, and nothing at all for the half you cannot.** The ajv harness reproduced our validator byte-for-byte and never asked what the provider accepts. The rejection scan reproduced the SDK's source and never asked what the SDK emits. In both cases the test's *fidelity* is what made it feel sufficient. When a change crosses into an external service, "my test reproduces our validator exactly" is a statement about **our** half of the contract; ask what the other side validates, and whether anything checks it.

This shape has a documented precedent in this repo, recorded as *done* a month before the outage. (session history) A July spike plan carried the constraint "ensure step inputs contain IDs/plain data only" — scoped to step **inputs**, while the constructor **options** ride the same serialized payload and were never named. The item was ticked complete and never graduated into a runbook or a learning; the un-named half is what took chat down in ENG-312.

## Related

- [`workflow-devkit-step-arg-serialization-rejects-function-options.md`](workflow-devkit-step-arg-serialization-rejects-function-options.md) — **the same symptom signature, a different cause.** Every turn dies before its first step, `agent_tasks` shows nothing useful, the real error is only in the Vercel runtime log. Match on the signature and you need both docs.
- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the repo's census of test-vacuity mechanisms. This incident is a mechanism the census does not yet describe: a guard that is fully non-vacuous *about the validator it names*, and names the wrong validator. It survives every check the census lists, mutation testing included.
- [`../conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`](../conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md) — the nearest existing statement of the faithful-harness trap. Its question ("does the instrument contain an instance of the bug class it detects?") returns *no* here and still misses the case.
- [`../conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md`](../conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md) — the intra-repo form of two validators where only one was asked. This is the cross-process form, where the second validator is not ours and cannot be read at all.
- [`../conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md`](../conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md) — defect 2 is a purer case: the needle was hand-spelled from the SDK's *source* and was never correct. Its cure (import the needle) is unavailable across a package boundary, which is why the fix had to be a real `WorkflowAgent` execution.
- [`../conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](../conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md) — the other half of ENG-343: the rejection event this recorder was built to log, and then failed to log.
- [`../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md`](../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md) — the database-layer statement of the same principle: query the consumer that will actually reject you, not a proxy for it.
- [`../conventions/a-read-site-is-not-a-live-caller.md`](../conventions/a-read-site-is-not-a-live-caller.md) — why the real-`WorkflowAgent` test is the load-bearing artifact of the fix.
