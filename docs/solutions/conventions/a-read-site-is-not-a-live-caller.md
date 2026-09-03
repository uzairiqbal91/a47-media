---
title: "A read site is not a live caller — a throw proves the code would break if it ran, not that anything runs it"
date: "2026-08-10"
category: "conventions"
module: "src/lib/brand/resolved-visual-system.ts, src/lib/brand/load-resolved-visual-system.ts, src/lib/clients/editorial-guideline-schema.ts, src/lib/ingest/store-visual-identity.ts, src/lib/content/client-image-branding.ts, src/lib/brand/brand-brief.ts"
problem_type: "convention"
component: "service_object"
severity: "high"
applies_when:
  - "deciding whether a field, section, column, or module is safe to delete on the evidence that some function reads it"
  - "a read site throws or hard-fails without the value, and you are about to treat that throw as proof of a live dependency"
  - "a helper's only importer is its own test file, or the whole feature cluster it belongs to is never reached from a route, job, cron, or tool"
  - "CLAUDE.md, ARCHITECTURE.md, or a plan says code 'must consume' some helper, so the rule states intent and the call graph may never have caught up"
  - "you are re-deriving an answer from scratch and have not checked whether a committed plan or decision record already settled it"
tags:
  - "wiring"
  - "dead-code"
  - "unwired"
  - "silently-does-nothing"
  - "claude-md"
  - "brand-kit"
  - "eng-241"
  - "eng-194"
related_components:
  - "documentation — CLAUDE.md asserted the ENG-194 rule 'visual generation must consume loadResolvedVisualSystem()', which described intent rather than the call graph and primed the wrong conclusion"
  - "testing_framework — the sole importer of loadResolvedVisualSystem is its own test file, which is exactly what made the unshipped cluster look alive"
---

# A read site is not a live caller

## Context

ENG-241 (PRs #562 and #563) cut the per-client editorial guideline from roughly 122 fields across 23
sections down to the set that something actually consumes. The current spec header states the
before-and-after directly:

> `src/lib/clients/editorial-guideline-schema.ts:8-14` — "The spec used to carry 23 sections and
> ~122 fields… Of those ~122 fields, only a handful were read by anything — the rest were written,
> stored, rendered, and never consulted by a prompt or a gate."

The landed survivor list was **15 fields** (since grown to 21 by ENG-339, ENG-404 U10 and ENG-421 U11), enumerated in `WIRED_FIELD_EVIDENCE`
(`src/lib/clients/editorial-guideline-schema.ts:637-665`) and pinned by
`__tests__/lib/clients/editorial-guideline-schema.test.ts:77`. (PR #562's title says "18 fields";
the map in the tree carries 15. Even the shipping artefact overstated its own number — the same
failure mode this learning is about, in miniature.)

A deletion of that size rests entirely on one question, asked ~122 times: *what reads this field?*
Get the question wrong and you either delete something live, or you keep a field forever because it
looked live.

**§16 (visual identity) was nearly kept, and the evidence for keeping it was the strongest kind
available: a read followed by a throw.**

`resolveApprovedVisualSystem` pulls §16 straight out of the stored payload and refuses to proceed
without it:

```ts
// src/lib/brand/resolved-visual-system.ts:213-219
const section16 = input.guideline.jsonPayload.sections?.section_16 as
  | { fields?: Record<string, { value?: unknown; marker?: string }> }
  | undefined
const fields = section16?.fields
if (!fields) {
  throw new Error('Approved guideline is missing section_16')
}
```

It then reads five §16 field keys — `section_16.palette` (`:221`) and, in the returned object,
`section_16.composition`, `section_16.photography_style`, `section_16.mood` and
`section_16.recurring_subjects` (`:243-246`). A sixth, `section_16.typography`, is read one layer up
by `approvedFieldString` in `src/lib/brand/load-resolved-visual-system.ts:154-157`, whose helper at
`:207-216` reaches into `payload.sections?.section_16` as well.

Six fields, six read sites, and a hard throw guarding five of them. On a grep that is
indistinguishable from a load-bearing dependency.

It was worthless, because **nothing calls the function that throws**. The entry point
`loadResolvedVisualSystem` (`src/lib/brand/load-resolved-visual-system.ts:57`) is imported by
exactly one file in the repository: its own test,
`src/lib/brand/__tests__/load-resolved-visual-system.test.ts:14`. The whole ENG-194 "resolved visual
system" cluster is unshipped. A read inside unshipped code is not evidence of wiring — it is
unshipped code reading a field.

The live visual path never touched the guideline at all. `brand_kits.visual_identity` is written by
the ingest (`src/lib/ingest/store-visual-identity.ts:113-114`) and read by two modules that do have
callers: `loadClientImageBranding` (`src/lib/content/client-image-branding.ts:42`, selecting
`visual_identity` at `:59`), imported by `src/lib/brand/brand-identity.ts:39`; and `buildVisualBrief`
(`src/lib/brand/brand-brief.ts:110`), imported by `src/lib/automation/pipeline.ts:124`. §16 was a
second copy of the same vision-pass output, stored for an audience of zero.

### The answer was already written down, in this repo, four days earlier

The most uncomfortable part of this near-miss is that nothing needed re-deriving.
`docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md:166` *(deleted by PR #718 on 2026-09-01 — recover from git history; `docs/plans/` itself survives but is near-empty)* — committed to `main`
as `e520629e`, four days before ENG-241 — states it as a requirement:

> **R1.** The Editorial Guideline schema carries exactly twelve fields: `banned_beats`,
> `ignore_regions`, `competitors`, `min_independent_sources`, `anonymous_source_policy`,
> `correction_policy`, `sponsor_sensitive_topics`, `political_alignment`, `coi_disclosures`,
> `review_named_entities`, `review_keywords`, `red_lines`.

That is twelve of the fifteen ENG-241 landed — the plan's list predates a later decision to retain
§15's `things_we_always_do`, `things_we_never_do` and `recurring_operational_rules`. What matters
here is not that the plan was complete but that it was *right about §16*: `section_16` appears
**zero times** in it, and the same document's R28 ("the brand-research pass writes only to the
surviving competitors field") is what PR #563 later implemented. The prior work had already
excluded §16 and recorded why — the
governing rule for cuts was that *fields die three ways: duplicating the lens, duplicating a
workspace column, or duplicating a code constant*, and §16's six duplicated
`brand_kits.visual_identity`, a workspace column (session history). Re-deriving the survivor list
from the code alone re-opened a settled question and nearly answered it wrongly.

Two further aggravating factors, both of which generalise.

**`CLAUDE.md` asserted the false thing.** Before the fix it read:

> `CLAUDE.md:41` at `25cbfb90~1` — "**Visual generation must consume `loadResolvedVisualSystem()`**
> (ENG-194) — never guess brand colours/fonts."

That sentence describes *intent*. No visual generation code consumed it, and none ever had. Anyone
checking the repo's own instruction file before checking the importer list would have concluded §16
was architecturally central. It now reads:

> `CLAUDE.md:41` at HEAD *(as of 2026-08-10)* — "**Brand visual identity comes from
> `brand_kits.visual_identity`** — never guess colours/fonts. ENG-194's
> `loadResolvedVisualSystem()` is UNWIRED and now throws (it reads a §16 that ENG-241 deleted); do
> not wire it as-is — see `docs/ARCHITECTURE.md`."

> **2026-09-01 (PR #718).** Both of those surfaces are gone: `CLAUDE.md` collapsed to an
> `@AGENTS.md` import, and `docs/ARCHITECTURE.md` was deleted with the rest of the old doc stack.
> The correction survives at `docs/engineering/critical-invariants.md:18` — "`loadResolvedVisualSystem()`
> is unwired and intentionally throws, so do not wire it without repairing its deleted-contract
> dependency." The quotes above are exhibits, not live citations.

**The error survived a self-review.** It was caught by a design argument — *visual identity already
lives on the brand kit, why would it be in the guideline too* — not by code inspection. The
grep-shaped question ("what reads `section_16`?") returned six confident hits. The domain-shaped
question ("who owns visual identity in this system?") returned the answer, and was a re-derivation
of a rule the plan had already written down.

## Guidance

**The admission test for "is this wired?" is a live call path, not a reference to the thing.**

A reference proves someone *wrote* code that would consume the thing. Only a call path proves
something *does*.

**The runnable test.** Before concluding a field, column, config key, or contract is load-bearing,
find the function that reads it and check who imports that function:

```bash
rg -n "<functionName>" src/ scripts/ --glob '!**/__tests__/**'
```

If the only hit is the definition line, it is not wired. That is exactly what settled §16:

```bash
$ rg -n "loadResolvedVisualSystem" src/ scripts/ --glob '!**/__tests__/**'
src/lib/brand/load-resolved-visual-system.ts:57:export async function loadResolvedVisualSystem(
```

One hit, and it is the `export function` line. (Two header comments in
`src/lib/brand/resolved-visual-system.ts` now also match, added by #562 to record this — read what
a hit *is* before counting it.)

For anything exported through a barrel or referenced dynamically, walk one more hop: repeat the
search on each importer until you reach a route handler, a job, a cron entry, or a UI component. If
the walk terminates in a test, you have found a contract with no supplier.

**Rank your evidence in this order, strongest last:**

1. A read site — weakest. Says only that code exists.
2. A read site plus a throw — *feels* strongest, is not. A throw proves the author expected the
   field; it proves nothing about execution.
3. A passing unit test — no stronger. See below.
4. **The importer list terminating in a live entry point — decisive**, for the question this
   ladder asks.

That question is "**is this read reached?**", and the ladder is complete for it and for nothing
else. Three adjacent questions look like this one and take different evidence, so name which you are
answering before you climb:

- *Does anything ever satisfy the condition the live caller keys on?* A path can be wired and have
  zero production executions — see the pre-fill note under Why This Matters, and record **what
  would arm it** beside any "wired" finding.
- *Which code path produces the state that value is in?* Readers cannot answer this at any rung.
  Grep the **write** sites of the columns, excluding tests, and trace each to an entry point:
  [a fixture that constructs a state never names the path that produces it](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md).
- *What downstream behaviour silently degrades when this write never happens?* The ladder is
  entirely read-side, and answering it can point the wrong way: an importer walk on a stamping
  helper with no callers returns the definition line alone — correct, and it argues for **deleting**
  the helper when the right move was **wiring** it, because no rung asks what depends on the write.
  In ENG-404 a confirmation timestamp nothing wrote left a comparator returning `0` for every pair,
  so a documented "keep the most recent" cap silently became "keep whatever order the object
  iterates in":
  [a comparator keyed on a field nothing writes returns a plausible wrong order](a-comparator-keyed-on-a-field-nothing-writes-returns-a-plausible-wrong-order.md).

**Zeroth-order rule: check whether the question was already answered.** Before re-deriving a
settled-looking answer from the code, grep `docs/plans/` and `docs/solutions/` for the decision. The
§16 question had a committed requirement (`R1`, above) that named the twelve survivors exactly;
searching for `banned_beats` would have surfaced it in one command. Re-derivation is not free — it
re-opens decisions whose rationale is no longer in the code.

**Second-order rule: a module header citing a shipped ticket number is not evidence of wiring.**
`src/lib/brand/resolved-visual-system.ts:1-7` opens "ENG-194 — canonical visual-system contract…
the deterministic boundary between brand evidence and every later renderer." That reads like live
architecture. ENG-194 was designed, built, documented in `CLAUDE.md` and `docs/ARCHITECTURE.md`, and
never connected. Ticket numbers, "canonical", and confident architectural prose survive in a tree
whether or not the code they describe ever runs.

**Third-order rule: repo instruction files can encode aspiration as fact.** `CLAUDE.md` and
`docs/ARCHITECTURE.md` are written at design time and rarely revisited when a plan stalls. Treat a
claim in either as a *hypothesis about the code*, verifiable by the same importer walk. When the
walk disagrees, the code wins and the instruction file gets corrected in the same change — #562
corrected both.

**Fourth: a green unit test is not a supplier.** `load-resolved-visual-system.test.ts:22-29`
hand-builds a `section_16` fixture with all six field keys. Those tests still pass today against an
input the shipped spec can no longer produce. As the module header now puts it
(`src/lib/brand/resolved-visual-system.ts:27-30`): "They are a unit test of a contract, not evidence
that the contract has a supplier."

**Make the answer executable rather than re-deriving it.** ENG-241 encoded the rule as a map from
every surviving field to the code that reads it:

```ts
// src/lib/clients/editorial-guideline-schema.ts:611-635
export interface WiredFieldEvidence {
  /** Which consumer reads it. */
  readonly via: 'generation_view' | 'confirmed_facts' | 'human_review' | 'research_ranking'
  /** `file:symbol` of the code that performs the read. */
  readonly readBy: string
}
```

The doc comment above it (`:608-609`) states the constraint plainly: "`readBy` must name a symbol
something ACTUALLY CALLS. §16 was cut precisely because its reader had no caller — a read site
inside unshipped code looks identical to a live one in a grep."

The test asserts spec keys and evidence keys cover each other **in both directions**
(`__tests__/lib/clients/editorial-guideline-schema.test.ts:97-102`) — one direction alone would let a
deleted field keep stale evidence, or a new field slip in with none. A further assertion
(`:145-159`) pins the spec equal to `GENERATION_VIEW_FIELD_KEYS`, so a retained field must also
reach the agent. The map cannot pass by being edited to agree with itself, because agreeing requires
naming code.

**Finally, ask the domain question alongside the grep question.** "Who owns this concept in the
system?" finds duplicate storage that "what reads this key?" cannot. §16 fell to *visual identity
already lives on the brand kit*, not to a search result.

## Why This Matters

**A grep answers a different question than the one you asked.** You ask "is this used?"; `rg`
answers "does the string appear?". The gap between those is where unshipped code, dead branches,
and abandoned designs live — and it widens with every half-finished cluster a codebase accumulates.

**In this area, unwired is the norm rather than the exception.** A five-agent audit of PRs #511–#534
on 2026-08-06 found the same shape repeatedly (session history): **0 of 126** lens versions carried
operator-confirmed writer constraints, so two of four lens rules were inert by data; the "derived
from this lens" provenance heading had **never once rendered in production**; and the anti-slop
`detectOnly` chain had **no production caller passing `lensConstraints` at all** — the `SeamContext`
had no field for it. An instrumented trace on 2026-08-04 measured **122 guideline fields, 74
populated, 0 reaching any prompt** (session history). Against that base rate, "built, tested, imported by nothing" is
the house pattern in `src/lib/brand/`, and a wiring claim there deserves *more* scepticism than
elsewhere, not less.

**But inert-by-data is a fact about today's rows, not a safety property.** On 2026-08-17 a single
operator confirmation on exactly that field group flipped the data and armed a code path that had
never executed for any client, destroying three articles — the fleet went from zero armed to one
armed with one click, and back to zero when it was reverted. The importer walk this document
prescribes terminates at a *live caller* in that case, so its own test correctly reports "wired";
the missing half is that no row satisfied the caller's condition. When the honest answer is "wired,
but nothing has ever entered it", record **what would arm it** beside the finding — and treat a path
with zero production executions as unproven rather than dormant. See
[`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md).

**The false-positive is silently expensive and effectively permanent.** Had §16 been retained, six
visual-identity fields would have stayed on an operator form that a human fills in once per client,
duplicating a vision pass the ingest already performs. Nobody would ever have removed them: each
subsequent audit would find the same read, the same throw, and the same instruction file, and reach
the same wrong conclusion. Unshipped code that looks wired is self-preserving.

**The strongest-looking evidence was the most misleading.** A `throw` reads as a hard dependency
because that is what a `throw` is *for*. Confidence in this class of judgement is anti-correlated
with the evidence's actual weight — a bare read invites a second look, whereas a read plus a throw
closes the question.

**Instruction files amplify the error rather than catching it.** `CLAUDE.md:41` did not merely fail
to prevent this; it primed the wrong conclusion, in the file most likely to be read first and
trusted most. Documentation drifts toward the plan, not the tree.

**This is a review-shape lesson, not only a search-technique one.** The error survived a
self-review and fell to a domain question about ownership. Structural searching and domain reasoning
fail on different things; running only one leaves a blind spot the other would have covered.

## When to Apply

Apply this whenever a decision turns on *whether something is used*:

- **Deleting a field, column, config key, endpoint, or feature flag.** Especially in bulk. ENG-241
  had to answer the question ~122 times; a heuristic that is 95% right still yields several
  permanent false keeps.
- **Judging a "hard dependency."** Any time a read is guarded by a throw, a required type, a
  non-null assertion, or a schema `required` — the guard is about the author's expectation, not
  about execution.
- **Reading a `CLAUDE.md`, `ARCHITECTURE.md`, or ADR claim that code "must" do something.** "Must"
  is intent. Verify with the importer walk before you build on it, and correct the file in the same
  change when it turns out to be false.
- **Encountering a module header that cites a ticket number and describes canonical architecture.**
  Check whether that architecture shipped. `resolved-visual-system.ts` read as live for months.
- **Finding two places that appear to store the same concept.** One of them is probably an
  unshipped copy. Ask which one has a live reader before asking which one is "correct".
- **Before treating a passing test suite as proof a code path is exercised in production.** Fixtures
  are hand-built; they outlive the schema that used to produce them.

It does **not** apply to code you are about to wire up deliberately, or to genuinely dynamic
dispatch (registries, string-keyed handler maps, reflection) where the importer walk under-reports —
there, trace the registration site instead, and say so rather than claiming the search was
conclusive.

## Examples

### The misleading evidence: a read plus a throw

```ts
// src/lib/brand/resolved-visual-system.ts:213-219
const section16 = input.guideline.jsonPayload.sections?.section_16 as
  | { fields?: Record<string, { value?: unknown; marker?: string }> }
  | undefined
const fields = section16?.fields
if (!fields) {
  throw new Error('Approved guideline is missing section_16')
}
```

Followed by five concrete field reads (`:221`, `:243-246`), plus a sixth one layer up:

```ts
// src/lib/brand/load-resolved-visual-system.ts:154-157
const approvedTypography = approvedFieldString(
  guideline.json_payload,
  'section_16.typography',
)
```

Note the asymmetry that would have made a runtime probe inconclusive too: the resolver **throws** on
a missing §16, while `approvedFieldString` (`:207-216`) returns `''` and continues. The same
deleted section produces a hard failure on one path and a silent degradation on the other.

Backed by the repo's own instruction file at the time:

```
CLAUDE.md:41 @ 25cbfb90~1
- **Visual generation must consume `loadResolvedVisualSystem()`** (ENG-194) — never guess brand colours/fonts.
```

Verdict on this evidence: **keep §16**. Wrong.

### The decisive evidence: the importer list

```bash
$ rg -n "loadResolvedVisualSystem" src/ scripts/ --glob '!**/__tests__/**'
src/lib/brand/resolved-visual-system.ts:11:  * ⚠️ NOT WIRED, AND ITS INPUT NO LONGER EXISTS …
src/lib/brand/resolved-visual-system.ts:24:  * Whoever finally wires ENG-194 up: …
src/lib/brand/load-resolved-visual-system.ts:57:export async function loadResolvedVisualSystem(
```

Three hits: the definition, and two header comments #562 added to record this very finding. **No
call sites.** (At the moment the decision was taken the command returned one line — the definition
alone. The comments are the fix, not a caller; read what a hit *is* before counting it.) The only
importer anywhere in the tree:

```
src/lib/brand/__tests__/load-resolved-visual-system.test.ts:14
  import { loadResolvedVisualSystem } from '../load-resolved-visual-system'
```

Verdict: **§16 has no live reader**. Correct.

### Contrast with a path that really is wired

The same walk on the brand-kit path terminates in live entry points rather than a test:

- Write: `src/lib/ingest/store-visual-identity.ts:113-114` — `.from('brand_kits').update({ visual_identity: identity, … })`
- Read 1: `src/lib/content/client-image-branding.ts:59` — `.select('visual_identity')`, inside
  `loadClientImageBranding` (`:42`), imported by `src/lib/brand/brand-identity.ts:39`
- Read 2: `src/lib/brand/brand-brief.ts:110` — `buildVisualBrief` consumes `palette`, `mood`,
  `photography_style`, `composition`, imported by `src/lib/automation/pipeline.ts:124`

Same concept, two storage locations. One had a supplier and consumers; the other had a throw and a
paragraph in `CLAUDE.md`.

### The rule, made executable

```ts
// src/lib/clients/editorial-guideline-schema.ts:608-609
 * `readBy` must name a symbol something ACTUALLY CALLS. §16 was cut precisely because its reader
 * had no caller — a read site inside unshipped code looks identical to a live one in a grep.
```

```ts
// src/lib/clients/editorial-guideline-schema.ts:485-486 (2 of 15 entries)
'section_3.banned_beats': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
'section_4.ignore_regions': { via: 'generation_view', readBy: 'editorial-guideline-generation-view.ts:GENERATION_VIEW_FIELD_KEYS' },
```

```ts
// __tests__/lib/clients/editorial-guideline-schema.test.ts:97-102
it('names a reader for every field it carries, and carries every field it names', () => {
  // Both directions. One direction alone would let a deleted field keep stale evidence, or a
  // new field slip in with none — and "no prompt or gate reads it" is the only admission rule
  // this document has left.
  expect([...specFieldKeys()].sort()).toEqual([...Object.keys(WIRED_FIELD_EVIDENCE)].sort())
})
```

### The corrected instruction files

*(Both files below were deleted by PR #718 on 2026-09-01; quoted here as historical evidence. The
live rule is `docs/engineering/critical-invariants.md:18`.)*

```
CLAUDE.md:41 @ HEAD
- **Brand visual identity comes from `brand_kits.visual_identity`** — never guess colours/fonts.
  ENG-194's `loadResolvedVisualSystem()` is UNWIRED and now throws (it reads a §16 that ENG-241
  deleted); do not wire it as-is — see `docs/ARCHITECTURE.md`.
```

```
docs/ARCHITECTURE.md:1094-1102
> **⚠️ SUPERSEDED BY ENG-241 (2026-08-10). Do not wire `loadResolvedVisualSystem()` as written.**
> … Its own unit tests stay green because they build §16 payloads by hand rather than from the
> shipped spec — a read site is not a call path.
```

The design intent in `docs/ARCHITECTURE.md` is retained deliberately — per-token provenance and
confidence are still worth having. What was removed is the claim that a named entry point is the
thing to call. Whoever finishes ENG-194 should point it at `brand_kits.visual_identity`, not restore
a §16.

## Related

- [A registered rule is not a rule that can act](./a-registered-rule-is-not-a-rule-that-can-act.md)
  — the nearest neighbour, and the complement. That doc covers a symbol that *is* reached but cannot
  act (a downstream selector drops it, or its flags default off). This one covers the simpler case
  it does not name: the symbol has no live caller at all, so a reference to it is evidence of
  nothing. Together: **registered-but-gated-off** vs **never-called-at-all**.
- [Structural test guards that match the import, not the call](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the identical epistemic error one level down: a guard regex matches the import statement, so
  deleting the call leaves the test green. Supplies the negative-control technique — neutralise the
  call while keeping the import — that proves a wiring claim rather than asserting it.
- [Intel pipeline source-verification audit](../architecture-decisions/intel-pipeline-source-verification-audit.md)
  — prior art for this exact class, found by this exact method: an entire verification chain
  "imported nowhere", including the only generator enforcing a minimum-source floor. It recorded
  the finding without generalising it into a rule; this doc is that generalisation.
- [A proxy predicate becomes a silent no-op when the schema grows](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)
  — the sibling learning from the same ENG-241 work, and a **different** defect. Do not collapse
  them: that one is a live write path that silently does nothing; this one is evidence about wiring
  that was misread.
- [Gate evidence must be about the exact thing being gated](./gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — the parent principle. §16's retention was nearly cleared by evidence about a *read* when the
  decision turned on a *call*.
- [Deriving from a constant proves provenance, not truth](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md)
  — the same shape of inference error one step over, and it explains why the resolved-visual-system
  unit tests stayed green throughout.
- `docs/ARCHITECTURE.md` § "Resolved Visual System (ENG-194)" — the concrete case and the correct
  replacement path. **Partially stale**: the superseded banner is correct, but the imperative body
  beneath it still instructs generation code to consume `loadResolvedVisualSystem()`.
- `docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md:166` (R1) — the committed
  requirement that had already named the twelve survivors, four days before ENG-241 re-derived them.
