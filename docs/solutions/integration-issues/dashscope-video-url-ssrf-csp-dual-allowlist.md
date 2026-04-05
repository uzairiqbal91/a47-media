---
title: "DashScope Video URLs Blocked by Dual SSRF + CSP Allowlist Gaps"
category: integration-issues
tags: [dashscope, wan2.7, video-generation, ssrf, content-security-policy, csp]
module: AI Video Generator
symptom: "Video generation succeeded at DashScope but playback failed — 'Invalid video URL from provider' then CSP violation blocking media"
root_cause: "DashScope uses variable subdomains (dashscope-{hash}.oss-accelerate.aliyuncs.com); SSRF allowlist and CSP media-src/connect-src both needed updating"
date: 2026-04-05
---

# DashScope Video URLs Blocked by Dual SSRF + CSP Allowlist Gaps

## Symptom

After integrating DashScope Wan 2.7 video generation, tasks succeeded at the provider but videos failed to play in the browser:

1. **First error**: "Generation failed" / "Invalid video URL from provider" — server-side SSRF check rejected the URL
2. **After SSRF fix**: Video card appeared but video was black. Browser console showed:
   ```
   Loading media from 'https://dashscope-463f.oss-accelerate.aliyuncs.com...'
   violates the following Content Security Policy directive: "media-src 'self' blob:
   https://*.supabase.co https://*.volces.com https://*.bytepluses.com..."
   ```

## Root Cause

Two independent security layers blocked DashScope video URLs:

1. **SSRF allowlist** (`ai-video-providers.ts`): `ALLOWED_VIDEO_HOSTS` used specific hostnames, but DashScope returns video URLs with **variable subdomains** — `dashscope-463f`, `dashscope-a717`, etc. — that change per task.

2. **Content Security Policy** (`next.config.js`): `media-src` and `connect-src` directives didn't include `*.aliyuncs.com`, so the browser blocked video playback even after the server accepted the URL.

## Working Solution

### Layer 1: SSRF Allowlist — `src/lib/ai/ai-video-providers.ts`

Use base domains instead of specific subdomains:

```typescript
const ALLOWED_VIDEO_HOSTS = [
  // BytePlus (Seedance) — fixed hostnames
  'ark.ap-southeast.bytepluses.com',
  'volces.com',
  'tos-cn-i-qvj2lq49k0.cloud.bytedance.com',
  'tos-s-drcn-cn.cloud.huawei.com',
  // DashScope (Wan 2.7) — variable subdomains per task
  'oss-accelerate.aliyuncs.com',      // matches dashscope-{hash}.oss-accelerate.aliyuncs.com
  'oss-cn-shanghai.aliyuncs.com',     // regional variant
]
```

The existing `isAllowedVideoUrl()` already supports this via `hostname.endsWith('.${h}')`.

### Layer 2: CSP Headers — `next.config.js`

Add `https://*.aliyuncs.com` to both `media-src` and `connect-src`:

```javascript
"media-src 'self' blob: https://*.supabase.co https://*.volces.com https://*.bytepluses.com https://*.aliyuncs.com ...",
"connect-src 'self' https://*.supabase.co ... https://*.volces.com https://*.bytepluses.com https://*.aliyuncs.com ...",
```

## Key Insight: New Provider Checklist

When adding any new video/media provider, update **three places**:

| Layer | File | What to Add |
|-------|------|-------------|
| SSRF allowlist | `src/lib/ai/ai-video-providers.ts` | Base domain to `ALLOWED_VIDEO_HOSTS` |
| CSP media-src | `next.config.js` | `https://*.domain` to `media-src` |
| CSP connect-src | `next.config.js` | `https://*.domain` to `connect-src` |

Skipping any single layer causes silent failure — the video appears to work server-side but won't play in the browser.

## Prevention

- **Variable subdomains**: Use base domain wildcarding (`oss-accelerate.aliyuncs.com`) not exact hostname matching for CDN providers with per-task subdomains
- **Test with real API responses**: Capture actual video URLs before hardcoding hostnames
- **Check browser console**: CSP violations only appear in DevTools, not in application error messages
- **Always update all three locations**: SSRF + media-src + connect-src in lockstep

## Related Documentation

- `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` — Similar SSRF allowlist fix for BytePlus/Seedance
- `docs/solutions/integration-issues/byteplus-cdn-proxy-cors-ssrf-partial-mp4.md` — SSRF + CORS layered fix for BytePlus CDN proxy
