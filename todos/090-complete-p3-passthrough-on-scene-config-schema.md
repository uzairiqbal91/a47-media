---
status: complete
priority: p3
issue_id: "090"
tags: [code-review, typescript, video-worker]
dependencies: []
---

# .passthrough() on SceneConfigSchema Allows Unknown Keys

## Problem Statement
`SceneConfigSchema` in `types.ts` uses `.passthrough()` which allows any unknown keys to pass through Zod validation. This partially defeats the purpose of schema validation — typos in config keys (e.g., `clipDurtionSec`) would silently pass through instead of being caught.

## Findings
- **Source**: Code Simplicity Reviewer
- `.passthrough()` was likely added for forward compatibility with future DB config fields
- However, it masks configuration errors

## Proposed Solutions

### Option A: Remove .passthrough(), use .strict() instead
Reject unknown keys — forces DB config to match schema exactly.
- **Effort**: Small
- **Risk**: Low — may need to update DB rows if they have extra keys

### Option B: Keep .passthrough() but add a log warning for unknown keys
```typescript
const parsed = SceneConfigSchema.parse(input);
const knownKeys = new Set(['brollAudioVolume', 'clipDurationSec', 'cardDurationSec']);
const unknownKeys = Object.keys(input).filter(k => !knownKeys.has(k));
if (unknownKeys.length) logger.warn({ unknownKeys }, 'Unknown scene config keys');
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Unknown config keys are either rejected or logged
- [ ] Valid configs still parse correctly

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
