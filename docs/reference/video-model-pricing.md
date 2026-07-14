# Video Model Pricing Reference

**Last updated:** 2026-04-08
**Sources:** BytePlus ModelArk pricing page (token-based), Alibaba Cloud DashScope pricing page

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

### Credit Rates (All Models)

**1 credit = 1 second of 720p video. 1080p uses 2 credits per second.**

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
