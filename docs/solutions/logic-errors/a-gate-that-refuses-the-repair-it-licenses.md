---
title: "A gate that refuses the very repair it licenses — over-reporting is not the harmless direction when the repair IS the trigger"
date: "2026-08-08"
last_updated: "2026-08-09"
category: "logic-errors"
module: "src/lib/content/slop/judged-content.ts, src/lib/content/slop/furniture-parity.ts, src/lib/content/slop/enforce-constraints.ts"
problem_type: "logic_error"
component: "enforcement"
severity: "high"
applies_when:
  - "a fidelity comparator guards an editor whose signature operation is exactly what perturbs the compared surface"
  - "a docblock argues a broad extractor is safe because 'over-reporting only costs a rejected pass'"
  - "two arms of one comparator normalize the same event differently (one strips trailing punctuation, the other does not)"
  - "an issue asserts a gate 'caught a real regression every time it fired' but the record stores only reason codes, never the refused candidate"
  - "a model must return prose that contains quotation marks or emoji inside a JSON string field"
symptoms:
  - "Pieces ship with every violation intact while the record shows only `attributions` / `quotations` and no candidate to inspect"
  - "The same piece is refused on every trial, deterministically, while similar pieces converge"
  - "`\"all sides should stand down\"` and `\"all sides should stand down.\"` compare unequal after a sentence split"
  - "`He said Netanyahu will do X` reads as an attribution TO Netanyahu, who is the subject of the reported clause"
  - "A quote-dense body fails `unparseable` on every attempt; a heading's emoji returns as `�`"
tags:
  - "false-positive-gate"
  - "comparator-asymmetry"
  - "observability-of-refusals"
  - "json-transport-of-prose"
  - "measure-before-fixing"
---

# A gate that refuses the very repair it licenses

## What happened

The constraint-enforcement loop repairs over-long sentences by **splitting** them, and every
candidate must hold furniture parity with the original — figures, quotations, attributions, links,
headings. Over 30 real articles, the pieces that shipped unrepaired were dominated by `attributions`
and `quotations` rejections, always on quote-heavy news copy.

The natural reading — written into the issue — was that the rewriter garbles attribution when the
over-long sentences *are* reported speech, and the prescribed fix was to stop asking it to touch
those sentences.

**Replaying the four failing runs with the refused candidate captured showed the opposite.** 23 of
26 rejection reasons were false alarms:

- **`quotations` (10)** — the full stop moved *inside* the quote marks when the sentence was split
  there. US-style punctuation does that. No word changed in any of them.
- **`attributions` (11)** — splitting produced `He said <Name> will …`, and the cue-first arm
  (`said\s+(Name)`) cannot tell an inverted attribution (`said Reuters`) from the **subject of the
  reported clause**. The speaker was unchanged in every case.
  **Do not resolve this by teaching the arm to tell them apart from context.** That is the obvious
  next step and it is a trap: the first fix keyed membership on the word *following* the capture,
  which deleted detection outright and manufactured a fresh false alarm. What the arm cannot classify
  it must not place — see the sequel below for the rule that replaced it.
- **`factDiff:numbers` (2)** — `900+ pounds` re-rendered as `more than 900 pounds`.

The gate was refusing the exact operation it exists to license.

> **Sequel — read it before acting on this one.** The narrowing this diagnosis motivated went wrong,
> and the failure is documented at
> [`narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md`](./narrowing-a-comparator-to-quiet-a-false-alarm-deleted-the-detection.md):
> the first fix dropped names from the comparable set, where **nothing else compared them**, so a
> swapped head of state passed every gate. This document says why the arms were narrowed; that one
> says how to narrow them without deleting detection.
>
> **Recurrence in a different gate (2026-08-17).** The same shape appeared on the
> confirmed-article-requirements arm, where the consequence was worse because that caller threw
> instead of keeping the original — three client articles destroyed:
> [`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](../conventions/a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md).
> That caller was fixed the same evening (PR #596) and now keeps the original like this one; the
> shape is not confined to this loop, and the fix does not retire the question below.

## The two lessons

### 1. "Over-reporting only costs a rejected pass" stops being true when the repair is the trigger

`judged-content.ts` justifies broad extractors with a fail-safe argument: a false alarm rejects a
pass and ships the original, never a damaged piece. That is sound when false alarms are *unrelated*
to what the editor does. Here they are **caused** by it — the extractors are perturbed by sentence
splitting, and sentence splitting is the loop's signature repair. A false-alarm rate that correlates
with the repair is not a cost, it is a ceiling: the more work a piece needs, the likelier it is to
be refused entirely.

Before trusting that argument, ask: *can the thing I am guarding produce the perturbation the guard
keys on?* If yes, the safe direction is not the broad extractor.

**And ask a second question, because the first is not sufficient.** "A refusal ships the original"
is a claim about the **caller's failure branch**, not about the gate — and it is only true where the
caller actually keeps the original. On this loop it always did. On a sibling gate in the same pipeline
it did not: the confirmed-article-requirements arm **threw** when its repair failed the acceptance
predicate, and a throw there destroyed the generated article. On 2026-08-17 that cost three real client
articles. Same shape, opposite blast radius — see
[`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](../conventions/a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md).

That arm was fixed the same evening (PR #596): it now keeps the original body and records a status,
which is this rule's second condition being satisfied rather than argued away. The rule is what
survives — the arm had passed a reading of the *gate* for six weeks while failing at the *caller*, and
only reading the `else` branch tells those apart. How the fix was built:
[`an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`](../conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md).

So the fail-safe argument has two conditions, and a broad extractor is only defensible when both
hold: the false alarms are uncorrelated with the repair, **and** the caller keeps the original when
the gate says no. Verify the second by reading the `else` branch, not the gate.

### 2. Two arms of one comparator must normalize the same event the same way

`judgedFigures` strips trailing punctuation, with the reason in its own docblock — *"splitting a
long sentence necessarily moves that punctuation."* `judgedQuotations` never got the same treatment.
So one arm called `2024.` and `2024,` the same figure while the other called
`"stand down"` and `"stand down."` different quotations — **the same event, judged two ways**.
When one arm carries a documented normalization, check whether its argument applies to the others.

The fix folds `.`, `,`, `;`, `:` at the quote boundary and **deliberately does not fold `?` or
`!`**: a quoted question turned into a quoted statement is a fact change. A narrowing should cover
the measured artifact, not everything the sibling arm licenses.

It also folds **exactly one** mark, and that quantifier is load-bearing rather than incidental. The
first cut used `[.,;:\s]+$`, which strips a *run* — so it ate an ASCII ellipsis whole, and deleting
`...` from inside quote marks (turning a partial quotation into the speaker's complete sentence)
compared EQUAL, while the same edit spelled `…` still fired. A split moves one mark across the
boundary, so one is all that may fold.

## The corollary: a refusal you cannot read is a refusal you cannot diagnose

The record kept `rejectedReasons` and never the candidate they described. That made two opposite
diagnoses — *the rewriter damages quotes* and *the comparator over-fires* — equally consistent with
every byte on disk, and the issue picked the wrong one. One observer hook (`onRejected`, the mirror
of the existing `onCandidate`) and a replay of four already-persisted bodies settled it for $0.45.

**When a gate's refusals are a design input, store enough to re-read them.** The refused artifact,
not just the reason code.

## And a third thing, found in passing

Two of the four real failures were not the gate at all: the model returns the revised piece inside
`{"body": "…"}`, and **quote-dense prose breaks that contract** — the inner `"` marks come back
unescaped, deterministically, on exactly the articles this loop most needs to repair. One heading's
emoji returned as a broken surrogate pair. The contract moved to a nonce-delimited block, which has
no escaping at all. A missing *closing* marker is treated as `unparseable` rather than as a body, so
a truncated response cannot ship as an amputated piece.

Markdown carrying quotations and emoji is a poor fit for a JSON string value. If a repair layer
exists to guess where a model's string ended, that is a signal about the contract, not about the
parser.

## How it was measured

`scripts/eng270-replay-rejections.ts` — replays the persisted bodies of runs whose enforcement
record shows a rejection. Every failing run was `original-kept`, so the stored body **is** the
writer's original and no regeneration was needed.

The reconstruction (stripping the `Sources:` footnote and inline images appended after the loop
ran) is **validated against the `violationsBefore` the stored record already carries** — 18/8/8/7,
all four exact — so the replay is provably measuring the same string production measured. That check
is the difference between a diagnosis and a plausible story.

Full evidence: `docs/analysis/2026-08-08-eng270-rejection-diagnosis.md`.
