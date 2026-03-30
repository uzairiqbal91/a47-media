# Swap-Frame CDN URL Expiry Fix

**Date**: 2026-03-30
**Status**: Ready for planning

## What We're Building

Fix the 410 (Gone) error when generating a video with a swap-frame first frame image after the BytePlus CDN URL expires (~24h TTL).

## Why This Is Happening

1. User refines prompt in swap-frame chat
2. Swap-frame API generates image via Seedream 5.0, gets BytePlus CDN URL
3. API returns CDN URL immediately to client (fast UX)
4. Background fire-and-forget reuploads to Supabase (permanent URL) — but client never receives this URL
5. Client stores CDN URL in `frameCache` (in-memory) and passes it as `firstFrameUrl`
6. If user waits >24h (or CDN expires sooner), the URL is dead
7. Video generation API does a HEAD check on the URL → 410

## Correlation with AI Images

**AI Images is NOT affected.** Reference images in the AI Images flow always go through `/api/ai-images/upload-reference` which uploads to Supabase first and returns a permanent public URL. The SSRF guard in AI Images only allows Supabase hostnames — CDN URLs can't even enter the flow.

| Flow | URL Origin | Expires? |
|------|-----------|----------|
| Swap-frame output | BytePlus CDN | Yes (~24h) |
| AI Images reference | Supabase public URL | No |

## Chosen Approach

**Wait for Supabase reupload** — Make the swap-frame route synchronously download + reupload to Supabase before responding. Return the permanent Supabase URL instead of the CDN URL.

**Trade-off**: Adds ~2-5s to swap-frame response time, but eliminates the expiry issue entirely.

**Why not return both URLs**: More client-side complexity for marginal UX gain. The swap-frame step already takes 10-30s for image generation — an extra 2-5s is negligible.

## Key Decisions

- Scope: Swap-frame flow only (AI Images is safe)
- Approach: Synchronous reupload, return Supabase URL
- No client-side changes needed (URL format is the same, just different host)

## Open Questions

None — ready for planning.
