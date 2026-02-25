---
status: pending
priority: p2
issue_id: "095"
tags: [typescript, type-safety, clip-acquirer, video-worker]
dependencies: []
---

# Replace `as never` Type Cast on Pexels Streaming Download

## Problem Statement
In `clip-acquirer.ts:213`:

```typescript
await pipeline(Readable.fromWeb(videoRes.body as never), fileStream);
```

`as never` is the nuclear option — it bypasses ALL type checking, worse than `as any` because it also silences downstream errors. The real issue is a Web `ReadableStream` vs Node.js `Readable` type mismatch.

## Findings
- **Sources**: TypeScript Reviewer (HIGH #2)
- `Readable.fromWeb()` expects `ReadableStream<Uint8Array>` but `fetch().body` is typed as `ReadableStream<Uint8Array> | null`
- The null case is already guarded by the `!videoRes.body` check on line 201

## Proposed Solution

```typescript
// BEFORE
await pipeline(Readable.fromWeb(videoRes.body as never), fileStream);

// AFTER
await pipeline(Readable.fromWeb(videoRes.body as ReadableStream<Uint8Array>), fileStream);
```

If VPS Node.js is 20+, `Readable.fromWeb` accepts `ReadableStream` directly and no cast should be needed at all.

## Acceptance Criteria
- [ ] `as never` replaced with proper type assertion
- [ ] TypeScript build passes
- [ ] Pexels video downloads still work

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From TypeScript reviewer |
