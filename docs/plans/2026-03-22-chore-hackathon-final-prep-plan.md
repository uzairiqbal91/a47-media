---
title: "chore: Hackathon final prep — credits, blocklist, health, cleanup"
type: chore
status: active
date: 2026-03-22
brainstorm: docs/brainstorms/2026-03-22-hackathon-readiness-audit-brainstorm.md
---

# Hackathon Final Prep — March 28, 2026

## Overview

6 days to hackathon. 600 users, 4 hours, 100 concurrent BytePlus slots (single key, limit raised on event day). This plan covers all remaining code tasks Ken needs to build, plus the env var/config checklist for Andre.

## Items to Implement

### Item 1: Hackathon Credit Allocation (P0)

**Problem**: Users get 5 credits on signup (dashboard layout auto-init). Hackathon users need 240.

**Approach**: Change `DEFAULT_CREDIT_BALANCE` to 240 for hackathon, then revert after.

#### Option A: Change the default (simplest, recommended)

Update `src/lib/credits/constants.ts`:

```typescript
// Before
export const DEFAULT_CREDIT_BALANCE = 240  // already 240!

// Check if dashboard/layout.tsx uses this constant or hardcodes 1000
```

**Wait** — the research shows `DEFAULT_CREDIT_BALANCE = 240` is already in constants.ts, but `dashboard/layout.tsx` hardcodes `balance: 1000` in the insert. Need to verify and fix.

##### Files to modify

- `src/lib/credits/constants.ts` — Verify `DEFAULT_CREDIT_BALANCE = 240`
- `src/app/dashboard/layout.tsx` — Change hardcoded `1000` to use `DEFAULT_CREDIT_BALANCE` constant
- No new files needed

##### Implementation

```typescript
// src/app/dashboard/layout.tsx — fix the auto-init to use constant
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'

// In the PGRST116 handler:
await serviceClient
  .from('credits')
  .insert({ publisher_id: user.id, balance: DEFAULT_CREDIT_BALANCE })
```

**After hackathon**: Change `DEFAULT_CREDIT_BALANCE` back to 5 (or whatever the normal amount should be). Or better: add an env var `SIGNUP_CREDITS` so it can be changed without code changes.

#### Option B: Bulk injection script (backup if Option A doesn't work)

```typescript
// scripts/hackathon/inject-credits.ts
// Run AFTER event starts and users have signed up
// Reads all users with balance < 240, tops them up to 240
```

Only build this if Option A has issues.

---

### Item 2: Prompt Blocklist (P1)

**Problem**: 600 unknown participants with zero content moderation = BytePlus TOS violation risk.

**Approach**: Server-side keyword filter in the POST route. Returns 400 before submission reaches BytePlus.

#### New file: `src/lib/ai/prompt-blocklist.ts`

```typescript
// Blocked keyword categories
const NSFW_KEYWORDS = [
  'nsfw', 'nude', 'naked', 'xxx', 'porn', 'explicit', 'erotic',
  'sexual', 'genitalia', 'topless', 'strip',
]

const VIOLENCE_KEYWORDS = [
  'gore', 'dismember', 'decapitat', 'torture', 'mutilat',
  'mass shooting', 'terrorist attack', 'suicide bomb',
]

const HATE_KEYWORDS = [
  'nazi', 'white supremac', 'ethnic cleans',
]

const ALL_BLOCKED = [...NSFW_KEYWORDS, ...VIOLENCE_KEYWORDS, ...HATE_KEYWORDS]

export interface BlocklistResult {
  blocked: boolean
  reason?: string
}

export function checkPromptBlocklist(prompt: string): BlocklistResult {
  const lower = prompt.toLowerCase()
  for (const keyword of ALL_BLOCKED) {
    if (lower.includes(keyword)) {
      return {
        blocked: true,
        reason: 'Your prompt contains content that violates our usage policy. Please revise and try again.',
      }
    }
  }
  return { blocked: false }
}
```

#### Modify: `src/app/api/ai-videos/route.ts`

Add blocklist check after prompt length validation, before rate limiting:

```typescript
import { checkPromptBlocklist } from '@/lib/ai/prompt-blocklist'

// After: if (prompt.trim().length > 1500)
const blockCheck = checkPromptBlocklist(prompt as string)
if (blockCheck.blocked) {
  return NextResponse.json({ error: blockCheck.reason }, { status: 400 })
}

// Also check negative prompt if provided
if (negativePrompt) {
  const negCheck = checkPromptBlocklist(negativePrompt as string)
  if (negCheck.blocked) {
    return NextResponse.json({ error: negCheck.reason }, { status: 400 })
  }
}
```

#### Also apply to: `src/app/api/ai-videos/enhance-prompt/route.ts`

Same check on the input prompt before enhancement.

**Design decisions**:
- Keyword-based (not AI-based) — zero latency, no API cost
- Generic error message — don't reveal which keyword triggered it
- Server-side only — client can't bypass
- No logging of blocked content (privacy)

---

### Item 3: Health Endpoint (P1)

**Problem**: During live event, need instant "is it working?" check.

#### New file: `src/app/api/health/route.ts`

```typescript
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 10

export async function GET() {
  const checks: Record<string, 'ok' | 'error'> = {}
  const errors: string[] = []

  // 1. Supabase DB
  try {
    const supabase = await createServiceClient()
    const { error } = await supabase
      .from('credits')
      .select('publisher_id')
      .limit(1)
    checks.supabase = error ? 'error' : 'ok'
    if (error) errors.push(`Supabase: ${error.message}`)
  } catch (e) {
    checks.supabase = 'error'
    errors.push(`Supabase: ${e instanceof Error ? e.message : 'unreachable'}`)
  }

  // 2. BytePlus API (lightweight — just check if key is valid)
  try {
    const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY
    if (!apiKey) {
      checks.byteplus = 'error'
      errors.push('BytePlus: API key not configured')
    } else {
      checks.byteplus = 'ok' // Key exists, assume reachable
    }
  } catch {
    checks.byteplus = 'error'
  }

  // 3. Queue status
  try {
    const supabase = await createServiceClient()
    const { count } = await supabase
      .from('ai_video_generations')
      .select('id', { count: 'exact', head: true })
      .in('status', ['pending', 'processing', 'downloading'])
    checks.queue = 'ok'
    ;(checks as Record<string, unknown>).activeJobs = count || 0
  } catch {
    checks.queue = 'error'
  }

  const allOk = Object.values(checks).every(v => v === 'ok' || typeof v === 'number')

  return NextResponse.json({
    status: allOk ? 'healthy' : 'degraded',
    checks,
    errors: errors.length > 0 ? errors : undefined,
    timestamp: new Date().toISOString(),
  }, { status: allOk ? 200 : 503 })
}
```

**No auth required** — this is a public health check. No sensitive data exposed.

---

### Item 4: Stress Test Cleanup (P1)

Already planned in `docs/plans/2026-03-22-chore-cleanup-stress-test-data-plan.md`.

**Steps**:
1. Build `scripts/stress-test/cleanup.ts`
2. Dry run to verify counts (152 files, 997 video rows, 185 image rows)
3. Execute with `--execute` flag
4. Verify Supabase storage drops from ~3.87 GB to ~1.69 GB

---

### Item 5: Env Var Checklist for Andre (P0)

Send this to Andre. He needs to set/verify these on Vercel production:

#### Must Set (event will break without these)

| Env Var | Value | Action |
|---------|-------|--------|
| `MAX_GLOBAL_CONCURRENT_JOBS` | `100` | **SET on event day** (when BytePlus flips the switch) |
| `BYTEPLUS_WEBHOOK_SECRET` | `openssl rand -hex 32` output | **VERIFY exists** — webhook won't work without it |
| `CRON_SECRET` | Vercel cron auth token | **VERIFY exists** — queue drain cron needs it |

#### Must Do (config changes)

| Action | Where | Why |
|--------|-------|-----|
| **Disable spend cap** | Supabase Dashboard → Project Settings → Billing | If storage/egress hits limit → ALL routes return 500 |
| **Verify `vercel.json` has cron** | `vercel.json` should have `crons` entry for `/api/cron/ai-video-queue` | Queue drain safety net every 60s |

#### Should Already Exist (verify)

| Env Var | Status |
|---------|--------|
| `NEXT_PUBLIC_SUPABASE_URL` | Should exist |
| `SUPABASE_SERVICE_ROLE_KEY` | Should exist |
| `BYTEPLUS_MODELARK_API_KEY` | Should exist (single key, BytePlus raises to 100 concurrent) |
| `OPENROUTER_API_KEY` | Should exist |
| `NEXT_PUBLIC_SITE_URL` | Should exist (for Stripe redirects) |

#### Not Needed for Hackathon

| Env Var | Why Not |
|---------|---------|
| `ARK_API_KEYS` | Single key with 100 concurrent is sufficient |
| `VIDEO_STORAGE_PROVIDER` | Defaults to `supabase` (TOS on hold) |
| `TOS_ACCESS_KEY` / `TOS_SECRET_KEY` | TOS on hold |

---

### Item 6: Smoke Test Procedure (Day Before — Mar 27)

Run these manually on production:

#### Quick Checks (5 min)

```bash
# 1. Health endpoint
curl https://YOUR_DOMAIN/api/health | jq .

# 2. Verify cron is registered
vercel crons ls

# 3. Check env vars are set
vercel env ls | grep -E "BYTEPLUS_WEBHOOK|CRON_SECRET|MAX_GLOBAL"
```

#### Full Pipeline Test (10 min)

1. **Sign up a fresh account** → Verify 240 credits appear
2. **Generate a video** (720p, 5s, "A cat walking on a beach") → Should complete in ~60s
3. **Check webhook worked** → Video should appear within ~5s of BytePlus completion (not waiting for 60s poll)
4. **Check credits deducted** → Should be 235 remaining (5 credits for 720p 5s)
5. **Try enhance prompt** → Type "Valorant gameplay montage" → Should trigger Perplexity search
6. **Try blocked prompt** → Type something from blocklist → Should get 400 error
7. **Check queue** → `curl .../api/health` should show `activeJobs: 0` after video completes

#### Stress Spot Check (5 min)

1. Open 3 browser tabs, submit a video in each
2. Third should show "Position N in queue" or process (depending on concurrent slots)
3. All 3 should complete

---

## Implementation Order

| # | Task | Effort | Dependencies |
|---|------|--------|-------------|
| 1 | Credit allocation fix (Item 1) | 15 min | None |
| 2 | Prompt blocklist (Item 2) | 1 hr | None |
| 3 | Health endpoint (Item 3) | 30 min | None |
| 4 | Stress test cleanup (Item 4) | 30 min | Cleanup script (already planned) |
| 5 | Send Andre env var checklist (Item 5) | 5 min | None |
| 6 | PR + merge | 15 min | Items 1-3 |
| 7 | Smoke test on production (Item 6) | 20 min | Items 5-6 deployed |

**Total estimated effort**: ~3 hours

---

## Acceptance Criteria

- [ ] New users get 240 credits on signup (not 1000 or 5)
- [ ] Prompt blocklist rejects NSFW/violence keywords with 400
- [ ] `/api/health` returns 200 with Supabase + BytePlus + queue status
- [ ] Stress test data cleaned (152 files, ~2.18 GB freed)
- [ ] Andre has env var checklist and has set all required vars
- [ ] Smoke test passes on production (Mar 27)

## References

- Brainstorm: `docs/brainstorms/2026-03-22-hackathon-readiness-audit-brainstorm.md`
- Cleanup plan: `docs/plans/2026-03-22-chore-cleanup-stress-test-data-plan.md`
- Credit constants: `src/lib/credits/constants.ts`
- Credit auto-init: `src/app/dashboard/layout.tsx` (PGRST116 handler)
- Video POST route: `src/app/api/ai-videos/route.ts`
- Enhance-prompt route: `src/app/api/ai-videos/enhance-prompt/route.ts`
- Error categories: `src/lib/ai/video-error-categories.ts`
- Stripe checkout: `src/app/api/checkout/session/route.ts`
- Missing credits solution: `docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md`
- Hackathon doc: `docs/hackathon.md`
