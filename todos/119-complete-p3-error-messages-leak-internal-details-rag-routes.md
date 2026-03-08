---
status: pending
priority: p3
issue_id: "119"
tags: [code-review, security, information-disclosure]
dependencies: []
---

# Error messages leak internal details in RAG API routes

## Problem Statement

Catch blocks in `documents/analyze/route.ts` and `youtube/analyze/route.ts` return raw `error.message` to the client, which could expose file paths, Supabase errors, or OpenRouter API details.

## Proposed Solutions

Return generic error messages to clients; log details server-side only.

- Effort: Small
- Risk: Low

## Work Log

| Date | Action | Notes |
|------|--------|-------|
| 2026-03-08 | Created | PR #92 code review finding |
