---
title: "One payload fanned into two strict schemas fails twice — and because one schema spreads the other, declaring the key in the superset never reaches the subset"
date: "2026-08-17"
category: "conventions"
module: "src/workflows/agent-turn.ts, src/lib/agent/durable/task-event-store.ts, src/lib/agent/durable/message-store.ts"
problem_type: "convention"
component: "background_job"
symptoms:
  - "`ZodError: unrecognized_keys` from `upsertTaskMessage` at `attempt 4, retryCount 3`, AFTER the same error had already been fixed in the other schema"
  - "The failure looked intermittent — one article completed, the next hung — because the failing write is skipped for steps that produce no assistant text"
  - "A correct, shipped fix that did not restore service"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "high"
applies_when:
  - one object is written to two or more stores that validate it independently
  - two schemas are defined by spreading one's shape into the other, or by extending one from the other
  - a derived schema is used as a fallback parse target for its own base
  - a fix addresses the validator named in the error and the same error reappears elsewhere
  - a failure rate tracks a data property rather than timing and is called intermittent
tags: [chokepoint, strict-object, zod-strip, dual-contract, partial-fix, fail-loud, durable-agent-runtime, workflow-agent]
---

# One payload, two strict schemas — declaring in the superset misses the subset

## Context

`persistWorkflowStep` builds one metadata object and writes it to two stores, each guarded by its own `z.strictObject`: `agentTaskEventMetadataSchema` for telemetry rows and `agentMessageMetadataSchema` for chat rows. Three new keys were added to the object and declared in the first schema only.

The second store threw `ZodError: unrecognized_keys` on every step that produced assistant text. The throw escaped `persistAssistantText`, killed the step, and retried to exhaustion — after a correct fix for the *first* schema had already shipped.

The trap is not that there were two schemas. It is the shape of the link between them:

```ts
// src/lib/agent/durable/task-event-store.ts:21
export const agentTaskEventMetadataSchema = z.strictObject({
  ...agentMessageMetadataSchema.shape,   // ← imported from './message-store'
  stage: …, status: …, stepNumber: …,
})
```

The event schema **is** the message schema plus extras, by construction. The two files are visibly coupled — one imports the other — which makes it feel as though a key declared once is declared for both. It is not, and the direction is the opposite of the intuition: a key added to the **base** flows to both; a key added to the **derived** schema reaches only the derived one.

Every key added during this incident went into the derived schema. That is the single direction that cannot propagate.

The **mode** decides whether that miss is loud. Both schemas here are `z.strictObject`, so an undeclared key throws — which is why this cost an outage rather than a mystery. The same topology built with a default `z.object()` **strips** the undeclared key and returns a truncated object with no error at all, and that is the more common shape in this repo: every `.extend({` site in `src/` extends a plain `z.object()`. The two constructions are not interchangeable — `.extend()` inherits the base's unknown-key mode, while a spread into a fresh `z.strictObject` (what this incident used) lets you choose it. Nobody reads which one they got. See `../ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md` for the silent half; the two together are the whole hazard.

## Guidance

**Count the consumers before declaring the fix complete.** When an error names a validator, the question is not "what does this validator need" but "how many validators does this value reach". One producer with N consumers is N sites, and the one that happened to surface first has no special status.

**When two schemas share a definition site, work out which way the shape flows.** A visible import between two schema files is not evidence they are kept in step — here it guarantees the opposite for one of the two directions. Read the spread before assuming a declaration covers both.

**Prefer splitting the payload over widening every schema it meets.** The fix here was not to declare the keys in both:

```ts
// src/workflows/agent-turn.ts:1015 — TWO OBJECTS, TWO SCHEMAS, ON PURPOSE
const messageMetadata = { taskId, stepNumber, finishReason, modelProvider, modelId, ...usage }
const metadata = { ...messageMetadata, toolActivityCount, toolSourceCounts }
```

A chat message has no use for tool counts. Declaring them in the base would have worked and been wrong twice over: it widens a browser-readable schema for data the chat never reads, and it leaves the two bags coupled for the next person. Splitting dissolves the coupling instead of satisfying it, and the schemas stay strict — which is what keeps the next mistake loud.

**Keep the asymmetry between telemetry and the work, and write it down at the call site.** Step-event appends are best-effort (`src/workflows/agent-turn.ts:1050`) — logged, never rethrown. `persistAssistantText` is deliberately not wrapped: it is the operator's reply, not a metric, and it should fail loudly. That refusal to swallow is *how this leg was found*. A future maintainer tidying the loud one for consistency would remove the only signal that surfaced it.

**Test the contract, not the caller.** Six lines send the real object through both real schemas and assert the asymmetry in both directions (`src/lib/agent/durable/__tests__/step-metadata-contract.test.ts`) — the event schema accepts the telemetry keys, the message schema rejects them. Merging the two bags again turns it red at commit time instead of in production.

## Why This Matters

A `strictObject` is not only validation; it is a **coupling point**. Two of them consuming one object means that object has two owners and must satisfy the intersection of their contracts forever, with no type-level link that fails a build when one drifts.

The intermittency is worth its own note, because it is the part that misleads triage. `persistAssistantText` returns early when a step produced no text (`src/workflows/agent-turn.ts:1100`), so tool-only steps skipped the failing write entirely. The observed failure rate was the rate at which the model *said something* — a property of the data, not of timing. **Any "sometimes" that partitions cleanly on a data property is deterministic and findable**; reaching for a race is the wrong first move.

## When to Apply

- Before declaring a schema fix complete: grep for every validator the payload reaches.
- When two schemas are defined in terms of each other — check which is the base.
- When a shipped, correct fix does not restore service: assume N sites, not a wrong diagnosis.
- When a failure is called intermittent: look for a guard one function upstream that spares a subset of calls.

## Examples

**The partial fix, and why it looked complete**

```
error → upsertTaskMessage? no: appendTaskEvent      → widen agentTaskEventMetadataSchema  ✔ shipped
        …same object also → upsertTaskMessage       → agentMessageMetadataSchema          ✘ untouched
```

The derived schema was widened. The base was not. Because the derived one is written as `{ ...base.shape, … }`, the fix read as covering both.

**The test that makes it fail at commit time**

```ts
// event schema accepts the telemetry keys; message schema refuses them
expect(() => agentTaskEventMetadataSchema.parse(withTelemetry)).not.toThrow()
expect(() => agentMessageMetadataSchema.parse(withTelemetry)).toThrow()
```

## Related

- [`../ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md`](../ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md) — **the silent half.** Same superset/subset topology, opposite mode: a default `z.object()` strips instead of throwing, so a fallback parse into the base returned five fields and crashed the consumer that dereferenced the rest. This doc's remedy — keep them strict — is what keeps that failure loud.
- [`../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md`](../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md) — the incident record. This convention is its fourth leg, and the one whose mechanism that doc names in a single clause without describing.
- [`publish-surfaces-must-all-enforce-the-approval-gate.md`](publish-surfaces-must-all-enforce-the-approval-gate.md) and [`new-dashboard-section-must-touch-nav-and-gating-allowlist.md`](new-dashboard-section-must-touch-nav-and-gating-allowlist.md) — the same skeleton at N=6 and N=2. This is the N=2 case where the two sites *share a definition*, which is what makes the miss feel impossible.
- [`a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md`](a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md) — the converse. There a swallowing catch was the defect; here the *absence* of one is what exposed the failure. Read together before adding a catch-all to `persistAssistantText`.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — a suite that mocks *both* sinks never runs a real payload through a real validator, so a divergence between the two schemas is structurally untestable.
