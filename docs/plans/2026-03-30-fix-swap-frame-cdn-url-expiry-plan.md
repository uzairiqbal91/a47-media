---
title: "fix: Swap-frame returns permanent Supabase URL instead of expiring CDN URL"
type: fix
status: completed
date: 2026-03-30
---

# fix: Swap-frame returns permanent Supabase URL instead of expiring CDN URL

Users get a 410 (Gone) error when generating a video with a swap-frame first frame image after the BytePlus CDN URL expires (~24h TTL). The swap-frame route currently returns the CDN URL immediately and does a fire-and-forget Supabase reupload that the client never sees.

## Brainstorm

[docs/brainstorms/2026-03-30-swap-frame-cdn-url-expiry-brainstorm.md](../brainstorms/2026-03-30-swap-frame-cdn-url-expiry-brainstorm.md)

## Acceptance Criteria

- [x] Swap-frame API returns a permanent Supabase public URL (not CDN URL)
- [x] No client-side changes required (URL is still a string, just different host)
- [x] Timeout budget respected: reupload must complete within the existing 90s bail-out
- [x] If reupload fails, fall back to returning CDN URL (don't break the flow entirely)
- [x] Remove the now-unnecessary CDN expiry check in `POST /api/ai-videos` (lines 171-190) — or keep as safety net

## Implementation

### `src/app/api/ai-videos/swap-frame/route.ts`

**Change**: Convert fire-and-forget reupload (lines 378-396) to synchronous, return Supabase URL.

```typescript
// BEFORE (lines 378-399): fire-and-forget, returns CDN URL
void (async () => { /* download + upload */ })()
return NextResponse.json({ frameUrl: tempUrl, ... })

// AFTER: synchronous reupload, returns Supabase URL with CDN fallback
let frameUrl = tempUrl // CDN URL as fallback
try {
  const res = await fetch(tempUrl, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`Download failed: ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const ct = res.headers.get('content-type') || 'image/jpeg'
  const ext = ct.includes('png') ? 'png' : 'jpg'
  const svc = await createServiceClient()
  const path = `${userId}/uploads/swap-${Date.now()}.${ext}`
  const { error } = await svc.storage
    .from('ai_videos')
    .upload(path, buf, { contentType: ct, upsert: false })
  if (!error) {
    const { data: publicData } = svc.storage.from('ai_videos').getPublicUrl(path)
    frameUrl = publicData.publicUrl
  } else {
    console.error('[Swap Frame] Reupload failed, using CDN URL:', error.message)
  }
} catch (err) {
  console.error('[Swap Frame] Reupload error, using CDN URL:', (err as Error).message)
}

return NextResponse.json({ frameUrl, ... })
```

### `src/app/api/ai-videos/route.ts` (optional cleanup)

Lines 171-190: The CDN expiry HEAD check can be kept as a safety net for any other CDN URLs that might enter the flow, or removed since swap-frame now returns permanent URLs.

**Recommendation**: Keep it — defense in depth costs nothing.

## Timeout Budget

- Seedream img2img: 15-30s typical
- Download CDN image: 1-3s
- Upload to Supabase: 1-5s (small JPEG, <500KB)
- **Total**: 17-38s typical, well within 90s bail-out

## Learnings Applied

- From `swap-frame-api-timeout-multi-step-pipeline.md`: Per-fetch timeout of 15s for download is safe; bail-out at 90s gives 30s margin
- From `ai-video-immediate-cdn-serve-background-reupload.md`: CDN TTL is 24h; the fire-and-forget pattern works for videos (cron reupload) but not for swap-frame (no cron, client caches URL)
- From `swap-frame-cache-and-rate-limit-tuning.md`: `frameCache` in `useRefinementChat` stores the URL — no client change needed, it'll just store the Supabase URL instead

## References

- Swap-frame route: [route.ts:373-403](src/app/api/ai-videos/swap-frame/route.ts#L373-L403)
- CDN expiry check: [route.ts:171-190](src/app/api/ai-videos/route.ts#L171-L190)
- Client frame cache: [useRefinementChat.tsx:700](src/components/ai-videos/useRefinementChat.tsx#L700)
