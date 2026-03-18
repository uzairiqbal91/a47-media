---
status: pending
priority: p2
issue_id: "310"
tags: [code-review, architecture, duplication, pr-122]
dependencies: []
---

# Condensing fallback duplicated between enhance-prompt and refine-prompt

## Problem Statement

Both routes have identical condensing logic: check if >1500 chars, call `callOpenRouter` with the same system prompt and parameters. Same system prompt, same temperature (0.3), same maxTokens (500), same timeout (15s).

## Findings

- **Architecture Strategist**: P3. Should be extracted to prevent drift.
- **Simplicity Reviewer**: ~8 LOC duplicated.
- **Learnings Researcher**: `enhance-prompt-over-enhancement-and-vision-context.md` warns that enhance and refine must share the same rules. Duplication increases drift risk.

## Proposed Solutions

Extract to `condensePromptIfNeeded(text: string, maxChars?: number): Promise<string>` in `src/lib/ai/`.

- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/app/api/ai-videos/enhance-prompt/route.ts` (lines 109-116)
- `src/app/api/ai-videos/refine-prompt/route.ts` (lines 185-192)

## Acceptance Criteria
- [ ] Single condensing function imported by both routes

## Work Log
- 2026-03-18: Created from PR #122 code review
