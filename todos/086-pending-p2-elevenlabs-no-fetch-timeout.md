---
status: pending
priority: p2
issue_id: "086"
tags: [code-review, performance, elevenlabs-tts]
dependencies: []
---

# No fetch timeout on ElevenLabs API calls

## Problem Statement

The `fetch()` call to ElevenLabs API has no AbortController or timeout. If the API hangs, the request blocks indefinitely, consuming serverless function execution time. Combined with 3-retry logic, this could tie up a function for the entire timeout duration.

## Findings

- `src/lib/ai/elevenlabs-tts.ts:63-75` — `fetch()` with no signal or timeout
- Sequential chunk processing amplifies the impact

## Proposed Solutions

**Option A: Add AbortController with 30s timeout** (Recommended)
- Create AbortController per synthesis call, abort after 30s
- Pass `{ signal: controller.signal }` to fetch
- Effort: Small | Risk: Low

## Acceptance Criteria

- [ ] Each ElevenLabs API call has a timeout (e.g., 30s)
- [ ] Timeout errors are caught and produce clear error messages

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Performance oracle Finding 3 |
