---
status: complete
priority: p3
issue_id: "092"
tags: [code-review, performance, elevenlabs-tts]
dependencies: []
---

# ElevenLabs retries non-retryable 4xx errors

## Problem Statement

Only 401 and 402 are classified as non-retryable. Other client errors (400, 403, 422) will be retried 3 times, wasting 7 seconds. Additionally, retry backoff lacks jitter, risking thundering herd on concurrent requests.

## Findings

- `src/lib/ai/elevenlabs-tts.ts:77-89` — only 401/402 are non-retryable
- `src/lib/ai/elevenlabs-tts.ts:103` — deterministic backoff without jitter
- `src/lib/ai/elevenlabs-tts.ts:98-99` — retry-skip uses string matching on error messages

## Proposed Solutions

- Treat entire 4xx range (except 429) as non-retryable
- Add jitter: `delay * (0.5 + Math.random() * 0.5)`
- Use status code checking instead of string matching for retry decisions

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Performance oracle + pattern reviewer |
