# Does delivering the lens's constraints as a structured projection work? — measured

**Date:** 2026-08-05 · **Plan:** `docs/plans/2026-08-05-001-refactor-client-voice-identity-chain-plan.md` (U4, U5)
**Harness:** `scripts/spike-projection-delivery.ts` · **Trials:** 120 · **Result: cut U4 and U5 as specified.**

## The question

U4 and U5 build a lifecycle: the synthesiser emits a structured projection of the lens's
machine-checkable constraints, every lens save regenerates it, staleness is marked and retried, and
three defences keep it from drifting from its prose (KTD1, KTD6, R7). All of it exists so the writer
receives those constraints as structured data at the head of its prompt.

The plan's own Deferred section says nothing validates finished output against them. So delivery is
the entire mechanism, and the question is whether delivery changes anything.

## Design

Pre-registered before any model call. One client (`xyz-2`), one real source article, the production
free-form-text writer prompt, temperature 0.7. Arms differ **only** in the block inserted at the head
of the `## CREATOR LENS` section.

Constraints scored are the ones `xyz-2`'s approved lens actually states, not a generic list:
sentences ≤ 20 words, paragraphs ≤ 4 sentences, no rhetorical questions in body, no exclamation
points in body. The scorer honours the lens's own carve-outs (closing engagement prompt; headlines).

| Arm | Heading | Values | Exemption wording | Pre-registered |
|---|---|---|---|---|
| A | *(no block)* | — | — | yes |
| B | "derived from this lens" | 20 / 4 | lens's own vocabulary | yes |
| C | "applies to every publication" | 25 / 5 | generic | yes |
| D | "applies to every publication" | **20 / 4** | generic | no |
| E | **"derived from this lens"** | 20 / 4 | **generic** | no |

## Result

| Arm | n | Violations per piece | sd | Clean pieces |
|---|---|---|---|---|
| A — control | 20 | **7.60** | 1.76 | 0 |
| B — derived projection | 30 | **3.97** | 1.99 | 0 |
| E — derived heading, generic body | 20 | **4.25** | 1.89 | 0 |
| D — generic heading, correct values | 20 | **5.65** | 1.73 | 0 |
| C — generic heading, loose values | 30 | **5.77** | 1.45 | 0 |

Decomposing the 3.63-violation gap between control and the full derived projection:

| Step | Δ | Share | Significant |
|---|---|---|---|
| A → C · a structured block exists at all | −1.83 | 50% | yes (t=4.1) |
| C → D · per-client **values** instead of house defaults | −0.12 | 3% | **no** (t=0.27, p=0.79) |
| D → E · heading claims the constraints bind **this publication** | −1.40 | 39% | yes (t=2.44, p≈0.02) |
| E → B · exemptions in the client's **own vocabulary** | −0.28 | 8% | **no** (t=0.50, p=0.62) |

## What this means

**1. Delivery works, and the lens prose does not.** Control fell 7.60 → 3.97 (t=6.6, p<0.0001). This
is not a case of the writer never being told: `xyz-2`'s Tone & Style section says "Sentences are
short and direct, typically 10-20 words" and "No paragraph exceeds four sentences", and after
PR #511 arm A received that document **in full**. It still violated 7.6 times per piece. Prose
delivery of a constraint is not delivery of a constraint.

**2. The two things U4/U5 exist to produce account for ~11% of the gain, neither significant.**
Per-client values bought nothing measurable — D carries B's exact numbers with generic framing and
is indistinguishable from C, which carries *looser* numbers (5.65 vs 5.77). Per-client exemption
vocabulary bought 0.28 (n.s.). The other ~89% comes from two constants: that a structured block
exists, and that its heading presents the limits as binding on this publication.

**3. A model cannot see whether text was derived.** It sees the block. Once D showed the values were
inert, "derivation" had no remaining causal channel except wording — and E confirms a heading
reproduces it. Anything a derived projection can say to the writer, a constant can say.

**4. Nothing achieved compliance. 0 of 120 pieces.** Not one piece in any arm satisfied all four
constraints; the best arm still averaged 3.97 violations. Delivery halves the problem. The plan
already knew what closes it and deferred it: validating finished output against the constraints.

## Recommendation

**Cut U4 and U5 as specified.** Ship instead a constant constraints block at the head of the lens
section of the writer prompt — roughly ten lines, honestly framed as binding for the publication,
carrying house-default values. That captures ~89% of the measured effect without the synthesiser
change, the projection payload, the regeneration-on-save lifecycle, the staleness marker, the retry
UI, or the three drift defences. U6's "projection first, prose below" collapses into it.

**Frame it honestly.** The effective heading asserts the limits bind this publication. A hardcoded
block must therefore carry limits that genuinely do — house defaults the publication is held to —
rather than claiming a derivation that did not happen. The measured lever is presenting constraints
as binding, not the word "derived".

**The remaining value is in enforcement, not delivery.** That is the plan's deferred item and, on
this evidence, the only thing that would move violations to zero.

## Limits — read these before acting

- **Effectively a one-constraint experiment.** Sentence length is ~95% of all violations recorded.
  Paragraph length, body questions and exclamations sat near zero in *every* arm including the
  control — floor effects, not compliance wins. A constraint the control already satisfies cannot
  show an effect.
- **Arms D and E were not pre-registered.** They were added after run 1 to break a confound (B was
  given the exact thresholds it is scored against). Their p-values carry no multiple-comparison
  protection. They are a mechanistic decomposition, not a re-slice hunting for significance — but
  the pre-registered rule, applied literally to arms A/B/C alone, fires "build U4/U5 as planned".
  **That rule is being overridden deliberately**, because D and E show the contrast it rested on
  (B beats C) conflated framing with values, and the values were the inert half.
- One client, one article, one model, one wording per arm. A different heading might beat E.
- Nothing here measures voice fidelity, only these four mechanical constraints.
- U5's regeneration half is untested by construction — the spike never edits a lens.

## Reproducing

```bash
npx tsx scripts/spike-projection-delivery.ts selftest     # scorer non-vacuity gate, 6 checks
SPIKE_DATA_DIR=/some/dir npx tsx scripts/spike-projection-delivery.ts run 10
```

A scorer defect worth recording: the first pass reported **zero violations in all three arms**,
which read as a clean result. The writer returns `content` as an *object*, the extractor only handled
strings, so it stringified the JSON and scored a blob with no line breaks — every paragraph check saw
one giant paragraph of escaped `\n`. A zero from a blind scorer is indistinguishable from a compliant
model. The harness now refuses to score anything that starts with `{` or lacks paragraph breaks, on
every trial rather than a sample, and the pre-registration required the control to show violations
> 0 before any arm could be believed.
