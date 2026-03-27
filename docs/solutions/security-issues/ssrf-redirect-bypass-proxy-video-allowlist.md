---
title: "SSRF redirect bypass in proxy-video endpoint + broad allowlist tightening"
date: 2026-03-27
category: security-issues
module: ai-videos
problem_type: security_issue
component: service_object
symptoms:
  - "proxy-video endpoint followed HTTP redirects, bypassing SSRF allowlist"
  - "supabase.co in ALLOWED_IMAGE_HOSTS accepted any Supabase project, not just ours"
  - "Dead OversizeImage fallback branch never triggered due to missing error code mapping"
  - "Missing maxDuration on proxy-video allowed Vercel to kill the function prematurely"
  - "Wildcard CORS on proxy-video unnecessarily broadened attack surface"
root_cause: missing_validation
resolution_type: code_fix
severity: critical
related_components:
  - tooling
tags:
  - ssrf
  - proxy-video
  - redirect-bypass
  - allowlist
  - swap-frame
  - code-review
---

# SSRF redirect bypass in proxy-video endpoint + broad allowlist tightening

## Problem

Code review of PR #158 identified 15 findings (5 P1, 5 P2, 5 P3) across the swap-frame reference image feature. The most critical were SSRF vulnerabilities: a new proxy-video endpoint that followed HTTP redirects (allowing allowlist bypass to internal services like `169.254.169.254`) and an overly broad `supabase.co` entry in the SSRF allowlist that accepted any Supabase project's storage URLs.

## Symptoms

- **SSRF redirect bypass**: `fetch(url)` with default options follows 301/302/307 redirects. An attacker provides an allowed CDN URL that 302-redirects to an internal IP → server fetches the internal resource and streams it back.
- **Broad allowlist**: `isAllowedImageHost()` with `supabase.co` suffix matching accepts `attacker-project.supabase.co` → attacker-controlled images passed as reference frames to Seedream API.
- **Dead fallback**: `OversizeImage` error code not in `SEEDREAM_USER_ERRORS` → `parseSeedreamError()` returns null → generic error thrown → `message.includes('OversizeImage')` never matches → fallback to text-only generation never triggers.
- **Missing maxDuration**: Vercel's default 10-15s timeout kills the proxy function mid-stream on slow CDN responses.
- **Unbounded streaming**: CDN ignoring Range header returns full video (100MB+) → Vercel function memory exhaustion.

## What Didn't Work

N/A — caught proactively during structured code review before merge.

## Solution

### P1: SSRF & Correctness

**Block redirects and add timeout** (`proxy-video/route.ts`):
```ts
// Before: followed redirects, no timeout, no maxDuration
fetch(url, { headers: { Range: `bytes=0-${MAX_BYTES - 1}` } })

// After: reject redirects, abort on timeout, explicit maxDuration
export const maxDuration = 30
const fetchController = new AbortController()
const fetchTimeout = setTimeout(() => fetchController.abort(), 20_000)
fetch(url, {
  headers: { Range: `bytes=0-${MAX_BYTES - 1}` },
  redirect: 'error',
  signal: fetchController.signal,
})
```

**Pin allowlist to project hostname** (`ai-image-models.ts`):
```ts
// Before: any *.supabase.co
ALLOWED_IMAGE_HOSTS = [..., 'supabase.co']

// After: only this project's Supabase instance
...(process.env.NEXT_PUBLIC_SUPABASE_URL
  ? [new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname]
  : [])
```

**Fix dead OversizeImage fallback** (`swap-frame/route.ts`):
```ts
// Added to SEEDREAM_USER_ERRORS map so parseSeedreamError() returns it
OversizeImage: 'The reference image is too large for the content safety filter. The image will be generated without a reference.'
```

**Remove stale frameBase64** — deleted `uploadFrameBase64()`, removed `frameBase64?` parameter from `handleSubmitRefined`, `handleRefineComplete`, `VideoHistoryList` prop type, and the `base64ToFile` import.

### P2: Reliability & Defense-in-Depth

**Response size guard** (`proxy-video/route.ts`):
```ts
const contentLength = parseInt(res.headers.get('content-length') || '0', 10)
if (contentLength > MAX_BYTES * 2) {
  return NextResponse.json({ error: 'Response too large' }, { status: 502 })
}
```

**captureAndUploadFrame timeout** (`useRefinementChat.tsx`):
```ts
const captureTimeout = new Promise<null>(resolve => setTimeout(() => resolve(null), 20_000))
referenceFrameUrl = (await Promise.race([captureAndUploadFrame(url), captureTimeout])) ?? undefined
```

**Empty prompt guard** (`swap-frame/route.ts`):
```ts
if (correctedPrompt.length < 10) {
  return NextResponse.json({ error: 'Prompt too short after removing text instructions.' }, { status: 400 })
}
```

**Remove wildcard CORS** — deleted `'Access-Control-Allow-Origin': '*'` from proxy-video (same-origin endpoint).

**Fix useRotatingMessage effect churn** — removed `index` from `useEffect` dependency array. The interval callback manages index internally via `setIndex`.

### P3: Cleanup

- Removed dead `'capturing' | 'analyzing'` from `SwapFlowState`
- Simplified `activePrompt` ternary to just `editedPrompt`
- Replaced all inline SVGs with Lucide icons (`PlayCircle`, `Send`, `PenSquare`, `ChevronLeft`, `X`)
- Removed unused Lucide imports (`Sparkles`, `Upload`, `Video`)

## Why This Works

**SSRF redirect bypass**: `redirect: 'error'` causes `fetch()` to throw a `TypeError` on any redirect response instead of following it. The allowlist check validates the initial URL, and no second request is ever made. Combined with the `AbortController` timeout, the proxy becomes a strict same-hop, time-bounded fetch.

**Broad allowlist**: Pinning to the project hostname from `NEXT_PUBLIC_SUPABASE_URL` ensures only URLs from *this specific* Supabase project pass validation. An attacker's `evil-project.supabase.co` no longer qualifies.

**Dead OversizeImage fallback**: The fallback checked `message.includes('OversizeImage')`, but `parseSeedreamError()` returned null for unmapped codes, causing the generic error `'Image generation failed...'` to be thrown instead — which doesn't contain `'OversizeImage'`. Adding the code to the map makes `parseSeedreamError()` return it, and the thrown message now contains the substring.

**Unbounded streaming**: The `Content-Length` check rejects responses larger than `MAX_BYTES * 2` before streaming. Combined with `redirect: 'error'`, this ensures the proxy never streams more data than intended.

## Prevention

1. **SSRF checklist for proxy endpoints**: Every server-side fetch of a user-provided URL must have: (a) `redirect: 'error'` or `redirect: 'manual'` with re-validation, (b) hostname allowlist pinned to env-specific values not broad TLDs, (c) response size cap, (d) `AbortController` with timeout, (e) `export const maxDuration`.

2. **Error map completeness**: When a fallback branch checks `error.message.includes('SomeCode')`, verify the code is in the error-to-message map. If `parseSeedreamError()` swallows unknown codes, the message won't contain the raw code string.

3. **Signature change cleanup**: When removing a parameter from a function signature, grep for the parameter name across all callers. TypeScript won't flag extra optional arguments passed to functions.

4. **Proxy endpoints get mandatory security review**: Any route that `fetch()`es a user-supplied URL is an SSRF + resource exhaustion surface. Require `redirect: 'error'`, size caps, and timeout before merge.

5. **No wildcard CORS on same-origin endpoints**: `Access-Control-Allow-Origin: *` is unnecessary for same-origin requests and widens the attack surface if `Access-Control-Allow-Credentials` is ever added.

## Related Issues

- [SSRF allowlist origin doc](../integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md) — established the `ALLOWED_VIDEO_HOSTS` hostname pattern
- [axios SSRF CVE](./axios-ssrf-cve-2025-27152-npm-overrides-fix.md) — dependency-level SSRF fix via npm overrides
- [Video generator code review P1/P2](./video-generator-code-review-p1-p2-fixes.md) — earlier review that established the `maxDuration` pattern
- [Swap-frame timeout tuning](../integration-issues/swap-frame-api-timeout-multi-step-pipeline.md) — timeout layering for the swap-frame pipeline
- [Operator precedence in swap-frame fallback](../logic-errors/compound-conditional-operator-precedence-swap-frame-fallback.md) — related fallback logic bug
- [Frame picker dead code cleanup](../logic-errors/frame-picker-silent-drop-memory-leak-race-condition.md) — earlier `frameBase64` cleanup from PR #156
