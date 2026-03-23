---
title: "feat: Seedream 5.0 Lite Image Stress Test (300 Images)"
type: feat
status: active
date: 2026-03-19
---

# Seedream 5.0 Lite Image Stress Test — 300 Images

## Overview

Add mock image provider + k6 stress test to generate 300 images through the AI Image Studio, discovering BytePlus Seedream's actual concurrent throughput limits before the March 28 hackathon.

## Motivation

We discovered video's real behavior only under load (50 accepted → 1-2 GPU completions at a time). Seedream likely has similar undocumented limits. With 600 hackathon users potentially generating images simultaneously, we need to know.

## Proposed Solution

Two phases: mock (free, validates platform) → real Seedream (discovers BytePlus limits).

### Phase 1: Code Changes (3 files)

#### 1.1 Mock Image Provider — `src/app/api/ai-images/route.ts`

Add mock mode to `generateSingleImage()`, identical pattern to video's mock provider:

```typescript
// At top of file, after ARK_API_KEY
const USE_MOCK = process.env.USE_MOCK_PROVIDER === 'true'
const MOCK_DELAY_MS = parseInt(process.env.MOCK_DELAY_SEC_IMAGES || '3', 10) * 1000

// Small public domain image for download testing (~50KB)
const MOCK_IMAGE_URL = 'https://picsum.photos/1024/1024'

if (USE_MOCK && process.env.VERCEL_ENV === 'production') {
  throw new Error('[MOCK MODE] Cannot use mock image provider in production!')
}
```

Inside `generateSingleImage()`, add mock early return:

```typescript
async function generateSingleImage(...): Promise<{ tempUrl: string }> {
  if (USE_MOCK) {
    await new Promise(resolve => setTimeout(resolve, MOCK_DELAY_MS))
    console.log(`[MOCK] generateSingleImage → succeeded (${MOCK_DELAY_MS}ms)`)
    return { tempUrl: MOCK_IMAGE_URL }
  }
  // ... existing Seedream code unchanged
}
```

#### 1.2 Daily Limit as Env Var — `src/lib/ai/ai-image-models.ts`

Change `MAX_DAILY_GENERATIONS` from hardcoded constant to env-var-configurable:

```typescript
// Before:
export const MAX_DAILY_GENERATIONS = 20

// After:
export const MAX_DAILY_GENERATIONS = parseInt(process.env.MAX_DAILY_GENERATIONS || '20', 10)
```

#### 1.3 SSRF Allowlist for Mock — `src/lib/ai/ai-image-models.ts`

Add mock image host to allowlist (same pattern as video):

```typescript
export const ALLOWED_IMAGE_HOSTS = [
  'byteplus.com',
  'bytepluses.com',
  'volces.com',
  'byteimg.com',
  'bytetos.com',
  ...(process.env.USE_MOCK_PROVIDER === 'true' ? ['picsum.photos'] : []),
]
```

### Phase 2: k6 Test Script

#### `scripts/stress-test/scenarios/image-generation.js`

k6 scenario file with multiple modes:

| Scenario (`--env SCENARIO=`) | VUs | Images | Purpose |
|-----|-----|--------|---------|
| `smoke` | 1 | 5 | Basic flow validation |
| `batch` | 10 | 40 (4×10) | Batch generation + parallel download |
| `mock300` | 30 | 300 (10×30) | Full mock stress test (platform validation) |
| `real10` | 5 | 10 | Real Seedream warm-up / baseline |
| `real300` | 30 | 300 | Real Seedream full stress test |

**Flow per VU:**
1. Login as test user (from `test-users.json`)
2. POST `/api/ai-images` with `{ prompt, size: "1024x1024", count: 1 }`
3. Verify response: 200 + `images[0].status === 'completed'`
4. Track metrics: `image_submit_duration`, `image_errors`
5. Sleep 1-2s between iterations

**Thresholds:**
- p95 submit < 15s (Seedream ~5-10s + download/upload)
- Error rate < 5%

**Safety:** Uses `enforceNonProduction()` from `helpers/safety.js`.

### Phase 3: Run Tests

#### Mock Phase (Tier 1)

```bash
# Set env vars in .env.local
USE_MOCK_PROVIDER=true
MAX_DAILY_GENERATIONS=300
MAX_USER_CONCURRENT_IMAGES=20
MOCK_DELAY_SEC_IMAGES=3

# Run dev server
npm run dev

# Smoke test
SUPABASE_URL=... SUPABASE_ANON_KEY=... \
  k6 run scripts/stress-test/scenarios/image-generation.js \
  --env BASE_URL=http://localhost:3000 --env SCENARIO=smoke

# Full 300 mock
SUPABASE_URL=... SUPABASE_ANON_KEY=... \
  k6 run scripts/stress-test/scenarios/image-generation.js \
  --env BASE_URL=http://localhost:3000 --env SCENARIO=mock300
```

#### Real Phase (Tier 2)

```bash
# Unset mock, keep raised limits
# USE_MOCK_PROVIDER=  (unset)
MAX_DAILY_GENERATIONS=300
MAX_USER_CONCURRENT_IMAGES=20

# Warm-up (10 real images)
k6 run scenarios/image-generation.js --env SCENARIO=real10

# Full stress (300 real images, ~$3-5)
k6 run scenarios/image-generation.js --env SCENARIO=real300
```

## Acceptance Criteria

- [ ] Mock image provider works behind `USE_MOCK_PROVIDER=true` flag
- [ ] Production guard throws if mock + `VERCEL_ENV=production`
- [ ] `MAX_DAILY_GENERATIONS` reads from env var (default 20)
- [ ] `ALLOWED_IMAGE_HOSTS` includes mock host when flag set
- [ ] k6 `image-generation.js` has smoke, batch, mock300, real10, real300 scenarios
- [ ] Mock 300: 100% success, p95 < 5s
- [ ] Real 300: Document Seedream throughput limits (success rate, p95, error patterns)
- [ ] SSRF allowlist restored when mock flag removed

## Files Modified

| File | Change |
|------|--------|
| `src/app/api/ai-images/route.ts` | Add mock mode to `generateSingleImage()` |
| `src/lib/ai/ai-image-models.ts` | `MAX_DAILY_GENERATIONS` → env var, mock host in allowlist |

## Files Created

| File | Purpose |
|------|---------|
| `scripts/stress-test/scenarios/image-generation.js` | k6 stress test (5 scenarios) |

## Env Vars for Testing

| Variable | Default | Test Value |
|----------|---------|------------|
| `USE_MOCK_PROVIDER` | unset | `true` (mock phase) |
| `MAX_DAILY_GENERATIONS` | 20 | 300 |
| `MAX_USER_CONCURRENT_IMAGES` | 4 | 20 |
| `MOCK_DELAY_SEC_IMAGES` | 3 | 3 |

## Cleanup After Testing

1. Unset `USE_MOCK_PROVIDER`
2. Reset `MAX_DAILY_GENERATIONS` to 20
3. Reset `MAX_USER_CONCURRENT_IMAGES` to 4
4. Delete test image rows: `DELETE FROM ai_image_generations WHERE publisher_id IN (SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local')`
5. Delete test storage: files in `ai-generated-images/{testUserId}/`

## References

- Brainstorm: `docs/brainstorms/2026-03-19-seedream-image-stress-test-brainstorm.md`
- Video stress test (pattern to follow): `scripts/stress-test/scenarios/video-generation.js`
- Video mock provider (pattern to follow): `src/lib/ai/ai-video-providers.ts:66-94`
- AI Image API: `src/app/api/ai-images/route.ts`
- Image models: `src/lib/ai/ai-image-models.ts`
- Readiness report: `docs/byteplus-readiness-report-march-2026.md`
