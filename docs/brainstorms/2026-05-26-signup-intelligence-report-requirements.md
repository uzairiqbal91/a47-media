---
date: 2026-05-26
topic: signup-intelligence-report
---

# User Intelligence Report — 18–24 May Signup Cohort

## Summary

A self-contained internal HTML report (lives in `reports/`, styled like `reports/user-growth-since-inception.html`) that profiles the 65 users who signed up to A47 Media between 18–24 May 2026. For each person it answers four questions — *who they are*, *their profile*, *what they did*, and *why they likely signed up* — combining GreenDoc (Workbench Supabase) data with confidence-tagged web/social research, organized into cohort segments, a full sortable roster of all 65, and ~6 spotlight deep-dives.

---

## Problem Frame

A47 had a 65-person signup wave the week of 18–24 May, driven (per Andre) by the 300-credit promo and a hackathon. Today that wave is just rows in `auth.users` — Andre knows the count but not the people. The existing growth report (`reports/user-growth-since-inception.html`) shows daily signup/credit *trends* and a thin May-23+ leaderboard, but nothing about *who* these humans are, what they came for, or which of them matter.

The platform captures no UTM, referrer, or "how did you hear about us" field, so the acquisition story can't be read directly from the database — it has to be reconstructed. And because 60 of the 65 signed up via Google OAuth, the system holds real names, photos, and emails but has never connected them to the person's actual professional identity (publisher? agency? creator? student?). The cost of that gap is that Andre can't tell a high-value publisher who signed up from a one-and-done hackathon tourist, can't credit the promo vs the hackathon for the wave, and has no people-level read to inform GTM or product bets.

---

## Requirements

**Cohort definition & data sourcing**
- R1. Cohort = every user whose `auth.users.created_at` falls in `[2026-05-18 00:00 UTC, 2026-05-25 00:00 UTC)` (the 65 users). Date basis is `created_at` only, matching the growth-report methodology — do not use `updated_at`.
- R2. Source all platform data from GreenDoc (Workbench Supabase, project `cfsktcwxalknmohpuocg`): `auth.users` (email, provider, name, avatar, created_at), `publishers` (display_name, bio, interests, phone, timezone, default_format, brand_synthesis), `credit_transactions`, generations/content outputs, and `auth.sessions` / `auth.refresh_tokens` for activity.

**Profile & identity (incl. web/social enrichment)**
- R3. Profile each user from platform data: name, email + email-domain classification (corporate vs personal/free-mail), signup method (Google vs email), timezone / inferred geography, declared interests, bio, and whether they configured a brand voice or lens.
- R4. Enrich every user (all 65, prioritized depth) with live web/social research producing a professional identity: role/title, company or organization, location, public social handles (LinkedIn / X / personal site), a short "who they are" narrative, and an ICP-fit read (publisher / agency / creator / media vs other).
- R5. Every identity/external finding carries a confidence tag — **Confirmed / Likely / Unverified** — and the report never asserts an identity without corroboration (name + company, or photo match). Research is limited to public, professional information.

**Activity report**
- R6. Per-user activity: credits consumed, generations broken down by format (video / audio / text / graphic / image), session count, last-active timestamp, and days active.
- R7. Activation status: **activated = ≥1 generation** (i.e. ≥1 credit deduction); **dormant = signed up, no generation**.
- R8. Paid-conversion signal: whether the user purchased credits or upgraded beyond the default 30-credit signup grant (lightweight — present/absent, not full billing detail).

**Signup-reason inference**
- R9. For each user and each segment, a hypothesized signup reason grounded by correlating: promo/coupon redemption, hackathon linkage, timezone/email-domain clusters, declared interests, and first actions taken. Tagged with confidence; explicitly "unknown" where no signal exists.
- R10. Hackathon linkage is inferred (no flag exists on the main project) by cross-referencing the separate hackathon Supabase project and/or timing+domain clusters, and is confidence-tagged like every other inference.

**Report structure & format**
- R11. Deliverable is a self-contained HTML file in `reports/`, styled to the editorial palette (cream / ink / rust) consistent with `reports/user-growth-since-inception.html`.
- R12. Report sections, in order: (a) cohort overview + segment summary, (b) full sortable roster of all 65, (c) ~6 spotlight deep-dives, (d) signup-reason synthesis.
- R13. Segmentation: by source (hackathon / promo / organic-or-unknown) × engagement (activated / dormant), with counts and shared traits per segment.

**Privacy & handling**
- R14. The report embeds real emails and named-individual web dossiers; it is kept **local and uncommitted** (`reports/` is untracked today) unless Andre directs otherwise. No private/personal web findings — public professional identity only.

---

## Report structure (visual)

```
┌─────────────────────────────────────────────────────────────┐
│  1. COHORT OVERVIEW                                           │
│     65 signups · activated N / dormant M · credits burned     │
│     segment counts: Hackathon · Promo · Organic/Unknown       │
├─────────────────────────────────────────────────────────────┤
│  2. FULL ROSTER (all 65, sortable)                            │
│     name | email/domain | signup method | source(conf) |      │
│     tz/geo | role·company(conf) | credits | gens | last-active│
│     | status                                                  │
├─────────────────────────────────────────────────────────────┤
│  3. SPOTLIGHTS (~6 notable individuals)                       │
│     deep dive: who they are (web/social, conf-tagged) ·       │
│     what they made · likely why they came                     │
├─────────────────────────────────────────────────────────────┤
│  4. SIGNUP-REASON SYNTHESIS                                   │
│     per-segment hypothesis + confidence; promo vs hackathon   │
│     attribution; what the data can and can't tell us          │
└─────────────────────────────────────────────────────────────┘
   Every external/identity claim badged: Confirmed · Likely · Unverified
```

---

## Acceptance Examples

- AE1. **Covers R5, R4.** Given a user whose name is common and email is a free-mail address with no corroborating company, when the report renders their identity, then it shows "no confident match (Unverified)" rather than attaching a guessed LinkedIn/company.
- AE2. **Covers R7.** Given a user who signed up in-window but has zero credit deductions, when the report classifies them, then they appear as **dormant** in both the roster and the activation counts.
- AE3. **Covers R9, R10.** Given a user with no promo redemption and no detectable hackathon linkage, when the report infers their signup reason, then it reads "organic / unknown" rather than forcing a promo or hackathon attribution.
- AE4. **Covers R8.** Given a user still on exactly the default signup credit grant with no purchase transaction, when the report renders their paid-conversion signal, then it shows "not converted".

---

## Success Criteria

- Andre can read the report and walk away knowing who the cohort is, which individual signups are worth caring about, and a credible (confidence-rated) story for *why* the wave happened — without mistaking any unverified guess for fact.
- All 65 users appear exactly once, each with profile + activity + inferred source + confidence-tagged identity; activated/dormant and segment counts reconcile to 65.
- A downstream implementer (`/ce-plan` or `/ce-work`) can build the report without inventing product behavior: cohort query, data sources, enrichment method, confidence rubric, segments, and layout are all specified here.

---

## Scope Boundaries

- Does **not** reproduce the growth report's aggregate daily signup/credit time-series charts — that already exists in `reports/user-growth-since-inception.html`; reference it, don't duplicate it.
- No private or personal web findings — public, professional identity only.
- No outreach scripts, CRM sync, email drafts, or contact campaign — this is an intelligence read, not an outreach motion.
- No historical baselining or cross-cohort comparison beyond what's needed to frame this one week.
- Not built or polished for external/investor sharing — internal candor, PII present, kept local.

---

## Key Decisions

- **Internal-intel framing** → PII is fine, tone is candid, file stays local and uncommitted.
- **Full roster of all 65** over a segment-only summary → completeness; accept that some dormant/free-mail rows will be thin.
- **Confidence tagging over assertion** for both inferred signup reasons and web identities → honest gaps beat confident guesses; an "Unverified" badge is a valid outcome.
- **Include paid-conversion as a lightweight signal** (present/absent) → high-value intel at near-zero extra cost; flag if Andre would rather omit it.
- **`created_at`-only date basis** → matches the established growth-report methodology and avoids the `updated_at` inflation documented there.

---

## Dependencies / Assumptions

- "GreenDoc" = the Workbench Supabase project `cfsktcwxalknmohpuocg`, accessed via the `supabase` MCP.
- Acquisition drivers active during the window are the 300-credit promo and a hackathon (Andre-stated); Beyond Expo and paid ads are assumed *not* material to this cohort.
- 60 of 65 signups are Google OAuth → real names, photos, and emails are available to anchor web research; the remaining 5 are email signups. Web-research yield will be uneven across the cohort.
- Hackathon membership is not a flag on the main project — it must be inferred or cross-referenced (likely against the `seedance-hackathon` Supabase project), and that join may be imperfect.
- Web/social enrichment relies on live web search; a non-trivial share of users will legitimately resolve to "no confident match".

---

## Outstanding Questions

### Deferred to Planning

- [Affects R10][Needs research] Cleanest hackathon-linkage signal — does the `seedance-hackathon` Supabase project expose participant emails we can join the cohort against, or must linkage rest on timing/domain heuristics alone?
- [Affects R12][Technical] Exact "notable" criteria for the ~6 spotlights — default is rank by activity (credits/generations) plus ICP-fit; confirm or tune during planning.
- [Affects R8][Technical] Where credit-purchase/upgrade events live (Stripe table vs `credit_transactions` type) — resolve against the schema during planning.
