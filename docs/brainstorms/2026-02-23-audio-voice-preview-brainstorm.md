# Audio Voice Preview

**Date**: 2026-02-23
**Status**: Brainstorm Complete

## What We're Building

Add voice preview functionality to the Step 7 voice selector so users can hear each DashScope voice before choosing one for audio generation. Each voice card in the grid gets a play button that plays a pre-recorded sample clip.

### User Story

As a content creator generating audio content (Short Audio, Podcast, Audio Essay), I want to hear what each voice sounds like before selecting it, so I can pick the voice that best fits my content's tone and audience.

## Why This Approach

### Pre-recorded samples over live API calls

- **Instant playback**: No waiting for DashScope API round-trip (~2-3s per request)
- **Zero cost**: No API credits consumed for previews (users may click many voices)
- **Reliability**: Works even if DashScope has downtime or rate limits
- **Consistency**: Same sample every time, making comparison easier

### Supabase Storage over static /public assets

- **Decoupled from deploys**: Can update/add voice samples without redeploying
- **Consistent with existing patterns**: Audio files already stored in Supabase (`audio-files/` bucket)
- **No bundle bloat**: Keeps the Next.js deploy lean

### Play button per card over hover or central player

- **Intentional interaction**: Users explicitly choose to preview (no accidental audio on hover)
- **Simple mental model**: Click play on the voice you want to hear, click another to switch
- **Only one plays at a time**: Prevents audio overlap confusion
- **Accessible**: Works with keyboard navigation and screen readers

## Key Decisions

1. **Placement**: Step 7 voice selector grid only (not Step 3)
2. **Content**: Pre-recorded samples stored in Supabase Storage
3. **UX**: Play/stop button on each voice card, one-at-a-time playback
4. **Storage**: Supabase bucket (e.g., `voice-samples/`) with public or signed URLs
5. **Sample generation**: One-time script using DashScope API to generate a short sample per voice (9 voices total)
6. **Sample text**: A consistent phrase that showcases each voice's character (e.g., news-style intro sentence)

## Scope

### In Scope
- Pre-recorded audio samples for all 9 Qwen TTS voices
- Play/stop button on each voice card in Step 7
- One-at-a-time playback (clicking a new voice stops the previous)
- Supabase Storage bucket for samples
- One-time generation script for samples

### Out of Scope
- Voice preview in Step 3 format selection
- Live API-based preview with custom text
- Voice modulation/speed controls
- Automation voice selection (stays with defaults)
- Publisher-level voice preferences in brand kit

## Open Questions

- What sample text to use for generation? Should showcase the voice well in ~5-10 seconds. A news-style intro sentence would be on-brand.
- Audio format for samples: WAV (consistent with existing pipeline) or MP3 (smaller file size for previews)?
