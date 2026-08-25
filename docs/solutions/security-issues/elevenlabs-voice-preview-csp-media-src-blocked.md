---
title: "ElevenLabs Voice Preview Audio Silently Blocked by CSP Missing storage.googleapis.com"
slug: "elevenlabs-voice-preview-csp-media-src-blocked"
date: "2026-04-20"
category: "security-issues"
tags:
  - csp
  - content-security-policy
  - media-src
  - elevenlabs
  - voice-preview
  - next.config.js
  - audio
  - storage.googleapis.com
symptoms:
  - "Voice preview speaker icon click produces no audio and no visible error"
  - "audio.play().catch(() => {}) swallows the CSP violation — no JS exception thrown"
  - "CSP violation appears in browser DevTools console only when catch is removed"
  - "Works on localhost (no CSP enforced by Next.js dev) but fails on Vercel preview/production"
component: "next.config.js → headers() → Content-Security-Policy → media-src"
---

## Problem

After adding a voice preview speaker button to `VoiceSelector.tsx`, clicking it showed a "playing" state but produced no audio. The `audio.play().catch(() => {})` silently swallowed the browser's security exception. No error appeared in the console. The fix was invisible until browser DevTools Network tab showed the audio request was blocked.

## Root Cause

ElevenLabs `preview_url` assets (fetched from `/v1/voices/<id>` and stored in `video_voices.sample_url`) are hosted on **`storage.googleapis.com`**. The `next.config.js` `media-src` CSP directive did not include this origin:

```js
// next.config.js — BEFORE (missing storage.googleapis.com)
"media-src 'self' blob: https://*.supabase.co https://*.volces.com https://*.bytepluses.com ..."
```

Two compounding factors made this hard to diagnose:

1. **Silent `.catch(() => {})`** — `HTMLMediaElement.play()` returns a Promise that rejects with `NotAllowedError` or a CSP-specific `SecurityError`. An empty catch swallows it entirely.
2. **Dev vs. production mismatch** — `next dev` does not enforce `next.config.js` response headers the same way a production/preview build does. The preview worked locally.

### Secondary: stale `sample_url` in DB

`LilyBritishtest1` was inserted before the `preview_url` extraction code existed in `POST /api/video-voices`. Its `sample_url` was `null`, so the speaker button never rendered — the user correctly saw no audio even after the CSP fix for that voice.

## Fix

**Step 1 — Add `https://storage.googleapis.com` to `media-src` in `next.config.js`:**

```js
// next.config.js — AFTER
"media-src 'self' blob: https://*.supabase.co https://*.volces.com https://*.bytepluses.com https://*.aliyuncs.com https://*.heygen.ai https://static.heygen.ai https://resource.heygen.ai https://resource2.heygen.ai https://storage.googleapis.com",
```

**Step 2 — Restart dev server** (required for `next.config.js` changes):

```bash
# Ctrl+C to stop, then:
npm run dev
```

**Step 3 — Backfill stale `sample_url` rows** via Supabase REST:

```bash
# Get preview_url from ElevenLabs
PREVIEW_URL=$(curl -s "https://api.elevenlabs.io/v1/voices/<voice_id>" \
  -H "xi-api-key: $ELEVENLABS_API_KEY" | python3 -c "import json,sys; print(json.load(sys.stdin)['preview_url'])")

# PATCH the DB row
curl -X PATCH \
  "https://<project>.supabase.co/rest/v1/video_voices?slug=eq.<slug>" \
  -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  -d "{\"sample_url\": \"$PREVIEW_URL\"}"
```

## Prevention

### When adding any third-party media integration:

- Identify **all hostnames** the provider CDN uses (including redirect targets and regional subdomains)
- Add them to `media-src` **and** `connect-src` in the same PR as the integration code
- Check providers that need specific CSP entries already in `next.config.js`:
  - BytePlus/Seedance: `*.volces.com`, `*.bytepluses.com`
  - DashScope/Wan: `*.aliyuncs.com`
  - HeyGen: `*.heygen.ai`, `static.heygen.ai`, `resource.heygen.ai`, `resource2.heygen.ai`
  - ElevenLabs: `storage.googleapis.com` (GCS-hosted previews)
  - Supabase: `*.supabase.co`

### Gotchas:

- **`next dev` does not enforce CSP** — always verify media playback on a preview deploy or `next build && next start`
- **Never use empty `.catch(() => {})`** on `audio.play()` — at minimum log the error and reset UI state:
  ```ts
  audio.play().catch((err) => {
    console.error('[VoicePreview] playback blocked:', err.name, err.message)
    setPlayingSlug(null)
  })
  ```
- **Wildcard subdomains**: Use `*.provider.com` when the provider has regional CDN subdomains to avoid adding each one manually

## Related

- `next.config.js` line 38 — full `media-src` directive
- `src/components/video-templates/VoiceSelector.tsx` — `handlePlayToggle` function
- `src/app/api/video-voices/route.ts` — `preview_url` extraction on insert
- CLAUDE.md → "A47 Internal Downloadable Templates" → Voice preview section
