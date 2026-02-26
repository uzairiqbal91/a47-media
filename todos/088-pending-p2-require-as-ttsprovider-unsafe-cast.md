---
status: pending
priority: p2
issue_id: "088"
tags: [code-review, typescript, elevenlabs-tts]
dependencies: []
---

# Factory uses require() + as TTSProvider unsafe cast

## Problem Statement

The provider factory in `tts-provider.ts` uses CommonJS `require()` with eslint-disable comments, returning `any` which is then cast with `as TTSProvider`. This bypasses TypeScript's type checking — if a provider drifts from the interface, TypeScript won't catch it at compile time.

## Findings

- `src/lib/ai/tts-provider.ts:41-42` — `require('./elevenlabs-tts')` + `as TTSProvider`
- `src/lib/ai/tts-provider.ts:50-51` — same pattern for DashScope
- Two eslint-disable comments needed

## Proposed Solutions

**Option A: Use dynamic import()** (Recommended)
- Change `getProvider()` to async, use `await import()`
- Preserves type safety, eliminates lint suppressions
- Callers are already in async contexts
- Effort: Small | Risk: Low

**Option B: Use normal top-level imports**
- Simpler, no lazy loading, no type safety issues
- Provider classes are lightweight, lazy loading provides minimal benefit
- Effort: Small | Risk: Low

## Acceptance Criteria

- [ ] No `require()` calls with eslint-disable
- [ ] No `as TTSProvider` casts
- [ ] Type checking catches interface mismatches at compile time

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-24 | Created from code review | TypeScript reviewer C1, Architecture reviewer Finding 2 |
