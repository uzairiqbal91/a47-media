---
status: complete
priority: p1
issue_id: "082"
tags: [code-review, security, elevenlabs-tts]
dependencies: []
---

# Voice ID not validated before external API URL interpolation

## Problem Statement

The `voiceId` from `VoiceConfig` is interpolated directly into the ElevenLabs API URL path without validation. The audio route accepts `voiceConfig` from the request body without checking that the voice ID matches a known ElevenLabs voice. Combined with missing `VoiceConfig.type` validation at the route level, an authenticated user could send arbitrary voice IDs.

## Findings

- `src/lib/ai/elevenlabs-tts.ts:63` — voiceId interpolated into URL: `` `${API_BASE}/text-to-speech/${voiceId}` ``
- `src/app/api/runs/[id]/audio/route.ts:24-27` — voiceConfig accepted from request body without validation
- `tts-provider.ts:38` — `getProvider()` only checks `config.type`, not voice ID validity
- `ElevenLabsVoiceId` type exists in `elevenlabs-tts.ts:45` but is never used for validation

## Proposed Solutions

**Option A: Validate voice ID in ElevenLabsProvider.synthesize()** (Recommended)
- Check voiceId against `ELEVENLABS_VOICES` catalog or a regex pattern
- Pros: Defense-in-depth at provider level; Cons: Requires maintaining catalog in code
- Effort: Small | Risk: Low

**Option B: Validate VoiceConfig structure at route level**
- Validate `type` is known enum, validate voiceId format per provider
- Pros: Catches all bad input early; Cons: More code at route level
- Effort: Small | Risk: Low

## Recommended Action

Used Option B — added `validateVoiceConfig()` function in `tts-provider.ts` that validates:
- `type` is one of `stock | clone | elevenlabs`
- ElevenLabs voice IDs match alphanumeric 15-30 char pattern (matching ElevenLabs ID format)
- Stock voice IDs are non-empty strings
- Clone configs have `dashscopeVoiceId` string

Validation is called at the top of the audio route before any provider dispatch.

## Technical Details

- **Affected files**: `src/lib/ai/tts-provider.ts`, `src/app/api/runs/[id]/audio/route.ts`, `src/lib/ai/index.ts`

## Acceptance Criteria

- [x] Voice ID is validated before being used in external API URL
- [x] VoiceConfig.type is validated as one of known variants at route level
- [x] Invalid voice IDs return 400 error with safe message

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Security sentinel + TypeScript reviewer flagged |
| 2026-02-24 | Fixed — added validateVoiceConfig() with regex pattern for ElevenLabs IDs | Pattern validation is simpler than allowlist and supports future voice additions |

## Resources

- Security sentinel report: Finding 1, 7
- TypeScript reviewer: Finding H2
