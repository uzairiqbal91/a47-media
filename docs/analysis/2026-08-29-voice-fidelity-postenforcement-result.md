# Voice fidelity after enforcement — the direction answer (ENG-272)

**Run date:** 2026-08-29 · **Verdict: IMPROVING** · **Not void, not low-power.**

Pre-registration: `2026-08-22-voice-fidelity-postenforcement-prereg.md` (binding, plus Amendment 2
fixed before this trial). Instrument: `scripts/eng272-voice-fidelity-delta.ts` (#650).
Predecessor baseline: `2026-08-07-voice-fidelity-baseline.md`.

## The question

Enforcement went live fleet-wide on 2026-08-08, the day after the only voice-fidelity measurement
ever taken. It rewrites real client articles at the writer seam. Whether that helped voice, hurt
it, or did nothing has been **unknown in both directions** for three weeks.

This answers the direction only. The absolute number remains ENG-394.

## Result

| | round 1 | round 2 | pooled |
|---|---|---|---|
| decisive pair-rounds | 16 | 18 | **34** |
| judge picked PRE (un-edited) | 2 | 2 | **4** |
| judge picked POST (enforced) | 14 | 16 | **30** |
| `q` (share picking PRE) | 0.125 | 0.111 | **0.1176** |
| branch | IMPROVING | IMPROVING | **IMPROVING** |

Decision rule: `q ≤ 0.30` → IMPROVING. Pooled `q` is **0.118**, well inside it, and both rounds
land on the same branch independently.

**Validity gates, all passed:**

- **Anchor: all 4 reads caught.** The planted control (client-written sample vs a foreign-lens
  piece) was identified in every read. Neither void condition fired.
- **Kappa 0.756**, against a floor of 0.20 — round-to-round agreement is strong.
- **Raw agreement 0.90.**
- Every pair judged in **both presentation orders**, both rounds; a pair-round counts only when the
  two orders agree. This is the guard against the position bias that produced a spurious 12–0
  verdict in an earlier paired-judge run here.

Per-pair: 14 POST/POST, 2 PRE/PRE, 2 NONE/NONE, 2 NONE/POST. Cost **$7.84**.

## Corpus

25 raw trigger rows → 20 usable. Exclusions, each recorded: three runs with no current output body,
one same-story dedupe, one workspace with no eligible reference pool (Amendment 2). By workspace:
Daman Markets 11, MENA Fintech 8, THR 1.

## The mechanical pass disagreed with the judge — and the judge is the instrument

The free stylometric pass, run before any judge call, pointed the other way:

| workspace | pairs | client writes | pre-edit | post-edit |
|---|---|---|---|---|
| Daman Markets | 11 | 19.5 | 16.9 | **13.0** |
| MENA Fintech | 8 | 20.4 | 22.8 | **17.5** |
| THR | 1 | 15.1 | 21.0 | 13.9 |

*(mean words per sentence)*

The rewriter shortens sentences every time, and on both real clients the post-edit text sits
**further** from the client's own sentence length than the pre-edit text did. Read alone, that
looks like enforcement moving away from the client's voice.

The forced-choice judge, which is the pre-registered instrument, says the opposite at 30–4.

**Words-per-sentence is not voice.** It is one mechanical dimension, and Daman's confirmed 20-word
sentence cap means shortening is the rewriter obeying an explicit client rule — while the client's
own published writing averages 19.5 and regularly exceeds their own declared cap. Do not use
sentence length as a voice proxy on the strength of this run; it would have given the wrong answer.

## What this does and does not settle

**Settles:** the direction. Enforcement is not costing voice fidelity on live client work, at
n=20 pairs with a strong kappa and the anchor held. The ENG-272 acceptance bar — *"an explicit
statement of direction, with the sample size"* — is met.

**Does not settle:** the absolute level. This compares our pre-edit prose against our post-edit
prose; it cannot say where either sits relative to the 75%/70% pre-enforcement baseline, because
that comparison needs length-matched generated arms (ENG-394, and the reason it exists).

**One caveat worth carrying:** 19 of 20 pairs come from two workspaces, and 11 from Daman alone.
The result is about those clients' voices, not a fleet-wide constant.
