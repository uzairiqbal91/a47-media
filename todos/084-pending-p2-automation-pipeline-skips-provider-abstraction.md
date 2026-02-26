---
status: pending
priority: p2
issue_id: "084"
tags: [code-review, architecture, elevenlabs-tts]
dependencies: []
---

# Automation pipeline does not use TTSProvider abstraction

## Problem Statement

The automation pipeline's `synthesizeAudioForRun()` calls `synthesizeSpeechWithConfig()` directly from `dashscope-tts.ts` instead of using the new `getProvider()` abstraction. This means: (1) ElevenLabs voices will throw an error if ever used in automations, (2) text preparation is DashScope-specific, (3) chunk size is hardcoded to 500 instead of provider-aware. Flagged by architecture, performance, and TypeScript reviewers.

## Findings

- `src/lib/automation/pipeline.ts:38-39` — imports directly from dashscope-tts
- `src/lib/automation/pipeline.ts:956` — calls `synthesizeSpeechWithConfig()` which throws for elevenlabs type
- `src/lib/automation/pipeline.ts:951` — uses `prepareTTSText()` (DashScope-specific)
- `src/lib/automation/pipeline.ts:952` — `chunkTextForTTS(cleanText)` uses default 500 chunk size
- `src/lib/ai/dashscope-tts.ts:189-191` — throws "ElevenLabs voices should be routed via getProvider()"

## Proposed Solutions

**Option A: Refactor pipeline to use getProvider()** (Recommended)
- Replace direct `synthesizeSpeechWithConfig()` with `getProvider(config).synthesize()`
- Use `provider.prepareText()` and `provider.defaultChunkSize`
- Effort: Medium | Risk: Low

**Option B: Document DashScope-only limitation**
- Add explicit comment that automations only support DashScope
- Add validation in `resolveAutomationVoice()` to reject ElevenLabs configs
- Effort: Small | Risk: Low (defers the real fix)

## Acceptance Criteria

- [ ] Automation pipeline uses provider abstraction or explicitly rejects ElevenLabs with clear error
- [ ] Text preparation is provider-aware
- [ ] Chunk size respects provider's default

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Known limitation documented in plan scope boundaries |
