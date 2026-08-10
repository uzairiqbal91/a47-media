# The claim-check refusal rate on live client workspaces

**Date:** 2026-08-09 · **Issues:** ENG-275, ENG-274, ENG-276, ENG-277 · **Script:** `scripts/eng275-live-refusal-rate.ts`
**Head:** `5937f80f` · **Judge:** Opus 5, `SHIPPED_CLAIM_CHECK_CONFIG` (`judgeTrials: 1`) · **Spend:** $2.83

Every fabrication number we held was n = 4 on `xyz-2`, a test workspace, and all four were
pre-selected for having been refused. ENG-273's 46% came from 8 pairs on the same workspace. This is
the first measurement on the workspaces that bill.

> **Correction, same day.** This document first reported **35.1% (13/37)**. That was wrong: **9 of the
> 37 bodies were never judged at all.** `checkClaims` returns a bare `{ ok: true }` when every source
> carries a pre-ENG-135-U3 head-500 excerpt, and the first version of the script did not record
> `ClaimCheckResult.diagnostics` — the only field that separates a pass from a silent no-op. The
> corrected rate is **46.4% (13/28)**. The script now excludes skips from the denominator and prints
> them; see "How the first number was wrong" below.

## The number

**13 of 28 judged bodies refused — 46.4%.** Zero outages among the 28.

| | |
| -- | -- |
| live client workspaces | 6 |
| current `factual` outputs | 44 |
| with a resolvable text body + verified sources | 37 |
| **never judged** (pre-U3 excerpts → `checkClaims` no-ops) | **9** |
| **judged** | **28** |
| **refused** | **13 — 46.4%** |
| judge outages | 0 |
| refusals stable over 3 trials | **13 of 13** |

The 7 rows dropped from 44 to 37 are graphics and video classed `factual`; `resolveArticleBody`
returns null for them and production skips them the same way.

**This lands on ENG-273's 46% almost exactly.** Two independent corpora — 8 pairs on `xyz-2`, 28
bodies across six live clients — agree on the rate. The test workspace was not a fixture; it was
representative.

**The refusals are not judge noise.** ENG-273 established that this judge is non-deterministic at
temperature 0 and that a single trial can invert a reading. Every one of the 13 was re-judged twice
more: **13 of 13 held, 0 flipped to pass.** Whatever the judge objects to, it objects consistently.

## Per workspace, over judged bodies only

| workspace | refused | rate | never judged |
| -- | -- | -- | -- |
| **Daman Markets** | **10 / 18** | **56%** | 0 |
| takaful emarat | 2 / 3 | 67% | 0 |
| South Era Network | 1 / 4 | 25% | **9** |
| south asian desk | 0 / 2 | 0% | 0 |
| MENA Fintech | 0 / 1 | 0% | 0 |

The spread is real but much weaker than the uncorrected numbers suggested (which read 56% vs 8%).
**56% against 25% on n = 4 is a hint, not a finding.** Daman Markets carries 18 of the 28 judged
bodies and 10 of the 13 refusals, so the aggregate rate is largely that one client's rate.

## The 9 unjudged bodies are a real gap, but a closing one

All 9 are South Era Network, all dated **2026-07-24 to 2026-07-28**, and every one of their excerpts
is exactly **500 characters** — the pre-U3 head-500 shape. Every judged body carries 4,000-char
excerpts and dates from **2026-07-27** onward.

So the branch's own claim in `claim-check.ts` holds: *"Self-expiring — every row written after U3
carries `excerpt_v`, so this branch stops firing on its own."* The cutover happened around
2026-07-27. **No recent row takes the skip.** No ticket needed; it is worth knowing that ~24% of the
live `factual` corpus is publishable with the claim check silently not running, and that all of it is
July.

## ENG-276's causal chain, tested — and unsupported in its "thin evidence" form

ENG-276 proposes: *thin or irrelevant evidence → the writer has a story to tell and nothing to tell it
with → it fills the gap → the claim check refuses.* With 28 judged bodies and a real outcome variable,
the volume half of that is now testable. Confined to **Daman Markets**, the only workspace with a
usable split (10 refused / 8 passed), so the workspace effect cannot masquerade as the mechanism:

| | median evidence chars | median body chars | body / evidence |
| -- | -- | -- | -- |
| **refused** (n=10) | **16,000** | 4,496 | **0.299** |
| passed (n=8) | 15,513 | 3,613 | 0.348 |

**Evidence volume is indistinguishable, and the refused bodies carry *less* expansion pressure, not
more.** Median source count is 5 for refused and 4 for passed. Whatever drives 56% refusals in this
workspace, it is not that the writer was handed too little material.

That kills the *thinness* form of the chain. It does **not** touch the *relevance* form — 16,000
characters of evidence about the wrong angle is not thin, and the Panama City roundup was never a
volume problem. Distinguishing those two was previously impossible; now only one remains, and it is
the one ENG-276's Option C (rank the evidence budget by angle-relevance instead of shortest-first)
addresses. Measuring angle-relevance per source, and correlating that with refusal within Daman
Markets, is the next test — and unlike this one it costs a model call per source.

## How the first number was wrong

`checkClaims` has four no-op paths that return a bare `{ ok: true }`: the kill switch, a non-`factual`
class, an empty body, and `!set.hasPostFixEvidence`. The last one fires on real live data. A skipped
body is indistinguishable from a passed one unless you read `diagnostics`, which is documented as
*"Present ONLY when the judge actually ran"* and exists for exactly this reason.

The script recorded `ok`, `overridable` and `reason`, and derived `completed = ok || overridable`. A
skip satisfied that and was counted as a pass. Nine of them dragged 46.4% down to a reported 35.1%,
and the error pointed the *reassuring* way — the live rate looked better than the test workspace's.

The instrument now records `diagnostics`, excludes skips from the denominator, prints them per
workspace, and the header documents the trap. Same family as the two guards already in the script
(never a rate off an empty set; outages excluded and alarmed): **something that did not happen being
counted as something that did.**

## Why the 13 refusals are NOT classified here

The intent was to split them into "the gate was right" and "candidate false flag" with a mechanical
figure-and-quote check. **That instrument does not work at this precision, and the attempt is
reported as a negative result.**

`scripts/eng275-mechanical-check.ts` was run, its flags spot-verified against the database, and **5 of
8 verified flags were false.** Four distinct mechanisms, each making correct material read as
invented:

| # | mechanism | what it did |
| -- | -- | -- |
| 1 | whitespace | article collapsed, source not — every quote spanning a line break "vanished" (the withdrawn ENG-274 finding) |
| 2 | wrong field | compared against `excerpt` only, so six *source headlines* quoted in the body read as fabricated |
| 3 | separators | article `14370` vs source `14,370` compared as strings |
| 4 | source-set scope | haystack built from `normalizeSources` (dedupes, caps at `MAX_SOURCES`); `52,348` lived in a dropped source |

What survives verification, by `regexp_replace(…, '\s+', ' ') ilike` against the row's own sources:

| output | material genuinely absent from its sources |
| -- | -- |
| `5f5bf7d1` takaful emarat | figure **50,000**; quoted question **"Does this policy reflect my current life?"** |
| `77c4330b` Daman Markets | citation title **"Perpetual Futures Crypto Trading Explained"** — no source carries it; the row's real titles are *"Perpetual Futures: What They Are, How They Work & Where To Trade Them"* and an ICE/OKX piece |

Six other flagged phrases were **present** (`export ban from Russia`, `corporate profits up so much`,
`6-week`, `picked him out last summer`, `home renovation`, `new purchases`) — near-verbatim rather than
absent, which is a misquotation question, not a fabrication one.

So **2 of 13 confirmed; the other 11 are unexplained by any string check**, which is not a synonym for
"false flag" — the judge also refuses unsupported *characterisation*, which no string test can see.
Deciding those 11 needs the blind human read ENG-274 pre-registered. Three scripted attempts have now
failed to substitute for it.

One of the 11 deserves a look regardless: `803e32c7` (Daman Markets, `language: en`, five English
sources) presents a full sentence of **Arabic** as a direct quotation.

## This is the PRE-fix baseline and cannot be anything else

`7adf9f00` — where the writer starts reading the evidence it is judged against — landed **2026-08-09
14:42 +0800**. The newest live-client `factual` output is 2026-08-08. **Zero of the 28 judged bodies
were written on the fixed seam.** Re-run the script unchanged once they have been; that is ENG-277.

## What this changes

1. **The live rate is 46.4%, matching `xyz-2`.** The worry that every prior number described a test
   fixture is retired — by agreement between two corpora, not by one.
2. **The refusals are stable**, so the gate is not flickering.
3. **ENG-276's thin-evidence chain is unsupported** within the workspace where refusals concentrate.
   Its relevance chain survives and is now the only live version.
4. **ENG-274's question is still open and is a reading task.** Stop building matchers.
5. **The workspace concentration is a hint at n = 4 on the low side**, not the finding it first looked
   like.
