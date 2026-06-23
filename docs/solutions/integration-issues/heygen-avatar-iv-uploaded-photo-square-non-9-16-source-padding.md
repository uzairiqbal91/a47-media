---
title: "HeyGen Avatar IV: uploaded photo renders 'square' because a non-9:16 source is padded into the frame"
problem_type: integration-issue
severity: medium
components:
  - src/lib/ai/image-compress.ts
  - src/app/api/ai-avatars/upload-photo/route.ts
  - src/app/api/ai-avatars/route.ts
  - HeyGen Avatar IV (v3 /v3/videos, type:image)
symptom: "An uploaded user photo produces a talking-avatar video where the subject sits in a square region with fill above/below, even though the output frame is a correct 1080x1920 (9:16)."
date: 2026-06-23
tags:
  - heygen
  - avatar-iv
  - ai-avatars
  - aspect-ratio
  - "9:16"
  - square
  - image-crop
  - canvas
  - upload
  - talking-head
related_features:
  - ai-avatar-studio
  - upload-your-own-photo
---

# HeyGen Avatar IV: uploaded photo renders "square" because a non-9:16 source is padded into the frame

## Symptom

In the AI Avatar Studio "Upload" source (Phase 2), a user uploaded a photo and the
finished talking-avatar video showed the person in a **square** region centered in
a tall frame, with fill (not a full-bleed vertical avatar). The *preset* and
*generated* sources rendered full-bleed vertical correctly — only **uploaded
photos** looked square.

Counter-intuitive detail that misdirected the first guess: probing the output MP4
showed it was **1080×1920 (a correct 9:16 canvas)**, not square. So HeyGen *did*
honor the requested `aspect_ratio: '9:16'`. The "squareness" was inside the frame,
not the frame itself.

## Root Cause

The uploaded source image was **1:1 (1000×1000)**. HeyGen Avatar IV
(`POST /v3/videos`, `type:image`) renders into the requested `aspect_ratio` frame
but **does not crop or zoom the source to fill it** — it places the source as-is
and **pads** the remaining space. A square source in a 9:16 frame → the animated
subject only occupies a centered square, with fill top and bottom.

The website's client-side image prep (`compressToJpeg` in `image-compress.ts`)
only **downscaled** the photo (longest edge ≤ 1280) and **preserved the original
aspect ratio**. So whatever ratio the user uploaded (1:1, 4:3, etc.) was passed
straight to HeyGen.

Why preset/generated were unaffected:
- **Preset** avatars render via v2 (`/v2/video/generate`, `avatar_id`) as native
  full-bleed vertical stock avatars — no source image at all.
- **Generated** portraits come from GPT Image 2 with `aspect_ratio: '9:16'`, so
  the source is already a true 9:16 image → fills the frame.

Only the **upload** path introduced an arbitrary-aspect source.

## Investigation

1. Pulled the latest `upload` run from `ai_avatar_generations` (read-only) — got
   `portrait_url`, `video_url`, `external_task_id`.
2. `sips` on the stored source JPEG → **1000×1000 (square)**.
3. `ffprobe` on the output MP4 → **1080×1920 (9:16)**. This ruled out "HeyGen
   ignored the aspect param" and pointed at source-into-frame padding.
4. Confirmed `compressToJpeg` preserved aspect (only a `MAX_DIMENSION` downscale),
   so a 1:1 upload stayed 1:1.

## Solution

Center-crop uploads to a true **9:16 (cover)** on the client *before* upload, so
the source HeyGen receives is already 9:16 — matching the generated-portrait path.
Single-file change in `src/lib/ai/image-compress.ts`:

```ts
const TARGET_ASPECT = 9 / 16 // width / height — the avatar render frame
const MAX_HEIGHT = 1280       // output long edge

export async function compressToJpeg(file: File): Promise<Blob> {
  const bitmap = await loadBitmap(file)
  const sw = bitmap.width
  const sh = bitmap.height

  // Center-crop the source to 9:16 (cover): keep full height and crop the
  // sides if it's too wide, or keep full width and crop top/bottom if too tall.
  let cropW = sw
  let cropH = sh
  if (sw / sh > TARGET_ASPECT) {
    cropW = Math.round(sh * TARGET_ASPECT)
  } else {
    cropH = Math.round(sw / TARGET_ASPECT)
  }
  const cropX = Math.round((sw - cropW) / 2)
  const cropY = Math.round((sh - cropH) / 2)

  // Output a 9:16 canvas, capped at MAX_HEIGHT on the long edge.
  const height = Math.min(cropH, MAX_HEIGHT)
  const width = Math.round(height * TARGET_ASPECT)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not supported in this browser')
  ctx.drawImage(bitmap as CanvasImageSource, cropX, cropY, cropW, cropH, 0, 0, width, height)
  // …quality loop → JPEG Blob…
}
```

### Verification

- Re-uploaded the same square photo; stored source became **563×1000 (exactly
  9:16)** — full height kept, sides trimmed.
- The left-panel preview already used a 9:16 `object-cover` box, so after the fix
  the preview and the rendered output match (previously the preview was cropped
  but the file was square — a hidden mismatch that hid the bug during testing).

## Prevention

- **Treat the provider's frame param as "the canvas," not "the crop."** HeyGen
  Avatar IV (and similar image→video engines) pads a mismatched source instead of
  cropping. Normalize the source aspect to the target **before** submitting; don't
  rely on the render's `aspect_ratio` to reframe the subject.
- **Normalize user-supplied media at the upload seam.** Generated/preset sources
  are already correct by construction; the bug class only appears once an
  arbitrary user file enters the pipeline. Crop/validate there.
- **Watch for preview/output mismatches.** A CSS `object-cover` preview can make a
  wrong-aspect file *look* right, masking the defect until the real render. Make
  the stored asset match what the preview implies.
- **Cover-crop tradeoff:** a 1:1 or portrait source crops the sides safely (full
  height kept, faces not cut). A **landscape** upload cover-cropped to 9:16 loses
  a lot of width — if landscape uploads become common, add a draggable crop box
  rather than auto-center.

## Related

- [HeyGen ↔ OmniHuman presenter/avatar API migration](./heygen-omnihuman-presenter-avatar-api-migration.md) — Avatar IV dimension spec (1080×1920) and photo upload flow.
- [OpenRouter GPT Image 2 size param → aspect_ratio fix](./openrouter-gpt-image-2-size-param-aspect-ratio-fix.md) — parallel "provider expected format X, silently produced square" image-aspect failure; also why the generated path emits a true 9:16 source.
- [Swap-frame img2img dual-prompt UX](./swap-frame-img2img-dual-prompt-ux-polish.md) — same principle of normalizing image source (size/format) at the client seam before sending to a provider.
- `docs/plans/2026-06-22-feat-heygen-avatar-studio-plan.md` — the Avatar Studio feature this fix belongs to (Phase 2: upload-your-own-photo).
- CLAUDE.md → **AI Avatars (Avatar Studio)** gotchas, and the Story Studio aspect-ratio doctrine ("DashScope R2V REQUIRES the ratio param…") for the cross-feature framing pattern.
