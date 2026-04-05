---
title: "Seedance Rejects Supabase URLs for Swap-Frame First Frames"
date: 2026-03-31
category: integration-issues
tags:
  - byteplus
  - seedance
  - swap-frame
  - cdn
  - supabase
  - image-delivery
severity: high
component:
  - ai-videos
  - swap-frame
symptom: "Seedance submit 400: content[0].image_url resource download failed"
root_cause: "BytePlus servers can't reliably download large Seedream 2K images from Supabase storage URLs"
---

# Seedance Rejects Supabase URLs for Swap-Frame First Frames

## Symptom

When users approve a swap-frame and generate a video with the corrected first frame, Seedance returns:

```
400 {"error":{"code":"InvalidParameter","message":"The parameter `content[0].image_url` specified in the request is not valid: resource download failed"}}
```

UI shows "Download error" on the video card. Credits are deducted upfront but refunded on submission failure.

## Investigation

1. Traced to `submitSeedanceJob()` in `ai-video-providers.ts` — `content[0].image_url` is the `firstFrameUrl`
2. The swap-frame CDN expiry fix (Mar 30) reuploads generated images to Supabase, returning permanent Supabase URLs
3. BytePlus servers fail to download from `cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/ai_videos/...`
4. Normal user-uploaded reference images from Supabase work fine — likely related to Seedream 2K image size (2-5MB)
5. Vercel HEAD check (CDN reachability check in route.ts:179) passes — our servers can reach it, BytePlus can't

## Root Cause

The swap-frame CDN expiry fix changed the returned URL from a BytePlus CDN URL (internal to BytePlus infra) to a Supabase storage URL (external). BytePlus Seedance servers can't reliably download large images from external URLs — possibly due to size, timeout, or geo-restrictions on their download pipeline.

BytePlus CDN URLs work because they're on BytePlus's own infrastructure (internal network path). Supabase URLs require an external HTTP fetch that fails intermittently for large files.

## Solution

Return both URLs from the swap-frame API. Use CDN URL for Seedance submission (BytePlus internal), Supabase URL for UI display (permanent).

### swap-frame/route.ts

```typescript
return NextResponse.json({
  frameUrl,          // Supabase permanent URL — for UI display
  cdnFrameUrl: tempUrl, // BytePlus CDN URL (~24h TTL) — for Seedance submission
  mismatchSummary,
  correctedPrompt,
})
```

### useRefinementChat.tsx

```typescript
const [swapCdnFrameUrl, setSwapCdnFrameUrl] = useState<string | null>(null)

// On swap-frame response:
setSwapCdnFrameUrl(data.cdnFrameUrl || data.frameUrl)

// On approve — pass CDN URL to Seedance:
onSwapFrameGenerate(finalPrompt, swapCdnFrameUrl || swapFrameUrl)
```

### Timing guarantee

CDN URL TTL is ~24h. Video generation happens immediately after swap-frame approval, so expiry is never an issue.

## Files Changed

- `src/app/api/ai-videos/swap-frame/route.ts` — added `cdnFrameUrl` to response
- `src/components/ai-videos/useRefinementChat.tsx` — store + use `swapCdnFrameUrl` for video generation

## Related Docs

- `docs/solutions/performance-issues/ai-video-immediate-cdn-serve-background-reupload.md` — CDN immediate serve pattern
- `docs/solutions/integration-issues/byteplus-cdn-proxy-cors-ssrf-partial-mp4.md` — BytePlus CDN proxy CORS fix
- `docs/solutions/integration-issues/swap-frame-api-timeout-multi-step-pipeline.md` — swap-frame timeout tuning
- `docs/solutions/ui-bugs/swap-frame-cache-and-rate-limit-tuning.md` — frame cache + rate limit

## Prevention

- When passing URLs to external APIs (BytePlus, etc.), prefer URLs on their own CDN over re-hosted URLs
- Always return the original provider URL alongside any re-hosted permanent URL
- Test with actual BytePlus submission, not just HEAD reachability checks
