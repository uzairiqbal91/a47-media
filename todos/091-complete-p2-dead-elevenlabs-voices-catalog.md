---
status: complete
priority: p2
issue_id: "091"
tags: [code-review, simplicity, elevenlabs-tts]
dependencies: []
---

# Dead ELEVENLABS_VOICES catalog in production code

## Problem Statement

The `ELEVENLABS_VOICES` constant (14 voices) and `ElevenLabsVoiceId` type in `elevenlabs-tts.ts` are exported but never used at runtime. The UI reads voices from the DB via the API. The same catalog is duplicated in the seed script. This is dead code that could drift from the DB.

## Findings

- `src/lib/ai/elevenlabs-tts.ts:28-45` — ELEVENLABS_VOICES + ElevenLabsVoiceId
- `src/lib/ai/index.ts:57` — barrel exports these
- `scripts/seed-elevenlabs-voices.ts:21-36` — identical catalog

## Proposed Solutions

**Option A: Remove from production code, keep in seed script only** (Recommended)
- DB is the source of truth; seed script populates it
- Remove ~18 lines from elevenlabs-tts.ts and barrel export
- Effort: Small | Risk: Low

## Acceptance Criteria

- [ ] ELEVENLABS_VOICES and ElevenLabsVoiceId removed from elevenlabs-tts.ts
- [ ] Barrel export updated
- [ ] Seed script remains as single source of voice catalog

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Simplicity reviewer flagged as YAGNI |
