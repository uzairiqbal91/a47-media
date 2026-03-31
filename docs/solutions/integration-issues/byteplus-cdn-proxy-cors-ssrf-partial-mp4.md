---
title: "BytePlus CDN video proxy: SSRF allowlist + redirect + partial MP4 decode failures"
problem_type: integration
severity: high
components:
  - ai-video-providers.ts
  - ai-videos/proxy-video/route.ts
  - capture-frame.ts
  - swap-frame (img2img reference capture)
date: 2026-03-31
tags:
  - bytepluses
  - cdn
  - ssrf
  - video-proxy
  - cors
  - reference-frame
  - swap-frame
---

# BytePlus CDN video proxy: SSRF allowlist + redirect + partial MP4 decode failures

## Symptom

Swap-frame reference capture always fails silently. Console shows:
```
[Swap Frame] Reference capture FAILED for: https://ark-content-generation-ap-southeast-1.bytepluses.com/...
```

Seedream img2img generates a random character instead of preserving the original video's person, because no reference frame is provided.

## Root Causes (3 layered issues)

### 1. SSRF allowlist mismatch

`ALLOWED_VIDEO_HOSTS` had `ark.ap-southeast.bytepluses.com` (the API host), but content delivery uses `ark-content-generation-ap-southeast-1.bytepluses.com` — a different subdomain that didn't match.

### 2. Proxy rejected redirects

`redirect: 'error'` in the fetch call threw a TypeError on any redirect. BytePlus CDN commonly issues 302 redirects.

### 3. Partial MP4 not decodable

The proxy sent `Range: bytes=0-2097151` (2MB) and returned the partial response as HTTP 200 without `Content-Range` headers. The browser `<video>` element cannot decode a truncated MP4 — it needs the full file or proper byte-range serving to load metadata and seek.

## Solution

### `src/lib/ai/ai-video-providers.ts`

Added `bytepluses.com` as a wildcard entry (matches all subdomains including future CDN hosts):

```typescript
const ALLOWED_VIDEO_HOSTS = [
  'ark.ap-southeast.bytepluses.com',
  'bytepluses.com',                             // BytePlus content CDN
  'volces.com',
  'tos-cn-i-qvj2lq49k0.cloud.bytedance.com',
  'tos-s-drcn-cn.cloud.huawei.com',
]
```

### `src/app/api/ai-videos/proxy-video/route.ts`

Three changes:
1. **`redirect: 'follow'`** instead of `'error'`, with post-redirect URL validation against SSRF allowlist
2. **Removed Range header** — fetches full video (Seedance clips are 5-12MB)
3. **Added `Content-Length` header** to response so browser knows full size
4. Increased max from 2MB to 20MB, timeout from 20s to 25s
5. Added `console.error` logging at each failure point for debugging

## Prevention

- When adding CDN hosts to SSRF allowlists, use the base domain (e.g., `bytepluses.com`) rather than a specific subdomain, since CDN providers use many subdomains for content delivery vs API
- Never serve partial MP4 via Range header as HTTP 200 — the browser needs either the full file or proper `206 Partial Content` with `Content-Range` headers
- Always use `redirect: 'follow'` for CDN fetches (CDNs redirect frequently); validate the final URL instead of blocking redirects

## Related

- [swap-frame-cache-and-rate-limit-tuning.md](swap-frame-cache-and-rate-limit-tuning.md) — Swap frame feature overview
- [swap-frame-api-timeout-multi-step-pipeline.md](swap-frame-api-timeout-multi-step-pipeline.md) — Timeout budgets
- [ai-video-immediate-cdn-serve-background-reupload.md](ai-video-immediate-cdn-serve-background-reupload.md) — CDN URL TTL context
