---
title: "feat: Add Preview Video to Daily Highlight Template"
type: feat
status: active
date: 2026-04-22
---

# Add Preview Video to Daily Highlight Template

## Overview

Add a preview MP4 video and thumbnail image to the daily-highlight template card on the website, so it matches the weekly-replay card (hover-to-play preview + thumbnail + sample reel link).

Source reel: `https://www.instagram.com/reel/DXZ5Fw8DK89/`

## Current State

- `manifest.json` has daily-highlight with `previewVideoUrl: null`, `previewImageUrl: null`, `previewLinkUrl: null`
- `InternalTemplateCard.tsx` already supports hover-to-play video previews (lines 49-84) — no code changes needed
- `fetch-manifest.ts` hoists `assets.previewVideoUrl` to top-level — transformation already handles this

## Acceptance Criteria

- [x] Preview MP4 downloaded from Instagram reel via yt-dlp
- [x] MP4 trimmed/resized for web preview (small file, ~480p, 5s max, no audio)
- [x] Thumbnail JPG extracted from video
- [x] Both uploaded to Supabase `video_gen_A47` bucket at `A47/templates/daily-highlight-preview.mp4` and `.jpg`
- [x] `manifest.json` on GitHub (`S-W-Leong/a47-10x-team-plugins`) updated with URLs + Instagram link (commit ff3e0cc)
- [x] `fetch-manifest.ts` re-run → `manifest-data.ts` regenerated
- [ ] Daily Highlight card shows hover-to-play preview on `/dashboard/templates?tab=video-templates`

## MVP

### Step 1: Download source video

```bash
yt-dlp -f "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]" \
  -o "output/daily-highlight-source.mp4" \
  "https://www.instagram.com/reel/DXZ5Fw8DK89/"
```

### Step 2: Create web-optimized preview + thumbnail

```bash
# Preview: 480p, 5s, no audio, crf 28
ffmpeg -i output/daily-highlight-source.mp4 \
  -vf "scale=480:-2" -crf 28 -an -t 5 \
  -movflags +faststart \
  output/daily-highlight-preview.mp4

# Thumbnail: first frame as JPG
ffmpeg -i output/daily-highlight-source.mp4 \
  -vf "select=eq(n\,0),scale=480:-2" -vframes 1 \
  output/daily-highlight-preview.jpg
```

### Step 3: Upload to Supabase storage

Upload both files to bucket `video_gen_A47` at paths:
- `A47/templates/daily-highlight-preview.mp4`
- `A47/templates/daily-highlight-preview.jpg`

### Step 4: Update manifest.json

```json
{
  "id": "daily-highlight",
  "assets": {
    "storagePath": "A47/templates/daily-highlight-template-latest.zip",
    "previewVideoUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/daily-highlight-preview.mp4",
    "previewImageUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/daily-highlight-preview.jpg"
  },
  "previewLinkUrl": "https://www.instagram.com/reel/DXZ5Fw8DK89/",
  "previewLinkLabel": "View full reel"
}
```

### Step 5: Regenerate manifest-data.ts

```bash
cd a47-newsroom-platform-andre
npx tsx scripts/fetch-manifest.ts
```

## References

- Weekly Replay pattern: [manifest.json:5-37](../../.claude/plugins/marketplaces/local-desktop-app-uploads/a47-10x-team/templates/manifest.json)
- Card component: [InternalTemplateCard.tsx](../../src/components/video-templates/InternalTemplateCard.tsx)
- Manifest fetcher: [fetch-manifest.ts](../../scripts/fetch-manifest.ts)
- Preview encoding recipe from CLAUDE.md: `ffmpeg -i render.mp4 -vf "scale=480:-2" -crf 28 -an -t 5 preview.mp4`
