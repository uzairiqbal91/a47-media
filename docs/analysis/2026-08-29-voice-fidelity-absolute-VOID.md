# ENG-394 run 1 — VOID. The instrument measured formatting and subject matter, not voice.

**Run date 2026-08-29 · p = 100% on all three arms · NOT a finding · $10.35 spent.**

Pre-registration: `2026-08-29-voice-fidelity-absolute-prereg.md`. Harness: `scripts/eng394-voice-fidelity-absolute.ts` (#722).

## What the numbers said

| arm | p | decisive pair-rounds | kappa |
|---|---|---|---|
| A — no evidence, no loop | **100%** | 40 | 1.0 |
| B — evidence block | **100%** | 40 | 1.0 |
| C — evidence + constraint loop | **100%** | 40 | 1.0 |

120 of 120 reads correct. `A→B` 0.0 points, `B→C` 0.0 points. Anchor "all 12 reads caught".

**None of that is reportable.** A judge that is right 120 times out of 120, with zero variance across
three arms that differ materially, is not hearing voice. It is reading a label.

## The two tells

**1. Markdown.** 15 of 20 generated pieces carry `**bold**` or `#` headers. **0 of 20** client
samples do — `sample_inputs` are pasted plain text. The judge needs only to find an asterisk.

**2. Subject matter — the fatal one.** Every pair sets a client's own article against a piece
generated from an unrelated pinned news story:

| client's sample | our generated piece |
|---|---|
| Pakistani domestic cricket | a US military tribunal at Guantanamo |
| Abu Dhabi's tech ecosystem | OpenAI |
| Malaysian trade ministry | UAE general news |
| a SAYS.com shopping listicle | Ripple Prime crypto |
| taking the ferry to Langkawi | Chevron in Venezuela |
| how bond yields work | the Roman Space Telescope launch |

"Which of these did the publication write" is answerable from the beat alone. No voice is required
and probably none was used.

## Why the anchor did not catch it

The anchor is *also* one of our generated pieces against a client sample. It is therefore caught by
the same two tells it exists to be independent of. **It passed 12/12 while the instrument was void** —
a validity gate that cannot fail in the exact case it is meant to detect.

Any future version of this instrument needs an anchor that fails when formatting or topic is doing
the work — for example a client sample paired against *another client's* sample, same beat, no
generated text at all.

## The structural finding, and it is the real output of this run

The prereg's Amendment 1 already recorded that arm A is not a baseline replica because the source
material changed from a client SAMPLE to pinned NEWS — forced, because the evidence block is built
from a news row's `sources` and a sample has none. That change does not merely weaken the baseline
comparison. **It destroys the measure**, because the 2026-08-07 design kept our prose and the
client's prose in the same topic space by construction, and news-sourced generation cannot.

So:

- **Voice comparability requires generating from the client's own subject matter.**
- **The evidence block requires generating from a news row.**
- **These are mutually exclusive.** ENG-394's absolute number cannot be produced for the writer we
  actually run, by this instrument, at any budget.

## What could still be measured, honestly

1. **Drop the evidence block, restore the baseline's design** (generate from the client's other
   samples, topic-aligned) and strip markdown before judging. That yields a number comparable to
   75%/70% — but for a writer we no longer run. Its value is as a trend line on the lens and the
   loop, not as a statement about production.
2. **Change the question.** "Is our output distinguishable from this client's?" may simply not be
   answerable while our output is markdown and theirs is plain text. Normalising both to plain text
   is a precondition for any future run, not an optimisation.
3. **Accept ENG-272's answer as the useful one.** The direction question — did enforcement help or
   hurt voice — was answered on live production pairs where both sides are our own prose on the same
   story, so neither tell exists. That measurement stands.

## Cost

$10.35 of a $45 ceiling: 47 generation calls, 252 judge reads. The money bought a design finding,
which is a legitimate result for a pre-registered run — and considerably cheaper than publishing
"our output is reliably identifiable as not-the-client" as though it meant something.
