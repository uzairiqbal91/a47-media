# Stress Test Infrastructure

Hackathon stress testing toolkit for the AI Video Generation pipeline.

## Quick Start

```bash
# 1. Install k6 (if not already)
brew install grafana/k6/k6

# 2. Generate test assets (already in assets/ if you pulled from git)
ffmpeg -f lavfi -i testsrc=duration=5:size=1280x720:rate=30 -c:v libx264 -pix_fmt yuv420p assets/test-video.mp4
ffmpeg -f lavfi -i "testsrc=duration=1:size=1920x1080:rate=1" -frames:v 1 assets/test-frame.png

# 3. Seed test users (requires SUPABASE env vars)
npx tsx seed-test-users.ts

# 4. Start dev server (local testing)
USE_MOCK_PROVIDER=true STRESS_TEST_STATUS_TOKEN=byteplus-stress-2026 npm run dev

# 5. Run a smoke test (local)
k6 run scenarios/video-generation.js \
  --env BASE_URL=http://localhost:3000 \
  --env SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co \
  --env SUPABASE_ANON_KEY=your-anon-key \
  --env SCENARIO=smoke

# For webhook testing (BytePlus real API), use ngrok:
# brew install ngrok && ngrok http 3000
# Set BYTEPLUS_WEBHOOK_URL to ngrok URL in .env.local

# 5. Cleanup when done
npx tsx cleanup-test-users.ts --dry-run  # preview first
npx tsx cleanup-test-users.ts            # execute
```

## Scenarios

| Script | Scenario | What It Tests | VUs | Duration |
|--------|----------|--------------|-----|----------|
| `video-generation.js` | `smoke` | Single user, 10 videos (mock) | 1 | 5m |
| `video-generation.js` | `ramp` | Ramp 0→50 VUs (mock) | 50 | 5m |
| `video-generation.js` | `multi` | 50 different users (mock) | 50 | 10m |
| `video-generation.js` | `real` | Real BytePlus, 20 videos max | 5 | 15m |
| `video-generation.js` | `byteplus60` | Joint BytePlus test, 60 videos | 60 | 20m |
| `video-generation.js` | `mockparallel` | Parallel download verification (mock) | 10 | 5m |
| `video-generation.js` | `mockqueue` | Queue drain speed test (mock) | 30 | 10m |
| `dashboard-load.js` | — | Concurrent dashboard reads | 50 | 3m |
| `mass-signup.js` | — | Account creation surge | 100 | 6m |
| `video-playback.js` | — | Storage download/egress | 50 | 3m |
| `frame-upload.js` | — | Storage upload/write | 20 | 5m |
| `full-hackathon.js` | — | Combined realistic load | 50 | 5m |
| `signup-surge.js` | — | 100 signups in 60s (hackathon start) | 100 | 3.5m |
| `credit-atomicity.js` | — | Concurrent credit deduction race | 5 | 2m |
| `rls-isolation.js` | — | Cross-user data access prevention | 1 | 5m |

## Safety

- **Production gate**: All scripts refuse to run against production domains
- **Mock mode**: Tier 1-2 use `USE_MOCK_PROVIDER=true` — no real BytePlus calls
- **Credentials**: `test-users.json` is in `.gitignore` — never commit it
- **Cleanup**: Always run `cleanup-test-users.ts` after testing

## Re-Running Tests

To run the stress tests again from scratch:

### 1. Prerequisites

- k6 installed (`brew install grafana/k6/k6`)
- `USE_MOCK_PROVIDER=true` in `.env.local` (for Tier 1-2, no real BytePlus calls)
- Dev server running (`npm run dev`) or a Vercel preview URL

### 2. Seed Test Users

```bash
npx tsx scripts/stress-test/seed-test-users.ts
```

Creates 50 test users (`stress-test-0@a47-test.local` through `stress-test-49@a47-test.local`) with 240 credits each, plus test videos and frames in Supabase storage. Outputs `test-users.json`.

### 3. Run Tests

All k6 commands require Supabase env vars. Set them in your shell or pass via `--env`:

```bash
export SUPABASE_URL=https://cfsktcwxalknmohpuocg.supabase.co
export SUPABASE_ANON_KEY=your-anon-key
export BASE_URL=http://localhost:3000   # or your Vercel preview URL
```

Then run whichever tests you need:

```bash
# Video generation smoke test (quick — 1 user, 10 iterations)
k6 run scripts/stress-test/scenarios/video-generation.js --env SCENARIO=smoke

# Dashboard load (5 VUs, 30s)
k6 run scripts/stress-test/scenarios/dashboard-load.js

# Frame upload (3 VUs, 6 iterations)
k6 run scripts/stress-test/scenarios/frame-upload.js

# Video playback / download (5 VUs, 30s)
k6 run scripts/stress-test/scenarios/video-playback.js

# Mass signup (3 VUs, 15s)
k6 run scripts/stress-test/scenarios/mass-signup.js

# Full combined load (all scenarios together)
k6 run scripts/stress-test/scenarios/full-hackathon.js
```

### Verification Tests (Requires `USE_MOCK_PROVIDER=true` on Vercel)

These tests verify our system's internal behavior. Requires one Vercel deploy with mock env vars.

**Vercel env vars needed:**

| Env Var | Value | Notes |
|---------|-------|-------|
| `USE_MOCK_PROVIDER` | `true` | Fake BytePlus, real downloads |
| `MOCK_DELAY_SEC` | `5` | Mock jobs succeed after 5s |
| `MAX_GLOBAL_CONCURRENT_JOBS` | `10` | For queue drain test |
| `MAX_USER_CONCURRENT_JOBS` | `10` | Same as current |

**Commands:**

```bash
# Set env vars once per terminal session
cd /path/to/a47-newsroom-platform-andre
export BASE_URL="https://www.a47media.com"  # or preview URL
export SUPABASE_URL=$(grep '^NEXT_PUBLIC_SUPABASE_URL=' .env.local | cut -d= -f2)
export SUPABASE_ANON_KEY=$(grep '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' .env.local | cut -d= -f2)
export SUPABASE_SERVICE_ROLE_KEY=$(grep '^SUPABASE_SERVICE_ROLE_KEY=' .env.local | cut -d= -f2)

# Test 1: Parallel downloads (10 mock videos succeed simultaneously)
# Watch Vercel logs for 10 concurrent downloads
node scripts/stress-test/cleanup-test-videos.js
k6 run scripts/stress-test/scenarios/video-generation.js \
  --env BASE_URL="$BASE_URL" \
  --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
  --env SCENARIO=mockparallel

# Test 2: Queue drain speed (30 videos, only 10 slots)
# First 10 go fast path, next 20 queue. Watch drain speed.
node scripts/stress-test/cleanup-test-videos.js
k6 run scripts/stress-test/scenarios/video-generation.js \
  --env BASE_URL="$BASE_URL" \
  --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
  --env SCENARIO=mockqueue

# Test 3: Dashboard read load (50 users polling, no mock needed)
k6 run scripts/stress-test/scenarios/dashboard-load.js \
  --env BASE_URL="$BASE_URL" \
  --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"

# Test 4: Credit accuracy (run after ANY test)
SUPABASE_URL="$SUPABASE_URL" SUPABASE_SERVICE_ROLE_KEY="$SUPABASE_SERVICE_ROLE_KEY" \
  node scripts/stress-test/verify-credits.js
```

**After all tests:** Remove `USE_MOCK_PROVIDER` and `MOCK_DELAY_SEC` from Vercel, redeploy.

### Additional Tests (No Mock Deploy Needed)

These tests run against any deploy (preview or production-like). They test platform correctness, not BytePlus integration.

```bash
# Test 5: Signup surge — 100 users signing up in 60 seconds
k6 run scripts/stress-test/scenarios/signup-surge.js \
  --env BASE_URL="$BASE_URL" \
  --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"

# Test 6: Credit atomicity — 5 concurrent submits from same user
# Verifies no double-deduction or over-spend
# Requires USE_MOCK_PROVIDER=true (so videos complete quickly)
node scripts/stress-test/cleanup-test-videos.js
k6 run scripts/stress-test/scenarios/credit-atomicity.js \
  --env BASE_URL="$BASE_URL" \
  --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"
# Then run verify-credits.js to confirm billing accuracy

# Test 7: RLS isolation — cross-user data access prevention
# Verifies User B cannot see User A's videos (list or direct fetch)
k6 run scripts/stress-test/scenarios/rls-isolation.js \
  --env BASE_URL="$BASE_URL" \
  --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"
```

**Pass criteria:**
- Signup surge: Track rate-limit threshold. Document what % succeed at 100 VUs.
- Credit atomicity: `credit_accepted_videos == 2` (concurrency limit), verify-credits shows zero discrepancy.
- RLS isolation: `rls_isolation_violations == 0` (zero cross-user data leaks).

### 4. Between Runs

If a test run is interrupted or videos get stuck in `processing`/`pending`, they block new submits (concurrency limit is 2 per user). Reset stuck rows before re-running:

```sql
-- Run in Supabase SQL editor
UPDATE ai_video_generations
SET status = 'failed'
WHERE status IN ('pending', 'processing', 'downloading')
AND publisher_id IN (
  SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local'
);
```

### 5. Cleanup After Testing

```bash
# Preview what will be deleted
npx tsx scripts/stress-test/cleanup-safe.ts --dry-run

# Execute cleanup
npx tsx scripts/stress-test/cleanup-safe.ts
```

This removes all test users, their videos, credits, transactions, and storage files. Only touches data matching `stress-test-*@a47-test.local`.

### 6. Verify Cleanup

Run in Supabase SQL editor to confirm zero test artifacts:

```sql
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local';
SELECT count(*) FROM auth.users WHERE email LIKE 'stress-signup-%@a47-test.local';
SELECT count(*) FROM ai_video_generations WHERE publisher_id IN (
  SELECT id FROM auth.users WHERE email LIKE 'stress-%@a47-test.local'
);
```

All should return 0.

## Test Results

See [TEST-RESULTS.md](./TEST-RESULTS.md) for the March 18, 2026 test run results.

## Changes to Revert

See [CHANGES-TO-REVERT.md](./CHANGES-TO-REVERT.md) for production code that was modified for testing and needs to be reverted before production.

## Full Documentation

See [Stress Test Runbook](../../docs/plans/2026-03-17-stress-test-runbook.md) for:
- Step-by-step instructions for each tier
- What to monitor during each test
- DB audit queries for verification
- BytePlus coordination checklist
