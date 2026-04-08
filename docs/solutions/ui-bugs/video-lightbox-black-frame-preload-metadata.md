---
title: "Video Lightbox Black Frame — Preload Metadata Insufficient for First Frame Render"
type: fix
status: solved
date: 2026-04-08
category: ui-bugs
component: ai-videos
tags: [html5-video, lightbox, preload-attribute, browser-compatibility]
severity: low
---

# Video Lightbox Black Frame — Preload Metadata Insufficient for First Frame Render

## Problem

Video lightbox displayed a black screen at 0:00 when opened, despite the video URL being valid. Users saw no preview until manually clicking play.

## Investigation

1. Confirmed video URL was valid: `HEAD` returned 200, correct `Content-Type: video/mp4`, 5.5MB
2. Verified MP4 magic bytes (`ftyp` header) were correct
3. Video played fine when URL was opened directly in browser
4. Issue only occurred in the lightbox `<video>` element

## Root Cause

The `<video>` element in `VideoLightbox.tsx` used `preload="metadata"`. This attribute tells the browser to load **only metadata** (duration, dimensions, codecs) without loading actual video frame data. The browser does not render the first frame — it shows a black rectangle until playback begins.

This is browser-spec-compliant behavior, not a bug. `preload="metadata"` is designed for bandwidth conservation and intentionally skips frame data.

## Solution

Changed two attributes in `src/components/ai-videos/VideoLightbox.tsx`:

```typescript
// Before
<video src={videoUrl} controls preload="metadata" />

// After
<video src={videoUrl} controls preload="auto" autoPlay />
```

- `preload="auto"` — Loads enough video data to render the first frame
- `autoPlay` — Starts playback immediately when lightbox opens, ensuring the first frame is always visible

## Files Changed

- `src/components/ai-videos/VideoLightbox.tsx` — Changed `preload` and added `autoPlay`

## Prevention

- **Default to `preload="auto"`** for any video element where the user expects to see content immediately (lightboxes, previews, hero videos)
- **Use `preload="metadata"` only** for video lists/grids where bandwidth matters and a poster image is provided
- **Always provide a `poster` attribute** as fallback — even `preload="auto"` can fail on slow connections
- **Test on Safari iOS** — mobile Safari ignores `preload` entirely on cellular; poster images are mandatory

## Cross-References

- [AI Videos Design System Alignment](../ui-bugs/ai-videos-design-system-alignment-2026-03-26.md) — Previous VideoLightbox typography fixes
