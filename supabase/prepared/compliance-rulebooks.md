# Regulator rulebooks — source register

*ENG-404 U5. Last updated: 2026-08-25.*

Every baseline rulebook A47 ships is drafted from the regulator's own published rules, and every rule
in a seed cites the section it came from. This file is the register: which regimes exist, what was
read to draft them, and what is still missing.

## How a rulebook goes live

Four steps, and none of them is implied by the previous one:

1. **Drafted** — a seed file exists in `supabase/prepared/PREPARED_<date>_rulebook_<KEY>.sql`, with
   a per-rule citation comment.
2. **Applied** — Andre hand-runs the seed against prod. The rulebook now exists in the database.
3. **Approved** — Andre sets `is_approved = true` on the ruleset row after reading the rules
   (KD10, KD15). **This is the step that puts the regime in the operator's dropdown.**
4. **Selectable** — the country → regulator pair appears in Basics and on the client compliance page.

**Applied is not approved.** DFSA is the live example: its rulebook rows exist in production as of
2026-08-24, and it does not appear in the dropdown because nobody has approved it yet. A seed can
also be staged early, or carry `NEEDS-LEGAL` markers on rules nobody has validated. The dropdown filters on `is_approved`, so an applied-but-unapproved rulebook is
invisible and no client can be pointed at it. That is the safe resting state, and it is where every
rulebook starts.

## Status

**Four regimes are approved and selectable as of 2026-08-25: `AE-CMA`, `AE-DFSA`, `MY-SC`, `MY-BNM`.**

⚠ **Malaysia is the first country offering TWO entries, and nothing checks which one fits the piece.**
The SC covers capital markets; Bank Negara covers banking, insurance and consumer credit. The
regulator names in the dropdown are the only thing telling them apart. A wrong pick produces a clean
scan against rules that do not apply — reassurance, which is worse than no scan. If Malaysian clients
become common, this wants a guard rather than a convention.

Ordering follows **KD17**: the four UAE regimes are drafted and submitted for approval first, because
the one broken regulated workspace cannot be remapped until its UAE rulebook is approved.

| Key | Market | Regulator | Drafted | Approvable | Notes |
|---|---|---|---|---|---|
| `AE-DFSA` | UAE (DIFC) | Dubai Financial Services Authority | ✅ | ✅ **APPROVED + LIVE 2026-08-24** | Approved by Andre Teow. 12 phrases + 2 required disclaimers — the only regime here that checks disclosures |
| `AE-FSRA` | UAE (ADGM) | Financial Services Regulatory Authority | ✅ | ❌ **NEEDS-LEGAL** | Status disclosure wording unread; source version not current |
| `AE-CMA` | UAE (mainland) | Capital Market Authority | ✅ | ✅ **APPROVED + LIVE 2026-08-24** | Approved by Andre Teow; Daman Markets (prod) remapped onto it |
| `AE-CBUAE` | UAE | Central Bank of the UAE | ❌ | — | Not drafted — see "Not yet drafted" |
| `SA-CMA` | Saudi Arabia | Capital Market Authority (Saudi) | ✅ 2026-08-25 | ⚠ **NEEDS-LEGAL** | ⚠ A DIFFERENT regulator from `AE-CMA` — see "Two CMAs". 16 phrases + 2 disclaimers, from CMIR Annex 5.1 read in full. Blocking gap: the authorisation disclaimer is FALSE for a non-authorised client |
| `SA-SAMA` | Saudi Arabia | Saudi Central Bank | ✅ 2026-08-25 | ❌ **NEEDS-LEGAL** | 14 phrases + 1 disclaimer. **Weakest of the set — source not read end to end**, citations second-hand |
| `QA-QFMA` | Qatar | Qatar Financial Markets Authority | ❌ | — | |
| `QA-QCB` | Qatar | Qatar Central Bank | ❌ | — | Flagged in the plan as likely NEEDS-LEGAL |
| `QA-QFCRA` | Qatar (QFC) | QFC Regulatory Authority | ❌ | — | |
| `KW-CMA` | Kuwait | Capital Markets Authority | ❌ | — | Flagged in the plan as likely NEEDS-LEGAL |
| `KW-CBK` | Kuwait | Central Bank of Kuwait | ❌ | — | |
| `BH-CBB` | Bahrain | Central Bank of Bahrain | ❌ | — | |
| `OM-FSA` | Oman | Financial Services Authority | ❌ | — | Flagged in the plan as likely NEEDS-LEGAL |
| `OM-CBO` | Oman | Central Bank of Oman | ❌ | — | |
| `MY-SC` | Malaysia | Securities Commission Malaysia | ✅ | ✅ **APPROVED + LIVE 2026-08-25** | Approved by Andre Teow. 17 phrases + 2 disclaimers, from SC-GL/ADV-2020 **(R1-2025, eff. 1 Nov 2025)** read in full. ⚠ Both disclaimer wordings are OURS, not the SC's — they ship `warn`, and its NEEDS-LEGAL (1) is still open |
| `MY-BNM` | Malaysia | Bank Negara Malaysia | ✅ | ✅ **APPROVED + LIVE 2026-08-25** | Approved by Andre Teow. 16 phrases + 1 disclaimer, from PTD BNM/RH/PD 028-136 ¶13 read in full. ⚠ Endorsement rules are INFERRED from the general misleading standard, not named; disclaimer wording is ours |
| `MY-LFSA` | Malaysia (Labuan) | Labuan FSA | ❌ | — | Only when a Labuan client exists |
| `SG-MAS` | Singapore | Monetary Authority of Singapore | ❌ **BLOCKED** | — | Attempted 2026-08-25 and abandoned: **mas.gov.sg returned a maintenance page on every URL tried**, and Singapore Statutes Online returns 403 to automated fetches. No primary source could be read, so nothing was drafted rather than drafting from summaries |

## Drafted 2026-08-25 — the openly-published batch (KD24)

**`MY-SC` and `MY-BNM` were applied and approved on 2026-08-25** and have graduated to
`supabase/migrations/`. **`SA-CMA` and `SA-SAMA` remain staged, unapplied and unapproved** — each for
a reason stated in its own NEEDS-LEGAL block, not for want of attention. KD24 scoped this batch to regulators that
publish their conduct rules openly enough to ground; Qatar, Kuwait, Oman, the UAE central bank and the
ADGM gaps still wait for a client or for someone who can retrieve the primary texts.

Three of the four were read clause by clause from the regulator's own document. **`SA-SAMA` was not**,
and its ruleset label carries `SOURCE NOT READ IN FULL` so that provenance travels with the database
row rather than living only in a comment. Approve it last, or not until someone opens the PDF.

**Singapore was attempted and dropped.** Every MAS URL returned a maintenance page and Singapore
Statutes Online refuses automated fetches, so there was no primary source to draft from. Drafting it
from secondary summaries would have produced citations nobody had read — which is the exact failure
these rulebooks exist to catch. It is listed as BLOCKED, not missing.

### What is worth a second reader's attention

- **`SA-CMA` carries the one genuinely dangerous row in the set.** CMIR Annex 5.1 §5 requires a
  *capital market institution* to state that it is authorised by the Authority. Injected into a client
  that is **not** authorised, that line is a false claim of regulatory status in published work —
  worse than omitting a required disclosure. It ships `warn` and overridable, but nothing in the
  system knows which kind of client it is. It should be gated on a per-workspace flag, defaulted off.
- **`SA-SAMA` bars the regulator's NAME, not just claims of approval** (Art. 5.3), which is broader
  than any other regime here. Expect its four status rules to fire on ordinary news sentences like
  "SAMA raised the benchmark rate".
- **Malaysia needs both rulebooks, chosen per piece.** The SC covers capital markets, BNM covers
  banking, insurance and consumer credit. Picking the wrong one produces a clean scan against rules
  that do not apply — reassurance, which is worse than no scan.
- **Every disclaimer wording in this batch is ours, not the regulator's**, except `SA-CMA`'s
  past-performance line, which is CMIR Annex 5.1 §9(5)'s own phrasing. The DFSA is still the only
  regime where the regulator prescribes exact strings. That is why every new disclaimer ships `warn`
  rather than `fail`.

All four were dry-run against local Postgres inside rolled-back transactions; a deliberately corrupted
UUID was used to prove the dry-run actually fails rather than passing silently.

## Live state, 2026-08-24

**Two regimes are approved and in the dropdown: `AE-CMA` and `AE-DFSA`.** Both approved by Andre
Teow on 2026-08-24. A DIFC client and a mainland client can both be configured; ADGM cannot yet.

`AE-DFSA` is the more complete of the two: 12 prohibited phrases **plus 2 required disclaimers**
(the GEN 6.4.2(3) status disclosure and the COB 3.2.6(c) past-performance warning). It is currently
the only approved regime that checks for a missing disclosure at all.

`AE-CMA` specifically:

- 15 rules, all prohibited phrases, **no required disclaimer** (see its NEEDS-LEGAL note 1). A
  mainland piece is never told it is missing a disclosure — unlike a DIFC one.
- **Daman Markets (prod)** — the workspace whose free-typed jurisdiction
  ("United Arab Emirates (UAE) Mainland") had never resolved — is remapped onto it. Its gate now
  loads 15 rules where every submit and approve previously failed outright. Its 35 pieces were all
  `draft`, so the exempt-pieces trigger did not fire; it has 2 active approvers, so it can publish.
- The remap was written joined to the ruleset row, so it could only land on a current, approved
  baseline: a wrong key would have matched zero rows rather than storing a bad value.

**Consequence to know:** the dropdown offers two UAE pairs and nothing else. An ADGM client still
cannot be configured — `AE-FSRA` is drafted but carries two NEEDS-LEGAL gaps and is not approvable
as it stands. No client outside the UAE can be configured at all yet.

## Market structure — the two things a drafter gets wrong

### The UAE is a split jurisdiction; Saudi Arabia is not

The UAE runs **two independent financial free zones with their own legal codes**, plus the federal
mainland. Three separate rulebooks, and none of them substitutes for another:

| Where | Regulator | Key |
|---|---|---|
| DIFC (Dubai International Financial Centre) | DFSA | `AE-DFSA` |
| ADGM (Abu Dhabi Global Market) | FSRA | `AE-FSRA` |
| Mainland — the DFM and ADX markets | CMA (federal) | `AE-CMA` |

**The federal CMA does not regulate DIFC or ADGM.** They are independent free zones. A mainland
rulebook applied to a DIFC client would be the wrong rulebook, not a stricter one.

Saudi Arabia is the opposite shape: **one unified civil-law financial jurisdiction, no free zones.**
Every institution nationwide answers to two federal regulators — **SAMA** (the central bank) and the
**Saudi CMA**, an independent securities regulator under the Capital Market Law, which oversees the
Saudi Exchange (Tadawul), asset managers, funds and brokerages. So Saudi needs two rulebooks, not
one per zone.

### The SCA no longer exists

On **1 January 2026** the UAE federal government dissolved the **Securities and Commodities
Authority (SCA)** and replaced it entirely with the **Capital Market Authority (CMA)**.

This matters in three places, and it is why the mainland key is `AE-CMA` and not `AE-SCA`:

1. Most published commentary, and the 2023 promotion decisions themselves, are written in the SCA's
   name. They are the inherited instrument lineage, not a different regulator — but a drafter
   reading them will find no "CMA" anywhere and may conclude the source is wrong.
2. The one regulated workspace in production carries `regulator = 'Capital Market Authority (CMA)'`,
   which is **correct and current**. Only its free-text `jurisdiction` is unresolvable.
3. Anything still referring to `AE-SCA` predates this correction.

### Two CMAs

`AE-CMA` (UAE, federal, successor to the SCA) and `SA-CMA` (Saudi Arabia, under the Capital Market
Law) share an acronym and are **different regulators with different rulebooks**. The country prefix
in the key is what keeps them apart; never key a rulebook on the bare regulator code, and never let a
search for "CMA promotion rules" return one and get used for the other.

## Sources read

### `AE-DFSA` — UAE (DIFC), Dubai Financial Services Authority

| Reference | Document | Version read | URL |
|---|---|---|---|
| COB 3.2 | DFSA Rulebook, Conduct of Business Module, §3.2 "Communication of information and marketing material" | COB/VER22/07-13, re-verified rule-by-rule against COB VER48/03-25 | [rulebook](https://dfsaen.thomsonreuters.com/rulebook/cob-32-communication-information-and-marketing-material) · [PDF](https://dfsaen.thomsonreuters.com/sites/default/files/net_file_store/DFSA_COB_VER22_amended.pdf) |
| GEN 6.4 | DFSA Rulebook, General Module, §6.4 "Disclosure of regulatory status" | GEN/VER66/01-25 (current) | [PDF](https://dfsaen.thomsonreuters.com/sites/default/files/net_file_store/DFSA1547_1843_VER660125.pdf) |

Rules drawn: the mandated status disclosure (GEN 6.4.2(3) prescribes two exact strings), the
prohibition on misrepresenting status expressly or by implication (GEN 6.4.1), the clear/fair/not-
misleading duty (COB 3.2.1), and the prominent past-performance warning (COB 3.2.6(c)).

Deliberately **not** encoded, because they are structural rather than textual: the firm-name
requirement (COB 3.2.4(1)(a) — the checker cannot know a workspace's licensed entity name), the
Professional-Clients-only statement (COB 3.2.4(1)(c) — the checker cannot know a piece's intended
audience), and the past-performance source identification (COB 3.2.6(b)).

### `AE-CMA` — UAE mainland, Capital Market Authority

| Reference | Document | Version read | URL |
|---|---|---|---|
| MANUAL Ch.5 | Regulations Manual of the Financial Activities, Ch.5 "General obligations", Art.(1) cl.1 | Read verbatim from the regulator's PDF | [PDF](https://www.sca.gov.ae/assets/7949008c/en-licensing-of-the-financial-activities-and-jobs-approval.aspx) |
| MANUAL adopt | Chairman Decision No. (13/Chairman) of 2021 adopting the Manual | Full text | [PDF](https://www.sca.gov.ae/assets/5b93d7b5/the-chairman-of-the-authoritys-board-of-directors-decision-no-13chairman-of-2021-on-the.aspx) |
| DL 32/2025 · 33/2025 | The CMA's founding and market-regulation decree-laws | Cited in every 2026 Chairman Decision | — |
| RES 18/2026 | Chairman's Resolution No. (18/Chairman) of 2026, Technical Services Fees | Full text | [PDF](https://www.uaecma.gov.ae/assets/download/f5e3540b/18-2026wenglish.aspx) |

The grounding rule is one sentence, quoted verbatim from Ch.5 Art.(1) cl.1: licensed bodies must
ensure **"provision of valid, clear, fair and non-misleading information."** Every prohibited phrase
in the seed is a claim that fails that duty on its face. Promotion is a licensed activity in its own
right under the Manual (activity 9), with a licensed "Promotion manager" role.

The seed also flags both the current **CMA** name and the dissolved **SCA** name in endorsement
claims: a 2026 piece claiming "approved by the SCA" asserts endorsement by an authority that no
longer exists.

**Three NEEDS-LEGAL gaps, all recorded in the seed:**

1. **No mandated disclosure wording found.** The DFSA prescribes two exact strings; no CMA
   equivalent surfaced. So this rulebook enforces *no* required disclaimer, and a mainland piece will
   never be told it is missing one. **Do not fill the gap by copying the DIFC wording** — different
   jurisdiction, different regulator named.
2. **The pre-approval question is open.** The 2018 fee schedule carried a "Fee for approval for a
   licensed company to launch promotional advertising campaigns", implying campaigns needed the
   regulator's approval. Resolution 18/Chairman of 2026 Art.(3) **repeals that fee** — which does
   not say whether the *requirement* survives. It may now be free, or it may be gone. Both readings
   fit the text. If pre-approval still applies, **no content checker substitutes for it**: a piece
   could pass every rule and still be unlawful to publish without CMA sign-off. This is a workflow
   question for the client, not a rule.
3. **The Manual was not read end to end.** Ch.5 was read verbatim; the other sections are published
   through a JavaScript-rendered listing that could not be enumerated, so a dedicated
   promotion/marketing chapter may exist unread. Re-verify against the Manual as amended by Chairman
   Decisions (11/Chairman) and (13/Chairman) of 2026.

**Approving this one is a judgement call, and it is not the same call as DFSA's.** DFSA is complete.
This is partial — but the alternative for the mainland client is the status quo, where every submit
and approve fails outright because no rulebook resolves at all. Approving turns the gate on with
real, grounded phrase checks and no disclosure check; leaving it unapproved keeps the gate off.

### `AE-FSRA` — UAE (ADGM), Financial Services Regulatory Authority

| Reference | Document | Version read | URL |
|---|---|---|---|
| COBS 3.2 | ADGM FSRA Conduct of Business Rulebook, §3.2 | **COBS VER08.240220** — current is VER20.311025 | [PDF](https://en.adgm.thomsonreuters.com/sites/default/files/net_file_store/COBS_VER08.240220.pdf) |
| GEN 4.4 | ADGM FSRA General Rulebook, §4.4 "Disclosure of regulatory status" | Amendments appendix — **partial, list of permitted strings elided** | [PDF](https://assets.adgm.com/download/assets/Appendix+5+Proposed+amendments+to+GEN.pdf/1704f700a0bf11ef8a3c2ac294876140) |

**Two NEEDS-LEGAL gaps, both recorded in the seed file:**

1. **The regulatory-status disclosure is missing.** COBS 3.2.4(a)(ii) requires marketing material to
   state the firm's regulatory status, and GEN 4.4(1) requires key business documents to carry "one
   of the disclosures under this Rule" — but the accessible copy elides that list with "…". DIFC's
   equivalent prescribes two exact strings, so ADGM's very likely does too; that is an inference, not
   a source, and a mandated disclosure written from inference would put wrong wording in front of a
   real regulator's licensee.
2. **The source read is not the current version.** COBS 3.2 was read from VER08 (Feb 2020); current
   is VER20 (Oct 2025). Newer versions sat behind an access control this drafting could not pass.

ADGM is deliberately **not** cloned from DFSA even though the two sections are near-identical in
structure — KD11 exists because a DIFC client and an ADGM client answer to different rulebooks, and
the difference is already visible: ADGM COBS 3.2.6(c) additionally requires comparable data for each
year and at least five years' data where available, which DIFC COB 3.2.6 does not.

## Not yet drafted

`AE-CBUAE` is the last of the UAE batch KD17 puts first, and it could not be drafted from a primary
source in this pass:

- **CBUAE.** The Consumer Protection Regulation (2020) and Consumer Protection Standards (2021)
  cover disclosure, fair treatment and the promotion of financial products, and mandate Arabic and
  English disclosure. `rulebook.centralbank.ae` refused automated access.

Nothing here is drafted from inference — this is the one place in ENG-404 where a guess has a
regulator on the other end of it.

## Conventions a new seed must follow

- One file per regime: `supabase/prepared/PREPARED_<date>_rulebook_<KEY>.sql`.
- Fixed UUIDs so the seed is idempotent — and **hex only**: `fsa` is not a valid UUID fragment.
- Set `country_code`, `regulator_code`, `regulator_name`; leave `is_approved` false.
- Supersede an existing baseline by flipping `is_current = false` in the same transaction — the
  partial unique index permits exactly one current baseline per jurisdiction.
- Every rule carries a `Source:` comment naming the section it came from.
- A rule that cannot be grounded gets a `NEEDS-LEGAL` block saying what is missing and how to resolve
  it — never invented content.
- Required disclaimers: `severity = 'fail'`, `overridable = false` (a firm may extend a mandated
  disclosure, never drop it). Prohibited phrases: `severity = 'warn'`, `overridable = true` (advisory
  — a phrase can appear inside a quotation or a warning, so a match prompts a human to look).
