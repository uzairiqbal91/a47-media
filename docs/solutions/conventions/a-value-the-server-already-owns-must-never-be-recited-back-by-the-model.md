---
title: "A value the server already owns must never be recited back by the model — a retyped identifier is a well-formed guess no validator can tell from the truth"
date: "2026-08-18"
category: "conventions"
module: "src/lib/agent/article-id-rescue.ts, src/lib/agent/agent-tools.ts, src/lib/agent/effects/handlers/content.ts, src/lib/agent/durable/turn-state-store.ts, src/lib/agent/tool-registrations.ts, src/lib/automation/orchestrator.ts"
problem_type: "convention"
component: "agent_tooling"
severity: "high"
applies_when:
  - "a tool returns an identifier to the model and a later tool takes that identifier back as an argument"
  - "a per-turn server-side state object already exists to hold facts the model must not steer, and you are deciding what belongs in it"
  - "you are about to answer a well-formed-but-wrong argument with tighter validation, a format rule, or a repair hook"
  - "a durable or serialised runtime is in the path and the fix you are reaching for is a callback rather than a declaration"
  - "the same executor exists twice - a local unit-tested one and the production durable one"
  - "a failure happens before the row that would have recorded it, so 'how often does this happen' is unanswerable"
  - "you are adding a database read to a code path whose tests stub the database"
symptoms:
  - "'Article not found: <id>' naming an id one character off the one research_topic had just returned - still a well-formed UUID, so input validation passed and the lookup simply found no row"
  - "the run died before the runs row was inserted, so nothing was saved and nothing was queryable afterwards"
  - "the model retried the identical wrong id twice, because the bare not-found error gave it nothing to act on"
  - "the agent then told the operator it was 'a backend issue' - nothing was down"
  - "on the media path the same typo raises no error at all, attaches zero sources, and the credit-billed video is blocked at publish"
root_cause: "logic_error"
resolution_type: "code_fix"
related_components:
  - "authentication - prepareRun's article lookup carried no editorial/own-publisher filter, so an article in another client's private workspace was reachable by id; closed in the same change"
  - "background_job - the durable pipeline handler, the local pipeline executor and the shared media source resolution are the three call sites one rescue helper unifies so probe, substitution, record and disclosure cannot drift apart"
  - "observability - every rescue is disclosed to the model and counted; an uncorrected model is what invented the false 'backend issue', and an uncounted correction is unmeasurable"
  - "documentation - the system prompt is part of the fix surface: it now instructs the model to omit the id and to relay the disclosure field"
  - "testing_framework - five stubbed-client harnesses went red on a new .or() call their assertions never mention"
tags:
  - "agent-tools"
  - "tool-design"
  - "silent-failure"
  - "durable-agent-runtime"
  - "workflow-agent"
  - "measurement"
  - "provenance"
  - "eng-334"
---

# A value the server already knows must not be routed through the model

## Context

On 2026-08-17 in the `andre-trungphan` workspace, an operator asked for an article on the Malaysia
DAP convention. `research_topic` ran, verified sources, and created news row
`a06280ac-30db-4717-814d-f3983d086614` at 08:58:33 UTC. The model then called
`generate_full_pipeline` with `a06280ac-30db-4417-814d-f3983d086614` — the same 36 characters with
one wrong: position 16 of 36, `7` → `4`.

Everything downstream behaved correctly. The tool's input schema accepted the typo because
`article_id` is validated only as a non-empty string of at most 500 characters
(`src/lib/agent/tool-registrations.ts:18`, applied at `:88`) — and tightening that would not have
helped, because the typo is *also* a well-formed UUID. `prepareRun`'s article lookup found no row
and threw `Article not found: <id>`. The run died before anything was saved. Production carried three identical failures — 08:58:45, 08:58:54,
08:59:13 UTC — because the model, given an error that named only the id it had just sent, retried the
identical value twice. It then told the operator the failure was "a backend issue". Nothing was down.
Research had succeeded, the sources were verified, and the correct id was sitting in the server's own
memory the entire time.

Three things about the diagnosis are worth keeping, because each one cost time (session history):

- **The `agent_tasks` row said `completed`, and no `runs` row existed at all.** Verified against
  production: zero `runs` rows in the incident window, and task `7a4fc375` reading `completed`. The
  failure lived only in `agent_messages`. Triage that starts from task status concludes the turn
  succeeded, and triage that starts from run status finds nothing to look at — the failure precedes
  the run insert, so the absence of a run row *is* the signal.
- **The ledger could not say who typed the id.** Tool-call arguments are not persisted anywhere, so
  the durable effect events could not attribute the value; origin had to be established by reading
  `orchestrator.ts` for the thrown string and the tool shapes in `agent-tools.ts` /
  `tool-registrations.ts`. The dormant repair helper `src/lib/agent/repair-tool-input.ts` was checked
  and ruled out as an in-transit corrupter before the model was blamed.
- **Counting the failure message understates the history.** `git log -S` showed the operator-facing
  string was only introduced at commit `849c964b`, so message counts miss every earlier occurrence.
  The durable historical fingerprint is instead an **orphaned research row** — a `news` row with no
  downstream output — which is what the base-rate work ended up counting.

**The carrier for exactly this class of value already existed, and it recorded the wrong half.**
`TurnResearchState` (`src/lib/agent/agent-tools.ts:124`) is the per-turn object `runAgentLoop` owns
and passes by reference into every tool execution, and its header says what it is for
(`:112-117`): the research *outcome* is written from `research_topic`'s own result and read by the
later media executors, "so a model-supplied `article_id` cannot steer the
whether-sources-are-expected decision". The mechanism for "facts the server knows and the model may
not touch" was built, shipped and load-bearing. It carried the article's trustworthiness and not the
article's identity. The one value the server could have supplied for free was the one it asked the
model to recite back.

The same recitation runs on the media path with a quieter symptom. `resolveArticleSources`
(`src/lib/agent/agent-tools.ts:2311`) took `article_id` and selected `news.sources` from it; a typo
there raised nothing at all, attached zero sources, produced the credit-billed video, and surfaced
much later as a publish block for missing sources (`:2329-2332`).

### Three obvious fixes, all unavailable

**1. Tighter validation cannot catch it.** There is no format rule that separates
`…-30db-4417-…` from `…-30db-4717-…`. Both satisfy even the repo's strictest identifier rule,
`UUID_PATTERN` (`src/lib/agent/tool-registrations.ts:21`) — which `article_id` does not currently use,
and adopting it would have changed nothing. That pattern is itself already a workaround — the comment above
it (`:19-20`) records that "@ai-sdk/workflow's AJV instance rejects unregistered JSON Schema
formats", so the repo emits portable `pattern` rules rather than `format: uuid`. The failure is not a
malformed argument. It is a *well-formed wrong* one, and validation is the wrong layer by
construction.

**2. A runtime repair hook cannot catch it either — that channel is closed in this runtime.** The
history is written into `tool-registrations.ts` at the point of use, in `numericCount`'s doc comment
(`:44-48`):

> WHY HERE AND NOT A REPAIR HOOK. The first attempt used `WorkflowAgent`'s `repairToolCall`, which
> is a function — and the durable runtime serialises a step's arguments, so it died with
> `Cannot stringify a function` and took production chat down. A tool's `inputSchema` already makes
> that trip intact, because the SDK knows how to rehydrate `tools`. Widening the schema is the
> route that survives the boundary.

That outage is documented separately
(`docs/solutions/integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md`):
~35 minutes of chat downtime in every workspace, `tsc` clean, `npm run build` clean, 6,972 unit tests
green. So the intervention had to be a *declaration* — something the runtime serialises and
rehydrates — not a callback. That is why ENG-334's front-door change is one optional field on a Zod
shape (`tool-registrations.ts:88-92`) and not a hook.

**3. There was no way to ask how often it happens.** The failure precedes the `runs` insert:
`prepareRun` validates the article at `src/lib/automation/orchestrator.ts:469-495` and inserts the
run at `:583`. No run row, no content output, and tool-call arguments are not persisted anywhere — so
the ticket's first question was literally unanswerable from the database. A defect that destroys its
own evidence has no base rate, and therefore no priority.

## Guidance

**If the server knows a value, the server passes it. The model is never the transport.**

State it as a boundary question rather than a validation question: *does this argument carry
information the server does not already have?* If it does not, the argument is a copy, and every copy
made by a language model is a fresh chance to be wrong in a way that passes every check the copy is
subject to. Retyping is not a low-probability event to be tolerated — it is a channel with a nonzero
error rate that the system opted into for no gain.

**When you find a server-side carrier that already exists, ask what it records, not whether it
exists.** ENG-334's core change is one field:

```ts
// src/lib/agent/agent-tools.ts:141
articleId?: string | null
```

written beside the outcome it always recorded, from the tool's own result
(`src/lib/agent/agent-tools.ts:1034`), and again in the durable twin
(`src/lib/agent/effects/handlers/content.ts:1208`). The mechanism, the per-turn lifetime, the
by-reference plumbing, and the "arguments never write this" discipline were all already there. The
bug was an *incomplete record inside a correct mechanism* — the hardest kind to see, because every
architectural review of the carrier confirms the carrier is right.

**Rescue only on a proven miss, and treat a failed probe as its own outcome.** The resolver returns
four things, not two (`src/lib/agent/article-id-rescue.ts:44-52`):

- `supplied` — the id resolved. Nothing is corrected, nothing is disclosed. Deliberately generating
  from a different article is a real operator request and must keep working
  (`:255-257`).
- `rescued` — the id missed, or was absent, and this turn's recorded identity took its place.
- `unresolvable` — nothing usable; the caller returns the self-correcting message before creating
  anything.
- `read_error` — **the probe itself failed.** Never a swap. The comment at `:78-80` is the whole
  rule: `maybeSingle` reports "no row" as `data:null / error:null`, so a non-null error is a genuine
  read failure, and "treating an outage as a miss would swap the operator's chosen article for a
  different one on the strength of a query that never ran."

A three-outcome version of this helper is a correctness bug that only appears during an incident,
which is the worst possible time for a system to start substituting inputs.

**The correction must be recorded at the moment it happens, in a queryable place.** The rescue writes
one `agent_task_events` row per substitution (`:187-221`), carrying *both* ids and a reason enum
(`src/lib/agent/durable/message-store.ts:127-134`), so `wrong_id` (the incident class) can never be
inflated by `omitted_id` (the instructed path after this change; `:103-115`). Three properties are
deliberate and each is commented at the write site:

- **Best-effort** (`:182-183`, `:218-220`) — a telemetry failure must not kill a generation that was
  already correctly rescued.
- **Idempotent** — the event key is derived from the task and the model's own tool-call id (`:204`),
  and `appendTaskEvent` returns the existing row on `23505`
  (`src/lib/agent/durable/task-event-store.ts:112-114`), so a durable replay lands on one row instead
  of double-counting one incident.
- **Loud when it cannot record** (`:194-203`) — a caller with no task logs a warning rather than
  silently rescuing, because "an uncounted rescue that looks counted is how a frequency question gets
  the wrong answer."

**The record does not replace the disclosure, and the disclosure does not replace the record.** They
have different readers. The model reads a machine-readable field
(`articleIdRescueFields`, `:122-140`) in the `graphicQueuedHonestyFields` style, because a model
compresses prose into the shape it already knows. A human reads the failure note
(`articleIdRescueFailureNote`, `:150-156`), which is separate *on purpose*: a failed pipeline
operation's error text is copied verbatim into an operator-facing chat notice and onto
`runs.skip_reason`, where agent-directed instructions read as gibberish.

**An error message that names only what failed is an invitation to retry it.** The replacement
(`articleNotFoundGuidance`, `:93-109`) names the recovery, the reason, and the anti-pattern the
incident produced:

> "This is almost always a mistyped id, not an outage — an id one character off is still a valid UUID
> and fails exactly like this, so retrying the same value will fail the same way. … Do NOT tell the
> operator a backend is down — nothing is."

**One predicate for "accessible", used by every layer that can reject.** `accessibleArticleFilter`
(`:61-63`) is defined in the rescue module and imported by `prepareRun`
(`src/lib/automation/orchestrator.ts:32`, applied at `:483`). Before ENG-334 the pipeline's lookup
was a bare `.eq('news_id', …)`. Two consequences, both in the comment at `:472-478`: an article in
another client's private workspace resolved perfectly well and could be generated from; and a
divergence between the probe's predicate and the lookup's predicate would let an id the probe scored
as a MISS resolve one layer later — silently skipping the rescue while claiming a correction that
never happened.

**Land it in both implementations, in the same change.** Live chat runs the durable effect handlers
(`src/lib/agent/effects/handlers/content.ts:528` resolves at `prepare`, `:1203-1208` records the
identity at `research`); the local executor in `agent-tools.ts` (`:1313`, `:1034`) is the one the unit
suite exercises. Patching only the local one passes every existing test and leaves production
broken — the failure mode is invisible to CI by construction.

**Carry the correction across every schema between where it is decided and where the model reads
it.** In the durable path the rescue fires at operation 1 of 9 and the model only ever sees operation
9's return. Three declarations make that trip survivable, and each would have failed silently if
missed:

- the checkpoint schema (`src/lib/agent/tool-operation-checkpoints.ts:100-102`) — "DECLARED, not
  stripped: this schema's default parse deletes undeclared keys silently" (`:45-48`);
- **both** layers of the tool-output contract (`src/lib/agent/tool-output-contracts.ts:411`) —
  "Both layers or the field is deleted: this contract projects first and then re-validates strictly,
  so a key declared in only one of them never reaches the model — while the system prompt goes on
  telling it to relay the field" (`:407-409`);
- the persisted turn-state schema (`src/lib/agent/durable/turn-state-store.ts:27`), whose comment
  (`:22-27`) names both failure directions: the save `.parse()` throws on an undeclared key, and the
  load `.safeParse()` falls back to a *fresh* state on reject — silently wiping the turn's recorded
  research outcome.

**Adding a database read to a code path breaks every harness that stubs the database.** The probe
introduced one `.or()` call into paths whose fake clients are hand-built builder chains. Five
harnesses needed a `.or = () => b` line and four needed a `news` row before they went green again —
`__tests__/lib/agent/generate-format-spec.test.ts`,
`src/lib/agent/__tests__/generate-pipeline-format-intent.test.ts`,
`src/lib/agent/__tests__/generate-pipeline-reference-images.test.ts`,
`src/lib/automation/__tests__/prepare-run-adhoc.test.ts`,
`src/lib/automation/__tests__/prepare-run-regenerate-window.test.ts`, plus
`__tests__/lib/agent/graphic-queued-honesty.test.ts` for the row. None of them assert anything about
article resolution. Budget for this: the blast radius of a new query is the set of tests that mock
the client, not the set of tests that test the feature.

## Why This Matters

**Validation gives false comfort in exactly this class.** Every layer reported success. The schema
accepted the argument, the query executed, the error was accurate, the retry logic worked. A system
can be correct at every step and still be architecturally guaranteed to fail, because the defect is
in the *shape of the data flow* — a value making a round trip through a lossy channel — not in any
component. That is why "add stricter validation" is the reflex to distrust here: the strictest
possible UUID rule accepts the typo.

**The model's failure was not the typo; it was the explanation.** Three identical retries and then
"a backend issue" reported to a client-facing operator. An error that carries no recovery instruction
leaves a language model with two moves: repeat, or invent. Both happened. Fixing the message
(`articleNotFoundGuidance`) is not politeness — it is the difference between a self-correcting turn
and a fabricated outage. This repo has an adjacent shipped learning about the runtime reporting tool
*names* and never tool *outcomes*
(`docs/solutions/integration-issues/workflow-devkit-step-end-delivers-tool-names-not-outcomes.md`),
which is the same lesson from the other side: what the agent is told bounds what the agent can say
truthfully.

**The quiet twin is the expensive one.** On the pipeline the typo failed loudly and cost nothing but
the operator's confidence. On the media path the identical typo raised no error, attached zero
sources, and billed credits for a video that could not be published
(`src/lib/agent/agent-tools.ts:2329-2332`). One root cause, two symptoms, and the one that looks
harmless is the one that spends money. When you find a recitation defect, enumerate every consumer of
the recited value before scoping the fix — ENG-334 landed three consumers through one helper
(`src/lib/agent/article-id-rescue.ts:11-14`) precisely so "the probe, the substitution, the queryable
record and the disclosure cannot drift apart per call site."

**A defect that precedes its own record has no measurable frequency, which reads as low priority.**
There was no run row, no content output, and no persisted tool arguments. "How often does the model
mistype an id?" had no answer, so the incident could only be argued from one screenshot. The fix
creates the measurement in the same change that removes the cause — and separates `wrong_id` from
`omitted_id` so that the counter does not immediately dissolve into the new normal path.

**The most dangerous version of this bug is the one inside a correct abstraction.** `TurnResearchState`
is a well-designed, well-documented, actively-defended piece of the system — its header explains why
model arguments must never write it. Reviewing it confirms it. The gap was not in the design but in
the *inventory*: nobody had asked "what else does the server know that it currently makes the model
carry?" The fix is 167 changed lines in `agent-tools.ts` plus one new 279-line
helper; the bug was that nobody had asked the inventory question since the carrier was built.

**Three of this fix's load-bearing details were found by review, not by building** (session history).
Planning review surfaced each before a line was written: that the disclosure would be silently
stripped by two projection layers the requirements never named; that making the id optional while
nothing filled an omitted id on the video path would *recreate* the billed-then-blocked failure the
work exists to prevent; and that a naive proven-miss check would treat a transient read error as a
not-found and swap a valid, deliberately chosen article. A substitution feature has an unusually high
ratio of dangerous-to-obvious detail, and its review should be scoped accordingly.

**Existing tests protect the local twin and say nothing about production.** The durable handlers in
`content.ts` are where live chat runs. Had the change landed only in `agent-tools.ts`, CI would have
been fully green on a fix that never executed for a single operator. Any repo with a
locally-executed / durably-executed pair has this hazard permanently, and the green suite actively
argues against noticing it.

## When to Apply

Apply this whenever a value crosses a model boundary and comes back:

- **A tool returns an id, handle, key, path, or version and a later tool accepts it as an argument.**
  That is the shape. Make the later argument optional and resolve it server-side from state the
  server wrote itself; keep accepting an explicit value for the case where the operator genuinely
  means a different object.
- **You are reaching for stricter validation to stop a wrong-but-well-formed argument.** Format rules
  cannot express correctness. Ask instead who *knows* the right value.
- **You are reaching for a repair/normalise callback in a durable or serialised runtime.** Check
  whether the option crosses a step boundary before writing it — in this stack a function in
  `WorkflowAgent`'s options is an outage, and the equivalent effect must be expressed as schema.
- **You are adding a substitution, fallback, or auto-correction of any kind.** Enumerate the failure
  outcomes before implementing: *proven miss*, *proven hit*, *absent*, and **could not tell**. The
  fourth one is the one that gets collapsed into the first, and collapsing it means substituting on
  evidence you failed to read.
- **A code path exists twice** (local executor / durable handler, request path / cron path, agent
  path / automation path). Land it in both, and check which one the tests actually run.
- **A failure happens before the row that would record it.** Add the record in the same change, keyed
  idempotently, and make the "could not record" branch loud.
- **You are adding a query to a shared code path.** Expect unrelated suites to go red on a builder
  method their assertions never mention.

One accepted limit, recorded so it reads as a decision rather than an oversight: the tightened
"usable article" predicate binds to the researcher's own identity, so in a team workspace staff A
researching today and staff B generating tomorrow sees the article as not theirs. That was taken
knowingly for v1 with a better error message rather than widening the rule (session history); the
plan's deferred-work section owns widening it to workspace scope.

It does **not** apply where the model's argument is genuinely new information — a topic, a format
description, an operator's chosen slide count. The test is whether the server could have produced the
value without being told. And it does not license preferring server state over an explicit argument
that resolves: `KD2` is deliberate, and `article-id-rescue.test.ts:83` pins it — a supplied id that
resolves is honoured even when research recorded a different article this turn.

## Examples

### The channel that was closed, and why the fix had to be a declaration

```ts
// src/lib/agent/tool-registrations.ts:44-48
 * WHY HERE AND NOT A REPAIR HOOK. The first attempt used `WorkflowAgent`'s `repairToolCall`, which
 * is a function — and the durable runtime serialises a step's arguments, so it died with
 * `Cannot stringify a function` and took production chat down. A tool's `inputSchema` already makes
 * that trip intact, because the SDK knows how to rehydrate `tools`. Widening the schema is the
 * route that survives the boundary.
```

So the front door of ENG-334 is a widening, not a hook — and the comment says why a widening is safe
to replay (`src/lib/agent/tool-registrations.ts:73-92`):

```ts
// src/lib/agent/tool-registrations.ts:88-92
  article_id: id(
    'The news_id of the article to use. OMIT this when research_topic ran in this same message — the '
    + 'server uses the article it created, and retyping the id from memory is how runs die. Pass it '
    + 'only to generate from a DIFFERENT existing article, copied verbatim from a tool result.',
  ).optional(),
```

Every previously recorded v2 call carries `article_id`, so all of them keep validating, and
`legacyPipelineInputSchema` (`:114`) replays v1 calls untouched.

### The carrier, and the half it was missing

```ts
// src/lib/agent/agent-tools.ts:124-142  (abridged)
export interface TurnResearchState {
  outcome: ResearchOutcome | null
  /**
   * ENG-334 — the `news_id` of the article the LAST successful `research_topic` created this turn.
   * … Recording the identity beside the outcome makes the ONE value the server knows the value the
   * server uses.
   */
  articleId?: string | null
}
```

Written from the tool's own result, next to the outcome write it sits beside:

```ts
// src/lib/agent/agent-tools.ts:1034
    context.research.articleId = result.article.news_id
```

and in the durable twin, on the ok path only:

```ts
// src/lib/agent/effects/handlers/content.ts:1208
      turnState.research.articleId = result.article.news_id
```

Note the deliberate asymmetry with `outcome` (`agent-tools.ts:1030-1033`): the outcome is *sticky*
(an earlier verified research must not be downgraded by a later social-only one), the identity is
*last-write-wins* (the latest id is the one the model was most recently shown). Two rules that look
contradictory, both correct, and they never collide because a failed research writes no id at all.

### Four outcomes, not two

```ts
// src/lib/agent/article-id-rescue.ts:44-52
export type ArticleIdResolution =
  /** The supplied id resolved. Nothing was corrected and nothing is disclosed. */
  | { outcome: 'supplied'; articleId: string; rescue: null }
  /** The supplied id missed (or was absent) and the recorded identity took its place. */
  | { outcome: 'rescued'; articleId: string; rescue: ArticleIdRescue }
  /** Nothing usable: no accessible article and nothing recorded this turn. `message` is the R7 text. */
  | { outcome: 'unresolvable'; articleId: null; rescue: null; message: string }
  /** The probe itself failed. Retry — never substitute on evidence we could not read. */
  | { outcome: 'read_error'; articleId: null; rescue: null; message: string }
```

The separation lives in the probe, where "no row" and "query failed" look almost identical:

```ts
// src/lib/agent/article-id-rescue.ts:78-82
  // `maybeSingle` reports "no row" as data:null / error:null, so a non-null error here is a genuine
  // read failure. The two must not collapse: treating an outage as a miss would swap the operator's
  // chosen article for a different one on the strength of a query that never ran.
  if (error) return { found: false, error: error.message || 'Article lookup failed' }
  return { found: Boolean(data), error: null }
```

Pinned by `src/lib/agent/__tests__/article-id-rescue.test.ts:249` ("fails closed on a probe read
error: no swap, no record, retryable"), `:266` ("does not rescue to the id that just missed"), and
`:301` ("writes the SAME event key on a durable replay, so one incident stays one record").

### The self-defeating rescue that was designed out

```ts
// src/lib/agent/article-id-rescue.ts:260-270
  // A recorded identity identical to the id that just missed cannot rescue anything: the swap would
  // hand `prepareRun` the same unusable value and fail one layer later, with a disclosure claiming a
  // correction that never happened.
  if (!recorded || recorded === supplied) {
    return {
      outcome: 'unresolvable',
      articleId: null,
      rescue: null,
      message: articleNotFoundGuidance(supplied || null),
    }
  }
```

A rescue that produces a disclosure and no correction is worse than no rescue: it teaches the model a
falsehood about what the server did.

### One predicate, two layers — and the loophole it closed on the way

```ts
// src/lib/agent/article-id-rescue.ts:61-63
export function accessibleArticleFilter(actorUserId: string): string {
  return `source_type.eq.editorial,publisher_id.eq.${actorUserId}`
}
```

```ts
// src/lib/automation/orchestrator.ts:472-483  (abridged)
    // ENG-334 (R10/KTD7): the accessibility filter is new here. This lookup was a bare
    // `.eq('news_id', …)`, so an article sitting in another client's private workspace resolved
    // perfectly well and got generated from — the media path has always applied this predicate, and
    // the two disagreeing is also what would let an article the rescue probe scored as a MISS
    // resolve one layer later, silently skipping the rescue.
      .eq('news_id', articleNewsId)
      .or(accessibleArticleFilter(publisherId))
```

The pre-existing cross-workspace read was found by asking "do both layers agree on what accessible
means?", not by a security review.

### The error text as a control surface

```ts
// src/lib/agent/article-id-rescue.ts:101-108
  return (
    `Article not found: ${suppliedArticleId}. This is almost always a mistyped id, not an outage — `
    + 'an id one character off is still a valid UUID and fails exactly like this, so retrying the same '
    + 'value will fail the same way. Copy article_id verbatim from this conversation’s research_topic '
    + 'result rather than typing it from memory; if research ran earlier in THIS message, omit '
    + 'article_id entirely and the server uses the article it created. If neither applies, call '
    + 'research_topic to create the article. Do NOT tell the operator a backend is down — nothing is.'
  )
```

Reached from `orchestrator.ts:493`, and paired with the prompt change at
`src/lib/agent/workspace-context.ts:158` (call `generate_full_pipeline` **without** an `article_id`
after researching) and `:166` (when a result carries `articleIdRescue`, relay it and do not report
the call as failed).

### Carrying the correction nine operations to the model

The durable pipeline resolves at `prepare` and the model only reads `finalize`. The rescue is held
locally for the operation that has no checkpoint to read it back from:

```ts
// src/lib/agent/effects/handlers/content.ts:749-759  (abridged)
        // Held locally because the rescue fires INSIDE this operation: a failure here has no prepare
        // checkpoint to read it back from.
        let rescue: ArticleIdRescue | null = null
        return await runCheckpointed(context, {
          localRescue: () => rescue,
          run: async () => {
            const input = await prepareInputFromArgs(context, client)
            rescue = input.articleIdRescue
            const prepared = await capabilities.prepare(input)
            return rescue ? { ...prepared, articleIdRescue: rescue } : prepared
```

read back at `finalize` (`:856-858`), attached to failures at `:488-496`, and declared in the
checkpoint schema at `tool-operation-checkpoints.ts:100-102` because that schema's default parse
deletes undeclared keys in silence.

### The turn-state read failure that must not become "no research ran"

```ts
// src/lib/agent/effects/handlers/content.ts:534-543
  // A turn-state read failure is retryable, never "no research ran". Swallowing it would turn a
  // rescuable typo into `article not found` and tell the model research never happened this turn —
  // the same false explanation the incident ended in.
  let recordedArticleId: string | null = null
  try {
    const turnState = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    recordedArticleId = turnState.research.articleId ?? null
  } catch {
    throw new PrepareRunReadError('Agent turn state could not be read; retry the run')
  }
```

`PrepareRunReadError` (`src/lib/automation/orchestrator.ts:80-85`) maps at the handler boundary to a
retryable `DATABASE_UNAVAILABLE` (`content.ts:760-768`); ordinary absence stays a terminal `Error`.
The same distinction as `read_error` vs `unresolvable`, one layer up.

### The harness cost of one new query

```diff
--- a/src/lib/automation/__tests__/prepare-run-adhoc.test.ts
+++ b/src/lib/automation/__tests__/prepare-run-adhoc.test.ts
@@   b.eq = () => b
+  // ENG-334: the pre-selected-article lookup now applies the editorial / own-publisher filter.
+  b.or = () => b
```

Five files needed that line. Four needed the stub to answer a `news` lookup — but only three of
those overlap; the fourth is `graphic-queued-honesty.test.ts`, which needed the row and no `.or`. A
sixth,
`src/lib/agent/effects/handlers/__tests__/content.test.ts:804-810`, needed a *count* updated —
`prepare` checkpoint lookups went from 2 to 3 because the failure path now reads the rescue back — and
the test's own comment records that the count is still what discriminates the settle path.

### Verified outcome

Per this session's production verification (2026-08-18, same workspace, same request sentence): the
turn began 06:09:06 UTC and completed with no error, one rescue record was written at 06:10:32 UTC
with `reason: omitted_id` — the model omitted the id as newly instructed and the server filled it in — and
the run used exactly that article. The path that killed three consecutive runs the day before now
completes without the model handling the identifier at all.

That is one run, and it verifies the **server** half. The prompt half of this fix is unenforced by
construction: the rescue backstops a *wrong* `article_id`, but nothing checks whether the model omits
the id when told to, and nothing checks whether it relays `articleIdRescue` to the operator (the omit
and relay instructions in `src/lib/agent/workspace-context.ts`). Both are requests — see
[`a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md`](a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md),
whose first data point is a tool-description prohibition ignored on its first live production run.

## Related

- [A prohibition that lives only in prompt text is a request, not a constraint](a-prohibition-that-lives-only-in-prompt-text-is-a-request-not-a-constraint.md)
  — the generalisation this incident is the worked example of: prompt text, input schema and
  server-side derivation, priced by what disobedience costs. Read it before answering a wrong
  argument with a sentence in a tool description.
- [A raw function cannot cross the durable workflow step boundary](../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md)
  — the reason a repair hook was not on the table, and the source of the load-bearing constraint here:
  in this runtime a correction must be a *declaration*, not a callback. Read it before proposing any
  `WorkflowAgent` option that is a function.
- [One payload, two strict schemas — declaring in the superset misses the subset](../conventions/one-payload-two-strict-schemas-declaring-in-the-superset-misses-the-subset.md)
  — why `articleIdRescue` had to be declared in the base metadata schema, both tool-output-contract
  layers, the checkpoint schema and the persisted turn state. Same trap, one ticket later; the
  message-store comment (`src/lib/agent/durable/message-store.ts:124-126`) names it explicitly.
- [The durable runtime's step callback delivers tool NAMES but never tool OUTCOMES](../integration-issues/workflow-devkit-step-end-delivers-tool-names-not-outcomes.md)
  — why the rescue record is written by the rescue itself rather than derived from step telemetry:
  that channel structurally cannot report whether anything succeeded.
- [A correct skip that writes nothing is indistinguishable from a broken call site](../conventions/a-correct-skip-must-record-that-it-skipped.md)
  — the parent principle behind `recordRescue`'s loud no-task branch and the `wrong_id` /
  `omitted_id` split: an unrecorded correct action and a broken one look identical afterwards.
- [Gate evidence must be about the exact thing being gated](../conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — the shape of the accessibility divergence: a probe scoring a MISS on one predicate while the
  lookup one layer down cleared the same row on another.
- [A read site is not a live caller](../conventions/a-read-site-is-not-a-live-caller.md)
  — the complementary review discipline. There, a wiring claim survived because nobody walked to a
  live caller; here, a data-flow defect survived because nobody asked which values the server already
  held. Both are answered by a domain question, not a grep.
- `docs/plans/2026-08-18-0258-fix-agent-article-id-rescue-plan.md` — the requirements and key
  decisions this doc generalises (KD2 honour-a-resolving-id, KD6 same-turn scope, KD7 one
  accessibility rule, KD8 last-write-wins, R7 self-correcting error).
- PR #597 (merged) — the shipped change: 28 files, +2,680 / −39, no database migration (the record
  reuses `agent_task_events` jsonb and the identity lives in `agent_tasks.input.turnState`).
