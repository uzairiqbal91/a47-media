# A tool schema that passes ajv can still take chat down

**2026-08-19 · ENG-343 · ~10 minutes, every workspace · found by the operator, not by a test**

## What happened

`generate_avatar`'s input schema shipped with a top-level `allOf` of two `if`/`then` blocks, to say
"a preset avatar needs `preset_id`, a generated one needs `portrait_url`". Every agent turn after the
deploy died on its first step. `agent_tasks` rows read `status='failed'`, `steps=[]`, error `Agent
task failed` — no assistant message, no step events, nothing to go on.

The real error was only in the Vercel runtime log:

```
AI_APICallError: Provider returned error   ... at doStreamStep
[Workflow] Max retries reached, bubbling error to parent workflow   attempt: 4
```

and the provider's own sentence, one wrapper deeper:

```
tools.0.custom.input_schema: input_schema does not support oneOf, allOf, or anyOf at the top level
```

**The tool set is sent as one payload.** One malformed schema fails every call in the app, not just
calls to its own tool. That is what turns a one-tool mistake into a total outage.

## Why nothing caught it

The branch had a dedicated harness that validated every tool schema the way the SDK does —
`asSchema(inputSchema).jsonSchema` compiled with a bare `new Ajv()`, 23 tests, mutation-tested. It
passed. It was also, on this point, looking at the wrong validator.

**A tool schema has to satisfy two validators, and they disagree.** The model provider validates it
when the request is sent; ajv validates the model's *arguments* on the far side of the durable step.
ajv is permissive about composition keywords. Anthropic is not. A harness that reproduces the SDK's
validator byte-for-byte still cannot see a request the provider will refuse — and the harness being
so faithful in one direction is exactly what made it feel like enough.

The precedent read as safe, too. `generate_full_pipeline` had been a `z.discriminatedUnion` in
production for weeks, which serializes to a top-level `oneOf`. If top-level `oneOf` was fine, a
top-level `allOf` looked fine. It is not the same case — see the rule below.

## The rule, probed against the live provider

| Shape | Verdict |
|---|---|
| Top-level `if` / `then` | accepted |
| Top-level `if` / `then` / `else` | accepted |
| `oneOf` / `allOf` / `anyOf` **nested inside a property** | accepted |
| A **bare** `{oneOf: […]}` with no sibling `type` / `properties` | accepted |
| `oneOf` / `allOf` / `anyOf` **beside `type: 'object'` and `properties`** | **rejected** |

The last row is the only failing case, and the fourth is why the old discriminated union survived:
zod serialized it as a bare `oneOf` with nothing beside it.

## The fix

Express a two-branch requirement as `if`/`then` with a **nested** `if`/`then` inside `else`, never as
a top-level `allOf`:

```ts
.meta({
  if: { properties: { avatar_source: { const: 'preset' } }, required: ['avatar_source'] },
  then: { required: ['preset_id'] },
  else: {
    if: { properties: { avatar_source: { const: 'generated' } }, required: ['avatar_source'] },
    then: { required: ['portrait_url'] },
  },
})
```

The nesting inside `else` is not decoration. A flat `else: { required: ['portrait_url'] }` answers a
call that omitted `avatar_source` entirely with advice about `portrait_url` — a field for a source it
never chose. Nested, that call is told about `avatar_source`, which is the thing that is missing.

## What now prevents it

- **`scripts/check-tool-schemas-against-provider.ts`** sends every registered tool schema to the real
  provider, one at a time and then as one payload, and exits non-zero on a refusal. Run it whenever a
  tool schema is added or reshaped. One at a time matters: with the whole set attached the provider
  names only the first offender, so a second bad schema would hide behind the first and resurface on
  the next deploy.
- **`tool-schema-wire-contract.test.ts`** encodes the discovered rule offline — no tool's serialized
  schema may carry a top-level `oneOf`/`allOf`/`anyOf` beside `properties`. The guard is exactly as
  wide as the probed rule and no wider, so it does not forbid the three shapes that genuinely work.

## The transferable lesson

When a change reaches an external service, "my test reproduces our validator exactly" is a statement
about **our** half of the contract. Ask what the *other* side validates and whether anything checks
it. Here the answer was nothing, and the cost was every workspace's chat.

Diagnosing it also depended on one habit worth keeping: a task that fails with `steps=[]` and a
generic message has its real error only in the platform runtime log, never in the database. Go
straight there. Related: [`workflow-devkit-step-arg-serialization-rejects-function-options.md`](workflow-devkit-step-arg-serialization-rejects-function-options.md),
whose failure presents the same way for a completely different reason.
