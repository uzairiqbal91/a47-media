---
title: "A prohibition that lives only in prompt text is a request, not a constraint — where you put the rule decides what disobedience costs"
date: "2026-08-18"
category: "conventions"
module: "src/lib/agent/tool-registrations.ts, src/lib/ai/recency-window.ts, src/lib/ai/research-topic.ts, src/lib/agent/durable/turn-state-store.ts, src/lib/agent/repair-tool-input.ts, src/workflows/agent-turn.ts"
problem_type: "convention"
component: "agent_tooling"
severity: "high"
applies_when:
  - "you are about to answer a model's wrong tool argument by adding a sentence to the tool description or the system prompt"
  - "a tool description tells the model NOT to supply something the server could derive or already owns"
  - "an input schema is strict and the model keeps sending a field that is not declared in it"
  - "a rejected tool call is retried without the rejected field, so a loud validation error becomes a silent loss of operator intent one layer up"
  - "you are choosing between prompt text, schema validation, and server-side derivation as the home for a rule"
  - "a plan's stated mechanism is 'the model will follow the instruction' or 'the model will pass it through'"
  - "you want to know whether an instruction is being obeyed and the only evidence is the argument the model produced"
symptoms:
  - "the first live production run wrote a year into the search query on the very tool whose description says 'Do NOT put a year or a date in here'"
  - "a strict tool schema rejects an invented field loudly and the model's retry drops the substantive craft direction that field carried; the rejection is visible to the operator, the loss is not"
  - "the model reaches repeatedly for a field the schema does not declare, which is evidence the schema lacks an affordance rather than evidence the instruction needs to be sterner"
  - "a tool description accumulates one new prohibition per wrong argument and the wrong argument keeps coming back"
tags:
  - "agent-tools"
  - "tool-design"
  - "silent-failure"
  - "strict-object"
  - "durable-agent-runtime"
  - "workflow-agent"
  - "eng-335"
  - "eng-343"
related_components:
  - "src/lib/ai/recency-window.ts — the server-side derivation that made the disobeyed prompt rule harmless: the window is computed from the operator's RAW message at turn start, so the topic string the model rewrote is never read for time bounds"
  - "src/lib/agent/repair-tool-input.ts — a complete, tested repair layer for this exact class, deliberately UNWIRED because passing the callback through the durable options payload took production down"
  - "documentation — a tool's description field IS a prompt surface; editing it is a request to the model, never a change to what the server accepts"
  - "observability — prompt-tier disobedience produces no row anywhere, so its rate is not merely unmeasured but unmeasurable without a deliberately written event"
---

# A prohibition that lives only in prompt text is a request, not a constraint

**Not to be confused with [`a-value-the-server-already-owns-must-never-be-recited-back-by-the-model.md`](a-value-the-server-already-owns-must-never-be-recited-back-by-the-model.md).** That one asks *which values* should travel through the model, and answers: none the server already owns. This one asks *where a rule should live*, and prices each answer. ENG-334 is this convention's strongest worked example; this is the generalisation behind it, and the only doc here that names the schema tier's hidden cost.

## Context

ENG-335 (#604, merged 2026-08-18 11:26 UTC) bound live research to the operator's own time words. It shipped two expressions of the same rule — *the query string must not carry a date* — in two different places, and production exercised both within hours.

The first is prose the model reads, on the `research_topic` topic field (`src/lib/agent/tool-registrations.ts:155`):

```ts
'The specific topic, event, or question to research (3-200 characters). Be concrete — e.g. "Malaysia budget housing measures", not "trending news". Do NOT put a year or a date in here; the server bounds the search by date on its own.'
```

A comment above it (`:149`) records why the sentence exists: the previous example string was `"Malaysia 2026 budget housing measures"`, the model has never been told what year it is, and on 2026-08-17 it guessed, guessed wrong, and the search returned a 17-month-old story.

The second is a derivation the model does not participate in. `initialState` computes the window from the operator's raw message at turn start (`src/lib/agent/durable/turn-state-store.ts:73`), that window becomes a date floor, and the floor becomes Tavily's `start_date` (`src/lib/ai/research-topic.ts:346`).

**On the first live production run after the deploy, the model broke the prose rule.** The `news` row whose `news_id` is the UUID `e3ca5d5e-0d94-4a3c-a72b-e7d3826c3552` (a database row identifier, not a commit), written 2026-08-18 11:37 UTC — eleven minutes after the merge — carries `search_keyword = 'Malaysia DAP convention 2026'`. A year, in the query, exactly what the description forbade. Nothing logged the disobedience; nothing could, because nothing checks.

The article was correct anyway. The audit column on that same row (`src/lib/ai/research-topic.ts:1563`) records `requested_days: 30`, `effective_days: 30`, `widened: false`, `forced_news: true`, `newest_source_date: "Mon, 17 Aug 2026 13:00:00 GMT"` — a source roughly 22 hours old. The stray `2026` cost nothing because **the query string is never read for a date**: it reaches the provider as `query`, it is persisted verbatim as `search_keyword`, and that is the whole of its influence.

The same day, in the same workspace, the model called `generate_full_pipeline` with an `instructions` field. No tool in the registry declares one. The call was rejected with `AI_InvalidToolInputError … data must NOT have additional properties`. Per this session's observation of the live chat, the model retried, dropped `instructions`, also dropped the required `text_kind` and failed again, and only the third call validated. The `instructions` payload — hook, structure, voice, reading level, closing beat — **was destroyed**, and cannot have survived into the third call, because the same schema would have rejected it again. Filed as ENG-343; unfixed as of this writing.

Two rules, same day, same runtime. The one written in prose was ignored and cost nothing. The one written in a schema was enforced and cost the operator's craft direction.

## Guidance

**Decide the placement by asking what happens when the model disobeys, not by how clearly you can phrase the instruction.** Three placements, costs orders of magnitude apart.

**1. Prompt or tool-description text — disobedience is silent and unbounded.** The model may comply, may not, and either way no code path branches on the outcome. Nothing counts violations, nothing surfaces them. The only reason the ENG-335 case was harmless is that a *different* mechanism made the instruction irrelevant. A description sentence is worth writing when it improves the odds of a better argument, never when correctness depends on it.

**2. Input schema — disobedience is loud and self-correcting, and the rejected field's content can still die.** An unknown key fails before `execute` runs. That is correct behaviour for an unknown key. What it does not do is preserve what the key held: the model's only repair move is to drop the field and retry, so a validation error at the tool boundary becomes a **content loss** one layer up. And the loudness is entirely client-facing — checked on 2026-08-18, neither `agent_messages` nor `agent_task_events` holds a single row containing that error text, out of 1,279 events. The operator sees a red block; the record sees nothing.

**3. Server-side derivation — disobedience is irrelevant, because the model's output is never consulted.** The only placement that is a constraint rather than a request. ENG-335 chose it: the window comes from the operator's raw message, which by the time a `research_topic` argument exists has "been laundered away into a topic string the model rewrote" (`src/lib/ai/recency-window.ts:7`). Whatever the model writes in `topic`, the date floor is the same.

**The corollary: a model that repeatedly reaches for a field that does not exist is reporting a missing affordance, not a discipline problem.** The registry gives `generate_full_pipeline` one free-text channel — `format_description`, "the operator's desired format, in your words" (`src/lib/agent/tool-registrations.ts:63`). Craft direction is not a format. The model invented a slot because the schema has no slot for what the operator said. A sterner sentence in the description guarantees a repeat.

**The sanctioned repair is to widen the tool's own `inputSchema` to accept what the model actually sends** — `numericCount` (`src/lib/agent/tool-registrations.ts:55`):

```ts
const numericCount = (description: string) =>
  z.union([z.number(), z.string().regex(/^\s*\d+(?:\.\d+)?\s*$/)]).describe(description)
```

Its header states the test that makes a widening correct rather than sloppy: `clampIntentInt`, the first thing the executor does with the value, is `typeof v === 'number' ? v : Number(v)`. **The room already accepted `"500"`; only the front door did not.** Widen where the strictness buys nothing; keep it where the executor genuinely cannot use the shape. The regex still rejects `"about 500"` and `""`, so a truly malformed argument still fails loudly. This is why `target_words: "1200"` passed validation in both rejected `generate_full_pipeline` calls above while `instructions` did not — one field had been widened to the model's actual behaviour, the other had never been given a home.

**When a widened field would let the model narrow a server-owned bound, use a stable-token enum, not a number.** `widen_search` (`src/lib/agent/tool-registrations.ts:177`) is `z.enum(WIDEN_TOKENS)` for a stated reason: an enum cannot arrive as the string `"7"` the way a number can. Optional with no default — a pure widening, so every previously recorded call still validates on replay.

## Why This Matters

The obvious fix for the schema case — intercept the bad call and repair it — is off the table in this runtime, and the reason is expensive history.

`src/lib/agent/repair-tool-input.ts` is a complete, tested, deterministic repair layer for precisely this class of failure. It is deliberately **unwired**, and its header says why (`:36`): it shipped through `WorkflowAgent`'s `repairToolCall` option and took production down. The durable runtime serialises a step's arguments so a run can resume elsewhere; a function cannot be serialised, so every turn died before its first step with `Failed to serialize step arguments at path ".args[4].repairToolCall"`, then retried on a growing backoff. Tasks sat at `running` with zero steps, in every workspace, for ~35 minutes — shipped in #575 (merged 18:55 UTC), removed in #577 (19:10 UTC), dead plumbing stripped in #582. `tsc` was clean, the production build was clean, 6,972 unit tests passed. The full incident is [`../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md`](../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md).

**State the boundary precisely — the overbroad version was written once, falsified, and is still sitting in the code.** The rule is *not* "no raw function may be added to the `WorkflowAgent` options". `stopWhen: isStepCount(15)` is a raw function in exactly those options today (`src/workflows/agent-turn.ts:491`) and works fine, because it is evaluated in the orchestrating generator and never forwarded into a step — confirmed in the SDK itself, where the `"use step"` function `doStreamStep` takes its options as the fifth parameter (hence `.args[4]`) and that object carries `repairToolCall` but never `stopWhen`. The real boundary is **what gets forwarded into a step's serialized arguments**, not what appears in the options object; `CONCEPTS.md`'s *Step boundary* entry states it correctly, as does the incident writeup (`../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md:88`).

✅ **The falsified form has since been corrected in the code.** `src/lib/agent/repair-tool-input.ts:47-49` now states the real boundary — "no function may be added to a `WorkflowAgent` option THAT THE SDK FORWARDS INTO THE `'use step'` CALL" — and `:51-59` names the wider phrasing ("NO raw function may be added to the options") as false, pins the `.args[4]` locus, and records that `stopWhen: isStepCount(15)` (`src/workflows/agent-turn.ts:623`) and `onStepEnd` are live in production. The header also names the serialisation-safe escape hatch this repo implements for `model` (`src/lib/ai/openrouter-workflow-model.ts`). The hazard is closed; the distinction is still the one to state, because a rule that forbids what production already does gets disbelieved as a whole.

What that leaves is a three-item menu, and it is why "widen the schema" is not the lazy option here — it is the only thing between "ask nicely" and "never ask".

**The prompt tier has now failed five times, in five different subsystems** — four of them inside one week. (surfaced via session history; rows 2-4 verified against the tree at `an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md:372`, `src/lib/content/writer-prompt-signals.ts:269-272`, and `src/lib/automation/pipeline.ts:467-469`; row 5 at `src/lib/clients/editorial-guideline-seeder.ts:201-290`)

| Instruction | Outcome |
|---|---|
| `research_topic`: "Do NOT put a year or a date in here" | model wrote `…convention 2026` on the first live run |
| §15 repair: "SPLIT IT… change NOT ONE WORD" | model returned the paragraph unchanged — 0 of 1 in production |
| `target_words` declared numeric and widened | model still wrote "600-word" into a free-text description field, recurring |
| storyboard stage, handed a labelled blank | model *invented the value* `target_length: "500-700 words"` that no human or document asked for (the field itself is declared — unlike `instructions`) |
| Config Seeder `OUTPUT_OVERRIDE`: "Emit EXACTLY those field keys under each section" | model dropped the `section_<n>.` prefix under a long prompt — every declared field read as missing, HTTP 422 on 2 of 2 runs for the largest client ([ENG-374](../integration-issues/a-redundant-looking-key-prefix-is-dropped-by-the-model-under-a-long-prompt.md)) |

**None of these establishes a rate, and this doc does not claim one.** Each is n=1 or a handful, which this repo has already written up as below the noise floor for prompt-change evidence ([`a-correlation-over-three-samples-is-the-noise-floor.md`](a-correlation-over-three-samples-is-the-noise-floor.md)). What five independent instances do establish is the qualitative point that matters for design: a prompt rule *can* be ignored, on the first attempt, with no signal. That is enough to decide placement, and placement is the decision this doc is about.

The stakes differ by placement in a way that is easy to invert. A prose rule that gets ignored is survivable *only when a derivation is already doing the real work* — strip ENG-335's server-side window out and the identical disobedience silently returns a 17-month-old story as today's news. A schema rule is safe from silent wrongness but not from silent loss: the field went away, the article shipped, and the only trace is an operator who noticed their brief was not followed.

The same asymmetry has a twin on the output side. `src/lib/agent/tool-output-contracts.ts` records it at the declaration site: a field declared in only one of the two contract layers is deleted before the model ever sees it, "which is exactly how the queued-graphic markers went missing while the prompt kept pointing at them." Prompt text pointing at a field the contract deletes is the mirror image of prompt text forbidding a field the schema never checks. In both directions, prose is the layer with no enforcement and no alarm.

[ENG-374](../integration-issues/a-redundant-looking-key-prefix-is-dropped-by-the-model-under-a-long-prompt.md) adds a second, differently shaped output-side case: not a field the contract silently deletes, but a key the model *relabels* while the reader does an exact-string lookup. Its resolution is the output-side counterpart of the `numericCount` move — a bounded normalisation at the ingestion seam, constrained so it can only rename keys the contract already declares and pinned by a test that a genuinely missing field is still rejected. It also supplies the mechanism the rows above only imply: the disobedience is **prompt-length-sensitive**, so the same instruction holds on a small input and fails on a large one, and a spot-check on a demo workspace reports all clear.

**Everything above prices *disobedience*. There is a second, opposite cost, and it is the one the placement question hides: obedience.** When a prompt instructs the model to *emit* a value — a sentinel, a placeholder, a phrase meaning "nothing here" — the prompt has silently defined the consumer's input vocabulary, and perfect compliance produces a value the consumer may never have been written for. ENG-568 (PR #828, merged 2026-09-07): `src/lib/ai/youtube-prompts.ts:114` says `If there is no speech, write "(no spoken words)".` The model obeyed, every time. The guard downstream was `if (!transcript)`, which can therefore never fire — a silent video cleared the survivor shape, was CITED in a published piece, and the claim-check judge scored the body against the string `(no spoken words)`, for 3 credits. See [an empty-string guard never fires when the prompt tells the model to say it in words](../logic-errors/an-empty-string-guard-never-fires-when-the-prompt-tells-the-model-to-say-it-in-words.md). So the placement question has two halves, not one: **what breaks if the model ignores this, and what breaks if it complies exactly?** A prompt that names an output literal is a contract with a consumer, and it belongs beside that consumer's predicate — tier 3 reached from the other end.

## When to Apply

- **Before writing "Do NOT …" into a tool description.** Ask what breaks if the model does it anyway. If the answer is "the output is wrong", the rule belongs in a server-side derivation and the sentence is at best a hint.
- **When a schema rejection is the fix you are about to ship.** Trace what the model will do on retry. If the only available retry drops a field carrying real operator intent, you have converted a validation error into data loss and should be widening or adding a field instead.
- **When the model sends the same unknown key more than once.** That is a schema gap. Name the field and add it; do not restate the instruction.
- **When a prompt tells the model to *write* something — a sentinel, a placeholder, a phrase for "nothing here".** You have just defined a downstream consumer's input vocabulary in a file that consumer does not import. Open the consumer's predicate in the same pass and check it matches the words you asked for; an emptiness check is only honest when the producer is contractually obliged to produce emptiness.
- **When a value is one the server already owns** — a date bound, an id it just minted, a workspace — derive it and stop consulting the model's copy.
- **In any durable or serialised agent runtime.** The interception tier does not exist; placement is the whole design space, so choose it deliberately rather than assuming a repair hook is available later.

## Examples

**The prose rule ignored, harmlessly, because a derivation made it moot.**

```
description says:  "Do NOT put a year or a date in here"   (tool-registrations.ts:155)
model sent:        topic = "Malaysia DAP convention 2026"
recorded as:       news.search_keyword = 'Malaysia DAP convention 2026'
date bound used:   effective_days 30, widened false, forced_news true
newest source:     Mon, 17 Aug 2026 13:00 GMT   (run at 2026-08-18 11:37 UTC)
```

The query string never reaches a date parser. **Disobedience was free because the instruction was decorative — and it was safe to be decorative only because the real rule lived elsewhere.**

**The schema rule enforced, loudly, and the content lost.**

```
call 1: generate_full_pipeline({ …, target_words: "1200", instructions: "<hook, structure,
        voice, reading level, closing beat>" })
        → AI_InvalidToolInputError: data must NOT have additional properties
call 2: … drops `instructions`, ALSO drops the required `text_kind` → rejected again
call 3: … validates. Article ships. The craft direction is gone.
```

`target_words: "1200"` survived all three calls because `numericCount` had already been widened to the model's real behaviour. `instructions` did not survive one, because nothing offers the model a place to put it. Note what the third call proves: the field cannot have been smuggled back in, since the same schema would have rejected it again.

**The fix that is available (ENG-343, pending).** Not a sterner description, and not a repair hook. Either give `generate_full_pipeline` a declared field for craft direction — the affordance the model kept reaching for — or route that text through the one channel it already has and say so in the description. The first is a schema widening and survives the durable boundary; the second is prose, and therefore advisory, which is acceptable only if losing it is acceptable.

## Related

- [`a-value-the-server-already-owns-must-never-be-recited-back-by-the-model.md`](a-value-the-server-already-owns-must-never-be-recited-back-by-the-model.md) — placement 3 applied to identifiers, and this convention's strongest worked example.
- [`../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md`](../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md) — the outage that deleted the interception tier from this runtime. Read before proposing any `repairToolCall`-shaped fix.
- [`a-correlation-over-three-samples-is-the-noise-floor.md`](a-correlation-over-three-samples-is-the-noise-floor.md) — why the five instances above decide placement but do not establish a rate.
- [`an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md) — the same structure-over-instruction move applied to a column; its §15 repair instruction is the 0-of-1 row in the table above.
- [`one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md`](one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md) — what strict-schema rejection costs on the persistence side.
- [`a-surface-that-accepts-a-source-but-only-takes-a-query-discards-the-source.md`](a-surface-that-accepts-a-source-but-only-takes-a-query-discards-the-source.md) — "the model will pass it through" as a mechanism, failing on the input side.
- [`a-repair-layer-is-a-liability-on-a-judge.md`](a-repair-layer-is-a-liability-on-a-judge.md) — the other reason not to reach for repair by default.
