# Regulator rulebooks — source register

*ENG-404 U5. Last updated: 2026-08-24.*

Every baseline rulebook A47 ships is drafted from the regulator's own published rules, and every rule
in a seed cites the section it came from. This file is the register: which regimes exist, what was
read to draft them, and what is still missing.

## How a rulebook goes live

Four steps, and none of them is implied by the previous one:

1. **Drafted** — a seed file exists in `supabase/prepared/PREPARED_20260824_rulebook_<KEY>.sql`, with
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

Ordering follows **KD17**: the four UAE regimes are drafted and submitted for approval first, because
the one broken regulated workspace cannot be remapped until its UAE rulebook is approved.

| Key | Market | Regulator | Drafted | Approvable | Notes |
|---|---|---|---|---|---|
| `AE-DFSA` | UAE (DIFC) | Dubai Financial Services Authority | ✅ | ✅ **applied to prod 2026-08-24, awaiting approval** | Superseded the 2026-06-19 placeholder (now `is_current = false`) |
| `AE-FSRA` | UAE (ADGM) | Financial Services Regulatory Authority | ✅ | ❌ **NEEDS-LEGAL** | Status disclosure wording unread; source version not current |
| `AE-SCA` | UAE (mainland) | Securities and Commodities Authority | ❌ | — | Not drafted — see "Not yet drafted" |
| `AE-CBUAE` | UAE | Central Bank of the UAE | ❌ | — | Not drafted — see "Not yet drafted" |
| `SA-CMA` | Saudi Arabia | Capital Market Authority | ❌ | — | |
| `SA-SAMA` | Saudi Arabia | Saudi Central Bank | ❌ | — | |
| `QA-QFMA` | Qatar | Qatar Financial Markets Authority | ❌ | — | |
| `QA-QCB` | Qatar | Qatar Central Bank | ❌ | — | Flagged in the plan as likely NEEDS-LEGAL |
| `QA-QFCRA` | Qatar (QFC) | QFC Regulatory Authority | ❌ | — | |
| `KW-CMA` | Kuwait | Capital Markets Authority | ❌ | — | Flagged in the plan as likely NEEDS-LEGAL |
| `KW-CBK` | Kuwait | Central Bank of Kuwait | ❌ | — | |
| `BH-CBB` | Bahrain | Central Bank of Bahrain | ❌ | — | |
| `OM-FSA` | Oman | Financial Services Authority | ❌ | — | Flagged in the plan as likely NEEDS-LEGAL |
| `OM-CBO` | Oman | Central Bank of Oman | ❌ | — | |
| `MY-SC` | Malaysia | Securities Commission Malaysia | ❌ | — | |
| `MY-BNM` | Malaysia | Bank Negara Malaysia | ❌ | — | |
| `MY-LFSA` | Malaysia (Labuan) | Labuan FSA | ❌ | — | Only when a Labuan client exists |
| `SG-MAS` | Singapore | Monetary Authority of Singapore | ❌ | — | |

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

`AE-SCA` (mainland UAE) and `AE-CBUAE` complete the UAE batch KD17 puts first, and neither could be
drafted from a primary source in this pass:

- **SCA.** The governing instruments are the Promotion and Introduction Regulations under SCA Board
  Decision No. 13 of 2021, as amended by Decisions 02/RM, 03/RM and 04/RM of 2023. Law-firm
  summaries describe the content requirements (promotions must not be misleading and must disclose
  investment risk), but a summary is not a source to draft a regulated client's rulebook from. The
  decision texts themselves need retrieving from the SCA.
- **CBUAE.** The Consumer Protection Regulation (2020) and Consumer Protection Standards (2021)
  cover disclosure, fair treatment and the promotion of financial products, and mandate Arabic and
  English disclosure. `rulebook.centralbank.ae` refused automated access.

This is the one place in ENG-404 where a guess has a regulator on the other end of it, so neither is
drafted from inference. **The remap of the broken regulated workspace is blocked on the mainland
rulebook** (KD17), which makes SCA the highest-value next item in this workstream.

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
