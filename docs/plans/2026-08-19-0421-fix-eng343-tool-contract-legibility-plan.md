---
title: Tool Contract Legibility and Rejection Records - Plan
type: fix
date: 2026-08-19
ticket: ENG-343
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Tool Contract Legibility and Rejection Records - Plan

## Goal Capsule

- **Objective:** An operator's craft direction survives from chat to the article writer; the agent's tool calls validate on the first attempt; a call that still fails on a missing or invalid declared field gets an error naming that field (an invented, undeclared key cannot be named at the SDK boundary — the rejection record carries its name instead); and schema-rejected calls leave a durable, queryable record (best-effort: a store failure is logged, never turn-fatal).
- **Means:** Enforce conditional requirements inside the *serialized* JSON Schema via zod `.meta()` if/then passthrough, state each tool's contract in its description, and emit `tool_input_rejected` events from orchestrator scope (KTD1, KTD2, KTD4).
- **Authority:** This plan supersedes the ENG-343 ticket's mechanism sketch where research contradicted it (see KTD1); repo conventions and `docs/solutions/` learnings override this plan where they conflict.
- **Stop conditions:**
  - Any design that requires passing a function into `WorkflowAgent` options that the SDK forwards into the `'use step'` call — stop; that took production down (ENG-312). `src/lib/agent/repair-tool-input.ts` stays unwired.
  - Any schema change that rejects a previously valid recorded v2 call — stop and either restore pure widening or bump the tool version with a replay schema (KTD3).
  - If the U5 wire-contract test shows zod `.meta()` content does NOT land in the serialized schema under the installed versions — stop; re-decide between raw `jsonSchema()` (requires widening `src/lib/agent/tool-registry-types.ts` and fixing the module-load serialization in `src/lib/agent/tool-registry.ts`) and executor-only enforcement.
- **Execution profile:** contract-test-first (U5's replay harness is the proof); single PR; local test runs are the merge gate while GitHub Actions is billing-blocked.

---

## Product Contract

### Summary

Rewrite `generate_full_pipeline`'s input schema and description so the agent can read the contract, add an optional `instructions` field threaded through to the writer, apply the same legibility pass to the rest of the tool registry, and record every schema-rejected tool call as a `tool_input_rejected` task event.

### Problem Frame

~23% of the agent's tool-call steps since 2026-08-16 were rejected at schema validation (27 of 119, three workspaces, worst case 11 rejections in one run). The model keeps inventing a field for craft direction (`instructions`, `angle_instructions`, `angle`) because no such field exists and the tool description says "select angle"; it omits `text_kind` because the serialized `oneOf` hides the requirement; and the ajv error it gets back never names the offending key, so retries are blind. When the call finally validates, the craft direction is destroyed — run metadata proves the writer received a one-line description while tone, length, and angle were discarded. None of this is recorded anywhere: invalid calls are filtered out of step telemetry before `onStepEnd` fires. Full evidence: the ENG-343 ticket and `docs/solutions/conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`.

### Requirements

**Schema legibility**

- R1. The recorded failing production calls (five from task `f2f036b4` on 2026-08-19, two from ENG-343's original run) validate first time once their invented craft-direction field is `instructions`; any that still fail on a missing or invalid declared field produce an error naming that field. An invented, undeclared key still rejects namelessly at the SDK boundary — R5's record carries its name; the model-facing message cannot.
- R2. A text call missing `text_kind` fails with an error naming `text_kind`, without misleading branch noise from other modality arms.
- R3. The tool description, the serialized schema, and the system prompt (`src/lib/agent/workspace-context.ts`) state the same contract: modality's four values, the text→`text_kind` requirement, and where craft direction goes.

**Craft direction**

- R4. An `instructions` value supplied on `generate_full_pipeline` reaches the writer via `runs.metadata.format_intent`, clamped at both the write seam and the read seam.

**Observability**

- R5. A schema-rejected tool call — any tool — writes one `tool_input_rejected` event carrying the tool name, offending/missing key names, and attempt ordinal. Key names only; never input values. The guarantee is best-effort by design (the ENG-312 telemetry rule): a persistence failure is logged and never ends the turn, so a sustained event-store outage loses records, not turns. Idempotent via event key; the deliberate rejection probe proves the path live.

**Registry-wide legibility**

- R6. Conditional requirements that today live only in description prose become schema-enforced with field-naming errors: `review_content` (reason required when rejecting), `generate_avatar` (source-dependent required fields), `edit_carousel_image` (selection shape).
- R7. Every previously valid recorded call for every touched tool still validates (replay safety); no tool version bumps unless a change narrows acceptance.

**Safety**

- R8. No function crosses the durable step boundary; `repair-tool-input.ts` stays unwired; telemetry emission can never end a turn.

### Key Decisions

- **Widen the whole registry now, not data-first.** (session-settled: user-directed — chosen over fixing only `generate_full_pipeline` and waiting for rejection data: the audit already identified the defective tools.) Governs R6, R7.
- **The craft-direction field is named `instructions`.** (session-settled: user-approved — chosen over `style_notes`: it matches what the model naturally reaches for.) Governs R4.
- **Reject loudly with named keys; never silently drop.** `additionalProperties: false` stays on every tool (the SDK forces it regardless). Carried from the ENG-343 ticket's rejected-alternatives analysis. Governs R5.

### Success Criteria

- Deterministic failure classes — missing `text_kind`, wrong enum values, the schema-enforced conditionals — reach zero rejected steps.
- The overall rejected-step rate (fingerprint: `agent_step_completed` events with `finishReason='tool-calls'` and `toolActivityCount=0`) is measured as rejections per 100 tool-call steps over a 7-day window, per-run maximum reported separately, against the ~23-per-100 baseline of 2026-08-16→18 (a skewed window: one run contributed 11 of 27).
- Invented-key rejections — the class the SDK boundary cannot name in the model-facing error — are a tracked trend via `tool_input_rejected` rows: persisting above 3 per week after the first 7 days opens the deferred follow-up named in Scope Boundaries.
- A live re-run of the reproducing prompt ("fact-check this X link, then write a short article, the angle is …") produces zero rejected steps and a `format_intent` carrying the instructions.

### Scope Boundaries

- **In scope:** `generate_full_pipeline` schema + description + `instructions` threading; conditional-requirement enforcement and description fixes for the defective tools in the audit (`edit_carousel_image`, `review_content`, `generate_avatar`, `publish_content` description); `tool_input_rejected` emission for all tools; the wire-contract replay test harness.
- **Deferred to Follow-Up Work:**
  - Making ajv's extra-key errors name the invented key at the SDK boundary — impossible without owning `@ai-sdk/workflow`'s validator; the rejection event closes the observability half, and an SDK upstream issue can carry the rest.
  - Adding the serialization constraint to `docs/runbooks/agent-workflow-runtime.md` and `docs/AGENT-ARCHITECTURE.md` (ENG-312 doc debt, flagged by the learnings sweep).
  - Persisting the full validation error text anywhere (browser-readable RLS forbids values; names-only is deliberate).
- **Outside this product's identity:** wiring `repairToolCall` or any repair tier; loosening `additionalProperties` to allow-and-drop unknown keys.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Conditional enforcement lives in the serialized JSON Schema via zod `.meta()` passthrough, not `superRefine`.** Research proved the zod schema is never executed at the SDK boundary: it is serialized once (`asSchema(t.inputSchema).jsonSchema`) and validated only by a bare `new Ajv()` (8.20.0, draft-07, strict mode) on the far side of the durable step; refinements are silently dropped from the serialized output. The ticket's "flat object + superRefine" sketch would enforce nothing where the model sees errors. zod 4.3.6 spreads `.meta()` keys verbatim into the serialized schema, and a draft-07 `if {modality: 'text'} / then {required: ['text_kind']}` compiles under the exact ajv instance and yields `"data must have required property 'text_kind'"` — the field named, no oneOf noise. The same zod schema keeps a `superRefine` for defense-in-depth at the executor (`src/lib/agent/effects/executor.ts` `safeParse`), which does run zod. Rejected: raw `jsonSchema()` registration (breaks three zod-typed consumers: `tool-registry-types.ts`, module-load serialization in `tool-registry.ts`, and the registry test's `instanceof z.ZodType` pin); `errorMessage`/`discriminator` keywords (ajv strict mode throws at compile); `repairToolCall` (forbidden, ENG-312).
- KTD2. **`tool_input_rejected` is emitted from orchestrator scope by scanning the returned conversation messages, not from `onStepEnd`.** `buildStepResult` filters invalid tool calls out of the step, so step callbacks can never see a rejection — which is exactly why nothing was ever recorded. The assistant message carries every tool call (invalid included, with `toolCallId`, `toolName`, and the parsed input object) and the paired tool message carries the deterministic `Invalid input for tool <name>:` error-text prefix. A post-stream scan in the orchestrator (mirroring the existing post-scan of `result.messages` in `src/workflows/agent-turn.ts`) is a plain function in generator scope — the same safe class as the existing `onStepEnd` — never forwarded into the `'use step'` call. Idempotency via `eventKey` = `<taskId>:tool_input_rejected:<toolCallId>` (unique on `(task_id, event_key)`).
- KTD3. **Every schema change is a pure widening of v2 acceptance.** `instructions` is optional with no default (recorded-call replay stays green — the `widen_search`/`numericCount` precedent); flattening the union accepts every input the union accepted; the if/then adds no new rejection beyond what the union already required. No tool version bump. The legacy v1 replay schema is untouched.
- KTD4. **Rejection metadata keys are declared on the derived event schema only.** `agentTaskEventMetadataSchema` (strict) gets the new keys; `agentMessageMetadataSchema` is not touched — telemetry-only keys must not widen a browser-readable chat schema (the ENG-312 two-strict-schemas lesson, `docs/solutions/conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md`). Emission copies the existing `appendTelemetry` swallow pattern: log and continue, never rethrow.
- KTD5. **The test harness reproduces production validation exactly.** `asSchema(registration.inputSchema).jsonSchema` is literally the SDK's serialization line, and `new Ajv().compile(...)` + `errorsText` mirrors its validator. ajv 8.20.0 is currently a phantom transitive dependency — declare it as a devDependency before importing it in tests.

### High-Level Technical Design

Where validation actually runs, and where a rejection is visible (directional, not prescriptive):

```mermaid
flowchart TB
  M[Model emits tool call] --> V{ajv validates serialized JSON Schema\nfar side of the durable step boundary\nzod never runs here}
  V -->|valid| X[Effect executor\nzod safeParse + superRefine\ndefense-in-depth]
  V -->|invalid| E[error-text tool result\n'Invalid input for tool ...']
  E --> C[Conversation messages\ncarry the invalid call + parsed input]
  C --> M
  C --> O[Orchestrator post-stream scan\nemit tool_input_rejected]
  V -.->|invalid calls filtered OUT| S[step telemetry / onStepEnd\nnever sees rejections]
  X -->|valid| H[Handler builds formatIntent]
```

The `instructions` threading path — two seams silently strip undeclared keys, so the field must be declared at both:

```mermaid
flowchart LR
  A[tool schema\ndeclare or ajv rejects] --> B[effect args\npasses any keys]
  B --> C[executor safeParse\ndeclare or silently stripped]
  C --> D[prepareInputFromArgs\nclamp + formatIntent]
  D --> E[runs.metadata.format_intent]
  E --> F[readFormatIntent\nrebuilds - declare + clamp again]
  F --> G[pipeline arms\nwriter prompt]
```

### Implementation Constraints

- No `format:` keywords in any schema — the bundled ajv rejects unregistered formats; use portable `pattern` (already recorded at the point of use in `src/lib/agent/tool-registrations.ts`).
- `runs.metadata` is client-writable under RLS — `readFormatIntent` must clamp `instructions` on read, not trust the stored value.
- `agent_task_events` metadata is browser-readable under RLS — key names and counts only, never input values or error text.
- `event_type` is unconstrained in the DB (no CHECK) — a new event type needs no DDL.
- The step-callback type (`WorkflowAgentStep`) asserts the inverse of production reality (ENG-314) — emission code must not trust it; parse the message shapes the research verified.
- Keep the falsified comment fix in scope: `repair-tool-input.ts` lines ~47-49 overstate the serialization rule (it would forbid `stopWhen`, which works); correct it to "no function the SDK forwards into the `'use step'` args".

### Sequencing

U1 → U2 and U4 (pattern established); U3 independent; U5 after U1 + U4 (replays the whole registry); U6 anytime. One PR.

---

## Implementation Units

### U1. Rewrite `generate_full_pipeline`'s schema and description

- **Goal:** The generate form validates readable-first: flat object, serialized if/then for text→`text_kind`, an `instructions` field, and a description that states the contract.
- **Requirements:** R1, R2, R3, R7; Key Decision "instructions".
- **Dependencies:** none.
- **Files:** `src/lib/agent/tool-registrations.ts`, `src/lib/agent/workspace-context.ts`, `src/lib/agent/__tests__/tool-registry.test.ts`.
- **Approach:**
  1. Replace `currentPipelineInputSchema`'s discriminated union with one flat `z.object` built from `currentPipelineInputShape`: `modality: z.enum(['text','carousel','audio','image'])`, `text_kind: pipelineTextKind.optional()`, new `instructions: z.string().max(2000).optional()` (optional, no default — KTD3).
  2. Attach `.meta({ if: { properties: { modality: { const: 'text' } } }, then: { required: ['text_kind'] } })` so the serialized schema enforces the conditional with a field-naming error (KTD1).
  3. Add a `superRefine` enforcing the same conditional for the executor path, with an authored message naming `text_kind` and its two allowed values.
  4. Rewrite the description: modality's four values as a closed list; "when modality is 'text' you MUST also pass text_kind: 'article' | 'non_article'"; `instructions` named as the home for angle, tone, structure, and length guidance; remove the "(select angle, …)" phrasing. Put allowed enum values in each property's `description` (ajv never surfaces them in errors).
  5. Sync the system prompt's `text_kind` sentence in `workspace-context.ts` so prompt, description, and schema tell one story (R3).
- **Execution note:** Write U5's replay test for this tool first (red on the current union), then restructure (green).
- **Patterns to follow:** `numericCount` and `widen_search` widenings in `tool-registrations.ts`; the AJV pattern-not-format comment at the top of the same file.
- **Test scenarios:**
  - Covers R1: each of the five recorded failing inputs from task `f2f036b4` (with `angle_instructions`→`instructions`, `angle`→`instructions`) validates against the compiled serialized schema.
  - Covers R2: `{modality:'text', format_description:'x'}` fails with error text containing `text_kind` and NOT containing "oneOf".
  - `{modality:'article', ...}` fails with an error naming the `modality` path.
  - `target_words:"800"` (string) still validates; `target_words:800` (number) still validates.
  - Every input the old union accepted, the flat schema accepts (property-style sweep over the recorded valid calls the registry test already replays).
  - Executor path: `superRefine` rejects text-without-`text_kind` with the authored message.
  - Description pins in `tool-registry.test.ts`: description mentions `text_kind`, `instructions`, and all four modality values; no longer contains "select angle".
- **Verification:** `npx vitest run src/lib/agent/__tests__/tool-registry.test.ts` and the U5 harness pass.

### U2. Thread `instructions` to the writer

- **Goal:** A supplied `instructions` value survives every seam and reaches the generation prompts.
- **Requirements:** R4, R7.
- **Dependencies:** U1.
- **Files:** `src/lib/agent/effects/handlers/content.ts`, `src/lib/content/format-intent.ts`, `src/lib/automation/pipeline.ts`, plus the existing `generate-pipeline-*.test.ts` suites and the format-intent tests beside `format-intent.ts`.
- **Approach:**
  1. `prepareInputFromArgs` in `content.ts`: read `instructions` via the existing `stringArg` helper, clamp to 2,000 chars, add to the `formatIntent` object it builds.
  2. `format-intent.ts`: add `instructions` to the `FormatIntent` interface, to `readFormatIntent`'s rebuild (it drops unknown keys today), and a bound to `INTENT_BOUNDS` — read-side clamping is mandatory because `runs.metadata` is client-writable.
  3. `pipeline.ts`: append the instructions wherever `intent.description` is already consumed — the text arm's prompt, the storyboard seam, and the carousel/audio intent-style blocks — labeled as operator craft direction. All arms receive `FormatIntent`, so this is additive per arm, not new plumbing.
- **Patterns to follow:** how `intent.description` currently flows at each of those three seams; `INTENT_BOUNDS` clamping style.
- **Test scenarios:**
  - Covers R4: a prepare-run call with `instructions` produces `runs.metadata.format_intent.instructions` (clamped).
  - `readFormatIntent` on stored metadata with an oversized or non-string `instructions` returns a clamped/absent value, never the raw stored value.
  - `readFormatIntent` on legacy metadata without the key returns an intent with no `instructions` (backward compatibility).
  - Text-arm prompt assembly includes the instructions text when present and omits the section when absent.
- **Verification:** targeted vitest runs of the touched suites; a staged run's `format_intent` shows the field.

### U3. Emit `tool_input_rejected` from orchestrator scope

- **Goal:** Every schema-rejected call, on any tool, leaves one durable names-only event row.
- **Requirements:** R5, R8.
- **Dependencies:** none (parallel with U1).
- **Files:** `src/workflows/agent-turn.ts`, `src/lib/agent/durable/task-event-store.ts`, `src/lib/agent/durable/__tests__/step-metadata-contract.test.ts`, `src/workflows/__tests__/agent-turn.test.ts`.
- **Approach:**
  1. After the stream completes, scan `result.messages` in the orchestrator (mirroring the existing post-stream scan): an assistant tool call paired with an error-text tool result prefixed `Invalid input for tool ` is a rejection (KTD2).
  2. For each: metadata = `toolName`, `offendingKeys` (field names extracted from every validator error class — additional-property, missing-required, enum, type, pattern, and conditional failures — from the error text plus any parsed-input keys the tool's schema does not declare), `attempt` (ordinal per tool within the turn), and `inputUnparsed: true` when the paired error text shows a JSON-parse failure. Detection of the unparsed case keys on the error text, never the input shape — the SDK coerces unparseable input to `{}` in the messages, so shape cannot signal it. Never values, never free text.
  3. Bound everything model-controlled: truncate each recorded key name to 64 chars, cap the array at 20 entries, and set `keysTruncated: true` when either bound trips — a model-invented key NAME can itself carry operator text, and these rows are browser-readable.
  4. Declare the new keys, with those bounds encoded (`z.array(z.string().max(64)).max(20)`), in `agentTaskEventMetadataSchema` only (KTD4); do not touch the message schema.
  5. Append via the runtime's event append with `eventKey` = `<taskId>:tool_input_rejected:<toolCallId>`, wrapped in the `appendTelemetry` swallow pattern — a telemetry failure logs and continues (R8).
  6. Permanent drift cross-check: when a turn's steps carry the rejection fingerprint (`finishReason='tool-calls'`, `toolActivityCount=0`) but the message scan found zero rejections, emit the event with `couldNotObserve: true` — a reworded SDK error message then surfaces as a loud discrepancy instead of silent zeros that read as success.
- **Execution note:** The step-callback seam is proven blind to rejections — do not hook `onStepEnd`; if implementation finds `result.messages` also lacks them in production, emit a could-not-observe counter rather than silently skipping, and stop to re-plan the seam.
- **Patterns to follow:** the existing post-stream `result.messages` scan in `agent-turn.ts`; `appendTelemetry`'s swallow; `createGenerationActivityAccumulator` for per-turn ordinal state.
- **Test scenarios:**
  - Covers R5: a synthetic message list with one invalid `generate_full_pipeline` call (the real recorded shape) yields exactly one event with the expected key names and attempt number.
  - A wrong-value rejection on a declared field (`modality:'article'`) yields an event whose `offendingKeys` contains `modality` — not empty arrays.
  - Two rejections of the same tool yield attempts 1 and 2; re-running the scan does not duplicate rows (eventKey idempotency).
  - A parse-failure rejection yields `inputUnparsed: true` and no key names; the fixture is an assistant tool call with input `{}` plus a parse-failure error text — the shape the SDK actually emits (a raw-string input never survives into the messages).
  - An invented key of 300 characters records truncated to 64 with `keysTruncated: true`; 25 invented keys record 20 with the flag set.
  - A turn whose steps show the rejection fingerprint while the scan finds no rejection emits a `couldNotObserve` event.
  - A turn with no rejections appends nothing.
  - A throwing event store does not fail the turn (swallow pattern).
  - Contract test: the real event payload passes `agentTaskEventMetadataSchema` and is rejected by `agentMessageMetadataSchema` (both directions, in `step-metadata-contract.test.ts`).
- **Verification:** `npx vitest run src/workflows/__tests__/agent-turn.test.ts` and the contract suite; post-deploy, the live reproduction writes a row (the serialization seam itself has no unit coverage — this unit's deploy is watched, per the ENG-312 lesson).

### U4. Legibility pass over the rest of the registry

- **Goal:** The other defective tool forms state and enforce their contracts.
- **Requirements:** R6, R7.
- **Dependencies:** U1 (reuses its if/then + description pattern).
- **Files:** `src/lib/agent/tool-registrations.ts`, `src/lib/agent/__tests__/tool-registry.test.ts`.
- **Approach:** apply per the audit, touching only defective tools:
  1. `review_content`: `.meta()` if/then — `action: 'reject'` requires `reason`; description states it.
  2. `generate_avatar`: if/then per `avatar_source` value for its source-dependent required field; description states the mapping.
  3. `edit_carousel_image`: flatten the nested `selection` discriminated union to a flat object, keeping the discriminator field named `type` (values `point` | `bbox` — the name on the wire, in every recorded call, and in `seedreamEditSelectionSchema` in `src/lib/content/carousel-seedream-edit.ts`; renaming it would silently break recorded calls and point-selections) with if/then per `type` value; description names the fields for each kind. Its coordinate `.refine` already only runs executor-side — keep it there.
  4. `publish_content`: description lists the platform values.
  5. All other tools: no change (audit found them adequate).
- **Test scenarios:**
  - Covers R6: for each touched tool, the previously prose-only violation now fails ajv validation with an error naming the required field.
  - Covers R7: every tool's recorded valid inputs still validate (extend the registry test's replay sweep).
  - Every registered tool's serialized schema compiles under a bare `new Ajv()` (catches a strict-mode keyword mistake anywhere in the registry).
- **Verification:** `npx vitest run src/lib/agent/__tests__/tool-registry.test.ts` plus the U5 harness.

### U5. Wire-contract replay harness

- **Goal:** A test suite that reproduces production validation byte-for-byte and pins the mechanisms this plan depends on.
- **Requirements:** R1, R2, R6, R7.
- **Dependencies:** U1, U4.
- **Files:** new `src/lib/agent/__tests__/tool-schema-wire-contract.test.ts`, `package.json` (add `ajv` as a devDependency — currently a phantom transitive dep).
- **Approach:** for every registration, build the wire schema with `asSchema(registration.inputSchema).jsonSchema` (the SDK's own serialization call, imported from the declared `ai` package) and compile with `new Ajv()` — the exact production pipeline. Declare `ajv` as an exact-version devDependency matching `@ai-sdk/workflow`'s resolved copy (8.20.0) and assert in the suite that the two resolutions are the same release, so the harness cannot silently drift from the runtime's validator. Replay fixtures: the five recorded failing inputs from task `f2f036b4`, ENG-343's two, and the recorded valid calls — redacted or synthetic wherever a recorded payload carries client content; raw production payloads stay out of the repo, logs, and CI artifacts.
- **Test scenarios:**
  - The `.meta()` if/then lands in the serialized schema (pins the zod passthrough this plan depends on — if a zod upgrade drops it, this fails loudly, which is the KTD1 stop condition).
  - The `Invalid input for tool ` error-text prefix matches the installed `ai` package's `InvalidToolInputError` message template (pins U3's parser against SDK rewording).
  - Field-naming assertions: every conditional-requirement failure's `errorsText` contains the field name.
  - No serialized schema uses `format:`, `errorMessage`, or `discriminator` keywords.
  - Replay: all previously valid recorded calls validate; all previously failing calls now validate or name a field.
- **Verification:** `npx vitest run src/lib/agent/__tests__/tool-schema-wire-contract.test.ts`.

### U6. Housekeeping

- **Goal:** Remove the dead alias and correct the falsified comment the learnings sweep flagged.
- **Requirements:** R8 (comment accuracy guards the constraint).
- **Dependencies:** none.
- **Files:** `src/lib/agent/agent-tools.ts`, `src/lib/agent/repair-tool-input.ts`.
- **Approach:** delete the unreachable `format`→`modality` / `infographic`→`image` normalization in `agent-tools.ts` (unreachable for `generate_full_pipeline` in production; no test uses the alias); correct the overbroad serialization-rule comment in `repair-tool-input.ts` to name the real boundary (options the SDK forwards into `'use step'` args).
- **Test expectation:** none — dead-code deletion and a comment fix; the `generate-pipeline-*.test.ts` suites that exercise the local dispatch path must stay green.
- **Verification:** `npm run test:run` stays green.

---

## Verification Contract

| Gate | Command / query | Proves |
|---|---|---|
| Unit suites | `npx vitest run src/lib/agent/__tests__/tool-registry.test.ts src/lib/agent/__tests__/tool-schema-wire-contract.test.ts src/lib/agent/durable/__tests__/step-metadata-contract.test.ts src/workflows/__tests__/agent-turn.test.ts` | R1, R2, R5–R7 at the wire level; R3 via the registry test's description pins; R4 via U2's suites in the Full-suite gate |
| Full suite | `npm run test:run` | no regression (merge gate while Actions is billing-blocked — run locally) |
| Live reproduction (prod, post-merge) | the reproducing prompt: fact-check a pasted X link + "write a short article, the angle is …" with tone/length direction | zero rejected steps; `format_intent.instructions` populated; article generated |
| Rejection probe (prod, post-merge) | one deliberately invalid tool call | exactly one names-only `tool_input_rejected` row with the expected event key; no duplicate on retry — the live reproduction is designed to succeed, so only a forced rejection can prove the recorder end-to-end |
| Rejection telemetry | `select count(*) from agent_task_events where event_type='tool_input_rejected'` and the fingerprint query (`agent_step_completed` with `finishReason='tool-calls'` and `toolActivityCount=0`) | R5 rows appear for any remaining rejection; deterministic classes at zero; the per-100-steps 7-day rate compared against the ~23/100 baseline, per-run max reported separately |

Preview deployments cannot run agent chat — live verification happens on production after merge, per house convention.

---

## Definition of Done

- All four Verification Contract gates pass: Unit suites and Full suite green locally; Live reproduction and Rejection telemetry verified on production post-merge.
- The five recorded failing inputs replay green in U5's harness.
- Live reproduction on production: first-attempt validation, instructions in `format_intent`; the deliberate rejection probe writes exactly one names-only `tool_input_rejected` row.
- `repair-tool-input.ts` remains unwired; no `WorkflowAgent` option added that the SDK forwards into `'use step'` args.
- Abandoned experimental code from any dead-end approach is removed from the diff.
- ENG-343 updated with the outcome and the corrected mechanism (KTD1), then closed.

---

## Risks & Dependencies

- **zod `.meta()` passthrough is version-load-bearing.** Proven on installed zod 4.3.6; a future zod upgrade could stop spreading meta keys. U5 pins it — the failure mode is a loud test, not a silent regression.
- **The agent-turn serialization seam has no unit coverage** (every agent test mocks the workflow module; nothing constructs a real `WorkflowAgent`). U3's emission is orchestrator-scope and safe by the ENG-312 doctrine, but its deploy is watched: verify the live reproduction writes an event before calling it done.
- **`result.messages` carrying invalid calls is verified from SDK source, not production.** U3's execution note covers the fallback: emit a could-not-observe counter and re-plan the seam rather than shipping silent nothing.
- **GitHub Actions billing block:** local runs are the merge gate; the "Trigger.dev deployment" check reds every PR and is non-blocking noise.

---

## Sources & Research

- Linear: ENG-343 (merged with ENG-346) — full incident evidence, frequency measurement, and rejected alternatives.
- `docs/solutions/conventions/a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md` — the founding incident; widening rules (optional, no default, replay-safe).
- `docs/solutions/integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md` — the durable-boundary constraint and the `repairToolCall` outage.
- `docs/solutions/conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md` — where the new metadata keys go.
- `docs/solutions/integration-issues/workflow-devkit-step-end-delivers-tool-names-not-outcomes.md` — why step callbacks cannot host the rejection hook.
- SDK evidence (installed versions): serialization at `@ai-sdk/workflow` `serializeToolSet`; ajv-only validation in `resolveSerializableTools`; invalid calls filtered by `buildStepResult`; invalid calls + parsed input present in conversation messages; `Invalid input for tool` prefix from the `ai` package. Live probes confirmed if/then compiles under the bundled ajv and `.meta()` content survives serialization.

---

## Deferred / Open Questions

### From 2026-08-19 review

- **U4's conditional enforcement vs KTD3's pure-widening rule (deferred, blocking for U4 only).** Enforcing the prose-only rules on `review_content` and `generate_avatar` tightens wire acceptance, which KTD3 forbids and R7's replay test would flag. Resolve before building U4: audit the recorded calls for those tools; if none violate the prose rules, proceed as an intentional wire-side-only tightening (executor checks unchanged, in-flight work safe) and scope KTD3's claim to `generate_full_pipeline`; if violators exist, bump those tools' versions with replay schemas. (feasibility + cross-model review)
- **Prompt-injection hardening for `instructions` (deferred, non-blocking).** The field enters writer/storyboard/carousel prompts with a length clamp only; a workspace member could write it directly into client-writable run metadata and steer their own workspace's output. Downstream constraint-enforcement and publish gates are the primary mitigations today. If hardening is taken up: delimit the value as untrusted data beneath fixed policy text and record provenance (operator-authored vs. derived). (security + cross-model review)
