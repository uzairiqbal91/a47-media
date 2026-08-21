---
title: "A hash that binds two seams must be tested across both — hashing one string twice only proves sha256 is a function"
date: "2026-08-17"
category: "conventions"
module: "src/lib/content/gate-body-hash.ts, src/lib/automation/pipeline.ts"
problem_type: "convention"
component: "service_object"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "critical"
applies_when:
  - a hash, signature, or fingerprint is STAMPED at one code seam and VERIFIED at another, so the two seams read the string at different points in its lifecycle
  - any code between the two seams appends to, decorates, or rewrites the bound string (a Sources footnote, inlined markdown images, templating, truncation, normalisation)
  - writing a test for such a binding — the fixture must derive the stamped value from the STAMP seam's input and the checked value from the VERIFY seam's input, never from one string hashed twice
  - a new binding reuses an existing hash helper whose judge runs at a DIFFERENT point in the lifecycle
  - a normaliser excises a trailing block — truncating at the delimiter and excising the block are different functions, and truncation is the fail-open one
  - staging a detect-then-block rollout, or arguing that a finished check can go straight to blocking
tags: [verdict-binding, body-hash, two-seam-invariant, normalization, test-vacuity, fixture-provenance, fail-closed, fail-open, publish-gate, guideline-compliance, staged-rollout, pr-587]
symptoms:
  - "refusal code `guideline_verdict_stale` would have fired on 100% of articles fleet-wide — indistinguishable from a judge outage or a bad deploy, and first discovered by paying clients"
  - "510 characters of drift between the stamped body and the stored body on the first real production article (content output `2a8c7663`), all of it written by our own code"
  - "7,257 unit and 344 integration tests stayed green — every fixture computed the expected hash from ONE string and compared it to itself, so the assertion proved sha256 is deterministic, never that the two seams agree"
  - "the first draft of the fix TRUNCATED at the footnote marker instead of excising the block, so any text appended after it became invisible to the binding — a fail-open introduced inside the fix for a fail-closed"
  - "the defect was observable only because the rollout was split into three landings, putting the CHECK in production ahead of the BLOCK"
related_components:
  - "testing_framework"
  - "src/lib/content/__tests__/gate-body-hash.test.ts — the fixture that crosses both seams"
  - "src/lib/automation/__tests__/pipeline-guideline-seam.test.ts — the static guard pinning the stamp seam to guidelineBodyHash"
  - "src/lib/content/claim-check-override.ts — the sibling binding that must NOT be normalised, because its judge runs at publish time"
  - "PR #587 (merged fa385650), PR #585 (merged 6f0583d6), PR #586 (CLOSED unmerged — the verify seam never shipped)"
---

# A hash that binds two seams must be tested across both

**⚠ Status, 2026-08-21: PR #586 was CLOSED without merging, so the verify seam never shipped.**
`src/lib/content/publish-guideline-gate.ts` and `src/lib/content/gate-override.ts` — cited
throughout below — do not exist on `main` and never did; they live only on the #586 branch.
`isRefusingGuidelineVerdict` (`src/lib/content/guideline-verdict.ts:99`) has zero callers, so
nothing in the running system refuses on `guideline_verdict`. **Only the stamp seam shipped**,
which is exactly why the fix is still worth reading: the normaliser is live at
`src/lib/automation/pipeline.ts:2301` and is the difference between a one-commit fix and a
fleet-wide outage on the day a block does land.

**⚠ And the counter-example below has since inverted.** `claim-check-override.ts` no longer
imports `gateBodyHash`; it defines a byte-identical duplicate, `claimCheckBodyHash`
(`src/lib/content/claim-check-override.ts:56-58`), while `src/lib/content/gate-body-hash.ts:18-19`
still claims the two "are the same function by construction". Two hand-written sha256 digests
that must agree, with nothing asserting that they do — this document's own failure class, live
and unrepaired in the tree it describes.

**Two pins, because this learning spans merged and abandoned code.** Line references to
`gate-body-hash.ts`, `pipeline.ts` and their tests are at `fa385650` (PR #587, on `main`).
References to `publish-guideline-gate.ts` — the *verify* seam — are to **PR #586**, which was
**closed without merging**; that file does not exist on `main` and never will unless the block is
re-opened, so its line numbers are those of an abandoned branch.
That split is not incidental: the gate that would have refused everything had not landed yet, which
is the whole reason this was a one-commit fix rather than an outage.

## Context

§15 compliance enforcement judges every generated article against the client's own editorial
guideline and stores the verdict on `content_outputs.guideline_verdict`. A verdict alone is
forgeable: `content_outputs_update_own` grants the run's own publisher a direct `UPDATE` over
PostgREST, so the owner can swap the body and keep a `compliant` verdict without touching an edit
route. The binding that closes that hole is a digest — `sha256("<outputId>\n<body>")` — stamped
beside the verdict at generation and recomputed at publish. If it no longer matches, the verdict is
stale and the piece refuses (`src/lib/content/publish-guideline-gate.ts`, PR #586).

**The two ends hashed different strings, by construction.** The judge runs at the writer seam,
before anything of ours is appended; the gate recomputes over the body that is actually stored.
Between them, our own pipeline appends a canonical `Sources:` footnote and inlines markdown images.

The symptom it would have presented: **every article on every workspace refused at publish with
`guideline_verdict_stale` — "the text changed since it was checked"** — for text nobody had changed.
A gate blocking 100% of output is operationally indistinguishable from an outage, and because
PR #586 is the surface that acts on the binding, the first people to see it would have been paying
clients trying to publish.

### How it was found: a real production article, not a test

The deployment was deliberately split into three landings: **CHECK** (PR #585, `6f0583d6`, merged
15:12), **HASH FIX** (PR #587, `fa385650`, merged 16:01), **BLOCK** (PR #586, later closed
unmerged — it never shipped). The check ran in production, refusing nothing, for **49 minutes and one real article**.
That was the entire detection window, and it was enough.

The measurement, on **content output** `2a8c7663` (a `content_outputs` row id, not a commit — Daman
Markets, 2026-08-17): the stamped hash and a hash recomputed over the stored body did not match. The
difference was **510 characters on a 6,197-character body**, all of it ours:

1. the canonical Sources footnote — `\n\n---\nSources:\n1. …` — emitted by `formatSourceFootnote`
   (`src/lib/content/sources.ts:258-263`) and baked into the payload at
   `src/lib/automation/pipeline.ts:1939`, *after* the judge decided;
2. in-body images, inlined by the body-image pass in a separate
   `UPDATE content_outputs SET content = …` that lands *after* the row is inserted
   (`src/lib/content/body-images.ts:448-453`).

Both are unconditional on the ordinary text path, so the drift is not a rare case — it is every
article.

## Guidance

### The root cause, stated so it outlives hashing

The stamp site is `src/lib/automation/pipeline.ts:2004-2013`, where the output id is minted up front
so the verdict and its hash ride one atomic insert (`:2019`). It hashed `guidelineJudgedBody`,
assigned at `:1873` from `runGuidelineCheckPass` (`:1846`) — exactly the string the judge read
(`:1838`). The verify site hashed `currentBody`, the article body as stored.

Both call sites were individually correct. Each hashed "the body". The defect lived entirely in the
*relationship*, and nothing in either file's local reasoning could reveal it:

> **When a value is derived at seam A and checked at seam B, correctness is not a property of either
> seam. It is a property of everything the system does to the input between them.** Any code that
> mutates that input between A and B is part of the contract, whether or not its author knew a
> contract existed.

Nothing about this is hash-specific. The same shape holds for signatures, ETags, idempotency keys,
cached derived values, denormalised copies, and prompt fingerprints.

### Why the test suite was blind: every fixture hashed one string twice

7,257 unit tests and 344 integration tests passed on the broken code. **They could not have failed.**
The gate's own suite, in its pre-fix revision on PR #586, opened like this:

```ts
// src/lib/content/__tests__/publish-guideline-gate.test.ts (pre-fix)
const OUTPUT_ID = '00000000-0000-4000-8000-000000000001'
const BODY = 'Aramco guided to $1.2bn.'
const HASH = gateBodyHash(OUTPUT_ID, BODY)            // stamp

expect(guidelineGateRefusal(row({ guideline_verdict_body_hash: HASH }), BODY)).toBeNull()
//                                                                        ^^^^ verify — the SAME variable
```

`BODY` is the stamp input *and* the verify input. The assertion says: sha256 is a function. That is
true of every possible implementation of both seams, including a wrong one, and it cannot see a
defect whose entire existence is that the two call sites receive *different* inputs.

Note what this does to a mutation probe, which is this repo's usual answer to a suspect guard (see
[a gate proven non-vacuous by mutation testing can still be vacuous](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)):
**mutating the digest function moves both sides of the fixture together**, so every mutant dies
correctly and the gate reports healthy. This form survives the probe.

The other coverage did not help either, and it is worth being precise about why:

- **Structural tests** (`src/lib/automation/__tests__/pipeline-guideline-seam.test.ts`) read
  `pipeline.ts` as text and pin the seam *position* — that the judge runs after the
  article-requirements repair, that verdict and hash ride one insert. They could prove which function
  is called and where. They had no way to know the function was wrong.
- **Unit tests** on each side proved each side's own logic against its own inputs.
- **Nothing exercised generation-time → publish-time.** At `fa385650^`, only three files in `src/`
  mentioned `gateBodyHash` at all, and none ran a body through the real mutators.

The suite was large, green, and structurally incapable of failing on this bug.

### The seam-distance trap: the same digest is correct next door

The strongest reason this looked safe is that **the identical pattern already shipped and was
correct.** The claim-check override has used `gateBodyHash` since ENG-171 U7
(`src/lib/content/claim-check-override.ts:68`), and both gates are registered side by side as
`hashBody` on their gate identities (`src/lib/content/gate-override.ts:72` and `:81`).

The claim-check judge runs at **publish** time, over the already-decorated body. Its produce and
verify seams are the same seam, so no normalisation is needed and the raw digest is right. The §15
judge runs one seam earlier. **The digest function did not change; the distance between the seams
did — and that alone flipped it from correct to broken on 100% of output.**

So `gateBodyHash` was left untouched, deliberately. Widening the shared digest instead of adding a
§15-specific one would have silently changed a live gate's behaviour;
`src/lib/content/__tests__/gate-body-hash.test.ts:144-151` asserts the two digests stay different.

### The fix: one normaliser, called at both ends

```ts
// src/lib/content/gate-body-hash.ts:87-93
export function normalizeJudgedBody(body: string): string {
  return body
    .replace(SOURCES_FOOTNOTE_BLOCK, ' ')
    .replace(MARKDOWN_IMAGE, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// :104-106 — the §15 binding: the shared digest over the NORMALISED body
export function guidelineBodyHash(outputId: string, body: string): string {
  return gateBodyHash(outputId, normalizeJudgedBody(body))
}
```

Both seams now call it: `pipeline.ts:2012` stamps with it, `publish-guideline-gate.ts` (PR #586)
recomputes with it, and `gate-override.ts:81` registers it so the staff clearance path cannot drift
either. The digest is over *judged prose*, not the stored string.

Two further decisions inside the fix, each load-bearing:

- **Normalise rather than stamp later.** Stamping after the footnote append fixes only mutation (1);
  the image pass runs after the row exists, so **no stamping point is late enough**. And a hash over
  text the judge never read vouches for the wrong thing.
- **What is removed is exactly what is ours.** The provenance block and the images we inline are not
  the client's prose and no §15 rule is about them — the same reasoning by which
  `countArticleWords` already excludes the Sources footnote from the word count
  (`src/lib/content/article-requirements.ts:312-321`). Every word the judge read stays inside the
  digest, so a changed, dropped, or added sentence still breaks the binding.

### The fail-open inside the first draft of the fix: truncating is not excising

The first version of `normalizeJudgedBody` **cut the string at the `---\nSources:` marker and
dropped everything after it.** That is a fail-open of exactly the tamper the hash exists to catch:
prose appended *after* the footnote — reader-facing text no judge ever saw — became invisible to the
binding, so a body swapped straight over PostgREST could gain a whole unjudged paragraph and keep
its `compliant` verdict. `edit-text` transitions the verdict on its own, but the hash is precisely
the arm covering the paths that do *not* run through a route, so truncation reopened the hole in the
one place where it was the only defence.

It was caught by a test written for that case, kept as a regression
(`gate-body-hash.test.ts:98-104`), and fixed by excising the block precisely — the marker plus its
numbered lines, and nothing else (`gate-body-hash.ts:68-85`). This is the failure mode
[narrowing a comparator to quiet a false alarm deleted the detection](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md)
warns about, met on the way to fixing a different defect: the self-inflicted false alarm was real,
and the first instinct — cut wider — deleted detection.

One boundary is documented rather than assumed: swapping a cited source URL does *not* break this
digest, because the footnote is excised as our decoration. `gate-body-hash.test.ts:112-120` asserts
that explicitly and names where the coverage does live (the server-managed sources array and its
gate).

## Why This Matters

The failure direction is what makes this class hard to reason about, and it is the opposite of the
one this repo has written up before. [A publish gate must judge the string that actually ships](a-publish-gate-must-judge-the-string-that-actually-ships.md)
documents the fail-**open** version: the gate said yes about a string, and a different string
shipped. This is the fail-**closed** version: the gate says no about a string nobody changed. Safe,
and *worse to diagnose* — a total block presents as a provider outage, a bad deploy, or a judge
failure, and every one of those is a more plausible first hypothesis than "our own footnote is
inside the digest".

It also would not have been caught by the fix for the other one. That doc's two prescribed remedies
are *move the transformation before the gate* or *pass it to the gate as an explicit extra input*.
The §15 case admits **neither**, because the image pass mutates the row in a separate `UPDATE` after
the insert already happened. A third remedy was required: one shared normaliser, called at both
ends, removing exactly the additions that are ours.

## When to Apply

For any value produced at seam A and verified at seam B — hash, signature, checksum, ETag, version
stamp, idempotency key, cached derivation, denormalised copy:

1. **Enumerate every mutation between A and B before writing the test.** Ask "what does *our own
   code* do to this input after A and before B?" The dangerous mutators are the ones nobody thinks
   of as mutations — a provenance footnote, an image inline, a normalisation pass, a trigger.
2. **The test must construct the value at A and check it at B, with the real mutations applied by
   the real production functions.** `formatSourceFootnote`, not a hand-typed `"\n---\nSources: …"`;
   a fixture that mimics a mutator drifts from it silently.
3. **Assert the fixture is not a no-op.** `expect(shipped).not.toBe(JUDGED)` plus a length floor. A
   seam test whose two sides are accidentally equal is a one-string-twice test wearing a costume.
4. **Keep a deliberately-failing assertion on the naive version.** `gate-body-hash.test.ts:61-65`
   keeps `expect(gateBodyHash(ID, JUDGED)).not.toBe(gateBodyHash(ID, shipped))`, labelled *"THE RAW
   DIGEST FAILS — this is the bug that shipped"*. It is the one assertion that explains why the
   normaliser exists, and it turns red the moment someone "simplifies" `guidelineBodyHash` back to
   `gateBodyHash`.
5. **Pin the call sites structurally, both positively and negatively.**
   `pipeline-guideline-seam.test.ts:130-131` asserts the source contains
   `guidelineBodyHash(contentOutputId, …)` **and** `not.toContain('gateBodyHash(contentOutputId')`.
   The negative half is what stops a future edit reintroducing the raw digest at the stamp.
6. **Write the invariant next to the normaliser, with its failure direction.**
   `gate-body-hash.ts:60-64` states it: nothing may mutate a judged body except through those two
   mechanisms; a third post-judge mutator would silently make every verdict read as stale, and that
   failure is "refuse everything" — safe, but indistinguishable from an outage. Adding a body
   mutator means editing the normaliser and its test in the same change.

**The review smell, stated so it can be grepped for.** If a test computes its expected value by
calling the production function on the *same variable* it passes to the code under test, it is
testing that the function is deterministic. Any assertion of the form `h(x) === h(x)` is vacuous no
matter how many rows of `it.each` surround it, and — unlike most vacuity — **it survives mutation
testing**, because mutating `h` moves both sides at once. A fixture proves a contract only when its
two sides are separated by the transformation the real system performs.

**And the staged landing is a testing tool, not just a rollout preference.** CHECK ran in production
before BLOCK could refuse anything, so the first evidence arrived as a data discrepancy on one row
instead of a fleet-wide publish failure. Splitting "measure it" from "act on it" converted an outage
into a one-commit fix, and the window it needed was 49 minutes.

**The negative data point sits in the same function.** The confirmed-article-requirements arm a
hundred lines above this seam was never staged check-before-block: it went straight to
validate-repair-**throw**, with no interval in which it measured without acting. Its first three
production executions were also its first three destroyed articles. Same file, same week, opposite
discipline, and the difference in outcome was three client articles. See
[`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md).

## Related

- [`a-publish-gate-must-judge-the-string-that-actually-ships.md`](a-publish-gate-must-judge-the-string-that-actually-ships.md)
  — the direct parent rule and the closest neighbour. Same headline ("the gate must judge the string
  that ships"), but its two remedies both fail here, and its failure direction is inverted: that
  family fails open, this one fails closed. Read that one for the bypass class; read this one for
  the binding class and the fixture shape.
- [`writer-and-verifier-must-read-one-corpus.md`](../architecture-issues/writer-and-verifier-must-read-one-corpus.md)
  — owns the abstract principle one layer up: producer and checker must consume the same bytes, and
  parity has to come from a shared value. Its instance is two separate *fetches* of one URL. Here a
  shared value is impossible, because the two consumers are separated in **time** inside one
  pipeline, so parity comes from a shared *normalising function* instead.
- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — the first member of the trio this completes. That doc is evidence about the wrong **thing**; the
  publish-gate doc is correct evidence at the wrong **moment**; this one is correct evidence about
  the right thing, over a **string that no longer exists** by the time the check runs.
- [`deriving-from-a-constant-proves-provenance-not-truth.md`](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md)
  — the general form of the test-blindness half. Its section on tautologies that are not visible on
  the line lists two grep-able spellings; `h(x) === h(x)` across a nominal producer/consumer
  comparison is the third, and the cheapest to write by accident.
- [`a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md`](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — the taxonomy of vacuity mechanisms this adds to. The cross-seam variant is distinctive because
  mutating the function under test moves both sides of the fixture together, so the probe reports a
  clean kill on a blind check.
- [`a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md`](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)
  — the other fixture-provenance failure on this same §15 surface. There a hand-written value the
  real renderer could not produce made the row unreachable; here one variable on both sides made the
  mismatch unreachable. Same defect, different half of the fixture.
- [`narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md`](../logic-errors/narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md)
  — the cautionary counterpart to the fix itself, and the mistake its first draft made: truncating at
  the marker rather than excising the block.
- [`a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md`](a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md)
  and [`a-gate-that-refuses-the-repair-it-licenses.md`](../logic-errors/a-gate-that-refuses-the-repair-it-licenses.md)
  — the two nearest "the system's own normal-path write trips its own guard" writeups.
- [`test-needles-must-derive-from-the-production-string-except-one-wording-pin.md`](test-needles-must-derive-from-the-production-string-except-one-wording-pin.md)
  — the rule this one has to **qualify**. Importing test inputs from production is right for a
  needle, and is precisely what created the vacuity here: deriving *both* sides of a
  producer/consumer comparison from one value collapses the comparison. Cross-seam assertions need
  their two sides produced independently by the two real code paths.
- [`a-repair-layer-is-a-liability-on-a-judge.md`](a-repair-layer-is-a-liability-on-a-judge.md)
  — the sibling defect on the same §15 gate, found the same day by the same route: the first real
  production verdict, not the suite.
- [`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md)
  — the third defect on this surface the same day, and this document's staging rule seen in the
  negative: an arm in the same function that never staged, and destroyed three articles on its first
  three executions.
- Source: PR #587 (`fa385650`), on top of PR #585 (`6f0583d6`). The block it protects is PR #586,
  open at the time of writing.
  Plan: `docs/plans/2026-08-17-1000-feat-section-15-compliance-enforcement-plan.md` (KTD13).
