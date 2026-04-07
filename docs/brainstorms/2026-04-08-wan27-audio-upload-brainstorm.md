# Wan 2.7 Audio Upload for T2V + I2V

**Date:** 2026-04-08
**Status:** Ready for planning
**Feature:** Allow users to upload custom audio tracks (WAV/MP3) for Wan 2.7 Text-to-Video and Image-to-Video generation

## What We're Building

Add audio file upload support for Wan 2.7 T2V and I2V models. Users can optionally upload a WAV or MP3 file that DashScope will sync as the audio track for the generated video.

**Scope:**
- T2V (`wan2.7-t2v`): `audio_url` in input, WAV/MP3, 2-30s, max 15MB
- I2V (`wan2.7-i2v`): `audio_url` in input, WAV/MP3, 3-30s, max 15MB
- R2V: **Out of scope** — uses `reference_voice` (voice cloning), different UX, add later

**Not building (decided against):**
- Seed parameter — DashScope doesn't return the seed used in poll responses, making it less useful. Skip for now.

## Why This Approach

### Audio Upload via Existing Pattern
Follow the `upload-frame` pattern: new `/api/ai-videos/upload-audio` endpoint that validates, uploads to Supabase `ai_videos` bucket, returns public URL. DashScope requires a public HTTP URL for `audio_url`.

### Collapsible "Advanced Settings" Section
Audio upload + any future advanced options (seed when supported, negative prompt expansion, etc.) go under an expandable section in the form. Keeps the default form clean for casual users.

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Models supported | T2V + I2V only | R2V voice cloning is different UX — separate feature |
| Seed parameter | Skipped | DashScope doesn't return seed in response; low value without auto-discovery |
| UI placement | Collapsible "Advanced" section | Keeps form clean, audio is optional/power-user |
| Upload endpoint | New `/api/ai-videos/upload-audio` | Separate from image upload — different MIME types, size limits, magic bytes |
| Storage path | `{userId}/uploads/audio-{timestamp}.{ext}` | Same bucket (`ai_videos`), same RLS pattern |
| File validation | Magic bytes for WAV (RIFF) + MP3 (ID3/0xFF 0xFB) | Prevents MIME spoofing on public bucket |
| Size limit | 15MB (DashScope max) | Vercel body limit is 100MB, well within |
| Audio badge | Show on VideoCard when audio was uploaded | Similar to "Extend" badge |

## DashScope Audio Specs

### T2V
```json
{
  "model": "wan2.7-t2v",
  "input": {
    "prompt": "...",
    "audio_url": "https://public-url-to-audio.mp3"
  },
  "parameters": { ... }
}
```
- Duration: 2-30 seconds
- Formats: WAV, MP3
- Max size: 15MB
- If audio > video: truncated to video length
- If audio < video: remaining video is silent

### I2V
Same `audio_url` field in `input`. Duration: 3-30s (slightly different minimum).

## Components Affected

### New Files
- `src/app/api/ai-videos/upload-audio/route.ts` — Upload endpoint (follows upload-frame pattern)

### Modified Files
- `src/components/ai-videos/VideoGeneratorForm.tsx` — Add collapsible "Advanced" section with audio drop zone
- `src/app/api/ai-videos/route.ts` — Pass `audio_url` to DashScope input, SSRF validation
- `src/lib/ai/dashscope-video-provider.ts` — Add `audio_url` to `WanInput` types, include in request body
- `src/lib/ai/ai-video-models.ts` — (optional) Add `supportsAudio` flag to model config
- `src/components/ai-videos/VideoCard.tsx` — Show audio badge when `audio_url` was used
- `src/app/api/ai-videos/enhance-prompt/route.ts` — SSRF allowlist for audio URLs

## Audio Behavior Notes

- Wan 2.7 **always generates native audio** — there's no toggle to disable it
- When `audio_url` is provided, it **replaces** the native audio (user's track becomes the soundtrack)
- The user's audio is synced to the video timeline (truncated if longer, silence-padded if shorter)
- No waveform preview needed for v1 — just show filename + duration after upload

## Resolved Questions

| Question | Answer |
|----------|--------|
| Which models? | T2V + I2V (R2V voice cloning deferred) |
| Include seed? | No — DashScope doesn't return seed in response |
| UI placement? | Collapsible "Advanced Settings" section |
| Store returned seed? | N/A — seed feature skipped |
| Seed on retry? | N/A — seed feature skipped |
