---
status: pending
priority: p2
issue_id: "090"
tags: [code-review, security, performance, elevenlabs-tts]
dependencies: []
---

# No text length limit on TTS synthesis input

## Problem Statement

The audio synthesis route accepts text of any length. There's no upper bound on total characters or chunk count. An authenticated user could trigger hundreds of sequential ElevenLabs API calls, consuming API quota and tying up server resources. ElevenLabs charges per character, making this a financial risk.

## Findings

- `src/lib/ai/elevenlabs-tts.ts:55` — synthesize() accepts text of any length
- `src/app/api/runs/[id]/audio/route.ts:109-141` — no total length validation

## Proposed Solutions

**Option A: Add max character limit at route level** (Recommended)
- Cap total text at ~50,000 characters, return 400 if exceeded
- Effort: Small | Risk: Low

## Acceptance Criteria

- [ ] Maximum total character limit enforced before synthesis loop
- [ ] Clear error message when limit exceeded

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Security sentinel Finding 2, Performance oracle Finding 1 |
