---
status: pending
priority: p2
issue_id: "085"
tags: [code-review, security, elevenlabs-tts]
dependencies: []
---

# ElevenLabs API error body leaked to client response

## Problem Statement

When ElevenLabs API returns an error, the raw error body is included in the thrown error message, which is then passed directly to the client via the audio route's catch block. This could expose internal API details or account information.

## Findings

- `src/lib/ai/elevenlabs-tts.ts:88` — `throw new Error(\`ElevenLabs API error ${response.status}: ${errorBody}\`)`
- `src/app/api/runs/[id]/audio/route.ts:274-277` — passes `error.message` directly to client JSON response

## Proposed Solutions

**Option A: Sanitize error messages** (Recommended)
- Log full error server-side, return generic user-facing message
- Map specific HTTP status codes to friendly messages
- Effort: Small | Risk: Low

## Acceptance Criteria

- [ ] Raw ElevenLabs error bodies never reach the client
- [ ] Server-side logging preserved for debugging
- [ ] User sees helpful, generic error messages

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | Security sentinel Finding 3 |
