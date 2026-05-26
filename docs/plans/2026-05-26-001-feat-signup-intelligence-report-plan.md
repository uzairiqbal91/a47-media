---
title: "feat: User Intelligence Report — 18–24 May signup cohort"
type: feat
status: completed
date: 2026-05-26
origin: docs/brainstorms/2026-05-26-signup-intelligence-report-requirements.md
deepened: 2026-05-26
---

# feat: User Intelligence Report — 18–24 May Signup Cohort

## Summary

Build a self-contained internal HTML report in `reports/` profiling the users who signed up 18–24 May 2026 (~64 after test-user exclusion). The work is a three-stage pipeline — extract (GreenDoc SQL only) → enrich (confidence-tagged web/social research per user) → assemble (one static HTML file styled like `reports/user-growth-since-inception.html`). Acquisition centers on one event — a small in-person hackathon (9am–6pm Kuala Lumpur = 01:00–10:00 UTC on 24 May, inferred by signup time-window since there is no roster). The 300-credit promo was the incentive handed out there (also publicly available that week, detected in-DB via fully-discounted Stripe checkouts), so promo redemption **corroborates** hackathon attendance rather than marking a separate channel. It is a read-only analytical artifact, not application code: "tests" are data-validation checks, and the file must never be committed because it embeds real PII.

---

## Problem Frame

A47 had a signup wave the week of 18–24 May but only knows the count, not the people; the existing growth report shows trends, not identities, and no UTM/referrer is captured so acquisition must be reconstructed (see origin: `docs/brainstorms/2026-05-26-signup-intelligence-report-requirements.md`). The acquisition event was a one-day in-person hackathon (small, unrelated to the Seedance "Build with AI" event); the 300-credit promo was the incentive provided there — but it was also publicly available that week, so promo redemption corroborates hackathon attendance without confirming it. Neither leaves a clean per-user attribution: the hackathon has no participant roster (only a known event time-window), and the promo is a Stripe checkout discount also reachable outside the event.

---

## Requirements

- R1. Cohort = `auth.users.created_at` in `[2026-05-18 00:00 UTC, 2026-05-25 00:00 UTC)`, **excluding** test accounts (`email LIKE '%@a47-test.local'`, `email LIKE 'stress-%'`). Reconcile in two separate, documented steps (see U2): first reproduce the growth report's 64 with no test exclusion to confirm the window, then apply the exclusion as a further reduction and report the final N.
- R2. Source all data from GreenDoc (Workbench Supabase `cfsktcwxalknmohpuocg`). No external/hackathon database is used (none exists for this event).
- R3. Per-user profile: name, email + domain classification (corporate vs free-mail), signup method (Google vs email), declared interests, bio, brand-voice/lens configured (yes/no). Timezone/geo only if `publishers.timezone` is populated (expected sparse — see U2).
- R4. Per-user web/social enrichment → professional identity (role, company, location, public handles, "who they are" narrative, ICP-fit read), every external field tagged **Confirmed / Likely / Unverified**, never asserting identity without corroboration; public professional info only.
- R5. Per-user activity: credits consumed, generations by format, last-active, days active; activation = ≥1 generation; dormant = none.
- R6. Per-user monetization signal, distinguishing three states from `credit_transactions`: **paid** (`stripe_payment_id` like `pi_%`/`ch_%`), **$0 promo redemption** (`stripe_payment_id` like `cs_%`, i.e. a fully-discounted checkout), and **none** (default grant only).
- R7. Per-user + per-segment signup-reason hypothesis from independent signals (hackathon time-window, promo redemption, signup-timestamp clusters, interests, first actions); confidence-tagged; "unknown" where no signal.
- R8. Self-contained HTML report in `reports/`: cohort overview + segments, sortable roster of all cohort users, ~6 spotlight deep-dives, signup-reason synthesis. (Spotlight "what they made" = on-platform generations only — there is no hackathon submission data to surface.)
- R9. Segmentation by **non-exclusive** source signals (hackathon-window member, promo redeemer — a user may be both/neither) × engagement (activated / dormant); report overlap counts (hackathon-only, promo-only, both, neither) so the promo-vs-hackathon question is answered with the overlap visible.
- R10. PII handling: git-ignore the **entire `reports/` directory** before generation; report + any intermediate data stay local and uncommitted.
- R11. Data minimization: SELECT only the columns a named requirement needs. Exclude `publishers.phone`; do not `SELECT *` from `auth.users` (avoid `raw_user_meta_data`/`raw_app_meta_data` token fields); from `auth.sessions`/`auth.refresh_tokens` read only timestamp columns, never token strings.
- R12. Retention: the artifact is delete-after-use (internal review only); no copies to cloud storage, email, or shared drives. State an intended max lifetime in the report footer.

**Origin acceptance examples:** AE1 (no corroboration → Unverified, covers R4), AE2 (0 generations → dormant, covers R5), AE3 (no promo/hackathon signal → organic/unknown, covers R7), AE4 (default grant only → not converted, covers R6).

---

## Scope Boundaries

- Does not reproduce the growth report's aggregate daily signup/credit time-series charts — reference, don't duplicate.
- No private/personal web findings — public professional identity only.
- No outreach scripts, CRM sync, email drafts, or contact campaign.
- No historical baselining or cross-cohort comparison beyond framing this one week.
- Not polished for external/investor sharing — internal candor, PII present, local only.
- Read-only: no `deduct_credits`/`add_credits` calls, no writes to any table; the agent must reject any non-`SELECT` statement.

### Deferred to Follow-Up Work

- Exact Stripe coupon-redemption reconciliation: the in-DB signal (R6) cleanly identifies **$0** promo redemptions (`cs_`) and real payments (`pi_`/`ch_`), but a **partially-discounted** promo purchase is indistinguishable from full-price paid without the Stripe API. Identifying which signups used coupon `2XJ3mIvE` / the $60-off codes among `pi_`/`ch_` purchases is deferred (requires Stripe API).

---

## Context & Research

### Relevant Code and Patterns

- `reports/user-growth-since-inception.html` — the style + technical template to mirror: editorial tokens (cream/ink/rust), Fraunces + Inter, Chart.js, data embedded as a JS array (`COHORT`), `table.lb` leaderboard, `.card` grid, `.footnote` methodology. It already inlines real emails for the May-24 cluster (and confirms the cluster signs up at ~01:35–03:18 UTC, i.e. the 9am KL hackathon kickoff).
- GreenDoc tables: `auth.users` (created_at, email, raw_app_meta_data.provider — explicit columns only), `publishers` (id, name, bio, interests jsonb, timezone, default_format, brand_synthesis jsonb), `credit_transactions` (publisher_id, type, amount, stripe_payment_id, created_at), `ai_video_generations`, `ai_image_generations`, `content_outputs`, `podcast_episodes`, `lenses`, `auth.sessions` / `auth.refresh_tokens` (timestamps only).

### Institutional Learnings

- `docs/solutions/data-operations/bulk-credit-balance-adjustment-2026-04-05.md` — join to users via `publisher_id` → `auth.users.id` (FK is `publisher_id`, not `user_id`); `publishers.id` = user id, `publishers.publisher_id` is always NULL.
- `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md` — `credit_transactions.type` conflates grants/promos/purchases as `'bonus'`; disambiguate via `stripe_payment_id`.
- Stripe checkout fulfillment writes `stripe_payment_id`; a 100%-off checkout falls back to a `cs_`-prefixed session id (so `cs_` ⇒ fully-discounted/promo, `pi_`/`ch_` ⇒ real payment).
- `docs/solutions/integration-issues/stress-test-production-contamination-audit-and-cleanup.md` — exclude `@a47-test.local` / `stress-%` emails.
- `docs/solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md` — pull `auth.users` via raw SQL, not `auth.admin.listUsers()`.

### External References

- None — local patterns + the existing report fully cover this artifact.

---

## Key Technical Decisions

- **Read-only via MCP SQL** (`supabase` project only): never the admin API, never any write path; reject any statement not beginning with `SELECT`. Confirm the MCP connection's DB role is read-only (or treat the read-only rule as a hard agent constraint if it uses service_role) — note the role in execution.
- **Hackathon membership is inferred by signup time-window**, not a roster: `created_at` within `[2026-05-24 01:00 UTC, 2026-05-24 10:00 UTC]` (9am–6pm Kuala Lumpur, UTC+8, no DST). Confidence **Likely** — the cluster aligns tightly with the 9am kickoff, but time-window inference is not a confirmed attendance list. A coinciding promo redemption strengthens this read (still Likely, since the promo was also public). Signups just outside the window are tagged Unverified, not auto-excluded.
- **Hackathon and promo are tracked as separate booleans but are related**: the promo was distributed at the hackathon *and* publicly, so a promo redemption **corroborates** hackathon attendance (strengthening the time-window read) but does not confirm it on its own, and a promo-only redemption outside the window is an ambiguous tail (possibly a public-promo signup). Record each signal separately and never force one ordered winner; the synthesis reports hackathon-only / promo-only / both / neither so the corroboration and the ambiguous tail are visible.
- **Monetization is three-valued** (R6): paid (`pi_`/`ch_`), $0 promo redemption (`cs_`), none. This is the in-DB substitute for Stripe-API coupon reconciliation.
- **Generation count from per-format tables, not deduction-row count**: deductions are per-second for video (1–2 credits/s) with refund-on-failure, so deduction count ≠ generation count and credit magnitude ≠ output count. Prefer joining `ai_video_generations`/`ai_image_generations`/`content_outputs`/`podcast_episodes` on `publisher_id`; use deduction-row counting only as a documented fallback, and net out refund/reversal rows when summing consumed credits.
- **Confidence demotion rule for web identity**: a single web match not anchored by a corroborating signal already in our data (email-domain match, avatar/photo match, declared bio/handle match) is **Unverified**, not Likely — especially for common names on free-mail domains. "Likely" requires ≥1 independent corroborator short of full Confirmed.
- **Data embedded in the HTML** as a JS array (mirroring `COHORT`); any intermediate JSON lives under git-ignored `reports/`.

This plan supersedes origin requirement R10's assumption that hackathon linkage comes from "the separate hackathon Supabase project" — that referred to the unrelated Seedance event; the actual hackathon has no queryable data, so linkage is time-window inference.

---

## Open Questions

### Resolved During Planning

- Where credit purchases live → `credit_transactions` rows with non-null `stripe_payment_id`; `cs_` vs `pi_`/`ch_` distinguishes $0 promo from real payment.
- Hackathon linkage signal → signup time-window `01:00–10:00 UTC` on 24 May (9am–6pm KL); no roster exists, so confidence caps at Likely.
- Spotlight selection (~6) → rank by activity (credits then generations), then hand-pick for distinct ICP-fit profiles; avoid 6 near-identical rows.
- Cohort count → reconcile in two independent steps (reproduce 64, then apply test-user exclusion); do not claim the exclusion "reconciles up to" 64.
- The Seedance hackathon project is NOT a data source (confirmed unrelated to this event).

### Deferred to Implementation

- Verify `publisher_id` presence on `ai_video_generations`, `ai_image_generations`, `content_outputs`, `podcast_episodes` with `information_schema` before writing the format query; fall back to deduction-`description` parsing per table only if a clean FK is absent.
- Confirm population of `publishers.timezone`, `interests`, `brand_synthesis` for this cohort at extraction; expected sparse (`timezone` is only set on manual profile-save). Drop the timezone/geo roster column if mostly NULL; the timing heuristic uses `auth.users.created_at` (always present), not timezone.
- Live web-research yield per user — unknown until run; "Unverified / no confident match" is an acceptable outcome.

---

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

Pipeline:

```
[GreenDoc SQL — single project]
 auth.users (cohort, test-users excluded)
 publishers (profile, minimized columns)
 credit_transactions (credits, monetization: cs_/pi_/ch_)
 per-format gen tables (generations by format)
 sessions/refresh (last-active, timestamps only)
        │
   U2: base dataset (~64 users)
   + hackathon-window flag (created_at ∈ 01:00–10:00 UTC, 24 May)
   + promo-redeemer flag (cs_)  + paid flag (pi_/ch_)   ← independent booleans
        │
   U3: web/social enrichment (per user → identity + confidence, demotion rule)
        │
   U4: segment + signup-reason inference (non-exclusive signals, overlap counts)
        │
   U5: assemble self-contained HTML  →  reports/ (git-ignored)
```

Source-signal model (independent booleans, not ordered rows):

| Signal | How detected | Confidence |
|---|---|---|
| Hackathon-window member | `created_at` ∈ 01:00–10:00 UTC on 24 May | Likely |
| Promo redeemer ($0) | `credit_transactions.stripe_payment_id LIKE 'cs_%'` | Confirmed redemption; corroborates hackathon (promo was also public) |
| Paid | `stripe_payment_id LIKE 'pi_%'`/`'ch_%'` | Confirmed |
| Organic / unknown | none of the above | — |

A user can be Hackathon **and** Promo **and** Paid simultaneously; the synthesis reports the overlap (hackathon-only / promo-only / both / neither) rather than collapsing to one label. Because the promo was distributed at the hackathon but also public, promo redemption corroborates hackathon attendance when it coincides with the time-window, while a promo-only redemption outside the window is an ambiguous tail (possibly a public-promo signup). Paid (`pi_`/`ch_`) is an orthogonal axis: real money beyond the free promo.

---

## Implementation Units

### U1. Git-ignore the reports directory (PII safety prerequisite)

**Goal:** Guarantee no PII-bearing report file (new or existing) can be committed, before any data is written.

**Requirements:** R10

**Dependencies:** None — land this first, as a standalone step, before U2.

**Files:**
- Modify: `.gitignore`

**Approach:**
- Add the **whole directory** `reports/` to `.gitignore` (not `reports/*.html` — that glob misses the nested `reports/_data/*.json` intermediate). If the directory must stay tracked, use `reports/` + `!reports/.gitkeep`.
- This closes a standing gap: `reports/user-growth-since-inception.html` already inlines real emails and is currently untracked-but-unprotected.

**Test scenarios:**
- Happy path: `git check-ignore reports/_data/signup-intel-2026-05-18-24.json` returns exit 0 (ignored).
- Edge case: `git check-ignore reports/user-growth-since-inception.html` (the pre-existing PII file) also returns exit 0.

**Verification:**
- `git status --porcelain reports/` shows nothing addable; both the nested JSON path and the existing HTML are ignored.

---

### U2. Extract base dataset (cohort + profile + activity + source signals)

**Goal:** Produce the structured per-user dataset for all cohort users, with minimized profile fields, activity, three-valued monetization, and the independent hackathon/promo signals.

**Requirements:** R1, R2, R3, R5, R6, R9, R11

**Dependencies:** U1

**Files:**
- Create: `reports/_data/signup-intel-2026-05-18-24.json` (git-ignored; optional — may be held in memory and embedded directly in U5)

**Approach:**
- Cohort query on `auth.users` (explicit columns: id, email, created_at, `raw_app_meta_data->>'provider'`) with the window. Reconcile in two steps: (a) reproduce the growth report's 64 with no test exclusion; (b) apply `@a47-test.local`/`stress-%` exclusion and report the final N with both deltas explained.
- Left-join `publishers` (`id = auth.users.id`) for minimized profile fields (R11 — no phone); classify email domain; derive signup method from provider.
- Activity per `publisher_id`: credits consumed = `sum(-amount)` for `type='deduction'`, net of refunds; generation count + format breakdown via per-format tables (see Deferred to Implementation); last-active = `max(created_at)` across deductions + sessions/refresh-token timestamps.
- Monetization (R6): paid if any `stripe_payment_id LIKE 'pi_%'`/`'ch_%'`; $0-promo if any `LIKE 'cs_%'`; else none.
- Hackathon-window flag: `created_at` ∈ `[2026-05-24 01:00 UTC, 2026-05-24 10:00 UTC]`.

**Execution note:** Verify per-format table `publisher_id` columns via `information_schema` before writing the format query; confirm `timezone`/`interests`/`brand_synthesis` population.

**Patterns to follow:**
- Join idioms from `docs/solutions/data-operations/bulk-credit-balance-adjustment-2026-04-05.md`.

**Test scenarios:**
- Happy path: one row per cohort user; activated/dormant + segment overlap counts reconcile to the cohort total.
- Edge case: `@a47-test.local`/`stress-%` emails are absent.
- Edge case: a user with no `publishers` row appears (auth-only) with null profile fields, not dropped.
- Edge case: `publishers.phone` and `auth.users` token blobs are not present in the dataset (R11).
- Covers AE4. A user with only a default grant (no `stripe_payment_id`) → monetization = none.
- Integration: step (a) reproduces 64; step (b)'s exclusion count is reported separately.

**Verification:**
- Final N + both reconciliation deltas documented; every row has profile (nullable), activity, monetization, and both source-signal booleans.

---

### U3. Web/social enrichment pass (confidence-tagged identity)

**Goal:** Attach a professional identity to each user from public web/social sources, with a confidence tag and the demotion rule applied.

**Requirements:** R4

**Dependencies:** U2

**Files:**
- Modify: the U2 dataset (append `identity` block per user)

**Approach:**
- Per user, search public sources for role, company, location, public handles, and a one-line "who they are"; derive an ICP-fit read.
- Tag **Confirmed** (name + company or photo match), **Likely** (≥1 independent corroborator short of Confirmed), or **Unverified** (no confident match, OR a single uncorroborated match on a common name / free-mail domain — the demotion rule). Restrict to public professional info.
- Prioritize depth on corporate-domain + activated users; free-mail + dormant may legitimately end Unverified.

**Execution note:** Slow, agent-driven, live-search stage; run at execution time. Set a per-user query budget and a stopping criterion (e.g., stop after N queries or first corroborated match) so ~64 lookups stay bounded.

**Test scenarios:**
- Covers AE1. A common-name free-mail user with one plausible-but-uncorroborated hit → Unverified, no profile attached (demotion rule).
- Happy path: a corporate-domain user resolves to role + company, Confirmed, with a cited source.
- Edge case: every user carries exactly one confidence tag; no Unverified user has a populated company/handle.

**Verification:**
- 100% of users have an `identity` block with a tag; no Unverified user has populated identity fields.

---

### U4. Segment + signup-reason inference

**Goal:** Assign each user the independent source signals + a confidence-tagged signup-reason, and roll up per segment with overlap.

**Requirements:** R7, R9

**Dependencies:** U2, U3

**Files:**
- Modify: the dataset (append `segments[]`, `signup_reason`, `reason_confidence`)

**Approach:**
- Carry the independent booleans (hackathon-window, promo-redeemer, paid) from U2; derive engagement (activated/dormant).
- Compose a per-user signup-reason: time-window membership ⇒ hackathon (Likely; a coinciding promo redemption strengthens it); promo redemption **outside** the window ⇒ promo-driven (public), an ambiguous tail; both signals ⇒ hackathon strongly indicated; neither ⇒ organic / unknown. Name co-occurrence rather than forcing a single label.
- Roll up: hackathon-only / promo-only / both / neither counts, each × activated/dormant; per-segment shared traits (dominant domain, signup-time cluster, dominant format) and a one-paragraph "why this segment likely came" with aggregate confidence.

**Test scenarios:**
- Covers AE3. No hackathon-window, no promo/paid signal → "organic / unknown", not forced.
- Covers AE2. 0 generations → dormant in row and rollup.
- Happy path: a user in the time-window AND with a `cs_` row → both hackathon (Likely) and promo (Confirmed), surfaced as overlap.
- Edge case: overlap buckets (hackathon-only/promo-only/both/neither) sum to the cohort total.

**Verification:**
- Every user has signals + reason + confidence; overlap buckets reconcile to cohort size.

---

### U5. Assemble the self-contained HTML report

**Goal:** Render the enriched dataset into one static, on-brand HTML file in `reports/`.

**Requirements:** R8, R9, R10, R12

**Dependencies:** U2, U3, U4

**Files:**
- Create: `reports/signup-intelligence-2026-05-18-24.html`

**Approach:**
- Mirror `reports/user-growth-since-inception.html`: editorial tokens, Fraunces/Inter, `.card` grid, `table.lb` roster, `.footnote`; embed the enriched dataset as a JS array. (Optional hardening: inline fonts + Chart.js for a truly offline, zero-external-request file — see Risks.)
- Sections: (1) overview cards + segment summary with overlap counts; (2) sortable roster (name, email/domain, signup method, hackathon?/promo?/paid signals + confidence, role·company+confidence, credits, generations, last-active, status); (3) ~6 spotlights — who they are (confidence-badged), what they made (on-platform generations), likely why they came; (4) signup-reason synthesis (hackathon vs promo with the overlap explicit; what the data can/can't tell us).
- Every external/identity/reason value renders a Confirmed/Likely/Unverified badge. Footer states: sources, the test-user filter, the two-step 64 reconciliation, that acquisition reasons are inferred (no UTM), the KL→UTC hackathon window, and the retention note (R12: delete-after-use, no cloud/email copies).

**Patterns to follow:**
- `reports/user-growth-since-inception.html` structure and CSS.

**Test scenarios:**
- Happy path: opens standalone; every cohort user appears once; card counts match the dataset.
- Edge case: an Unverified user shows the badge and no fabricated company/role.
- Edge case: a user who is both hackathon and promo shows both signals in the roster.
- Integration: roster sort orders by credits/generations/last-active without dropping rows.

**Verification:**
- Opening the file shows overview + segments (with overlap) + full roster + ~6 spotlights + synthesis; no console errors; no test users; file is git-ignored; retention note present.

---

## System-Wide Impact

- **Interaction graph:** Standalone artifact — touches no application runtime. Reads one Supabase project via MCP SQL; writes one file under `reports/`.
- **State lifecycle risks:** None to app state (read-only). The only durable repo change is `.gitignore` (U1).
- **Privacy blast radius:** The artifact and any intermediate JSON contain PII for ~64 named individuals plus web dossiers; mitigations are U1 (git-ignore whole dir, first), R11 (column minimization), and R12 (retention/destruction). The web-enrichment queries themselves disclose names/domains to a third-party search provider — a secondary disclosure to accept and note.
- **Unchanged invariants:** No schema, RLS, credit-ledger, or app behavior changes.

---

## Risks & Dependencies

| Risk | Mitigation |
|------|------------|
| PII leak via `git add reports/` | U1 git-ignores the whole `reports/` dir (covers nested `_data/*.json`) before any data is written; verify the existing report is also covered. |
| Misattributing a web identity to the wrong person | Confidence tags + demotion rule (single uncorroborated common-name match → Unverified); attach identity only on corroboration (AE1). |
| $0 promo redeemers mis-read as paying customers | Three-valued monetization: `cs_` = $0 promo, `pi_`/`ch_` = paid (R6). |
| Hackathon time-window over/under-includes (boundary signups, non-attendees in window) | Tag time-window membership "Likely"; boundary signups → Unverified; never claim Confirmed without a roster. |
| Cohort polluted by test users (65 vs 64) | Two-step reconciliation in U2; explicit `@a47-test.local`/`stress-%` exclusion reported separately. |
| Deduction-count ≠ generation count (per-second video billing, refunds) | Generation count from per-format tables; deduction-count only as documented fallback; net out refunds for credits consumed. |
| `publishers.timezone` mostly NULL | Use `created_at` for timing clusters; drop the geo column if timezone is sparse. |
| Excess PII pulled (phone, OAuth tokens, session tokens) | R11 column minimization — explicit SELECT lists only. |
| Artifact retained/copied indefinitely | R12 retention note + delete-after-use; no cloud/email/shared-drive copies. |
| Accidental write to production | Read-only posture; reject any non-`SELECT`; confirm MCP DB role. |
| External CDN/font requests leak viewer IP when opening a PII page | Low severity; optional mitigation is to inline fonts + Chart.js (U5) for a zero-external-request file. |

---

## Documentation / Operational Notes

- After the report ships, consider `/ce-compound` to capture the (currently undocumented) convention: PII-bearing reports go in git-ignored `reports/` with a retention limit, plus a refresh recipe (mirrors the `user-growth-report` memory).
- The origin requirements doc (`docs/brainstorms/2026-05-26-signup-intelligence-report-requirements.md`) still describes hackathon linkage as a "separate hackathon Supabase project" — superseded here; sync it if the brainstorm doc is reused.

---

## Sources & References

- **Origin document:** `docs/brainstorms/2026-05-26-signup-intelligence-report-requirements.md`
- Style/template: `reports/user-growth-since-inception.html`
- Learnings: `docs/solutions/data-operations/bulk-credit-balance-adjustment-2026-04-05.md`, `docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`, `docs/solutions/integration-issues/stress-test-production-contamination-audit-and-cleanup.md`
- Data: GreenDoc Supabase `cfsktcwxalknmohpuocg` (via `supabase` MCP) — single source; no hackathon DB.
