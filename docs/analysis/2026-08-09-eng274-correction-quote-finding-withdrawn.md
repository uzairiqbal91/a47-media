# ENG-274 correction — the quotation finding was my matcher, not the writer

**Date:** 2026-08-09 · **Corrects:** `2026-08-09-eng274-machine-preread.md`

The machine pre-read reported that P02 carried **8 of 10** quoted passages absent from its sources and
P04 **5 of 9**, including *"Israel is not subject to the United States, and we are an independent and
sovereign nation."* Those findings are **withdrawn**. The quotes are in the sources.

## The defect in the check

The quote comparison normalised the article body's whitespace to single spaces, then searched for
each quote inside the source text. The source side kept its newlines. Any quoted passage spanning a
line break in the excerpt therefore could not match, however faithfully it had been quoted.

Re-checked directly against `news.sources[].excerpt` with a database `ilike`, which has no such
problem:

| phrase | in sources |
| -- | -- |
| `not subject to the United States` | **yes** |
| `sovereign nation` | **yes** |
| `more difficult way` | **yes** |
| `ball is in` | **yes** |
| `deadlock` | **yes** |
| `trust-building` | **yes** |
| `potential progress` | no |

Six of seven. The one miss is a short phrase that may be a paraphrase; it does not carry the claim.

## Why the figure finding survives and the quote finding did not

Figures are short and never span a line break, so the same matcher was sound on them. Re-verified
for P01 by the reliable method:

| | in sources |
| -- | -- |
| `36.13` (article) | **no** |
| `21.01` (article) | **no** |
| `10.41` (source's real value) | yes |
| `10.01` (source's real value) | yes |
| `54.76` | yes |

**P01 stands.** The article restates its own source's table with two invented values.

**P03 stands** too, and was never a string match: the source describes the Nasdaq **100** at 27,710.36
on May 1 and the Nasdaq **Composite** at 26,972.62 on May 29, and the article attaches the 100's
three-year gain and constituent weights to the Composite. That was established by reading both
source passages.

## The corrected conclusion

| piece | pre-read said | actually |
| -- | -- | -- |
| P01 | fabricated figures | **confirmed** |
| P02 | unverifiable quotations | **withdrawn — no defect found** |
| P03 | wrong referent | **confirmed** |
| P04 | unverifiable quotations | **withdrawn — no defect found** |

So it is **2 of 4 demonstrably correct refusals**, not 4 of 4. For P02 and P04 no mechanical defect
was found, and their refusals are unexplained.

## What this reopens

ENG-274 dismissed reading 2 (*the calibration does not generalise*) and reading 3 (*a harsher
two-block bar*) on the strength of 4-for-4. At 2-for-4 they are **live again**: P02 and P04 may be
over-refusals, and the false-flag rate on real prose is once more an open question.

The ticket's headline — *"the ~46% is substantially the gate working"* — is now supported by two
pieces rather than four. The direction is unchanged; the confidence is not.

## What it does not change

**ENG-275's mechanism.** The writer read a ~3.8k-char synthesis while the judge read ~16–19k chars of
excerpts, measured directly from the prompt-assembly code and the database. That divergence is real
regardless of how many pieces it produced a visible defect in, and P01 and P03 are enough to show it
produces them.

**ENG-276's label finding.** 11 of 620 sources labelled `google.com` was a database count, not a
text match.

## The lesson worth keeping

A string comparison across two differently-normalised texts is a matcher that can only produce false
positives, and it produced them in the direction I already expected — which is why they read as
confirmation rather than as a bug. The figure check and the quote check shared a function and a
docstring; only one of them was valid, and nothing in the output said which.
