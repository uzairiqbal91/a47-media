# ENG-241 — what happens to the content in the deleted fields

*2026-08-09. **Andre's decisions are recorded below.** The schema deletion is safe on its own:
deleted keys stay in `json_payload` as inert data.*

**Status:** the A47 News red is answered and applied. Everything else in the DROP column is
approved and needs no action — "drop" means the value stops being reachable through the form, not
that anything is deleted. The **LENS** moves (6 values, 4 workspaces) are agreed in principle and
will be done one client at a time, since each is a lens edit and a re-approval.

---

## DECISION (2026-08-10) — §15 retained in full, and every retained field now reaches the agent

Andre, after the smoke test:

> *"§15 Standing editorial guidance needs to be retained in full, and it should be read as part of
> the writer agent's prompt instructions. In fact, all fields that we retain on the editorial
> guidelines should go into the agent as context. Just make sure that it's not a duplicate of what
> we already have in the house lens."*

**Implemented.** The spec is 15 fields across 7 sections; §15 carries all four of its fields again;
and `GENERATION_VIEW_FIELD_KEYS` now equals the spec exactly, pinned by a test. The admission rule
changed from "delete what nothing reads" to the stronger **"a field survives only if the agent is
given it"** — a field kept in the form but omitted from the agent's context turns three tests red.

### The duplication check, measured rather than asserted

Every §15 line of 40+ characters on every workspace, checked for a verbatim appearance in that
client's own House Lens:

| workspace | §15 lines checked | also verbatim in the lens |
| -- | -- | -- |
| Daman Markets | 17 | **0** |
| South Era Network | 29 | **0** |
| Myco Sports | 8 | **0** |
| berita ks | 6 | **0** |
| takaful emarat | 7 | **0** |
| A47 News | 6 | **1** |

**1 duplicate line in 73 across the live clients**, and it is this one on A47 News:

> *"Content is structured for swipeable slides and captions read during a commute, not long-form
> consumption."*

That is audience/format framing, which genuinely belongs in the lens — a single seeder bleed, not a
structural overlap. Not worth a de-duplication mechanism; worth knowing it can happen.

The reason the overlap is near-zero is categorical, not lucky: **the lens carries voice** (tone,
perspective, audience, topics) and **§15 carries operations** (citation format, article structure,
verification procedure, what closes a piece). The seeder prompt enforces the split at source. If a
future seeder run puts tone into §15, that is a prompt bug to fix there, not a reason to re-cut the
schema.

### What the agent actually gains

Rendered from live payloads, this is what each client's guideline block becomes:

| workspace | chars into the agent's prompt | the substantive gain |
| -- | -- | -- |
| South Era Network | 3,160 | multi-source default, single-sourcing stated in copy, distress warnings |
| Daman Markets | 2,386 | superscript citations, 3-point opening summary, Gulf-relevance tie-back, backlinks |
| berita ks | 1,733 | direct quotes, full titles for senior figures, quote officials without adding opinion |
| A47 News | 1,571 | caption ends on a question + ⇩, source allowlist, two-person visa/labour verification |
| Myco Sports | 1,556 | 4–5 question FAQ close, dramatic hook, mid-article streaming promo |
| takaful emarat | 1,361 | plain language, headers and bullets, FAQ before the CTA |

**None of this reached the writer before.** It is the clearest evidence for ENG-241's premise: these
standards were written down, stored, and decorative.

⚠️ **It takes effect on RE-APPROVAL, not on merge.** The agent reads the approval-time snapshot, so
each client's guideline must be re-approved once before its §15 reaches the writer.

---

## ⚠️ CORRECTION (2026-08-10) — the filter below was the wrong one

**Andre caught this during the PR smoke test.** Comparing §15 on Daman Markets between prod and
the preview, he found the preview showed the "Never…" red lines while prod additionally showed
`things_we_always_do`:

> *"Every factual claim must be followed by a superscript citation marker (⁽¹⁾, ⁽²⁾) with full
> numbered source list at end. Every article opens with a 3-point summary… Every global event must
> be tied back to Gulf relevance… Backlink to existing Daman Markets articles…"*

That is a real, specific, per-client editorial standard. **It does not appear anywhere in the table
below**, because I filtered on the STATUS MARKER — and it is marked `INFERRED`, not
`confirmed by AM`.

**The marker records who typed it, not whether it is worth keeping.** The seeder derived that rule
from Daman Markets' own samples and interview; `INFERRED` means "derived, not yet countersigned",
not "invented" and certainly not "worthless". Filtering on provenance to answer a question about
value is the same shape of error as taking a read site for a live caller (§16, above).

### Re-measured on CONTENT rather than marker

Across the 6 live client workspaces (excluding `xyz`, `xyz-2`, `Asad_test`, `ZZ U9b Test`, `THR`),
deleted fields holding ≥120 characters, counting how many hold a value that DIFFERS per client:

| field | clients with real text | distinct values | |
| -- | -- | -- | -- |
| `section_5.format_mix` | 6 | 6 | the production plan: formats, target %, word counts, structural rules (up to 3,652 chars) |
| ~~`section_15.things_we_always_do`~~ | 6 | 6 | **NOT DELETED — the one Andre found, and finding it is why all four §15 fields were put back.** Listed here only so the count below reconciles; it needs no migration. |
| `section_2.reference_samples` | 6 | 6 | the URLs the House Lens was built from |
| `section_9.region_specific_tier1_sources` | 6 | 6 | which publications count as tier-1 for this client |
| `section_3.primary` / `secondary` / `tertiary_beats` | 6 | 6 | the beat mix |
| `section_17.differentiation`, `.category_conventions` | 6 | 6 | positioning |
| `section_11.ai_image_visual_cues` | 6 | 6 | hand-written brand visual direction |
| `section_4.cross_border_framing_rules` | 5 | 5 | diaspora framing |
| `section_2.signature_quote_*` (6 fields) | 4–5 | 4–5 | the client's verbatim words from the lens interview |
| `section_9.attribution_rules`, `section_6.structural_labels`, `section_11.alt_text`/`caption_rules` | 4 | 4 | |

**~30 field types carry distinct per-client content**, not 36 values in total. Genuinely worthless
by the same measure (identical string on every client, i.e. template boilerplate): `appendix_c.*`,
`appendix_a.verification_commitment`, `section_6.global_llm_tic_ban_list`.

### What this does and does not change

- **It does not change the code.** Every one of these fields is still read by nothing. Deleting
  them from the form is still correct, and PR #562 still stands.
- **It does not risk any data.** All of it stays in `json_payload`. Nothing is destroyed by the
  merge, whatever we decide later.
- **It does change the migration decision.** "Drop the other 981" was reasoning from a bad filter
  and should not be approved on that basis. The table below is kept for the record but its
  headline number is not the right one.
- **It sharpens what the real problem is.** Daman Markets' citation rule has NEVER reached the
  writer — `things_we_always_do` was never in the twelve. It is not about to be lost; it has been
  decorative since the day it was written. That is ENG-241's thesis demonstrated on live data, and
  it argues for **wiring** the best of this content (the explicit ENG-241 follow-up), not merely
  finding it a new place to sit unread.

---

## The number I originally reported (superseded by the correction above)

**1,017 stored field-values sit in deleted fields. 36 of them were confirmed by a human.**

The other 981 are machine-inferred, appendix boilerplate, or blank placeholders. They are
regenerable or worthless, and the proposal is to drop them without further review.

| | count | proposal |
|---|---|---|
| Deleted field-values with content | 1,017 | — |
| …machine-inferred (`INFERRED*` / `DEFAULT_APPLIED`) | 981 | **Drop.** Regenerable; nothing read them |
| …**human-confirmed** (`confirmed by AM` / `confirmed by interview`) | **36** | **Decide, per the table below** |

The 36 span 6 workspaces (2 of them on the `Asad_test` fixture). 13 workspaces have guidelines;
7 have nothing hand-confirmed to lose.

> **Revised 2026-08-09 after §16 was cut.** An earlier version of this table kept §16 (visual
> identity) on the grounds that `resolveApprovedVisualSystem` reads it. Nothing calls that
> function — the whole ENG-194 cluster is unwired — so §16 was a duplicate of
> `brand_kits.visual_identity`, which is what generation actually reads. §16 is deleted, the
> survivor list is the twelve the ticket originally named, and the visual-identity rows below
> moved from "keep" to "the brand kit already has it".

---

## The 36, with a proposed destination

> **The 36 were counted while §15 was still being cut to `red_lines` alone.** §15 was then retained
> in FULL (the decision at the top of this file), so any §15 row below is struck through and needs
> no migration: those fields are live, editable, and read by the writer agent. The count is left at
> 36 rather than re-derived because it is the historical figure the rest of this section is written
> against — but the actionable set is smaller by every §15 row.

Legend — **KEEP** = move into a surviving field · **LENS** = belongs in the House Lens, not this
document · **DROP** = no destination, and losing it is acceptable · ~~struck through~~ = the field
was retained after all; do nothing.

### A47 News — 17 values *(live, approved)*

| field | content | → | why |
|---|---|---|---|
| `section_11.ai_image_visual_cues` | brand palette `#D35152`/`#242424`/`#FFFFFF`, mood, composition, typography, photography | **DROP**, but ⚠️ **see below** | §16 is gone too; the brand kit owns visual identity |
| `section_10.banned_framings` | `["religion or political leaning"]` | **KEEP → §15.red_lines** | a prohibition that should bind generation; §15 red_lines is empty here |
| `section_1.editorial_owner` | "Amna Soomro" | **DROP** ✅ | `client_workspaces.editorial_owner_name` is NULL, so this is the only record — Andre accepted losing it |
| `section_1.primary_editorial_contact` | "Amna Soomro" | **DROP** | same person as above |
| `section_1.onboarding_date` | "24th July 2026" | DROP | the row's `created_at` carries it |
| `section_2.*` (7 values) | lens dates, approver "Amna Soomro" | DROP | the lens tables carry all of it |
| `section_7.stories_per_day_target` / `_cap` | 5 / 5 | DROP | nothing schedules on it |
| `section_7.weekend_policy` | `same_volume` | DROP | nothing schedules on it |
| `section_8.run_breaking_lane` | `no` | DROP | no breaking lane exists |
| `section_11.hero_image_style` | `mixed` | DROP | the brand kit has no equivalent field |

> ✅ **The A47 News red — RESOLVED and APPLIED, 2026-08-09.**
> An account manager had hand-confirmed `#D35152` in the guideline, while
> `brand_kits.visual_identity` — **what every generated graphic actually uses** — held `#e60000`.
> They had disagreed all along; this ticket only made it visible.
>
> **Andre confirmed `#D35152` is correct.** `brand_kits.visual_identity.palette` for A47 News
> (`brand_kit_id 4aeafb33-8b48-4720-98a0-4cdf0d63bf52`) now reads
> `["#D35152", "#ffffff", "#000000", "#0a66c2", "#f2f2f2"]` — the wrong red removed, the right
> one in the primary slot. `mood`, `typography`, `composition`, `photography_style` and
> `subjects` were left byte-identical; `brand_kits.colors` (legacy, unread for palette purposes)
> was not touched.
>
> ⚠️ **This correction is not durable.** `storeVisualIdentityFromIngest` does an unconditional
> `update({ visual_identity })` — it replaces the whole object with whatever the vision pass
> reads. **Re-running the ingest for A47 News will silently restore `#e60000`.** The guideline
> had status markers to stop research overwriting a human; the brand kit has no equivalent. Worth
> fixing separately; recorded here so the next person who re-scrapes A47 News knows what they
> undid.

### South Era Network — 6 values *(live, approved — the richest)*

| field | content | → | why |
|---|---|---|---|
| ~~`section_15.things_we_never_do`~~ | 4 real editorial prohibitions (no byline voice, no emotive language over violence, attribute sovereignty claims, …) | **NO ACTION — FIELD RETAINED** | Superseded. This row said *KEEP → §15.red_lines, APPENDED* while §15 was still being cut to `red_lines` alone. §15 was then retained in full, so the field is live, reaches the writer, and must NOT be appended into `red_lines` — doing so now would duplicate the text against itself. |
| *(§16 visual identity)* | palette, typography, mood — machine-inferred | DROP | duplicate of `brand_kits.visual_identity`, which is what renders |
| `section_18.primary_audience` | detailed diaspora audience, 3 tiers | **LENS** → Target Audience | the lens already owns audience |
| `section_17.differentiation` | wire-discipline + social-video-native positioning | **LENS** → Editorial Perspective | |
| `section_17.category_conventions` | clichés to avoid ("poverty-and-conflict gaze", outrage-bait) | **LENS** → Tone & Style | |
| `section_18.audience_signals` | `["Youtube","Instagram","Tiktok"]` | DROP | a platform list nothing reads |
| `section_7.holiday_calendar` | "Pakistan, India, GCC" | DROP | nothing schedules on it |

### Myco Sports — 2 values *(live, approved)*

| field | content | → |
|---|---|---|
| `section_17.differentiation` | live sports rights + entertainment, MENA/South Asia, 50M users | **LENS** → Editorial Perspective |
| `section_18.primary_audience` | sports & entertainment viewers, MENA + South Asia, 40M registered | **LENS** → Target Audience |

### berita ks — 2 values *(live, approved)*

| field | content | → |
|---|---|---|
| `section_17.differentiation` | politics-only, editors who are politicians, speed-first, 2-min reads | **LENS** → Editorial Perspective |
| `section_7.peak_publishing_windows` | "7-9am MYT, 12-2pm MYT, 6-8pm MYT" | DROP |

### Daman Markets — 1 value *(live, approved)*

| field | content | → |
|---|---|---|
| `section_1.primary_editorial_contact` | "Amna Soomro" | **DROP** ✅ same NULL-column caveat as A47 News; accepted |

### Asad_test — 8 values *(test workspace)*

`section_3.primary_beats`, `section_4.primary_regions`, `section_9.attribution_rules`,
`section_14.review_beats`, `section_17.differentiation`, `section_8.breaking_news_triggers`,
`section_16.typography`, `section_16.composition`.

**DROP all.** Named `Asad_test`. If it is actually a live client under a test-looking name, say so
and I will treat it like the others.

---

## Summary of what I am asking for

| action | count | needs your yes |
|---|---|---|
| Drop machine-inferred content | 981 values | one yes covers all |
| Drop human-confirmed content with no destination | 26 values | one yes covers all |
| **KEEP** — move into a surviving guideline field | 2 values (2 workspaces) | one yes |
| **LENS** — move into the House Lens | 6 values (4 workspaces) | one yes; these are lens edits, not guideline edits |
| **The A47 News red** | — | ✅ **answered `#D35152`, applied to the brand kit** |

## Two things worth knowing before you answer

1. **"DROP" does not mean deleted.** Every one of these values stays in `json_payload` after this
   ships. It stops being reachable through the form, and it stops appearing in the rendered
   document. If we change our minds in six months, it is all still there.
2. **The LENS moves are not automatic.** Moving positioning and audience prose into the House Lens
   means editing a lens and re-marking it Definitive, which is a client-facing act. I would do
   these one workspace at a time, not as a batch script.

---

## Two loose ends this turned up, neither of them ENG-241's

- **South Era Network's brand-kit palette looks wrong**: `#ffffff, #ffff00, #00ff00, #87ceeb` —
  pure yellow, pure green, sky blue. That is the signature of a vision pass over screenshots
  rather than a real brand system, and it is what their graphics render with today.
- **`Daman Markets` has no `brand_kits.visual_identity` at all** — the ingest never populated it.

## How this was measured

One query over `editorial_guideline_versions.json_payload` for every current, non-archived
guideline, flattening `sections → fields`, excluding the 12 surviving keys, and splitting on the
status marker. The marker split is the whole method: `confirmed by AM` / `confirmed by interview`
is the repo's existing record of "a human touched this", so it is what separates work from output.
