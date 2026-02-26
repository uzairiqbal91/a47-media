---
status: pending
priority: p2
issue_id: "083"
tags: [code-review, architecture, elevenlabs-tts]
dependencies: []
---

# VoiceConfig type defined in wrong module (dashscope-tts.ts)

## Problem Statement

The provider-neutral `VoiceConfig` discriminated union is defined in `dashscope-tts.ts` (a provider-specific module). Every consumer imports it from there, creating a backwards dependency where the abstraction layer (`tts-provider.ts`) depends on a concrete provider. This was flagged unanimously by 4 of 6 review agents.

## Findings

- `src/lib/ai/dashscope-tts.ts:95-98` — VoiceConfig defined here with all 3 variants including `elevenlabs`
- `src/lib/ai/tts-provider.ts:8` — Abstraction layer imports from provider-specific module
- `src/components/wizard/Step6GenerateContent.tsx:13` — UI imports from dashscope-tts
- `src/components/wizard/hooks/useAudioGeneration.ts:5` — Hook imports from dashscope-tts

## Proposed Solutions

**Option A: Move VoiceConfig to tts-provider.ts** (Recommended)
- Move type + re-export from barrel `index.ts`
- Update all import paths
- Effort: Small | Risk: Low

## Technical Details

- **Affected files**: `src/lib/ai/tts-provider.ts`, `src/lib/ai/dashscope-tts.ts`, `src/lib/ai/index.ts`, all consumers

## Acceptance Criteria

- [ ] VoiceConfig lives in `tts-provider.ts` or dedicated `tts-types.ts`
- [ ] All imports updated to use barrel or abstraction layer
- [ ] No consumer imports VoiceConfig from dashscope-tts

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Flagged by architecture, TypeScript, pattern, simplicity reviewers |
