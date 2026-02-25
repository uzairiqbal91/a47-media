---
status: complete
priority: p1
issue_id: "083"
tags: [code-review, typescript, type-safety, video-worker, clip-acquirer]
dependencies: []
---

# Pexels API Response Lacks Runtime Validation

## Problem Statement
`downloadPexels()` casts the Pexels API JSON response with `as PexelsResponse` — a compile-time-only assertion with zero runtime checking. If the Pexels API changes its response shape or returns an error object, the code will crash with cryptic "cannot read property of undefined" errors instead of a clear validation failure.

## Findings
- **Source**: TypeScript Reviewer (BLOCKING-2)
- The `PexelsResponse` interface is defined inline but never validated at runtime
- If `videos` array is missing or `video_files` is renamed, the destructuring fails silently
- This is a system boundary (external API) where runtime validation is mandatory

## Proposed Solutions

### Option A: Zod schema validation (Recommended)
```typescript
const PexelsVideoFileSchema = z.object({
  link: z.string().url(),
  quality: z.string(),
  width: z.number(),
  height: z.number(),
});

const PexelsVideoSchema = z.object({
  video_files: z.array(PexelsVideoFileSchema),
});

const PexelsResponseSchema = z.object({
  videos: z.array(PexelsVideoSchema),
});

const parsed = PexelsResponseSchema.safeParse(json);
if (!parsed.success) {
  return { ok: false, error: `Invalid Pexels response: ${parsed.error.message}` };
}
```
- **Effort**: Small (zod already in project)
- **Risk**: Low

### Option B: Manual guard checks
```typescript
if (!json?.videos?.length || !json.videos[0]?.video_files?.length) {
  return { ok: false, error: 'Pexels returned no usable videos' };
}
```
- **Effort**: Small
- **Risk**: Low, but less robust than Zod

## Acceptance Criteria
- [ ] Pexels API response validated at runtime before property access
- [ ] Invalid responses produce clear error messages (not undefined crashes)
- [ ] Type narrows correctly after validation

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
