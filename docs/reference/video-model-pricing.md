# Video Model Pricing Reference

**Last updated:** 2026-04-04
**Sources:** Alibaba Cloud Model Studio pricing page, BytePlus ModelArk dashboard

## API Costs (What We Pay)

### Seedance 1.5 (BytePlus ModelArk)

| Config | Cost |
|--------|------|
| 720p 5s no audio | $0.13 (flat) |
| 720p 5s with audio | $0.26 (flat) |
| 1080p 5s no audio | $0.29 (flat) |
| 1080p 5s with audio | $0.58 (flat) |

Effective per-second: ~$0.026/s (720p) to ~$0.058/s (1080p), audio roughly doubles cost.

### Wan 2.7 (DashScope — Alibaba Cloud)

Applies to: `wan2.7-t2v`, `wan2.7-i2v`, `wan2.7-r2v`, `wan2.7-videoedit`

| Resolution | Cost/second |
|-----------|------------|
| 720P | **$0.10** |
| 1080P | **$0.15** |

- Flat rate — no separate audio/no-audio pricing (unlike wan2.6-flash)
- R2V bills **input video duration + output video duration** (e.g., 5s ref + 10s output = 15s billed)
- Only successful generations are charged by DashScope

### Wan 2.6-R2V-Flash (DashScope — for reference only)

| Config | Cost/second |
|--------|------------|
| 720P with audio | $0.05 |
| 1080P with audio | $0.075 |
| 720P no audio | $0.025 |
| 1080P no audio | $0.0375 |

Wan 2.7 is 2x the price of wan2.6-flash.

---

## Credit Pricing (What Users Pay)

### Base Rate

~**$0.025-0.029 per credit** (derived from Seedance pricing as the anchor).

### Credit Rates Per Model

**Seedance (confirmed):**

| Model | Resolution | API Cost/s | Credits/s | 5s video | 10s video |
|-------|-----------|-----------|-----------|----------|-----------|
| Seedance 1.5 | 720p | ~$0.026 | **1** | 5 cr | 10 cr |
| Seedance 1.5 | 1080p | ~$0.058 | **2** | 10 cr | 20 cr |

Note: Seedance is flat-rate per job (5s and 10s cost the same from BytePlus), but we charge per-second. Longer videos = more margin.

**Wan 2.7 (PENDING — awaiting business decision):**

Proposed option (break-even):

| Model | Resolution | API Cost/s | Credits/s | 5s video | 10s video | 15s video | $/credit |
|-------|-----------|-----------|-----------|----------|-----------|-----------|----------|
| Wan 2.7 | 720P | $0.10 | **4** | 20 cr | 40 cr | 60 cr | $0.025 |
| Wan 2.7 | 1080P | $0.15 | **6** | 30 cr | 60 cr | 90 cr | $0.025 |

> **TODO:** Revisit Wan credit rates before production launch. Using 4/6 cr/s (break-even) for now.
> Seedance has hidden margin (flat API cost but per-second credits), Wan does not (per-second API cost).
> May need to adjust after initial usage data — check unit economics after first 100 Wan generations.

### Formula

```
credits = duration_seconds × CREDITS_PER_SECOND[model][resolution]
```

```typescript
// PENDING — rates subject to change
const CREDITS_PER_SECOND = {
  'seedance-1-5': { '720p': 1, '1080p': 2 },
  'wan2.7-t2v':   { '720P': 4, '1080P': 6 },  // TBD
  'wan2.7-i2v':   { '720P': 4, '1080P': 6 },  // TBD
  'wan2.7-r2v':   { '720P': 4, '1080P': 6 },  // TBD
}
```

### R2V Billing (V1 Simplification)

DashScope bills R2V for **input + output** video duration. We simplify for users in V1:

- **User pays:** output duration only (e.g., 10s video at 720P = 40 credits)
- **We pay:** input + output (e.g., 5s ref + 10s output = 15s × $0.10 = $1.50)
- **Our cost:** $1.50 vs user pays 40 credits × $0.025 = $1.00

This means R2V with video references is **subsidized** — we absorb the input duration cost. Monitor usage and adjust in V2 if needed.

---

## Cost Comparison (5-second video)

| Model | 720P | 1080P |
|-------|------|-------|
| Seedance 1.5 | 5 cr ($0.13) | 10 cr ($0.29) |
| Wan 2.7 | 20 cr ($0.50) | 30 cr ($0.75) |
| **Wan is** | **4x credits** | **3x credits** |

---

## Notes

- Seedance max duration: 12 seconds
- Wan T2V/I2V max duration: 15 seconds
- Wan R2V max duration: 10 seconds
- Wan video URLs expire in 24 hours (reupload cron handles persistence)
- DashScope only charges for successful generations
