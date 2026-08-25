---
title: "Add Preview Video to Manifest-Driven Internal Template"
date: 2026-04-22
category: integration-issues
status: solved
components:
  - manifest.json (S-W-Leong/a47-10x-team-plugins)
  - scripts/fetch-manifest.ts
  - src/lib/templates/manifest-data.ts
  - src/components/video-templates/InternalTemplateCard.tsx
  - Supabase video_gen_A47 bucket
tags:
  - internal-templates
  - manifest-driven
  - video-preview
  - supabase-storage
  - github-api
  - ffmpeg
---

# Add Preview Video to Manifest-Driven Internal Template

## Problem

The daily-highlight template card on `/dashboard/templates?tab=video-templates` had no preview video (`previewVideoUrl: null`), while the weekly-replay card had a hover-to-play preview. The UI component (`InternalTemplateCard.tsx`) already supported previews — only the manifest data and storage assets were missing.

## Root Cause

The manifest entry in `S-W-Leong/a47-10x-team-plugins/templates/manifest.json` was created with `previewVideoUrl: null`, `previewImageUrl: null`, `previewLinkUrl: null`. No preview assets had been uploaded to Supabase storage.

## Working Solution

### Step 1: Download source video

```bash
yt-dlp "https://www.instagram.com/reel/DXZ5Fw8DK89/" -o daily-highlight-source.mp4
```

### Step 2: Create web-optimized preview + thumbnail

```bash
# 480p, 5s max, no audio, fast-start for web streaming
ffmpeg -i daily-highlight-source.mp4 \
  -vf "scale=480:-2" -crf 28 -an -t 5 -movflags +faststart \
  daily-highlight-preview.mp4

# First frame as JPG thumbnail
ffmpeg -i daily-highlight-source.mp4 \
  -vf "select=eq(n\,0),scale=480:-2" -vframes 1 \
  daily-highlight-preview.jpg
```

Result: 298KB MP4 + 23KB JPG (from 3.26MB source).

### Step 3: Upload to Supabase storage

**Use JWT-format service role key** (see Gotchas below):

```bash
SERVICE_KEY="<jwt-format-key-from-ComfyUI/.env>"
SUPABASE_URL="https://cfsktcwxalknmohpuocg.supabase.co"

curl -X POST "${SUPABASE_URL}/storage/v1/object/video_gen_A47/A47/templates/daily-highlight-preview.mp4" \
  -H "Authorization: Bearer ${SERVICE_KEY}" \
  -H "Content-Type: video/mp4" \
  -H "x-upsert: true" \
  --data-binary @daily-highlight-preview.mp4

curl -X POST "${SUPABASE_URL}/storage/v1/object/video_gen_A47/A47/templates/daily-highlight-preview.jpg" \
  -H "Authorization: Bearer ${SERVICE_KEY}" \
  -H "Content-Type: image/jpeg" \
  -H "x-upsert: true" \
  --data-binary @daily-highlight-preview.jpg
```

### Step 4: Update manifest via GitHub API

The manifest lives in `a47-10x-team-plugins` (NOT `a47-10x-team`). Update without cloning:

```bash
GITHUB_TOKEN="<pat>"
REPO="S-W-Leong/a47-10x-team-plugins"

# Get current file SHA
SHA=$(curl -s -H "Authorization: token ${GITHUB_TOKEN}" \
  "https://api.github.com/repos/${REPO}/contents/templates/manifest.json?ref=master" \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['sha'])")

# Base64-encode updated manifest and push
CONTENT=$(base64 -i manifest.json)
curl -X PUT "https://api.github.com/repos/${REPO}/contents/templates/manifest.json" \
  -H "Authorization: token ${GITHUB_TOKEN}" \
  -d "{\"message\":\"feat: add daily-highlight preview\",\"content\":\"${CONTENT}\",\"sha\":\"${SHA}\",\"branch\":\"master\"}"
```

Fields to set in the daily-highlight entry:

```json
{
  "assets": {
    "previewVideoUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/daily-highlight-preview.mp4",
    "previewImageUrl": "https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/A47/templates/daily-highlight-preview.jpg"
  },
  "previewLinkUrl": "https://www.instagram.com/reel/DXZ5Fw8DK89/",
  "previewLinkLabel": "View full reel"
}
```

### Step 5: Regenerate manifest-data.ts

```bash
GITHUB_TOKEN="<pat>" npx tsx scripts/fetch-manifest.ts
```

## Gotchas

### Supabase key format — "Invalid Compact JWS"

The `.env.local` in the b2b site repo has a new-format Supabase key (`sb_secret_...`). The Supabase storage REST API requires the older JWT-format service role key (three dot-separated base64 segments). Use the JWT key from `/Users/kenooimh/Documents/ComfyUI/.env`.

### fetch-manifest.ts ignores .env.local

The script reads `process.env.GITHUB_TOKEN` — no dotenv loading. Must pass as shell env var: `GITHUB_TOKEN=<pat> npx tsx scripts/fetch-manifest.ts`.

### Two separate GitHub repos

| Repo | Purpose | Has manifest? |
|------|---------|---------------|
| `S-W-Leong/a47-10x-team` | Plugin source (skills, agents) | Yes, but NOT read by website |
| `S-W-Leong/a47-10x-team-plugins` | Compiled plugin output | Yes — this is what `fetch-manifest.ts` reads |

Updating the wrong repo has no effect on the website.

### Anon key cannot list Supabase storage

The anon key lacks list permissions on storage. To verify uploads, check direct public URLs with `curl -I` rather than listing bucket contents.

## Prevention

- Always verify which repo `fetch-manifest.ts` reads from before updating manifest
- For Supabase storage uploads, use the ComfyUI `.env` JWT key, not the b2b site `.env.local` key
- Preview encoding recipe: `ffmpeg -vf "scale=480:-2" -crf 28 -an -t 5 -movflags +faststart`
- Asset naming convention: `A47/templates/<template-id>-preview.{mp4,jpg}` in `video_gen_A47` bucket

## Related Documentation

- [Template Manifest Sync Consolidation](template-manifest-sync-consolidation-prebuild-pipeline.md) — the primary architecture doc for manifest-driven templates
- [Video Template Cards Missing Previews](../ui-bugs/video-template-cards-missing-preview-images.md) — earlier fix for missing preview assets
- [AE Template Catalog Video Preview Pattern](ae-template-catalog-video-preview-hover-pattern.md) — hover-to-play implementation details
- [Video Template Catalog Admin Gating](../security-issues/video-template-catalog-admin-gating-and-storage-rls.md) — storage bucket permissions
