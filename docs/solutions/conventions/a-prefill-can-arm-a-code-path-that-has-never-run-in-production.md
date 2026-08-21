---
title: "A pre-fill can arm a code path that has never run in production — one of the five fields it fills is not a value, it is a capability switch"
date: "2026-08-17"
category: "conventions"
module: "src/lib/clients/lens-writer-constraints.ts, src/lib/automation/pipeline.ts, src/components/clients/WriterConstraintsCard.tsx"
problem_type: "convention"
component: "service_object"
severity: "critical"
applies_when:
  - adding a pre-fill, default, suggestion, or extraction to a form whose one submit writes a whole field group
  - a field group is read all-or-nothing, so populating any member of it also flips the coverage/mode value the group carries
  - "a downstream `if (config.someRequirements)` gates an entire arm — presence of a value IS the feature flag, and nobody wrote a flag"
  - a code path has zero production executions and you are about to make it one click away for an operator acting correctly
  - a repair arm's failure branch throws rather than degrades, so arming it converts a soft violation into a destroyed artefact
  - an acceptance gate is satisfiable only by a repair strategy the repair prompt never names
  - asserting a capability is live fleet-wide — count the armed rows, not the deployed code
symptoms:
  - "Runs fail with `Article could not be generated to the approved requirements without changing verified claims` and nothing is saved — the article is discarded, not degraded or flagged"
  - "Three consecutive production runs (`218aab5f`, `f17cd33c`, `80d8cd52`) fail for one workspace inside 8 minutes, and that `skip_reason` has exactly 3 occurrences in the entire `runs` table, ever — zero before, zero since"
  - "The operator's last action was 17 minutes earlier and looked entirely correct: confirming numbers the UI had extracted from the client's own §15 (\"no paragraph exceeds 48 words\")"
  - "Across all 9 confirmed master lens versions, `armed_complete = 0` — every one reads `legacy`, so the failing validator has never executed for any other live client"
  - "The revert is asymmetric and surgical: nulling only the five migrated columns restores `legacy` while the confirmation timestamp, the 600/800 word band and the 20-word sentence cap all stay in force"
tags: [writer-constraints, capability-switch, prefill-affordance, all-or-nothing-field-group, never-executed-path, enforcement, master-lens, delayed-causality, eng-326]
related_components:
  - "src/lib/clients/lens-writer-constraints.ts:747-883 — readConfirmationFromRow. Now TWO all-or-nothing groups: the five migrated fields (`legacy` vs `complete`, mixed → throws) and, since §15 U9 / ENG-317, the article word band at :814-842 — mixed → NO BAND, deliberately not a throw"
  - "src/lib/clients/lens-writer-constraints.ts:697-700 — the only place `resolved.articleRequirements` is ever populated"
  - "src/lib/clients/lens-writer-constraints.ts:189-197 — `confirmingWouldArmArticleBand`, the SECOND arming predicate (ENG-317, PR #624), beside `confirmingWouldArmRequirements`"
  - "src/lib/automation/pipeline.ts:1766-1940 — the armed validate → repair → re-validate arm (gate at :1784). Its terminal throws were removed by ENG-326 (PR #596); every path now records a status and saves the piece"
  - "src/lib/content/article-requirements.ts:235-238 — readerFacingProseIsPreserved, the acceptance predicate"
  - "ENG-326 (shipped 2026-08-17, PR #596) — the fix; see an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md"
---

# A pre-fill can arm a code path that has never run in production

All line references are on **`origin/main`** and were verified there — every file this document cites
(`lens-writer-constraints.ts`, `pipeline.ts`, `article-requirements.ts`) is merged, and the arm
described below is live. Production figures were re-queried on 2026-08-17.

> **Reading note:** the short hex strings below — `c662e7ca`, `218aab5f`, `f17cd33c`, `80d8cd52` — are
> **database ids** (one workspace, three `runs` rows), not commit SHAs. A claims validator will flag
> them as unresolvable commits; that flag is expected.

**Status: FIXED, 2026-08-17 evening (PR #596).** This documents the diagnosed live incident and the
mitigation that disarmed it on the day. The arm no longer throws — every outcome now saves the piece
and records a status — and the "do not press Confirm constraints" protocol below is **retired**. How
the fix was built, and the three constraints it had to satisfy, is
[an advisory flag must be structurally prevented from becoming a gate](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md).
Everything below describes the incident as it stood that morning; it is kept in the present tense of
the incident deliberately, because the mechanism it teaches — presence as a switch — is unchanged.

## Context

A writer-constraints card was given a pre-fill that reads a client's own editorial guideline (§15)
and puts their stated numbers in the boxes. It exists for a measured reason, stated in
`src/lib/clients/guideline-countable-limits.ts`: Daman Markets' §15 says sentences stay under 20
words while their confirmed constraint said 25, so the enforcement loop was actively rewriting their
prose to *violate* the client's own guidance.

`prefillFromExtraction` (`src/lib/clients/lens-writer-constraints.ts:893`) lets those stated limits
outrank the lens regex extraction. For Daman it worked exactly as designed: the paragraph-words box
pre-filled with **48**, from a real §15 line — *no paragraph exceeds 48 words*. Correctly read,
correctly attributed, correctly displayed. The comment beside it is even right on its own terms:

> It still only PRE-FILLS. Nothing here is in force until a person confirms it.

**That sentence is true about the value. It is false about the mode.**

And since ENG-317 the same pre-fill fills a SECOND switch: `articleMinWords` / `articleMaxWords`
from the client's stated §15 (`:923-924`). It refuses a house default for them, for this doc's
reason — "filling one in would hold a client to a word cap they never agreed to, on a gate that
refuses publishing" (`:920-922`).

## What happened

| Time (UTC) | Event |
|---|---|
| 07:04:10 | Operator clicks **Confirm constraints** on Daman Markets, workspace `c662e7ca`. Values correct. |
| 07:20:58 | Run `218aab5f` — article generated, then thrown away. `status = failed`. |
| 07:24:21 | Run `f17cd33c` — same. |
| 07:28:56 | Run `80d8cd52` — same. |

All three carry the identical `skip_reason`:

```
Article could not be generated to the approved requirements without changing verified claims
```

Re-verified against production: that string has **exactly three occurrences in the entire `runs`
table**, all inside those eight minutes, all workspace `c662e7ca`. Zero before. Zero since.

**Sixteen minutes and forty-eight seconds** separated the click from the first destroyed run. The
click produced a green *"Writing constraints confirmed"* toast; the failures arrived later, in a
different surface, as three unrelated-looking failed runs. Nothing in the operator's field of view
connected them.

## Guidance

### The mechanism: one button to a throw, in five links

**1. The confirm button writes five migrated fields as a group.** `handleSubmit` in
`src/components/clients/WriterConstraintsCard.tsx` POSTs `max_paragraph_words`,
`opening_summary_enabled`, `opening_summary_bullet_count`, `opening_summary_max_words_per_bullet`
and `research_posture` together, from one button, in one request.

Since ENG-317 (PR #624, 2026-08-20) that same request also carries `article_min_words`,
`article_max_words` and — when the page threads it — `target_article_words`
(`WriterConstraintsCard.tsx:702-724`). One button now writes THREE independently-read groups, two
of which are arming switches. The mechanism below is unchanged; the count is not.

**2. The reader treats those five as one all-or-nothing group.** `readConfirmationFromRow`
(`src/lib/clients/lens-writer-constraints.ts:747-883`) collects them into `migratedValues` and
branches on the *group*, not the members: all five NULL → `confirmationCoverage: 'legacy'`; all five
present and well-typed → `'complete'`; mixed → **throws**.

**3. `complete` coverage populates `articleRequirements`** — `lens-writer-constraints.ts:697-700`:

```ts
if (parsed.confirmationCoverage === 'complete') {
  resolved.articleRequirements = toArticleRequirements(parsed)
  resolved.researchPosture = parsed.researchPosture
}
```

Nothing else in the file sets that field.

**4. The pipeline gates an entire enforcement arm on that field being truthy** —
`src/lib/automation/pipeline.ts:1784`:

```ts
if (isScalarArticleTextFormat && writerConstraints.articleRequirements) {
```

Inside (`:1704-1806`): validate, and on violations call a model to repair, then re-validate and judge
the repair. Every failure path in this arm ends in `throw` (`:1713`, `:1754`, `:1798-1802`) — and a
throw here destroys the run, because it fires before anything is persisted.

**5. Therefore `writer_max_paragraph_words` is not a value, it is a switch.** Nothing about the
number 48 turns on the arm. Its **presence** does. A field the card renders as an ordinary numeric
input, pre-filled from the client's own document, is the arming lever for a production code path
whose failure mode is discarding the article. There is no separate consent for that path, no second
confirmation, and no copy on the card that mentions it.

### Why the repair failed: satisfiable only by a strategy the prompt never names

This is the part most easily got wrong, including in the first draft of this document, so state it
precisely.

The arm accepts a repair only if — among other conditions — `readerFacingProseIsPreserved`
(`src/lib/content/article-requirements.ts:235-238`) holds:

```ts
return openingSummaryClaimsArePreserved(before, after)
  && residualReaderFacingClaims(before) === residualReaderFacingClaims(after)
```

`residualReaderFacingClaims` **joins** reader-facing blocks before comparing, and the docstring at
`:232` says why: *"joining reader-facing blocks permits a paragraph split without permitting changed
words."*

So for an over-long **paragraph**, the gate is **not** unsatisfiable. A pure split — same words, one
extra paragraph break — passes the gate *and* clears the violation, since both halves fall under the
cap. The test suite confirms both directions exist: of nine assertions on this predicate, seven assert
`false` on changed words, and two assert `true` — *"allows paragraph re-wrapping when existing
summary bullets remain exact"* (which splits a 46-word paragraph in two) and *"allows a missing
summary to be extracted from distinct body sentences"*. Both passing cases preserve every word.

The trap is that **the repair prompt never asks for a split.** `articleRequirementsRepairPrompt`
(`pipeline.ts:212-246`) states the cap and says *"Change only what is necessary to satisfy the
approved article requirements."* A model told to bring a 60-word paragraph under 48 words shortens
it. Shortening changes words, `residualReaderFacingClaims` differs, and the arm throws. In
production the model went 0 for 3.

**Contrast with length, where the repo's own "by construction" claim is correct.** A 1,100-to-800-word
cut *cannot* be done by splitting, because splitting removes no words. That is why the same repository
already routes §15 length violations away from this arm — `article-requirements.ts:249-257`, which
ENG-326 rewrote rather than deleted:

> Routing a length violation into `validateArticleRequirements` would send it to the repair arm
> above, and that arm gates on `readerFacingProseIsPreserved` — byte-identical reader-facing prose.
> A 1,100-to-800-word cut cannot preserve prose by construction, so every length repair would fail
> that gate. When this was written that meant the piece was DISCARDED. ENG-326 ended the discarding,
> so the cost has changed rather than disappeared: every over-length article would now be saved
> carrying a permanent `repair_failed` flag that no repair could ever clear, which makes the flagged
> queue unworkable and tells an operator nothing they can act on.

The distinction matters for the fix: paragraph-word repair needs a prompt that says *split, do not
rewrite*, or a comparator that pins claims while freeing wording. Length repair needs a different
home entirely, which it already has.

### The fleet fact that makes this severe

Re-verified on production over `lens_versions`:

| Confirmed versions | armed (`complete`) | `legacy` |
|---|---|---|
| 9 | **0** | 9 |

Every confirmed lens version in the fleet is `legacy`. `validateArticleRequirements` has **never
executed for a live client** — except during the seventeen minutes of this incident. The arm is
production code with no production history, and after the pre-fill shipped it was one click away for
every client on the platform.

The pre-fill did not create the trapdoor. It carpeted the floor in front of it, put a correct number
in the box, and made stepping on it the obviously right thing to do.

### Why it was missed — and this is the uncomfortable part

The hazard was written down, correctly, **three times before it fired**:

1. **The plan, KTD3**: *"`readerFacingProseIsPreserved` requires exact equality of reader-facing
   prose … which a rule repair can never satisfy."* — correct about a *wording* repair, and the
   reason the §15 comparator was built fresh rather than borrowed. But note that "can never satisfy"
   is an overgeneralisation the predicate's own test suite contradicts: two of its cases pass. The
   imprecision mattered. A gate believed to be *universally* unsatisfiable reads as obviously broken
   and someone eventually fixes it; a gate that is unsatisfiable *only for the strategy the prompt
   elicits* reads as merely strict, and survives.
2. **`article-requirements.ts:249-257`**, quoted above, written in the same body of work — diagnosing
   the throw precisely and routing the *new* §15 length check around it.
3. **A plan review the same day** flagged the pattern being re-introduced into a new unit, and the
   correction was, again, to give the new check its own non-discarding repair path.

Each time, the response was to route the *new* code around the trap. **Nobody disarmed the trap**, and
in the same week an affordance shipped that made walking into it one click.

There is also a prevention rule already in this corpus that names it exactly —
[a relative acceptance rule must pin the frame, not just the threshold](a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md),
*"When to Apply"* item 4: **"Prove the gate does not refuse the repair it exists to permit — one test
per direction."** The article-requirements arm had no test of a repair actually surviving the arm; PR
#596 added that pair (a split repair is accepted, a reworded one is refused).

Two conditions kept it invisible:

- **No stated coupling.** Nothing on the card, in the route, or at `lens-writer-constraints.ts:697-700`
  says "populating these five fields switches on a checker that can discard articles." The coupling is
  visible only by reading `pipeline.ts:1784` and asking what sets its predicate.
- **No production signal.** With zero armed rows fleet-wide, every test, dogfood and production run
  took the `legacy` branch. **The arm was green because it was unreachable, not because it worked.**

### The mitigation, and why it was surgical

The revert set only the five migrated fields back to NULL on the affected lens version. Coverage falls
back to `legacy`, `articleRequirements` is never populated, `pipeline.ts:1784` is false, the arm is
dark again.

What survived, deliberately:

- **The confirmation timestamp**, still 07:04:10. The operator's attestation is real and was not
  erased; that timestamp plus the original four voice rules is exactly a valid legacy confirmation.
- **The article word band (600/800) and the sentence cap (20).** The band is read as its own
  independent group and rides on any coverage including legacy — `lens-writer-constraints.ts:691-696`
  says so, with the reason: making the band wait for a `complete` confirmation would silently check
  nothing.

The same all-or-nothing grouping that built the trapdoor is what made the revert clean: because the
five are one unit, nulling all five is a total mode change with no mixed state — and because the band
is a *different* unit, it was untouched.

### The contrast worth staring at: two checks, one function, opposite failure semantics

As it stood on the morning of the incident (**since reconciled** — see below):

| | Article-requirements arm | §15 compliance |
|---|---|---|
| Arming | Only on `complete` coverage — a mode flip | Any coverage, legacy included |
| Repair fails | `throw` → run failed, article destroyed | Keeps the original body, records a `violated` verdict |
| Check itself throws | no catch — it ends the run | outer catch records `judge_failed` and publishes |
| Cost of a bad hour | An article | A record |

The §15 block states its own contract at `pipeline.ts:1958-1961` (its middle clause was rewritten by
ENG-326, once the other arm stopped throwing):

> NOTHING IN THIS BLOCK MAY END THE RUN (R11). The article-requirements arm above now shares that
> disposition; this one keeps the original body and carries a `violated` verdict forward… a judge
> outage costs a record, never an article.

The newer check knew the rule and stated it in prose. The older arm a hundred lines above it violated
the rule, and for six weeks nobody reconciled them — three written diagnoses each routed the *new* code
around the trap instead. PR #596 finally reconciled them: both arms now record a status and save the
piece, and the right-hand column above describes both.

## When to Apply

1. **In a group of fields written by one button, find the capability switch.** Ask of each member:
   does its *presence* — not its value — change a mode, arm a checker, or select a code path?
   `writer_max_paragraph_words` looks like a number and behaves like a feature flag. If a group has
   such a member, it is not a set of values; it is a value set plus a switch, and the switch needs its
   own consent, its own copy, and its own test.
2. **Trace what a button ENABLES, not just what it stores.** For any new pre-fill, default, nudge, or
   improved affordance: follow the written column to every consumer predicate — grep the column, then
   the resolved field, then read each `if` that mentions it — and ask what happens on that path's
   *failure*, not its success. Reading only the code you wrote is how a display-layer change ships a
   runtime one.
3. **A better affordance over an unchanged trapdoor is a net regression.** Before the pre-fill,
   entering the armed path required an operator to type a number nobody had suggested — a de facto
   barrier. Making the correct value easy to confirm removed the barrier without touching what lay
   beyond it.
4. **Zero production executions is a red flag on a code path, not a green one.** Count the armed rows,
   not the deployed code. Before shipping anything that raises the probability of entering such a
   path, treat it as unproven and read its failure modes end to end.
5. **A repair that cannot repair must keep the original and record the failure — never throw.** Any
   acceptance gate on a model repair must be satisfiable by a repair the prompt actually elicits. If
   the only passing strategy is one the prompt never names, the gate is a trap wearing a guard's
   clothing — and the only remaining question is how expensive its failure is. Make the fallback "keep
   the original body, write the violation to the record."

**And the rule this incident is really about:** writing down why *your* path avoids a trap is half the
work. The other half is checking which existing paths are still in it. Three written diagnoses of this
gate bought nothing, because each one routed new code around a hazard it left armed.

## The fix that shipped

**ENG-326, merged the same evening as PR #596.** Two of the four options below were taken, and the
remaining two were deliberately not:

- **Taken — the arm keeps the original and records, like §15.** Every former throw site now assigns
  one of `passed | repaired | repair_failed | unchecked` and the piece is saved either way.
- **Taken — the repair prompt asks for a paragraph *split* rather than a rewrite.** Sound in argument,
  and still **unproven in production**: the first live run's repair never touched the offending
  paragraph at all (ENG-337).
- **Not taken — replacing the byte-identity predicate** with the wording-free comparator. Loosening a
  comparator to make repairs pass is its own documented failure mode; save-and-flag gets the same
  outcome without paying in lost detection.
- **Not taken — decoupling arming from the field's presence.** The switch remains a presence, and is
  now handled at the point of consent instead: the card discloses what confirming starts enforcing and
  takes a separate acknowledgment before newly arming a client.

  **ENG-317 (PR #624, 2026-08-20) ran the same play a second time on this card**, which is the
  strongest evidence the rule holds: the confirmed word band is its own switch, so it got its own
  predicate (`confirmingWouldArmArticleBand`) and its own second tick, stacked rather than merged —
  *"Two consequences, two ticks. Folding the band into the structure acknowledgment would put one
  checkbox in front of two different behaviours, which is how a consent prompt becomes a formality"*
  (`WriterConstraintsCard.tsx:418-420`). The same PR **deleted** the consequence panel's blanket
  "and nothing is blocked from publishing", because a confirmed band falsifies it, and kept the band
  *suggestion* outside the draft so an unrelated confirm cannot write a band nobody chose.

  The operator runbook for this button, `docs/runbooks/writer-constraints-confirmation.md`, said
  confirming "never gates anything" until 2026-08-21 — false for the structure checker since this
  incident and for the word band since ENG-317. It was corrected in the same change that added this
  paragraph; its "which clients are confirmed" SQL now carries a scope note saying it answers yes/no
  only and cannot tell `legacy` from `complete`, nor say which clients have a band armed.

**The protocol is retired.** "Do not press Confirm constraints on any client" no longer applies —
Daman Markets was deliberately re-armed on 2026-08-17 at 17:45 UTC, with the migration applied to
production first, and the next generation completed and saved a flagged article where three had died
that morning.

How the fix was built — and the three constraints that made it more than "stop throwing" — is
[an advisory flag must be structurally prevented from becoming a gate](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md).

## Related

- [`a-gate-that-refuses-the-repair-it-licenses.md`](../logic-errors/a-gate-that-refuses-the-repair-it-licenses.md)
  — the same abstract shape on a **different** gate (the constraint-enforcement loop's furniture-parity
  comparator), and the contrast was the point: that doc's central fail-safe premise — *a refusal costs
  only a wasted pass, because the original ships* — was **false** on this arm, which threw. PR #596 made
  it true here too. The rule the contrast taught survives the fix: check a gate's fail-safe argument
  against the *caller's* failure branch, not the gate's.
- [`a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md`](a-relative-acceptance-rule-must-pin-the-frame-not-just-the-threshold.md)
  — already carries the rule that would have caught this ("prove the gate does not refuse the repair it
  exists to permit — one test per direction"). This arm is its unswept counter-example.
- [`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md)
  — the general form of this doc's fleet check. Where "count the armed rows, not the deployed code" is
  stated here as a risk heuristic for one incident, that doc separates it into three questions with
  three kinds of evidence: does the reader classify the state (tests), which paths write it (a
  write-site grep), and who is in it today (a production query).
- [`a-read-site-is-not-a-live-caller.md`](a-read-site-is-not-a-live-caller.md)
  — supplies the base rate this incident inverts: it records the same field group as inert by data. The
  corollary it does not state is the dangerous one — **inert-by-data is not a safety property**, because
  one row write turns a never-executed path into a live destructive one.
- [`a-registered-rule-is-not-a-rule-that-can-act.md`](a-registered-rule-is-not-a-rule-that-can-act.md)
  — the mirror image on this same surface: that doc guards the direction where a rule looks live but is
  inert; this one guards the direction where an affordance switches an inert rule on.
- [`a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md`](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)
  — the other "presence/absence standing in for a semantic state" failure on this client-lens surface.
- [`narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md`](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md)
  — a pre-emptive warning about the tempting fix. Loosening the prose-parity predicate until repairs
  pass is exactly the move that deleted detection there. Prefer a different comparator over a looser one.
- [`a-hash-that-binds-two-seams-must-be-tested-across-both.md`](a-hash-that-binds-two-seams-must-be-tested-across-both.md)
  — written the same day on the same §15 feature, and the negative data point for its closing rule: the
  article-requirements arm was never staged check-before-block, so its first three production
  executions were also its first three destroyed articles.
- [`a-repair-layer-is-a-liability-on-a-judge.md`](a-repair-layer-is-a-liability-on-a-judge.md)
  — the sibling repair path on the same surface, found the same week, with the opposite harm.
- Plan: `docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md` (KTD3, KTD9).
