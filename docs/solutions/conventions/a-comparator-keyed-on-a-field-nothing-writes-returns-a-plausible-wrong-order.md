---
title: "A comparator keyed on a field nothing writes returns a plausible wrong order — the cap still kept 15, they were the wrong 15"
date: "2026-08-25"
category: "conventions"
module: "src/lib/clients/confirmed-facts-resolver.ts, src/lib/clients/company-facts.ts, src/lib/clients/editorial-guideline-saver.ts"
problem_type: "convention"
component: "service_object"
severity: "high"
applies_when:
  - "you found a field nothing in production writes, and you are about to decide whether it is dead code or a missing feature"
  - "you are adding an optional field to a type that an existing comparator, cap, dedupe, window, or filter already reads"
  - "you are reviewing a diff that adds `?? 0`, `?? ''`, `?? new Date(0)`, or a ternary default on a READ path"
  - "a comment or a doc claims 'most recent', 'highest scoring', 'closest match', or 'newest first', and you are about to trust it or test it"
  - "you are choosing where a server-owned stamp gets written, and more than one call site reaches the persistence function"
symptoms:
  - "the sort ran, the cap ran, the block rendered, the overflow note was accurate — and the surviving set was chosen by array position"
  - "`byNewestConfirmation` compared undefined against undefined for every pair and returned 0, so both sorts became the identity function"
  - "two green tests covered the exact behaviour that was broken, because each fixture hand-built the timestamp production never wrote"
  - "no error, no log line, no metric, and no stored column recording which facts the cap kept on any run"
tags:
  - "silently-does-nothing"
  - "plausible-wrong-answer"
  - "comparator"
  - "provenance"
  - "wiring"
  - "company-facts"
  - "writer-prompt"
  - "eng-404"
related_components:
  - "src/lib/clients/confirmed-facts-resolver.ts:75-80 — byNewestConfirmation, the comparator; :48-49 — the two caps it orders"
  - "src/lib/clients/company-facts.ts:192 — reconcileFactStamps, the producer that was missing; :165-176 — the in-code account of this defect"
  - "src/lib/clients/editorial-guideline-saver.ts:542 — the single reconcile call site, at the seam every guideline write passes through"
  - "src/lib/clients/company-facts-merge.ts — the research merge, which passes actor null: the write with no human behind it"
  - "PR #672 — merged 2026-08-25; 19 review defects, of which this was the one with an invisible consequence"
---

# A comparator keyed on a field nothing writes returns a plausible wrong order

## Context

ENG-404 (PR #672, merged 2026-08-25) shipped the company fact sheet: four editorial-guideline fields
holding researched claims about a real client company. Research writes each claim as
`INFERRED_NEEDS_VALIDATION`; a human confirms it, which writes `confirmed by AM`. Only confirmed
facts reach a prompt.

**The setup, in one paragraph, because the repo already documents this half three times over.** The
Confirm button sent the whole field back with one fact's marker flipped, through the generic
guideline save route, which stored the object verbatim. `confirmFact`, `editFact` and `deleteFact`
existed in `src/lib/clients/company-facts.ts`, were unit-tested, and had **zero production callers**,
so `confirmedBy` / `confirmedAt` / `confirmedByName` were never written by anything. For how to find
that shape — the importer walk, the write-site grep — read
[`a-read-site-is-not-a-live-caller.md`](a-read-site-is-not-a-live-caller.md),
[`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md),
and [`a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md`](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md).
This document is about what happened **downstream of** the missing write, which none of them covers.

The visible consequence was the one everybody would predict: no record of who vouched for a claim
about a real company, and a panel line (`· confirmed by X`) guarded on `confirmedByName` that
therefore never rendered for any client. Bad, and findable by asking "what writes this?".

### The consequence nobody looked for

`byNewestConfirmation` (`src/lib/clients/confirmed-facts-resolver.ts:75-80`) sorts on `confirmedAt`:

```ts
/** Most recently confirmed first; facts with no timestamp sort last but are not dropped. */
function byNewestConfirmation(a: CompanyFact, b: CompanyFact): number {
  const at = a.confirmedAt ? Date.parse(a.confirmedAt) : 0
  const bt = b.confirmedAt ? Date.parse(b.confirmedAt) : 0
  return bt - at
}
```

With every `confirmedAt` undefined, both sides take the `0` and the comparator returns `0` for every
pair. `Array.prototype.sort` is stable, so both sorts — per-field and across fields — became the
identity function.

That comparator is the ordering key for a cap: `MAX_CONFIRMED_FACTS = 15` and
`MAX_CONFIRMED_FACTS_CHARS = 2_400` (`:48-49`), under a header that states the intent —
*"Newest confirmations first: if the block has to be truncated, the facts a human most recently
vouched for are the ones most likely to matter."*

So the cap still kept fifteen facts. They were the wrong fifteen, selected by declaration order of
`COMPANY_FACT_FIELDS` and then by array position within each field. A sixteenth fact confirmed under
`milestones` this morning lost to fifteen under `products` confirmed months earlier, because
`products` is first in a `const` array.

The set of factual claims about a named client company that reached the writer's prompt — and from
there, published copy — was selected at random. Nothing threw. Nothing logged. The block rendered,
and it carried its honest overflow note: *"(N further confirmed facts not shown here — this list is
capped.)"* The output was well-formed, plausible, and wrong.

**The comparator was never the bug.** `git diff` over `confirmed-facts-resolver.ts` across the fix
changes one doc comment on an unrelated field. The sorting code is byte-identical before and after.
Its input had no producer.

## Guidance

When you find that nothing writes a field, the reflex is to ask **"does anything read it?"** — to
decide whether the field is dead and deletable, or live and must be filled. That question is
necessary and **not sufficient**, because it has two answers and the expensive case is a third one.

**Ask the second question: what silently degrades to a no-op when this value is always undefined?**

A comparator, a cap, a top-N, a dedupe key, a filter predicate, a `Math.max`, or a `since` watermark
that reads an unwritten field does not crash. It returns a plausible answer computed from nothing,
and every surface downstream consumes it exactly as it would consume a correct one.

The two failure modes are not equally loud:

- `fact.confirmedBy.toUpperCase()` throws a `TypeError` naming the line. Stack trace, 500, bug report.
- `bt - at`, both sides `0`, returns `0`. The list comes back in the order it went in, the caller
  reads it as "newest first", and nothing anywhere records that this happened.

A null dereference announces itself. Arithmetic on a coalesced zero does not.

**The defensive guard is what makes it silent.** `a.confirmedAt ? Date.parse(a.confirmedAt) : 0` was
written for a real case — one fact with no timestamp, which the comment says should "sort last but
not be dropped" — and it is correct for that case. What a per-item guard cannot distinguish is *one*
item missing the value from *every* item missing it. Whenever you add a `??` or a ternary default on
a read path, note which population you are defending against, and whether the code can tell them
apart.

**Put the write at the one seam every path goes through.** Stamping in the Confirm button, or in the
save route, would have left the other four `saveGuidelineInPlace` callers unstamped, and the fifth
one added next month too. `reconcileFactStamps` is called from inside the saver
(`src/lib/clients/editorial-guideline-saver.ts:542`) for exactly that reason. Enumerate the writers
before choosing where the stamp goes.

**Make the actor required, and make `null` mean something.** `actor` is a required parameter on
`SaveGuidelineInPlaceParams`, where `null` is a claim — "no human is behind this write" — rather than
an omission. The research merge passes it deliberately, and the reconciler refuses a confirmation
under a null actor. An optional parameter with no default is this same defect one level up:
production omits it, tests stub it, and the suite measures the stub.

**A server-owned stamp owes three behaviours beyond "write it":** discard whatever the client sent
(the stamps are the audit record, and a forgeable one is worth nothing); carry an existing
confirmation forward rather than re-attributing a colleague's vouch to whoever touched the form next;
and refuse a confirmation with no human behind it, or the machine can manufacture the very approval
the marker exists to record.

**What this adds over the comment in the code.** `src/lib/clients/company-facts.ts:165-176` already
narrates this defect, and per the 2026-08-09 convention that is where the *instance* belongs. The
comment serves someone already reading that file. This doc is for the person who is not: someone in
another module about to add an optional field that some distant comparator reads. The instance lives
in the code; the class of bug lives here.

## Why This Matters

**The fixture produced the state production never did.** The pre-fix suite had a test named for the
exact broken behaviour — *"keeps the most recently confirmed facts when it caps"* — and it passed,
because its fixture hand-built `confirmedAt` on every fact. A second test asserted `confirmedAt` by
calling `confirmFact` directly, a helper with no production caller. Two green tests, both fed by a
state nothing could produce.

**A plausible answer costs more than a crash.** A crash costs one failed request and names its own
line. A degraded comparator costs an unknown number of prompts, each of which looked fine, none
reconstructable afterwards — no column records which facts the cap kept on any given run.

**Blast radius is set by what the degraded value gates, not by how small the value looks.** A missing
optional string sounds cosmetic. This one decided which claims about a named third party entered a
prompt that produces published copy for that company — the same harm the confirmation marker exists
to prevent, reached through a sort function rather than through the marker check everyone was
watching.

**The obvious fix was wrong in both directions.** "Nothing writes it, so delete it" removes a
load-bearing field. "Nothing writes it, so the comparator is dead" removes the mechanism. The correct
fix touched neither and added the producer. A field with no writer is not evidence about the field —
it is evidence about the write path.

**Provenance was rigorous on one side of the same record and absent on the other.** The build
enforced *"no citation, no fact"* — a claim whose source URL the search did not return is discarded —
and the reviewers' attention went to whether the engine could forge a confirmed marker. Nobody asked
who confirmed it or when. The accepted requirement was written as **"value, citation, status"**; the
provenance of the confirmation was never part of it, so nothing in the build was ever measured
against it, and `byNewestConfirmation` is not mentioned once in the planning, review, or build
sessions. *(session history)*

**The framing chose the failure.** Facts were modelled as another guideline section rather than their
own resource, so persisting a confirmation *is* saving the guideline, and the generic save was the
only save in play — a dedicated confirm endpoint was never proposed or rejected. It also meant there
was no facts table with `confirmed_by` / `confirmed_at` audit columns to fall into by default.
*(session history)*

## When to Apply

- **A field, column, or config key turns out to have no production writer.** Before calling it dead,
  grep its read sites and evaluate each against `undefined`. Any read that yields a *usable value*
  rather than an error is a silent degrader.
- **You are adding an optional field to a type an existing comparator, cap, dedupe, window, or filter
  already reads.** The types will accept it; the ordering will quietly stop meaning what its name
  says.
- **You are reviewing a `?? 0` / `?? ''` / ternary default on a read path.** Ask which population it
  defends: one missing item, or all of them.
- **A helper's only importer is its own test file.** It is not merely unused — whatever it was
  supposed to write is unwritten, and something downstream is already reading the hole.
- **A comment or doc claims "most recent", "highest scoring", "closest match".** Verify the sort key
  is populated by a live write path before trusting it, and before writing a test that asserts it.
- **You are placing a server-side stamp.** Enumerate every caller of the persistence function first;
  the seam with the complete caller list is the only correct home.

It does **not** apply where the value is genuinely optional and the degraded behaviour is the
documented intent — a deliberately stable fallback order, say. Then say so at the point of use, so
the next reader need not re-derive whether the silence is correct.

## Examples

### The two failure modes, side by side

```ts
// Announces itself: one undefined and the request 500s with a stack trace naming the line.
const owner = fact.confirmedBy.toUpperCase()
//                             ^ TypeError: Cannot read properties of undefined

// Does not: src/lib/clients/confirmed-facts-resolver.ts:76-79
const at = a.confirmedAt ? Date.parse(a.confirmedAt) : 0
const bt = b.confirmedAt ? Date.parse(b.confirmedAt) : 0
return bt - at
// Every pair returns 0. sort is stable, so the list comes back in the order it went in,
// and the caller reads it as "newest first".
```

### What the cap actually kept

| Rank | What the comment promises | What ran |
|---|---|---|
| 1 | most recently confirmed | first confirmed fact under `section_20.products` |
| … | … | remaining `products`, then `key_people`, then `history` |
| 15 | 15th most recent | wherever the 15th slot fell in that fixed walk |
| cut | the oldest confirmations | everything under `section_20.milestones` |

Field order comes from `COMPANY_FACT_FIELDS`; order within a field from the array the research merge
writes. Neither has anything to do with when a human vouched for anything.

### The two assertions a reviewer should require

Neither is sufficient alone. Pre-fix, only the second existed — and it passed.

**1. The sort key is populated by the write path**, asserted on the output of the function production
actually calls, not by invoking a helper directly
(`src/lib/clients/__tests__/company-facts.test.ts`):

```ts
it('gives the prompt block a real ordering key — the cap is no longer arbitrary', () => {
  const stored = [fact({ id: 'a' }), fact({ id: 'b' })]
  const after = reconcileFactStamps(
    stored,
    stored.map((f) => ({ ...f, marker: FACT_CONFIRMED })),
    ACTOR,
    NOW,
  )
  expect(after.every((f) => typeof f.confirmedAt === 'string')).toBe(true)
})
```

**2. The cap keeps the newest, not merely N.** The weak version is
`expect(resolved.rendered).toBe(MAX_CONFIRMED_FACTS)` — a count assertion, which passes against an
arbitrary subset. The version with content names the survivors:

```ts
const resolved = resolveConfirmedFacts(payloadWith(many(20)))
expect(resolved.block).toContain('Fact number 19.')      // confirmed last
expect(resolved.block).not.toContain('Fact number 0.')   // confirmed first
```

**The gap that remains, stated honestly.** `many()` still hand-builds `confirmedAt`, and no test runs
the real `saveGuidelineInPlace` and then feeds its stored payload to `resolveConfirmedFacts`. The two
halves are joined by assertion 1 rather than by execution. That is enough to catch this defect
recurring — assertion 1 fails the moment the stamp stops being written — but it would not catch a
saver change that stopped calling `reconcileFactStamps` at all. That case wants an integration test
over the real seam.

## Related

- [`a-read-site-is-not-a-live-caller.md`](a-read-site-is-not-a-live-caller.md) — the importer walk
  that finds a zero-caller helper in one command. Its evidence ladder answers "is this read
  reached?" and stops one question short of this case, which is on the write side.
- [`a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md`](a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md)
  — the prior instance of the same root cause, a field on the type with no write site. There the
  consumer rendered nothing; here it reordered. The pair are the two consequences of one gap.
- [`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md)
  — grep the write sites, not the readers.
- [`../logic-errors/guard-predicate-queries-state-its-own-preceding-write-already-changed.md`](../logic-errors/guard-predicate-queries-state-its-own-preceding-write-already-changed.md)
  — the first member of the production-vacuity family. That one silently permits; this one silently
  scrambles.
- [`../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md`](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)
  — the same thesis: the proxy keeps returning an answer, it is just no longer an answer about the
  same question.
- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the repo's vacuity census. Its fourteen mechanisms are test vacuity; this belongs beside its
  production-vacuity boundary paragraph.
- PR #672 — the merge that shipped the fix, alongside 18 other review findings.
