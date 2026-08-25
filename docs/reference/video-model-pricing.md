# Video Model Pricing Reference

**Last updated:** 2026-08-21 (Seedance 2.5 billing policy reconciled with production code)
**Sources:** BytePlus ModelArk pricing page (token-based), Alibaba Cloud DashScope pricing page, Kling rate card (`kling.ai/document-api/pricing/base/video`, cross-checked live 2026-07-31)

> **Product credit source of truth:** This document describes the current commercial policy. The
> executable billing rules are `calculateVideoCreditCost()` in
> `src/lib/ai/ai-video-models.ts` and the Seedance 2.5 policy in
> `src/lib/ai/seedance-2-5-pricing.ts`. Older brainstorms and implementation plans record
> decisions at the time they were written; they are not current price tables.

For non-video products and package pricing, see the [central credit pricing reference](credit-pricing.md).

> **Product boundary (August 20, 2026):** AI Videos remains supported. Story Studio, Reels/Paper Explainer, and AI Avatars are retired and unsupported; mentions of their routing, b-roll, margins, or competing avatar models below describe historical/legacy cost exposure pending removal, not current product offerings.

## API Costs (What We Pay)

### Seedance 1.5 Pro (BytePlus ModelArk — `seedance-1-5-pro-251215`)

Token-based pricing: **$2.4 USD/M tokens** (with audio), **$1.2 USD/M tokens** (without audio).

Token formula: `Width × Height × Frame Rate × Duration / 1024`

| Resolution | With Audio /s | Without Audio /s |
|-----------|--------------|-----------------|
| 720p (1280×720) | **$0.052** | $0.026 |
| 1080p (1920×1080) | **$0.116** | $0.058 |

**Note:** Our app defaults to `generateAudio: true`, so the "with audio" column is the actual cost.

Per-job examples (5s, 16:9):

| Config | With Audio | Without Audio |
|--------|-----------|--------------|
| 720p 5s | $0.26 | $0.13 |
| 1080p 5s | $0.58 | $0.29 |

### Wan 2.7 (DashScope — Alibaba Cloud)

Applies to: `wan2.7-t2v`, `wan2.7-i2v`, `wan2.7-r2v`, `wan2.7-videoedit`

| Resolution | Cost/second |
|-----------|------------|
| 720P | **$0.10** |
| 1080P | **$0.15** |

- Flat rate — no separate audio/no-audio pricing
- R2V bills **input video duration + output video duration** (e.g., 5s ref + 10s output = 15s billed)
- Only successful generations are charged by DashScope

---

## Credit Pricing (What Users Pay)

### Credit Packages

| Package | Credits | Price | $/credit |
|---------|---------|-------|----------|
| Starter | 60 | $15 | $0.250 |
| Basic | 300 | $60 | $0.200 |
| Standard | 600 | $110 | $0.183 |
| Pro | 1,800 | $310 | $0.172 |
| Enterprise | 3,600 | $600 | $0.167 |

### Standard Credit Rates

**1 credit = 1 second of 720p video. 1080p uses 2 credits per second.**

This is the standard user-facing rate for ordinary video generations, including Wan 2.7,
HappyHorse, Kling, Gemini Omni Flash, and Seedance generations without input-sensitive billing.
The exceptions below still use integer credits and are shown in the generate screen before submit.

| Resolution | Credits/s |
|-----------|-----------|
| 720p | **1** |
| 1080p | **2** |

```typescript
const CREDITS_PER_SECOND = {
  '720p': 1,
  '1080p': 2,
}
// credits = duration_seconds × CREDITS_PER_SECOND[resolution]
```

### Seedance 2.0 with reference video

Seedance 2.0 reference-video jobs use a conservative reservation based on combined input and
output duration and the selected variant/resolution. The server settles the final charge from
provider-reported completion tokens after successful completion. Invalid or missing client duration
metadata cannot reduce the reservation.

The ordinary no-reference 720p rate remains 1 credit/output-second. Reference-video reservation
coefficients are:

| Variant/config | Reservation coefficient |
|---|---:|
| Standard 720p | 0.795 credits per combined second |
| Standard 1080p | 1.954 credits per combined second |
| Fast 720p | 0.610 credits per combined second |
| Mini 720p | 0.388 credits per combined second |

These are reservation coefficients, not guaranteed final charges; successful completion-token
reconciliation is authoritative.

### Seedance 2.5

Seedance 2.5 uses a separate model-aware policy. The provider rates are $10.70/M tokens without
reference video and $6.40/M tokens with reference video. The application reserves against a
conservative 22,000 tokens per effective second, then settles from the provider's
`usage.total_tokens` field. The conversion target is a maximum provider cost of $0.12525 per
credit, so the final charge is rounded up:

```text
final credits = ceil(provider tokens × provider $/M tokens ÷ 1,000,000 ÷ $0.12525)
```

Reference video contributes its duration to effective seconds. Current reservation examples are:

| Job | Reserved credits |
|---|---:|
| 4s without reference video | 8 |
| 4s with 10s reference video | 16 |
| 10s without reference video | 19 |

The reservation is an upfront hold; a successful job may settle downward. A failed or indeterminate
job follows the stored-charge/refund or reconciliation path and must not be described as a simple
1/2-credit-per-second job.

### Margin Analysis (at Enterprise tier — $0.167/credit)

| Model | Res | API Cost/s | Revenue/s | Margin |
|-------|-----|-----------|-----------|--------|
| Wan 2.7 | 720p | $0.10 | $0.167 | **40%** |
| Wan 2.7 | 1080p | $0.15 | $0.334 | **55%** |
| Seedance 1.5 | 720p | $0.052 | $0.167 | **69%** |
| Seedance 1.5 | 1080p | $0.116 | $0.334 | **65%** |
| HappyHorse 1.0 | 720p | $0.14 | $0.167 | **16%** |
| HappyHorse 1.0 | 1080p | $0.24 | $0.334 | **28%** |

At Starter tier ($0.25/credit), margins are 44-79%.

### R2V Billing (Subsidized)

DashScope bills R2V for **input + output** video duration. We charge output only:

- **User pays:** output duration only (e.g., 10s video at 720P = 10 credits)
- **We pay:** input + output (e.g., 5s ref + 10s output = 15s × $0.10 = $1.50)
- **User pays:** 10 credits × $0.167 = $1.67 (Enterprise) to $2.50 (Starter)

R2V is profitable at all tiers except extreme cases (long reference + short output).

---

### HappyHorse 1.0 (DashScope — Alibaba Cloud)

Applies to: `happyhorse-1.0-t2v`, `happyhorse-1.0-i2v`, `happyhorse-1.0-r2v`, `happyhorse-1.0-video-edit`

| Resolution | Cost/second |
|-----------|------------|
| 720P | **$0.14** |
| 1080P | **$0.24** |

- Flat rate — no separate audio/no-audio pricing (audio is native, always included)
- Same `DASHSCOPE_API_KEY` as Wan 2.7
- Most expensive model in our lineup (40% more than Wan 720P, 60% more at 1080P)

---

### HappyHorse 1.1 (DashScope — Alibaba Cloud)

Applies to: `happyhorse-1.1-t2v`, `happyhorse-1.1-i2v`, `happyhorse-1.1-r2v`

| Resolution | List price/second |
|-----------|------------|
| 720P | **$0.14** |
| 1080P | **$0.18** |

- Identical request shape + same `DASHSCOPE_API_KEY` + same `dashscope-intl` host as 1.0
  (verified by live probe 2026-06-24) — soft-replaces 1.0 (1.0 hidden from UI).
- 1080P list price drops vs 1.0 ($0.18 vs $0.24) → better margin at 1080p.
- **Credit rate to users is unchanged** — billing is resolution-only (1 cr/s 720p,
  2 cr/s 1080p), model-agnostic. No user-facing price change.

---

### Gemini Omni Flash (Google — Gemini Developer API)

Applies to: `gemini-omni-flash-preview`. **720p only, ~10s clips, native audio.** Synchronous API (blocks ~34s for text/image; ~63s for edit — measured).

**Google's cost — token-based, verified by live probe 2026-07-14:**

| Modality | Paid-tier rate (per 1M tokens) |
|-----------|------------|
| Video output | **$17.50** |
| Text / thinking output | $9.00 |
| Input (text / image / video / audio) | $1.50 |

- Video bills **5,792 output tokens per second of 720p** → **~$0.10/second** (`5,792 × 17.50 ÷ 1,000,000`). A 10s clip = 57,920 tokens ≈ **$1.01** (probe-confirmed: measured 57,920 video tokens for a 10s gen).
- Batch API is 50% off ($0.05/s) — NOT used; we call the synchronous `/interactions` endpoint for the real-time UX.
- **Edit** (video-to-video) adds the input video at the $1.50/M input rate (10s input ≈ $0.09) → ~$1.11/edit.
- Paid-tier only (no free allowance — zero quota on unbilled projects).

**Credit rate to users: 1 cr/s @ 720p → 10 credits per 10s clip.** Standard resolution-only rate (no premium exception — the earlier 2 cr/s idea was dropped once the true cost was confirmed). Margin: Starter ($0.25/cr) → ($2.50 − $1.02)/$2.50 ≈ **59%**; Enterprise ($0.167/cr) ≈ 39%.

---

### Seedance 2.0 (BytePlus ModelArk — `dreamina-seedance-2-0-260128`)

Token-based: **$7.0/M tokens** (720p, no video input), **$7.7/M** (1080p). BytePlus's own
per-second figures reproduce from their formula (720p 5s = 108,000 tokens = $0.756 ≈ their
published $0.76). Per-second at 24fps (we send no fps parameter, so the BytePlus default
applies — at 30fps the 720p rate would rise to ~$0.19/s):

| Variant | 720p /s | 1080p /s |
|---------|---------|----------|
| Seedance 2.0 | **$0.150** | $0.370 (not offered) |
| Seedance 2.0 Fast | $0.120 | not supported |
| Seedance 2.0 Mini | $0.080 | not supported (not in registry — ENG-210) |

- Audio is **free** (the price split is video-input, not audio) — hence `generateAudio: true` default.
- **720p-only in our config.** At 2.47× its own 720p cost, Seedance 2.0 is the only roster
  model that breaks the "1080p must cost ≤2× 720p" rule the 2-credit rate assumes; offering
  1080p would lose money at Pro and Enterprise ($0.37 cost vs $0.334 Enterprise revenue = −11%).
- Margin at 720p: **40% Starter, 10% Enterprise** — the thinnest in the roster, and the
  historical auto-route default for retired face-less Story Studio shots and retired reel b-roll. This is the legacy margin
  problem ENG-205 exists to fix.
- Real/AI faces gated behind BytePlus Advanced Creation Rights ($14k/yr minimum + company
  KYC "High" + per-face QR verification) — `docs/reference/seedance-2-0-byteplus-tier-brief.md`.

---

### Kling 3.0 / 3.0 Turbo / 3.0 Omni / Motion Control (Kling direct API — ENG-205)

Applies to: `kling-3-0`, `kling-3-0-turbo`, `kling-3-0-omni`, `kling-3-0-motion`. All four
ship `hidden: true` pending live validation (`docs/runbooks/kling-live-validation.md`).

**Motion Control (`kling-3-0-motion`) bills BY OUTPUT, not by a requested duration.** The
model extracts only the usable continuous motion from the reference clip, so the output can be
shorter than the reference and its length is unknowable at submit. The route therefore charges
the **orientation cap** upfront — image-orientation 10s, video-orientation 30s, the single
source of truth being `KLING_MOTION_ORIENTATION_CAP_SECONDS` in `src/lib/ai/ai-video-models.ts`
— and `reconcileKlingCompletion` refunds down to the provider-reported output on completion.
At the resolution-only rate this makes video-orientation the most expensive single submit in
the roster (30 credits held), which is why its reconcile leg must never run on a completion
that did not succeed: `refund_credits` is one-shot per row, so a reconcile spent on a failed
completion permanently consumes the refund the failure path would otherwise return.

**Billing basis: 1 Unit = $0.14 at list.** Kling is **prepaid expiring packages only** — no
pay-as-you-go, no rollover, no extension — so the effective rate is `unit price / utilisation`:

| Package | Price | Units | $/unit | Validity | Concurrency |
|---------|-------|-------|--------|----------|-------------|
| Trial (first-buy, ≤5 purchases) | $9.80 / $98 | 100 / 1,000 | $0.098 | 30 days | 5 |
| Standard 1–2 | $700 / $2,100 | 5,000 / 15,000 | $0.140 | 180 days | 20 |
| Standard 3–5 | $3,780–$7,560 | 30,000–60,000 | $0.126 | 180 days | 20 |

Per-second cost at list ($0.14/unit) and margins at the resolution-only credit rate:

| Config | Units/s 720p | 720p /s | Starter | Ent | 1080p /s | Starter | Ent |
|--------|-------------|---------|---------|-----|----------|---------|-----|
| 3.0 / Omni, silent | 0.6 | **$0.084** | **66%** | **50%** | $0.112 | 78% | 66% |
| 3.0 / Omni + audio | 0.9 | $0.126 | 50% | **25%** ← worst exposed | $0.168 | 66% | 50% |
| Turbo (audio always on) | 0.8 | $0.112 | 55% | 33% | $0.140 | 72% | 58% |

- **Audio is +50% on 3.0/Omni** (`settings.audio: native`), which is why their
  `generateAudio` defaults **false** — the only registry entries that do. Our charge is
  resolution-only, so audio cost is absorbed as margin, never passed to the user.
- **Turbo has no silent rate and no audio field** — one price, native audio included, no toggle.
- **Failed tasks are not charged** (measured live: failures report `billing: [{amount: "0"}]`,
  corroborated arithmetically against the package balance). Our refund on failure is
  unconditional either way (R13) — if a failure class turns out to be charged, it lands on
  margin, never on the user.
- **Billing rounds to the whole second; the file does not** (every 5s request produced a
  5.041s asset billed as 3 units). Duration bookkeeping must not assume request == output.
- **Breakage is a live margin input.** At the Standard 3–5 rate ($0.126/unit), breakeven
  utilisation at Enterprise is ~45% for 3.0 silent and ~68% for the worst exposed config
  (3.0+audio at 720p). A package consumed at 60% costs $0.21 per used unit and pushes that
  worst config negative. Buy sizes we expect to consume ≥70% of inside the validity window.
- **Excluded**: 4K ($0.42/s — ~16% at Starter, negative at Enterprise; needs its own credit
  rate); Kling Avatar ($0.056/s — historically duplicated the now-retired HeyGen Avatar Studio); Kling 2.6/2.5-Turbo at
  $0.042/s (ENG-207 — half the price of 3.0, deserves its own evaluation).
- No likeness licensing tier exists (unlike BytePlus) — enforcement is runtime moderation
  (error 1301). 0 refusals in 6 live face-bearing probes; block rate beyond n=6 unmeasured.

---

## Cost Comparison (5-second video)

| Model | 720P | 1080P |
|-------|------|-------|
| Seedance 1.5 | 5 cr | 10 cr |
| Wan 2.7 | 5 cr | 10 cr |
| HappyHorse 1.0 | 5 cr | 10 cr |
| HappyHorse 1.1 | 5 cr | 10 cr |

---

## Notes

- Seedance 1.5 is **hidden from UI** since Apr 2026 (Wan 2.7 preferred)
- HappyHorse 1.0 is **hidden from UI** since Jun 2026 (HappyHorse 1.1 preferred); configs + DB CHECK kept so historical 1.0 videos still resolve
- Seedance max duration: 12 seconds
- Wan T2V/I2V max duration: 15 seconds
- Wan R2V max duration: 10 seconds
- Wan video URLs expire in 24 hours (reupload cron handles persistence)
- DashScope only charges for successful generations
- Default signup credits: 30 (in `src/lib/credits/constants.ts`)
