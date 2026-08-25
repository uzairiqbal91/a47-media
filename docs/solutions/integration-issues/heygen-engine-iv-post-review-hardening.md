---
title: "HeyGen Engine IV Migration: Post-Review Hardening (6 Fixes)"
date: 2026-04-08
category: integration-issues
severity: P2
module:
  - worker/pipeline/heygen.ts
  - worker/scene-processor.ts
  - worker/presenters.ts
  - worker/scripts/compare-heygen-omnihuman.ts
  - worker/scripts/heygen-client.ts
tags:
  - heygen
  - omnihuman
  - i2v
  - presenter
  - provider-migration
  - security
  - type-safety
  - code-quality
  - fallback-latency
  - code-review
symptoms:
  - eval() used on ffprobe output in comparison script
  - Promise<any> return types and err:any catch blocks in HeyGen client
  - Error subclass missing Object.setPrototypeOf (instanceof checks unreliable)
  - 732 lines of duplicated/YAGNI code across scripts and production module
  - PRESENTER_PROVIDER at module scope (provider switch requires process restart)
  - No cumulative time budget on fallback path (44-min theoretical worst case)
root_cause: >
  PR #176 migrated presenter I2V from OmniHuman 1.5 to HeyGen Engine IV.
  A 7-agent code review post-merge identified 6 issues spanning security,
  type safety, architecture, performance, and operations. Root causes:
  convenience shortcuts (eval for fractions, any types), missing Error
  subclass boilerplate, retained scaffolding code that should have been
  cleaned before merge, module-scope env var preventing runtime switching,
  and no time budget on the retry+fallback chain.
resolution_summary: >
  All 6 findings fixed in commit e23dd2c0: eval() replaced with safe
  fraction parser, typed response envelope added, Object.setPrototypeOf
  on Error subclass, AbortController 30s per-request timeout,
  uploadTalkingPhoto moved to standalone script, PRESENTER_PROVIDER moved
  to function scope, 15-min cumulative time budget added to fallback path.
  TypeScript clean, production build passes.
---

# HeyGen Engine IV Migration: Post-Review Hardening

## Context

PR #176 by @kenooimh migrated presenter I2V video generation from OmniHuman 1.5 to HeyGen Engine IV (+2,473/-16 lines, 15 files). A 7-agent code review (security sentinel, performance oracle, architecture strategist, TypeScript reviewer, simplicity reviewer, agent-native reviewer, learnings researcher) identified 6 issues — 5 P2, 1 P3. All fixed in a single follow-up commit.

## Root Cause

The migration introduced working production code with a sound architecture (provider dispatcher, env-var rollback, smart fallback), but carried several code quality gaps:

1. **eval() for arithmetic** — convenience shortcut for ffprobe's fraction format (`"30/1"`)
2. **Loose types** — `Promise<any>` returns, `err: any` catches, untyped JSON parsing
3. **Error subclass bug** — missing `Object.setPrototypeOf`, breaking `instanceof` in some TS targets
4. **Retained scaffolding** — duplicate API client, one-time comparison script, setup utility in production module
5. **Module-scope env var** — `PRESENTER_PROVIDER` frozen at import time in a long-running PM2 process
6. **Unbounded fallback** — HeyGen retries (4 attempts x 10min timeout) + OmniHuman fallback = 44min worst case

## Solution

### Fix 1: eval() Removed — Safe Fraction Parser

**File**: `worker/scripts/compare-heygen-omnihuman.ts:187`

Before:
```ts
fps: videoStream?.r_frame_rate ? eval(videoStream.r_frame_rate) : 0
```

After:
```ts
fps: videoStream?.r_frame_rate
  ? (() => { const [n, d] = videoStream.r_frame_rate.split('/').map(Number); return d ? n / d : n; })()
  : 0
```

### Fix 2: Type Safety Hardening

**File**: `worker/pipeline/heygen.ts`

Added typed response envelope replacing all `any` returns:
```ts
interface HeyGenResponseEnvelope {
  code?: number;
  data?: Record<string, unknown>;
  error?: { message?: string };
  message?: string;
}

async function heygenFetch(...): Promise<HeyGenResponseEnvelope> { ... }
```

Error subclass fix — required for correct `instanceof` in transpiled targets:
```ts
class HeyGenApiError extends Error {
  constructor(message: string, public statusCode: number) {
    super(message);
    this.name = 'HeyGenApiError';
    Object.setPrototypeOf(this, HeyGenApiError.prototype);
  }
}
```

Catch block narrowing — replaced `err: any` with `instanceof`:
```ts
// Before
} catch (err: any) {
  if (err.statusCode === 401) throw err;

// After
} catch (err) {
  lastError = err instanceof Error ? err : new Error(String(err));
  if (err instanceof HeyGenApiError && [401, 402, 403].includes(err.statusCode)) {
    throw err;
  }
}
```

### Fix 3: AbortController Per-Request Timeout

**File**: `worker/pipeline/heygen.ts`

Every HeyGen fetch call now has a 30-second hard ceiling:
```ts
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 30_000);
try {
  const res = await fetch(url, { ...options, signal: controller.signal });
  // ...
} finally {
  clearTimeout(timeout);
}
```

### Fix 4: Code Bloat Reduction

- Moved `uploadTalkingPhoto()` (72 lines) from production module to `worker/scripts/upload-heygen-photo.ts`
- Documented why `heygen-client.ts` exists separately (Engine III/IV toggle for comparison benchmarks)
- Simplified unused reduce: `configs.reduce(...)` → `configs.length * RUNS_PER_CONFIG`
- Added comments to hardcoded photo IDs noting they are production HeyGen account-specific

### Fix 5: Runtime Provider Switching

**File**: `worker/scene-processor.ts`

Before — frozen at startup:
```ts
const PRESENTER_PROVIDER = (process.env.PRESENTER_PROVIDER || 'heygen').toLowerCase();
```

After — read at call time, PM2 env reload picks it up:
```ts
async function generatePresenterVideo(presenter, audioUrl) {
  const presenterProvider = (process.env.PRESENTER_PROVIDER || 'heygen').toLowerCase();
  // ...
}
```

### Fix 6: Cumulative Time Budget

**File**: `worker/scene-processor.ts`

Added 15-minute total budget. If HeyGen consumes >80% before failing, OmniHuman fallback is skipped:
```ts
const PRESENTER_TIME_BUDGET_MS = 15 * 60 * 1_000; // 15 minutes

// Inside generatePresenterVideo catch block:
const elapsedMs = Date.now() - startMs;
if (elapsedMs > PRESENTER_TIME_BUDGET_MS * 0.8) {
  logger.error({ err: message, elapsedMs }, 'Time budget exhausted, not falling back');
  throw err;
}
```

## Verification

1. **eval()**: `grep -r 'eval(' worker/` returns zero results in production files
2. **Types**: `npx tsc --noEmit` passes clean
3. **Build**: `npm run build` succeeds
4. **AbortController**: Hung HeyGen connections abort within 30s
5. **Provider switching**: Change `PRESENTER_PROVIDER` env → PM2 env reload → takes effect without restart
6. **Time budget**: HeyGen failure after >12min skips OmniHuman fallback; fast failure (<2min) falls back normally

## Prevention: New Provider Integration Checklist

### Security
- [ ] No `eval()` — use explicit parsers for all string→number conversions
- [ ] SSRF allowlist updated (`ALLOWED_VIDEO_HOSTS` in `ai-video-providers.ts`)
- [ ] CSP `media-src` and `connect-src` updated in `next.config.js`

### Type Safety
- [ ] All API wrappers return typed `Promise<T>`, never `Promise<any>`
- [ ] Custom Error subclasses include `Object.setPrototypeOf(this, new.target.prototype)`
- [ ] Catch blocks use `err: unknown` with `instanceof` narrowing

### Architecture
- [ ] One canonical API client per provider — scripts import, don't reimplement
- [ ] One-time utilities live in `scripts/`, not exported from production modules
- [ ] Provider response types defined before implementation (types-first)

### Performance
- [ ] Every retry loop has both count cap AND wall-clock deadline
- [ ] Every fallback chain has cumulative time budget — worst case documented in comments
- [ ] Per-request `AbortController` timeout on all external fetch calls

### Operations
- [ ] Env vars read inside functions, not at module scope
- [ ] Missing required env vars throw with descriptive message at call time
- [ ] New env vars documented in `.env.example`, `CLAUDE.md`, and Vercel project settings

## Related Documentation

### HeyGen-Specific
- [`heygen-omnihuman-presenter-avatar-api-migration.md`](./heygen-omnihuman-presenter-avatar-api-migration.md) — Original migration design: provider dispatcher, photo IDs, polling module
- [`heygen-omnihuman-presenter-avatar-api-comparison.md`](./heygen-omnihuman-presenter-avatar-api-comparison.md) — API comparison findings, field name mismatches
- [`heygen-background-type-color-sent-as-video-url.md`](./heygen-background-type-color-sent-as-video-url.md) — Prior type-safety failure with HeyGen background types
- [`../logic-errors/heygen-formdata-empty-strings-silent-failure.md`](../logic-errors/heygen-formdata-empty-strings-silent-failure.md) — Empty string antipattern causing silent 400s
- [`../ui-bugs/heygen-polling-false-timeout-error.md`](../ui-bugs/heygen-polling-false-timeout-error.md) — Hardcoded timeout math lesson

### SSRF / Security Patterns
- [`../security-issues/ssrf-redirect-bypass-proxy-video-allowlist.md`](../security-issues/ssrf-redirect-bypass-proxy-video-allowlist.md) — Authoritative SSRF checklist for proxy endpoints
- [`dashscope-video-url-ssrf-csp-dual-allowlist.md`](./dashscope-video-url-ssrf-csp-dual-allowlist.md) — Three-update rule for new providers

### Fallback / Timeout Patterns
- [`byteplus-omnihuman-429-client-timeout-mismatch.md`](./byteplus-omnihuman-429-client-timeout-mismatch.md) — Client timeout doesn't free provider slots
- [`wan27-multi-provider-hardening-14-review-issues-2026-04-06.md`](./wan27-multi-provider-hardening-14-review-issues-2026-04-06.md) — 14-fix multi-provider hardening reference
- [`../performance-issues/retry-amplification-timeout-enhance-prompt.md`](../performance-issues/retry-amplification-timeout-enhance-prompt.md) — Canonical timeout budgeting pattern

### Type Safety
- [`../code-quality/wizard-component-refactoring-type-safety-duplication.md`](../code-quality/wizard-component-refactoring-type-safety-duplication.md) — Systematic `any` → typed interface migration reference
