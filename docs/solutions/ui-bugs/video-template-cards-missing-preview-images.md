---
title: Video template cards show placeholder instead of visual preview
type: ui_bug
status: open
date: 2026-04-14
component: /dashboard/video-templates
severity: medium
tags: [video-templates, ux, preview, ae-templates]
---

# Video Template Cards — Missing Preview Images

## Problem

Template cards in `/dashboard/video-templates` show a generic `Film` icon placeholder instead of actual visual previews. Editors cannot visually identify what each overlay/caption/intro/outro looks like before selecting it.

This makes the template catalog unusable for self-service — editors would need to memorize template IDs or try each one blind.

## Current State

- `video_overlay_templates` table has `preview_url` and `thumbnail_url` columns
- `video_overlay_previews` bucket exists (public, for serving preview images)
- Upload form has a "Preview Image" file input
- Template card component already renders `thumbnail_url` when present (`<img>` tag)
- **But**: no templates have been uploaded with preview images yet, and there's no automated way to generate them

## What's Needed

### Option A: Static Preview Image (PNG)
- Render first frame of each .aep composition as a PNG
- Upload to `video_overlay_previews` bucket during template registration
- **Pro**: Simple, fast to load, works everywhere
- **Con**: Doesn't show motion/animation — overlays are inherently animated

### Option B: Animated Preview (GIF)
- Render a short loop (2-5s) of each .aep composition as a GIF
- Upload alongside the static thumbnail
- Card shows GIF on hover, static PNG by default
- **Pro**: Editors can see what the animation actually looks like
- **Con**: Larger file size (500KB-2MB per GIF), requires AE render

### Option C: Video Preview (MP4 thumbnail)
- Render a short MP4 clip, play on hover via `<video>` tag
- Better compression than GIF, smoother playback
- **Pro**: Best quality, smallest file size for motion
- **Con**: More complex to implement (video element, autoplay policies)

## Recommended Approach

**Option A (static PNG) for v1, Option B (GIF on hover) for v2.**

### v1 — Static PNG
1. When registering a template via `scan_ae_template` + upload form, also render first frame
2. The `register_ae_template` MCP tool could auto-render a preview frame via AE's `aerender` CLI
3. Upload PNG to `video_overlay_previews` bucket
4. Store URL in `preview_url` and `thumbnail_url` columns

### v2 — GIF on Hover
1. Add `preview_gif_url` column to `video_overlay_templates`
2. Render 2-5s GIF via `aerender` + ffmpeg (`ffmpeg -i render.mov -vf "fps=15,scale=400:-1" preview.gif`)
3. Card shows static thumbnail by default, swaps to GIF `<img>` on mouse enter
4. Lazy-load GIFs (don't fetch until hover)

## How to Generate Previews

Using the existing AE MCP infrastructure:

```bash
# In Claude Code with AE MCP running:
# 1. Scan template to get main comp name
scan_ae_template(aep_path="/path/to/template.aep")

# 2. Render first frame as PNG (via aerender CLI)
/Applications/Adobe\ After\ Effects\ 2026/aerender -project "/path/to/template.aep" \
  -comp "Main Comp" -s 0 -e 0 -output "/tmp/preview.png"

# 3. Render short GIF (via aerender + ffmpeg)
/Applications/Adobe\ After\ Effects\ 2026/aerender -project "/path/to/template.aep" \
  -comp "Main Comp" -s 0 -e 90 -output "/tmp/preview_[####].png"
ffmpeg -framerate 30 -i "/tmp/preview_%04d.png" -vf "fps=15,scale=400:-1" preview.gif
```

## References

- Template card component: `src/app/dashboard/video-templates/VideoTemplateCatalog.tsx`
- Upload form: `src/app/dashboard/video-templates/TemplateUploadForm.tsx`
- Public preview bucket: `video_overlay_previews` (Supabase storage)
- AE scan tool: `~/adb-mcp/mcp/pr-mcp.py` (`scan_ae_template`, `register_ae_template`)
