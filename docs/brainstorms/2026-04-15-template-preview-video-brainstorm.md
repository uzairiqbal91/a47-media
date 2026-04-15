---
date: 2026-04-15
topic: Template card preview videos for /dashboard/video-templates
status: ready for planning
next: /workflows:plan
---

# Template Card Preview Videos

## What We're Building

Short MP4 preview clips on template cards so editors can visually identify what each AE overlay/caption/intro/outro looks like before selecting it. Static thumbnail by default, hover-to-play for motion preview.

## Why This Matters

Template cards currently show a placeholder Film icon. With 10+ templates, editors can't distinguish between them without memorizing IDs. A 3-5 second video preview instantly communicates what the overlay looks like in motion.

## Why This Approach

- **MP4 over GIF** — better compression (500KB vs 3MB), smoother playback, native `<video>` element
- **Manual upload over auto-render** — Ken renders previews in AE with control over framing/content. No aerender automation needed for v1.
- **Public bucket** — preview clips are derived renders, not licensed source files. No signed URL complexity.
- **Hover-to-play pattern** — already proven in `VideoCard.tsx` on the AI Videos page. Copy the pattern.

## Key Decisions

1. **Format**: Short MP4 clip, 3-5 seconds, H.264, ~500KB-2MB
2. **Upload**: New "Preview Video" file input on the upload form (alongside existing "Preview Image")
3. **Storage**: `video_overlay_previews` bucket (public, already exists)
4. **DB column**: Add `preview_video_url TEXT` to `video_overlay_templates` table
5. **Card behavior**: Static first frame by default → hover plays clip (muted, looping)
6. **Generation**: Ken renders in AE, exports MP4, uploads via form. No automation for v1.
7. **Reuse**: Copy hover-to-play pattern from `src/components/ai-videos/VideoCard.tsx`

## Scope

### In v1
- Add `preview_video_url` column to `video_overlay_templates`
- Add "Preview Video" (MP4) file input to upload form
- Upload MP4 to `video_overlay_previews` bucket
- Template card: `<video>` element with hover-to-play, muted, loop
- Fallback: if no video, show static thumbnail; if no thumbnail, show placeholder icon

### Not in v1
- Auto-render previews from .aep via aerender
- GIF support
- Video trimming/compression in browser
- Preview generation as part of scan_ae_template

## Open Questions

None — straightforward feature building on existing patterns.

## References

- Hover-to-play pattern: `src/components/ai-videos/VideoCard.tsx` (lines 171-189)
- Template card: `src/app/dashboard/video-templates/VideoTemplateCatalog.tsx`
- Upload form: `src/app/dashboard/video-templates/TemplateUploadForm.tsx`
- Public bucket: `video_overlay_previews` (already created)
- Previous analysis: `docs/solutions/ui-bugs/video-template-cards-missing-preview-images.md`
