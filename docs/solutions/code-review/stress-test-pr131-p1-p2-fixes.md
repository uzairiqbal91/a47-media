---
title: "BytePlus Stress Test Prep — P1/P2 Code Review Fixes (PR #131)"
category: code-review
date: "2026-03-18"
tags:
  - byteplus
  - stress-test
  - security
  - timing-safe-comparison
  - production-guard
  - concurrency
  - code-review
severity: "P1/P2 mixed — 3 P1 (critical), 3 P2 (hardening)"
modules:
  - src/app/api/stress-test-status/route.ts
  - src/lib/ai/byteplus-accounts.ts
  - scripts/stress-test/cleanup-test-users.ts
  - scripts/stress-test/helpers/safety.js
  - scripts/stress-test/monitor-queue.ts
related_prs:
  - 131
related_docs:
  - docs/solutions/code-review/ai-video-queue-pr119-p1-p2-fixes.md
  - docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md
  - docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md
  - docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md
---

# BytePlus Stress Test Prep — P1/P2 Code Review Fixes (PR #131)

## Problem Summary

PR #131 added stress testing infrastructure for BytePlus video generation (60 VUs, concurrency limit 50, k6 scenarios, monitoring endpoint). A 7-agent parallel code review found 8 issues: 3 P1 critical, 3 P2 important, 2 P3 nice-to-have. All P1/P2 findings were fixed before merge.

## Review Method

Seven specialized agents ran in parallel:
- Security Sentinel, Performance Oracle, Architecture Strategist
- Kieran TypeScript Reviewer, Code Simplicity Reviewer
- Agent-Native Reviewer, Learnings Researcher

The learnings researcher surfaced 9 relevant past solutions that informed the review.

---

## Finding 1 — P1: Timing-Unsafe Token Comparison

**Problem**: `stress-test-status/route.ts:32` used `!==` for token comparison, vulnerable to timing attacks.

**Root cause**: JavaScript `!==` short-circuits on the first differing byte, leaking timing information. The endpoint uses `createServiceClient()` (service role), so a compromised token gives read access to all test user data.

**Fix**: Copied `safeCompare` pattern from existing `byteplus-video/route.ts`:

```typescript
import { timingSafeEqual } from 'crypto'

function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

if (!headerToken || !safeCompare(headerToken, expectedToken)) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
```

**Known pattern**: This is the "fix applied to one route but missed in sibling" pattern documented in `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`.

---

## Finding 2 — P1: Floor Logic Bug in `getMaxGlobalConcurrent()`

**Problem**: `byteplus-accounts.ts` used `Math.max(keys.length * MAX_PER_ACCOUNT, 50)`. The `50` floor meant 0 configured API keys allowed 50 concurrent jobs — all of which would fail at submission.

**Root cause**: Safety floor decoupled concurrent capacity from actual account count, masking misconfiguration.

**Fix**: Removed the floor. Capacity is strictly `keys.length * MAX_PER_ACCOUNT`:

```typescript
export function getMaxGlobalConcurrent(): number {
  const defaultMax = keys.length * MAX_PER_ACCOUNT  // 0 keys = 0 capacity
  const raw = process.env.MAX_GLOBAL_CONCURRENT_JOBS
  if (!raw) return defaultMax
  const parsed = parseInt(raw, 10)
  return (Number.isNaN(parsed) || parsed < 0) ? defaultMax : parsed
}
```

**Known pattern**: Same class as the NaN bypass documented in PR #119 (`docs/solutions/code-review/ai-video-queue-pr119-p1-p2-fixes.md`). Arithmetic on configuration values must guard against zero and NaN.

---

## Finding 3 — P1: Dead Email Pattern Matching in Cleanup Script

**Problem**: `cleanup-test-users.ts:59-65` had broken SQL LIKE-to-JS conversion. The expression `prefix.split('@')[0].replace('-', '').length > 0` always evaluated truthy, making `startsWith()` never match. A regex fallback on line 64 silently did all the work.

**Root cause**: SQL LIKE pattern syntax (`%`) was incorrectly converted to JS string operations. The code compiled and ran without error because the regex fallback covered the broken primary path.

**Fix**: Removed the broken clause, regex is now the sole filter:

```typescript
const TEST_EMAIL_REGEX = /^stress-(test|signup|hackathon)-.*@a47-test\.local$/

const testUserEmails = authUsers.users.filter(u =>
  u.email?.match(TEST_EMAIL_REGEX)
)
```

---

## Finding 4 — P2: Stress-Test-Status Endpoint Hardening (4 sub-issues)

**4a. Query param auth leaked to logs**: Token accepted via `?token=...` which appears in Vercel logs, CDN logs, browser history. Fixed: header-only auth (`Authorization: Bearer`).

**4b. DB error exposure**: `{ error: error.message }` returned raw Supabase errors to external party. Fixed: `{ error: 'Internal error' }`.

**4c. No production guard**: Endpoint deployed to production as unnecessary attack surface. Fixed: `if (process.env.VERCEL_ENV === 'production') return 404`.

**4d. Over-fetching**: SELECT included `model, options` JSONB columns not used in response. Fixed: dropped to `id, status, account_index, created_at, updated_at`.

---

## Finding 5 — P2: Production Safety Guard Incomplete

**Problem**: `helpers/safety.js` BLOCKED_DOMAINS was missing `a47-newsroom-platform-andre.vercel.app` (main Vercel deploy). Domain matching used `baseUrl.includes(blocked)` which is substring-based and bypassable.

**Fix**: Added missing domain + replaced with URL hostname parsing:

```javascript
let hostname
try {
  hostname = new URL(baseUrl).hostname
} catch {
  fail(`BASE_URL "${baseUrl}" is not a valid URL.`)
}

for (const blocked of BLOCKED_DOMAINS) {
  if (hostname === blocked || hostname.endsWith('.' + blocked)) {
    fail(`SAFETY BLOCK: ...`)
  }
}
```

This uses the same safe subdomain matching pattern as the SSRF allowlist in `ai-video-providers.ts`.

---

## Finding 6 — P2: Dead RPC Call and `any` Type in Monitor

**Problem**: `monitor-queue.ts` called `supabase.rpc('get_test_user_ids_for_monitor')` — an RPC that doesn't exist. Result was never used; execution always fell through to `listUsers`. Also used `let lastResult: any`.

**Fix**: Removed dead RPC call. Typed `lastResult` properly:

```typescript
let lastResult: { total: number; counts: StatusCounts; avgCompletionTime: number } | null | undefined = null
```

---

## Prevention Strategies

### 1. Timing-safe comparisons for all secrets
Any comparison involving a secret value must use `crypto.timingSafeEqual`. Consider extracting a shared `safeCompare` utility to `src/lib/security/timing.ts`.

### 2. Fail-fast config validation
Values derived from configuration counts (API keys, accounts) must guard against zero. Validate at module load, not at call time.

### 3. Never port SQL logic inline
When moving SQL predicates to JS, create a named function with tests. Never leave dual-path filtering (both SQL and JS paths active).

### 4. Secrets never in URLs
All auth must travel via HTTP headers. Query params appear in logs, CDN caches, browser history.

### 5. Parse-then-match for domain checks
Always use `new URL(input).hostname` before matching. Never use `.includes()` on raw URL strings.

### 6. Generated DB types prevent dead RPCs
Run `supabase gen types typescript` after migrations. With `createClient<Database>()`, calling a nonexistent RPC is a compile error.

---

## Cross-References

| Related Doc | Relevance |
|---|---|
| `code-review/ai-video-queue-pr119-p1-p2-fixes.md` | Same NaN bypass pattern (Finding 2), CRON_SECRET undefined bypass |
| `integration-issues/byteplus-key-rotation-multi-account-scaling.md` | Architecture being stress-tested, `getAccountCount() × 10` formula |
| `security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md` | CAS idempotency pattern for webhook/poll race |
| `security-issues/inconsistent-error-sanitization-and-auth-guards.md` | "Fix in one route, missed in sibling" pattern (Finding 1) |
| `security-issues/ai-video-api-concurrency-rate-limiting.md` | Rate limit ordering (before credit deduction) |

## Verification

- TypeScript build: clean (0 errors)
- Browser test: all 4 key pages pass (landing, login, dashboard, ai-videos), 0 console errors
- PR merged to main: 2026-03-18T08:10:58Z
