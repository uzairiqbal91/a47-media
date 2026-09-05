---
title: "The §15 publish gate — the design, and the two decisions that have kept it off main"
category: architecture-decisions
date: 2026-09-03
severity: high
tags:
  - publish-gate
  - section-15
  - editorial-guideline
  - guideline-verdict
  - clearance-override
  - staff-only
  - body-hash-binding
  - eng-313
  - eng-327
  - eng-383
  - eng-586
component:
  - publish-guideline-gate
  - gate-override
  - guideline-verdict
  - content-outputs
last_refreshed: 2026-09-04
---

# The §15 publish gate — the design, and the two decisions that have kept it off main

**Status: NOT on `main`, and it should not be merged as written.** `isRefusingGuidelineVerdict`
has zero callers, `publish-guideline-gate.ts` and `gate-override.ts` do not exist in the tree, and
a `violated` verdict today only paints an "Awaiting clearance" pill. **Never say a §15 verdict
blocks publishing — it does not.**

This document exists because the implementation lives only on the unmerged branch
`feat/eng-section-15-publish-block` (PR #586, closed 2026-08-20), and roughly fifty lines of
decision rationale live only in that branch's code comments. The next attempt will re-derive those
decisions from scratch unless they are written down somewhere a person will look. The *code* is
disposable — its central rule is known wrong. The *reasoning* is not.

## Why it is not merged

Two blockers, both design decisions rather than defects. Both change the same branch of the gate.

**1. A piece nobody checked is refused, and nobody can clear it.** Measured against production on
2026-08-20: 162 of 178 text outputs carried no verdict. Merging would have made most new text
permanently unpublishable across all eight publish surfaces with no override path. The replacement
rule, from PR #586's close: **a piece that was never checked *publishes*, and says clearly that
nobody checked it. "Not checked" is not "failed".** That rule is not implemented on the branch.

**2. The gate scopes in pieces the check deliberately scoped out** — ENG-383. The check records
`guideline_skip_reason = 'not_article_format'` on text it does not judge (ENG-372 shipped that).
The gate never reads the column. Re-measured 2026-09-03: **200 rows would refuse as
`guideline_unjudged`, 63 of them real client work.** The fix is now small — honour a recorded skip
the way the gate already honours a null body — but it is not written.

There is also no off switch. `publish-guideline-gate.ts` reads one environment value,
`GUIDELINE_VERDICT_MIGRATION_TS`, which is a **date**. `CONSTRAINT_ENFORCEMENT_ENABLED` governs the
writer's annotation loop, not this gate. Merging turns §15 publish blocking on, live, immediately.
Any plan that says "merge it with enforcement off" is describing a switch that does not exist.

Separately, ENG-313 recorded a **NO-GO** on enforcement with a re-check due 2026-08-24. Its bar-1
figures predate the policy change that made a word band warn rather than refuse, so they must be
recomputed before they are quoted.

## The decisions worth keeping

### The gate never calls a model

It mirrors `sourcesGateReason`, not `checkClaims`: a pure, synchronous read of a verdict already on
the row. The judge ran at generation, on the body that ships. Re-judging at publish would add a
model call to seven surfaces, put a provider outage between an operator and their own content, and
produce a **second verdict that could disagree with the one the operator was shown**.

### Two verdicts refuse, not one

`violated` is obvious. `stale_after_violation` is the one that matters: when a violating piece's
body is edited, collapsing the verdict to `NULL` created a bypass **strictly cheaper than the
clearance path** — edit one character, save, publish, violating sentence intact, no audit row. So a
violation that outlives its text becomes `stale_after_violation`, which still refuses, and `NULL`
keeps its meaning of "never judged".

### The hash is what makes a verdict about *this* text

`content_outputs_update_own` grants the run's own publisher a direct UPDATE over PostgREST, so no
amount of patching edit routes could bind a verdict to a body — the owner can swap the text and
keep a `compliant` verdict. The gate therefore honours a verdict only while its stored hash still
matches the current body. **That makes the binding a property of the data rather than a promise
about which routes someone remembered to patch.**

Use `guidelineBodyHash`, never the raw digest. The judge runs at the writer seam; by publish time
the body carries the Sources footnote and any inlined images. Measured on `2a8c7663`: the raw
digest mismatched on the very first real article and would have refused every piece as "the text
changed since it was checked".

### `currentBody` is both the hash input and the scope test

Pass the piece's **article body** on every surface, including the caption-only ones. The verdict
was made about the article, so the article is what the hash is recomputed over; hashing a caption
would make every verdict look stale on five of the eight surfaces. A caption drawn from a violating
article must not reach an audience either — which is why those surfaces are gated at all.

`currentBody === null` means the piece has no article body (a carousel, a graphic, an audio piece)
and returns **null — out of scope, not "approved"**. Without that arm the NULL-verdict refusal
would block every carousel on the fleet: deferred scope turned into an outage. This arm is correct
and load-bearing; ENG-383 is about the *other* direction. It works because a carousel's `content`
is the literal string `CAROUSEL_FORMAT` and `isFormatSentinel` catches it.

### A judge outage publishes — and that diverges from the claim check on purpose

The claim check treats an unanswered judge as not overridable by anyone. This gate takes the
opposite position: a bad hour at a provider must not become an outage in every client's publishing,
and this repo once lost a judge for **17 days** without noticing. The divergence is narrower than it
reads — during a shared outage the claim check still refuses `factual` pieces, so this fail-open
protects the non-factual subset. **Operator-facing copy must not promise that publishing is
unaffected.**

`compliant`, `judge_failed` and `not_applicable` all publish. The last two are not passes; they are
simply not refusals.

### Clearance is staff-only

Overriding a client's stated red line is a liability decision, not a routine editorial one. **A
client's own user waving through a violation of their own rule is the argument this gate exists to
avoid.**

This is why the override was *generalised* rather than widened in place. The claim check's override
already had the four properties a clearance needs and they were expensive to get right — but the two
gates' rules genuinely differ (staff-only vs any authorised member; outage-publishes vs
outage-refuses). One payload shape serving two rule sets is how a gate ends up enforcing the
other's. **The shape is shared; the rules are per-gate, keyed on an explicit identity.**

### The four properties of a clearance

1. **Two-part** — `{ acknowledged: true, output_id, body_hash }`: a confirmation flag *plus* the
   specific artifact it applies to. A bare boolean would let any caller set a standing
   "always publish" flag and silently retire the gate.
2. **Body-bound** — the hash covers the output id and the exact judged text, recomputed
   **server-side** from the body about to be published. A hash from the request is never trusted.
3. **Human-initiated only** — the agent has nobody at the keyboard. `gateOverrideRefusal` matches on
   the literal payload keys, iterating every registered gate, so a new gate is covered the moment it
   is registered.
4. **The audit write must land** — this is the one place in the codebase where an audit failure
   blocks the primary action, because here **the audit row is the control**.

### The guard order is the security property

Not a style choice. In `resolveGateOverride`:

1. Not overridable → refuse, whatever the payload says. A malformed-payload message here would tell
   an attacker which refusals are overridable.
2. No acknowledgement → the ordinary refusal — **before** the staff test. An ordinary publish
   attempt on a blocked piece asked for no privilege, so it is a refusal, not a 403. Testing staff
   first returned 403 to everyone who simply pressed Publish.
3. Staff-only and the actor is not staff → refuse **before** the hash is compared and before the
   payload's validity is reported, so the refusal leaks neither the judged-body hash nor whether the
   payload was well-formed.
4. No workspace to record against → refuse. An unrecorded override is indistinguishable from a gate
   that was never there.
5. Audit write failed → refuse, for the same reason.

`present` and `valid` are separate on purpose: absent must behave exactly as before, while
**present-but-malformed must be a loud rejection** — a client that believes it sent a valid
acknowledgement and gets the generic block would retry forever without learning why.

Audit rows carry metadata only — the output id, the body hash, the reason, the disposition. **Never
body text, never an excerpt.**

## The refusal codes and who may clear them

| Code | Meaning | Clearable |
| -- | -- | -- |
| `guideline_violation` | a strict §15 rule is broken | **yes — A47 staff only** |
| `guideline_violation_stale` | violating, and the text changed since | no |
| `guideline_verdict_stale` | the verdict does not describe the current body | no |
| `guideline_unjudged` | post-boundary piece with no verdict | no |

**Three of four refusals cannot be waved through by anyone**, staff included. That is the shape both
blockers above are about. An unrecognised verdict value also fails closed here — the column
deliberately carries no CHECK constraint, because a CHECK would turn a future value into a 500 on
the generation write, on a path that must never end a run.

**But that makes `guideline_unjudged` carry two states, and only one of them has a way out.** A NULL
verdict means "nobody checked this piece"; an unrecognised value means "something checked it and I
cannot read the answer". The branch returns the same code for both. Neither is clearable, and
neither documented remedy reaches the second: moving `GUIDELINE_VERDICT_MIGRATION_TS` is tested only
inside the NULL branch, and re-generating re-runs the writer that emitted the value. ENG-526 is what
this looks like when it happens — see Related. **Before this ships, the unreadable-verdict case needs
its own code and its own answer.**

## The operational hazard, written down before it happens

The enforcement flag exists so blocking can be stopped if the false-flag rate turns out badly. But
**a piece generated while the flag is off gets no verdict at all**, and once the flag is back on
that NULL is a post-migration null — refused as `guideline_unjudged`, which is not clearable.

So a flag-off window leaves behind a cohort of unpublishable pieces, and **turning the gate back on
is what surfaces them**. Two ways out, both operator actions: re-generate the affected pieces, or
move `GUIDELINE_VERDICT_MIGRATION_TS` forward past the window — which re-grandfathers everything
created before the new instant, including anything else in that period. Read it before setting it.

This is not a defect to code around. Refusing a piece nothing judged is the correct answer; the
alternative is the fail-open the grandfather bound exists to close. It is recorded here so that the
day it happens, nobody has to work it out under pressure.

## Before any of this ships

1. Implement the "never checked publishes, with a notice" rule (PR #586's blocker).
2. Make the gate honour `guideline_skip_reason` (ENG-383).
3. Recompute ENG-313's bar 1 with length violations excluded — the word band warns now, so the
   pre-2026-08-22 figures are measuring a rule that no longer exists.
4. Re-run the live dry-run. The unpublishable cohort grows with every non-article text piece.
5. Hand-check a sample of `violated` rows before trusting the count. On 2026-08-21 both decidable
   production judge calls were screened and **both were wrong**.

## Where the code is

Branch `feat/eng-section-15-publish-block` at `a01a465a`, and archive tags
`archive/2026-09-02/{local,remote}/feat/eng-section-15-publish-block`. Two commits; the second
(ENG-327, recording the length violation) **already shipped separately** in PR #645, so only
`d17301f0` carries unique work: `publish-guideline-gate.ts` (231 lines), `gate-override.ts` (316),
their tests (296), and the wiring into eight publish routes.

As of 2026-09-03 the branch is 493 commits behind `main` and conflicts in 7 files, four of them in
the already-shipped ENG-327 half. **Treat it as a reference, not a merge candidate.**

Note that `guideline-verdict.ts` on `main` still says "See `publish-guideline-gate.ts`" — a
reference to a file that does not exist in the tree.

## Related

- `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`
- `docs/solutions/conventions/a-hash-that-binds-two-seams-must-be-tested-across-both.md`
- `docs/solutions/conventions/a-finding-that-stops-blocking-stops-being-rendered-when-the-surface-keys-on-the-verdict.md`
- `docs/solutions/conventions/a-verdict-column-can-store-the-decision-without-the-evidence-behind-it.md`
- `docs/solutions/ui-bugs/a-fallback-parse-into-the-base-schema-strips-what-the-consumer-dereferences.md` —
  **what happened next, in a different gate.** ENG-197's carousel QA reader returned `null` for both
  "not rendered yet" and "evidence I cannot parse", and 254 of 277 gated carousels were
  un-approvable and un-publishable on production for five weeks. The risk this doc names at
  `currentBody === null` was closed for §15 only; the class was not.
- ENG-313 (the NO-GO), ENG-327 (shipped), ENG-372 (shipped the skip reason), ENG-383 (reopened)
