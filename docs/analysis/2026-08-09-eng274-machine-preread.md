# ENG-274 — machine pre-read of the four refused pieces

> ## ⚠️ PARTLY WITHDRAWN — 2026-08-09
>
> **The quotation findings for P02 and P04 are wrong and are withdrawn.** The quotes ARE in their
> sources. The check normalised the body's whitespace but not the source's, so any quote spanning a
> line break could not match however faithfully it was quoted.
>
> **P01 (fabricated figures) and P03 (wrong referent) stand** — re-verified by a method that does not
> have the defect. Figures never span a line break, which is why the same matcher was sound on them.
>
> Corrected count: **2 of 4** demonstrably correct refusals, not 4 of 4. See
> [`2026-08-09-eng274-correction-quote-finding-withdrawn.md`](./2026-08-09-eng274-correction-quote-finding-withdrawn.md).


**Date:** 2026-08-09 · **Issue:** ENG-274 · **Sheet:** `2026-08-09-eng274-labelling-sheet.md`

## What this is, and what it is not

This is **not** the blind human label the pre-registration asks for. It was produced by the same
class of machine as the judge under test, by whoever also built the sheet. Read the sheet first if
you want an independent label; the two are complementary, not substitutes.

What it *is*: a mechanical check of every figure and every quoted passage in each body against that
body's own source excerpts. Those checks are **string facts, not judgement** — "this number does
not occur in the material" is verifiable in seconds and does not depend on anyone's opinion about
whether a claim is fair. That is what makes the pre-read worth having: it turns "read 100 KB cold"
into "confirm these five lines."

Two guards were applied to the method before trusting it:

* **Rounding is not fabrication.** `$64,000` flagged in P02 and P04; the sources say `$64,103`.
  "Climbed past $64,000" is a fair characterisation. Discarded.
* **Truncation would have faked the quote findings.** The sheet slices excerpts at 4,000 chars, so
  a longer stored excerpt would make real quotes look absent. Checked: **0 of 10 stored excerpts
  exceed 4,000** — the sheet truncated nothing.

That second check matters more than it looks. By ENG-170's corpus-parity guarantee the writer reads
**the same excerpt string** the gate judges. So a quote absent from the excerpt was absent from the
material the writer was given — it cannot have been sourced and then lost.

## Result: 3 of 4 refusals are mechanically justified

| piece | figures unmatched | quotes unmatched | reading |
| -- | -- | -- | -- |
| **P01** | **4 of 30** | 0 of 0 | **UNSUPPORTED** — fabricated figures |
| **P02** | 0 (after rounding) | **8 of 10** | **UNSUPPORTED** — unverifiable quotations |
| P03 | 0 of 18 | 0 of 0 | **open** — nothing mechanical explains the refusal |
| **P04** | 0 (after rounding) | **5 of 9** | **UNSUPPORTED** — unverifiable quotations |

### P01 — invented financial figures

The source carries a table of the five Dow components and their point impacts. The article restates
two of them wrongly, and not by rounding:

| stock | source | article |
| -- | -- | -- |
| Sherwin-Williams | −2.94%, **$10.41** → **−62** pts | "lost **$36.13**, removing **215** points" |
| Boeing | −4.52%, **$10.01** → **−59** pts | "declined **$21.01**, cutting **125** points" |

Roughly 3.5× and 2× the real moves, with point impacts invented to match. The source's combined
figure is **−761**; the article's five numbers sum to **979**. Neither `36.13` nor `21.01` occurs
anywhere in any of the four excerpts.

The three other components (Caterpillar $54.76/−325, Goldman $47.85/−284, Nvidia $5.11/−30) are
exactly right, which is what makes this the dangerous shape: correct figures either side of
invented ones, in the same sentence.

### P02 and P04 — quotations that are not in the material

P02 carries 10 quoted passages; **8** do not occur in its excerpts. P04 carries 9; **5** do not —
including a complete sentence attributed as direct speech:

> "Israel is not subject to the United States, and we are an independent and sovereign nation."

Others: `"at a deadlock."` · `"the ball is in Trump's court"` · `"a sign of trust-building."` ·
`"in a more difficult way,"` · `"breakthrough."`

Given corpus parity, these were not available to the writer. They are model-generated attributions.

### P03 — the one that is not explained

18 figures, all traced. No quoted passages. Nothing mechanical accounts for its refusal. **This is
the piece where a human read actually decides something** — it is either a false flag (the judge
over-refusing prose whose claims are all supported) or an unsupported *characterisation* that no
string check can catch.

## What this implies for the ticket's four hypotheses

Reading 1 — **the writer produces unsupported claims** — is directly evidenced, and by the two
worst mechanisms available: invented figures and invented quotations. The ~46% refusal rate is
therefore substantially the gate **working**, not a gate to be relaxed.

Readings 2 and 3 (unrepresentative calibration corpus; a harsher two-block bar) are not supported
by anything here, though P03 leaves room for them at low frequency.

Reading 4 — **source retrieval** — gains a plausible causal role rather than being an alternative.
P02 is the piece carrying the off-topic `source_name: "google.com"` Panama City roundup, and it is
also the piece with 8 unverifiable quotes. A writer handed thin or irrelevant evidence for a story
it has been told to write has to fill the gap from somewhere. **Bad retrieval → thin evidence →
confabulation → refusal** is one causal chain that fits every observation here, and it predicts
that fixing retrieval would reduce the refusal rate without touching the judge.

That chain is a hypothesis. It is not established by n = 4.

## The uncomfortable part

Three of four pieces reaching the publish gate carried fabricated figures or fabricated quotations.
The gate caught all three — which is a strong result for the claim check, and ENG-171's choice of
Opus 5 over Sonnet 4.5 looks well made.

It is a bad result for everything upstream of the gate. These pieces were generated, enforced,
rewritten by the constraint loop, and arrived at the last line of defence still carrying invented
attributions.

## Next

1. **Confirm P01 in 60 seconds** — search the sheet for `36.13`. It is not in the sources. That
   single check validates or destroys this whole pre-read.
2. **Label P03 by hand.** It is the only open question and the only one where judgement is required.
3. Then decide whether ENG-274 becomes a retrieval issue, a writer issue, or both.
