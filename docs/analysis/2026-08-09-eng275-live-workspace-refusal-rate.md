# The claim-check refusal rate on live client workspaces

**Date:** 2026-08-09 · **Issues:** ENG-275, ENG-274 · **Script:** `scripts/eng275-live-refusal-rate.ts`
**Head:** `5937f80f` · **Judge:** Opus 5, `SHIPPED_CLAIM_CHECK_CONFIG` (`judgeTrials: 1`) · **Spend:** $2.83

Every fabrication number we held was n = 4 on `xyz-2`, a test workspace, and all four were
pre-selected for having been refused. ENG-273's 46% came from 8 pairs on the same workspace. This is
the first measurement on the workspaces that bill.

## The number

**13 of 37 bodies refused — 35.1%.** Zero outages: all 37 judgements completed.

| | |
| -- | -- |
| live client workspaces | 6 |
| current `factual` outputs | 44 |
| judgeable (text body + verified sources) | 37 |
| **refused** | **13 (35.1%)** |
| judge outages | 0 |
| refusals stable over 3 trials | **13 of 13** |

The 7 non-judgeable rows are graphics and video classed `factual`; `resolveArticleBody` returns null
for them and production skips them the same way.

**The refusals are not judge noise.** ENG-273 established that this judge is non-deterministic at
temperature 0 and that a single trial can invert a reading. Every one of the 13 refusals was
re-judged twice more: **13 of 13 held, 0 flipped to pass.** Whatever the judge is objecting to, it
objects consistently.

## It is concentrated in one client

| workspace | refused | rate |
| -- | -- | -- |
| **Daman Markets** | **10 / 18** | **56%** |
| takaful emarat | 2 / 3 | 67% |
| South Era Network | 1 / 13 | 8% |
| south asian desk | 0 / 2 | 0% |
| MENA Fintech | 0 / 1 | 0% |

This is the finding with the most in it. A single gate, a single judge configuration, and a single
writer produce **56% refusals on one client's work and 8% on another's**. A property of the gate
would not do that. A property of the *material* would.

Daman Markets is finance — dense figures, index levels, analyst attribution. South Era Network is
general news. That is consistent with ENG-274's reading 4 (`bad retrieval → thin evidence →
confabulation → refusal`) and with the plain reading that figure-dense finance copy has more surface
on which to be unsupported. It does not distinguish between them.

## This is the PRE-fix baseline, and cannot be anything else

`7adf9f00` — the ENG-275 fix, where the writer starts reading the evidence it is judged against —
landed **2026-08-09 14:42 +0800**. The newest live-client `factual` output predates it (latest
2026-08-08). **Zero of these 37 bodies were written on the fixed seam.**

So this run says nothing about whether the fix works. It is the number a post-fix re-run is compared
against. Re-run `scripts/eng275-live-refusal-rate.ts` unchanged once live workspaces have generated
on the new seam; if the mechanism identified in ENG-275 is a real driver of refusals, 35.1% should
fall.

## Why the 13 refusals are NOT classified here

The intent was to split the 13 into "the gate was right" and "candidate false flag" with a mechanical
figure-and-quote check. **That instrument does not work at this precision, and the attempt is
reported here as a negative result.**

`scripts/eng275-mechanical-check.ts` was run, its flags spot-verified against the database by the
independent method, and **5 of 8 verified flags were false.** Four distinct mechanisms, each of which
made correct material read as invented:

| # | mechanism | what it did |
| -- | -- | -- |
| 1 | whitespace | article collapsed, source not — every quote spanning a line break "vanished" (the withdrawn ENG-274 finding) |
| 2 | wrong field | compared against `excerpt` only, so six *source headlines* quoted in the body read as fabricated |
| 3 | separators | article `14370` vs source `14,370` compared as strings |
| 4 | source-set scope | haystack built from `normalizeSources` (dedupes, caps at `MAX_SOURCES`); `52,348` lived in a dropped source and was reported invented |

Defects 1 and 2 were fixed and the check re-run before any number here was written down; 3 and 4 were
then caught by spot-verifying the survivors. That is four rounds of the same shape: **a comparison
between two texts that were not prepared the same way can only produce false positives, and it
produces them in the direction the author already expects.**

What survives verification, by `regexp_replace(…, '\s+', ' ') ilike` against the row's own sources:

| output | material genuinely absent from its sources |
| -- | -- |
| `5f5bf7d1` takaful emarat | figure **50,000**; quoted question **"Does this policy reflect my current life?"** |
| `77c4330b` Daman Markets | citation title **"Perpetual Futures Crypto Trading Explained"** — no source carries it; the row's real titles are *"Perpetual Futures: What They Are, How They Work & Where To Trade Them"* and the ICE/OKX piece |

Six other flagged phrases were **present** in their sources (`export ban from Russia`, `corporate
profits up so much`, `6-week`, `picked him out last summer`, `home renovation`, `new purchases`) —
near-verbatim rather than absent, which is a misquotation question, not a fabrication one.

So: **2 of 13 confirmed to carry material that is not in the source set. The other 11 are unexplained
by any string check** — which is *not* a synonym for "false flag". The judge refuses unsupported
*characterisation* too, and no string test can see that. Deciding those 11 needs the blind human read
ENG-274's pre-registration asked for, and three attempts have now failed to substitute a script for
it.

One of the 11 is worth a separate look regardless: `803e32c7` (Daman Markets, `language: en`, five
English sources) presents a full sentence of **Arabic** as a direct quotation. A translated paraphrase
rendered as verbatim speech is a real editorial defect that no string check against English sources
can adjudicate.

## What this changes

1. **The live rate is 35.1%, not 46%.** Same order as `xyz-2`, lower. The test workspace was not
   wildly unrepresentative — which retires the worry that every number so far described a fixture.
2. **The refusals are stable, so the gate is not flickering.** Whatever drives 56% on one client is a
   property of that client's material.
3. **ENG-274's central question is still open, and is a reading task.** The false-flag rate on real
   prose cannot be settled by string matching. Stop trying.
4. **The concentration is the lead worth following** — it points at ENG-276 (retrieval quality on
   finance topics) more sharply than anything in the original ticket.
