---
title: "feat: Template card preview videos with hover-to-play"
type: feat
status: active
date: 2026-04-15
brainstorm: docs/brainstorms/2026-04-15-template-preview-video-brainstorm.md
---

# feat: Template Card Preview Videos

Add short MP4 preview clips to template cards on `/dashboard/video-templates`. Static first frame by default, hover-to-play for motion preview. Reuses the proven hover pattern from `VideoCard.tsx`.

## Implementation

### 1. DB Migration

Add `preview_video_url` column:

```sql
-- supabase/migrations/20260415_add_template_preview_video.sql
ALTER TABLE public.video_overlay_templates
ADD COLUMN IF NOT EXISTS preview_video_url TEXT;
```

### 2. Update TypeScript type

In `src/types/ae-template.ts`, add to `VideoOverlayTemplate`:

```typescript
preview_video_url: string | null
```

### 3. Update upload form

In `TemplateUploadForm.tsx`:
- Add "Preview Video (MP4)" file input (`accept="video/mp4"`)
- Upload MP4 to `video_overlay_previews` bucket (public)
- Include `preview_video_url` in the metadata POST

### 4. Update template card with hover-to-play

In `VideoTemplateCatalog.tsx`, replace the thumbnail `<div>` with:

```tsx
// Copy pattern from src/components/ai-videos/VideoCard.tsx (lines 171-189)
const videoRef = useRef<HTMLVideoElement>(null)

function handleMouseEnter() {
  videoRef.current?.play()
}
function handleMouseLeave() {
  videoRef.current?.pause()
  if (videoRef.current) videoRef.current.currentTime = 0
}

// In the card:
<div
  className="aspect-video bg-muted/30 overflow-hidden"
  onMouseEnter={handleMouseEnter}
  onMouseLeave={handleMouseLeave}
>
  {template.preview_video_url ? (
    <video
      ref={videoRef}
      src={template.preview_video_url}
      muted
      loop
      playsInline
      preload="metadata"
      className="w-full h-full object-cover"
    />
  ) : template.thumbnail_url ? (
    <img src={template.thumbnail_url} alt={template.name} className="w-full h-full object-cover" />
  ) : (
    <Film className="w-8 h-8 text-muted-foreground/40" />
  )}
</div>
```

Fallback chain: video → static image → placeholder icon.

## Acceptance Criteria

- [ ] `preview_video_url` column added to `video_overlay_templates`
- [ ] Upload form accepts MP4 files for preview video
- [ ] MP4 uploads to `video_overlay_previews` bucket (public)
- [ ] Card shows first frame of video as static thumbnail
- [ ] Hover plays video (muted, looping)
- [ ] Mouse leave pauses and resets to frame 0
- [ ] Fallback: no video → static image → placeholder icon
- [ ] TypeScript types updated

## Files to Change

- `supabase/migrations/20260415_add_template_preview_video.sql` (new)
- `src/types/ae-template.ts` (add field)
- `src/app/dashboard/video-templates/TemplateUploadForm.tsx` (add video input)
- `src/app/dashboard/video-templates/VideoTemplateCatalog.tsx` (hover-to-play card)

## References

- Hover-to-play pattern: `src/components/ai-videos/VideoCard.tsx:171-189`
- Brainstorm: `docs/brainstorms/2026-04-15-template-preview-video-brainstorm.md`
