---
status: pending
priority: p2
issue_id: "089"
tags: [code-review, architecture, elevenlabs-tts]
dependencies: []
---

# Shared WAV utilities misplaced in dashscope-tts.ts

## Problem Statement

Provider-agnostic audio utilities (`chunkTextForTTS`, `concatenateWavBuffers`, `interleaveWithSilence`, `generateSilence`) live in `dashscope-tts.ts`. Both the audio route and automation pipeline import shared audio utilities from a provider-specific file. Adding that `wrapPcmInWav` in `elevenlabs-tts.ts` is also duplicated in the seed script.

## Findings

- `src/app/api/runs/[id]/audio/route.ts:3` — imports shared utils from dashscope-tts
- `src/lib/automation/pipeline.ts:38` — same imports
- `src/lib/ai/elevenlabs-tts.ts:152-185` — `wrapPcmInWav` duplicated in seed script

## Proposed Solutions

**Option A: Extract to src/lib/ai/audio-utils.ts** (Recommended)
- Move provider-agnostic WAV utilities to dedicated module
- Re-export from dashscope-tts for backward compatibility if needed
- Effort: Small | Risk: Low

## Acceptance Criteria

- [ ] Shared WAV utilities live in a provider-neutral module
- [ ] No consumer imports audio utilities from provider-specific files

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Architecture + pattern reviewers flagged |
