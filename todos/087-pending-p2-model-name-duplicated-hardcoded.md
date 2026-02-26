---
status: pending
priority: p2
issue_id: "087"
tags: [code-review, architecture, elevenlabs-tts]
dependencies: []
---

# Model name hardcoded and duplicated across callsites

## Problem Statement

The ElevenLabs model string `'eleven_multilingual_v2'` is hardcoded in 3 places: the provider class, the audio route metadata, and the automation pipeline. If the model changes, all 3 must be updated independently.

## Findings

- `src/lib/ai/elevenlabs-tts.ts:72` — model_id in API request body
- `src/app/api/runs/[id]/audio/route.ts:209-211` — model derivation for metadata
- `src/lib/automation/pipeline.ts:1036` — model derivation for metadata

## Proposed Solutions

**Option A: Add modelName getter to TTSProvider interface** (Recommended)
- Each provider exposes its model name; route reads `provider.modelName`
- Effort: Small | Risk: Low

## Acceptance Criteria

- [ ] Model name defined in one place per provider
- [ ] Audio route and pipeline derive model from provider, not hardcoded strings

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Architecture + pattern reviewers flagged |
