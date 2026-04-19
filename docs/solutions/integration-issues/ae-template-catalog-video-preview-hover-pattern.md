---
title: AE Template Catalog — video preview hover-to-play with thumbnail overlay
type: integration_issue
status: solved
date: 2026-04-15
component: /dashboard/templates?tab=video-templates
tags: [video-templates, hover-preview, supabase-storage, contamination-mitigation]
---

# AE Template Catalog — Video Preview Hover Pattern

## Problem

Template cards on `/dashboard/templates?tab=video-templates` showed placeholder icons. Editors couldn't visually identify templates before selecting them. Initial attempt with `<video poster>` attribute showed black frame on mouse leave because `poster` only works before first play.

## Investigation

1. `<video preload="metadata">` sometimes loads a black frame, not a visible one
2. `poster` attribute on `<video>` only shows before first play — once played and paused, it shows the paused frame (often black at currentTime=0)
3. Needed a persistent thumbnail that reappears after hover ends

## Solution

**Thumbnail overlay pattern** — static `<img>` absolutely positioned over the `<video>`, fading out on hover via Tailwind group.

```tsx
<div className="group/card relative aspect-video overflow-hidden"
  onMouseEnter={(e) => e.currentTarget.querySelector('video')?.play()}
  onMouseLeave={(e) => {
    const v = e.currentTarget.querySelector('video')
    if (v) { v.pause(); v.currentTime = 0 }
  }}
>
  {template.preview_video_url ? (
    <>
      {/* Thumbnail overlay — fades out on hover */}
      {template.thumbnail_url && (
        <img src={template.thumbnail_url}
          className="absolute inset-0 w-full h-full object-cover z-10
                     pointer-events-none transition-opacity duration-200
                     group-hover/card:opacity-0" />
      )}
      <video src={template.preview_video_url}
        muted loop playsInline preload="metadata"
        className="w-full h-full object-cover" />
    </>
  ) : /* fallback to static image or icon */}
</div>
```

**Key details:**
- `group/card` on the container + `group-hover/card:opacity-0` on the img = CSS-only fade, no state needed
- `pointer-events-none` on img so video hover events pass through
- `z-10` on img to layer above video
- `transition-opacity duration-200` for smooth fade

## Preview Video Generation

```bash
# Render from AE via Media Encoder → H.264 MP4
# Then compress for card preview:
ffmpeg -i render.mp4 -vf "scale=480:-2" -crf 28 -preset fast -an -t 5 preview.mp4
# Result: ~100-200KB, 5 seconds, 480p, no audio
```

Extract thumbnail from preview:
```bash
ffmpeg -i preview.mp4 -ss 2 -frames:v 1 -vf "scale=480:-2" thumbnail.png
```

## Storage Architecture (C12 Mitigation)

| Bucket | Public | Contents |
|--------|--------|----------|
| `video_overlay_templates` | No (private) | Licensed .aep files |
| `video_overlay_previews` | Yes (public) | Preview MP4s, thumbnail PNGs |

## Security Mitigations Applied

- **C1**: Table renamed `ae_templates` → `video_overlay_templates` (avoids 8th "templates" collision)
- **C3**: URL shell-escaping in command generator (`/["\\`$!]/g`)
- **C7**: Service role only for INSERT; reads use anon client with RLS
- **C12**: Licensed .aep in private bucket; previews in public bucket

## References

- Template card: `src/components/video-templates/VideoTemplateCatalog.tsx`
- VideoCard hover pattern (original): `src/components/ai-videos/VideoCard.tsx:171-189`
- Contamination mitigation plan: `/Users/kenooimh/Documents/ComfyUI/docs/plans/2026-04-14-video-supabase-contamination-mitigation-plan.md`
- Brainstorm: `docs/brainstorms/2026-04-15-template-preview-video-brainstorm.md`
