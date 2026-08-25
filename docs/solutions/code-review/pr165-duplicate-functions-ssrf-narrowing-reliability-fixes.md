---
title: "PR #165: Duplicate function definitions, SSRF narrowing, and reliability fixes"
date: 2026-03-31
category: code-review
module: AI Images & AI Videos
problem_type: build_error
component: service_object
symptoms:
  - ai-images/route.ts imports functions then redefines them locally with incompatible signatures
  - SSRF allowlist accepts arbitrary bytepluses.com subdomains instead of specific CDN host
  - swap-frame API response exposes internal debug metadata to client
  - proxy-video sends invalid empty Content-Length header
  - Sequential CDN HEAD checks add 10s worst-case latency to video generation
root_cause: logic_error
resolution_type: code_fix
severity: critical
related_components:
  - seedream.ts
  - ai-video-providers.ts
  - swap-frame/route.ts
  - proxy-video/route.ts
  - ImagePromptBar.tsx
tags:
  - duplicate-functions
  - function-shadowing
  - ssrf-allowlist
  - debug-leak
  - race-condition
  - code-review
---

# PR #165: Duplicate function definitions, SSRF narrowing, and reliability fixes

## Problem

PR #165 (refine flow, proxy CORS fix, CDN URL expiry fix) introduced 6 bugs across build safety, security, correctness, performance, and UI reliability. The most critical was a P0 build-breaking bug where locally redefined functions shadowed imports with incompatible signatures.

## Symptoms

- **P0**: `ai-images/route.ts` imports `generateSingleImage` and `downloadAndReupload` from `@/lib/ai/seedream`, then redefines them locally (lines 45-139) with different parameter counts and types. Call sites pass 5 arguments to a 4-parameter local function. Local functions reference undeclared variables (`SEEDREAM_MODEL`, `SEEDREAM_ENDPOINT`, `ARK_API_KEY`, `isAllowedImageHost`).
- **P1**: `ALLOWED_VIDEO_HOSTS` adds bare `bytepluses.com` — any `*.bytepluses.com` subdomain passes SSRF check.
- **P2**: `swap-frame/route.ts` response includes `_debug: { hadReference, textStripped, refUrlProvided }`.
- **P2**: `proxy-video/route.ts` sets `Content-Length: ''` (empty string) when unknown.
- **P2**: Two sequential `HEAD` requests with 5s timeouts = 10s worst case on video generation path.
- **P2**: Drag-and-drop upload loop checks `referenceImages.length` (React state) between sequential awaits, but state doesn't update mid-loop.

## What Didn't Work

The PR author added local copies of `generateSingleImage` and `downloadAndReupload` to support multi-reference-image arrays, but:
- Forgot to remove the existing imports (creating shadow conflict)
- Didn't match the call-site argument order (size parameter missing from local signature)
- Referenced variables from the `seedream.ts` module that weren't imported locally

For the SSRF entry, the developer needed to allow the BytePlus CDN subdomain but added the base domain `bytepluses.com` instead, not realizing the suffix-matching algorithm (`hostname.endsWith('.'+h)`) would accept any subdomain.

## Solution

### P0: Remove duplicate functions, update shared module

Removed 107 lines of local function definitions. Updated the shared `seedream.ts` to accept both single URL and array:

```typescript
// seedream.ts — before
referenceImageUrl?: string,

// seedream.ts — after (union type handles both callers)
referenceImageUrls?: string | string[],
```

The API body already passes the value directly (`{ image: referenceImageUrls }`), so the Seedream API receives either a string or array depending on the caller.

### P1: Narrow SSRF allowlist to specific subdomain

```typescript
// Before — any *.bytepluses.com passes
'bytepluses.com',

// After — only the specific CDN host
'ark-content-generation-ap-southeast-1.bytepluses.com',
```

Verified with 7 test cases: specific CDN subdomain allowed, evil subdomains rejected, existing hosts (volces.com, bytedance.com) still allowed.

### P2: Remove debug field from response

```typescript
// Removed from swap-frame response
_debug: { hadReference, textStripped, refUrlProvided },
```

### P2: Conditionally set Content-Length

```typescript
// Before
'Content-Length': contentLength ? String(contentLength) : '',

// After
const headers: Record<string, string> = { 'Content-Type': contentType, 'Cache-Control': 'private, max-age=300' }
if (contentLength) { headers['Content-Length'] = String(contentLength) }
```

### P2: Parallelize CDN HEAD checks

```typescript
// Before — sequential (10s worst case)
for (const [label, url] of checks) {
  const check = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5_000) })
}

// After — parallel (5s worst case)
const cdnResults = await Promise.all(checks.map(async (label) => {
  const check = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5_000) })
  return check.ok ? null : { label, reason: 'expired' }
}))
```

### P2: Fix drag-and-drop race condition with local counter

```typescript
// Before — state doesn't update between iterations
for (const file of files) {
  if (referenceImages.length >= MAX_REFERENCE_IMAGES) break
  await uploadReferenceFile(file)
}

// After — local counter tracks this batch
let added = 0
for (const file of files) {
  if (referenceImages.length + added >= MAX_REFERENCE_IMAGES) break
  await uploadReferenceFile(file)
  added++
}
```

## Why This Works

**P0**: The root cause was copy-paste duplication with signature drift. By keeping one function definition in the shared module and making it flexible (union type `string | string[]`), all callers use the same implementation with the correct parameter order.

**P1**: SSRF suffix matching (`hostname.endsWith('.'+h)`) means any entry in the allowlist implicitly allows all subdomains. Using the full specific hostname eliminates the wildcard surface.

**P2 (race condition)**: React batches state updates — `referenceImages.length` during a synchronous-feeling `for...of` + `await` loop always reflects the value at loop entry. A local `added` counter is synchronous and tracks the actual count.

## Prevention

### Code review checklist for AI feature PRs

1. **Import shadowing**: If a file imports a function AND defines a local function with the same name, flag it. The local definition silently wins.
2. **SSRF allowlist changes**: Every new hostname entry must be the most specific subdomain possible. Never add a bare domain when only one subdomain is needed.
3. **API response fields**: Search for `_debug`, `_internal`, `_test` prefixes in response objects before merge.
4. **HTTP headers**: Empty string headers are invalid. Conditionally set or omit.
5. **Sequential async I/O**: When multiple independent `await fetch()` calls appear in sequence, ask if `Promise.all` applies.
6. **React state in async loops**: If a loop does `await` per iteration and checks state each iteration, the state is stale. Use a local counter.

### Detection patterns

```bash
# Find import-then-redefine shadowing
grep -n "^import.*{.*generateSingleImage" src/app/api/**/*.ts
grep -n "function generateSingleImage" src/app/api/**/*.ts

# Find bare domains in SSRF allowlists (domains without subdomain prefix)
grep -n "ALLOWED.*HOSTS" src/lib/ai/*.ts
```

## Related Issues

- [SSRF redirect bypass in proxy-video](../security-issues/ssrf-redirect-bypass-proxy-video-allowlist.md) — comprehensive SSRF checklist for proxy endpoints
- [BytePlus CDN proxy CORS + SSRF](../integration-issues/byteplus-cdn-proxy-cors-ssrf-partial-mp4.md) — redirect handling (`follow` + re-validate vs `error`)
- [AI Image Studio PR #121 P1/P2 fixes](../code-review/ai-image-studio-pr121-p1-p2-fixes.md) — earlier SSRF fix on same ai-images/route.ts, same "pin to specific hostname" solution
- [BytePlus per-account concurrency hardcoded limit](../logic-errors/byteplus-per-account-concurrency-hardcoded-limit-silently-caps-jobs.md) — different "shadowing" pattern (env var vs hardcode) but same systemic cause: one value silently overriding another
- [Seedream reference image parameter format](../integration-issues/seedream-5-0-reference-image-parameter-format-silent-ignore.md) — Seedream `image` field format and model name strings
