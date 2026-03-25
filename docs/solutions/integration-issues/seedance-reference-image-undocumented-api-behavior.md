---
title: "BytePlus Seedance 1.5 Reference Image — Undocumented No-Role Style Influence"
date: 2026-03-16
category: integration-issues
tags:
  - byteplus-seedance
  - ai-video-generation
  - reference-image
  - api-payload-structure
  - ssrf-validation
severity: medium
modules:
  - src/lib/ai/ai-video-providers.ts
  - src/lib/ai/ai-video-models.ts
  - src/app/api/ai-videos/route.ts
  - src/app/api/ai-videos/[id]/route.ts
  - src/components/ai-videos/VideoGeneratorForm.tsx
problem_type: feature-implementation-and-api-contract-clarification
---

# BytePlus Seedance 1.5 Reference Image — Undocumented No-Role Style Influence

## Problem Statement

The AI Video Generator needed support for optional reference images to influence video style and subject without constraining start/end frames. The BytePlus Seedance 1.5 API documentation does not describe how to pass style references — only `first_frame` and `last_frame` roles are documented.

**Key question**: How do you send a "style influence" image to Seedance 1.5?

## Investigation

### API Exploration (11 curl tests)

Systematic testing against the live BytePlus ModelArk API revealed:

| Test | Content Array Config | Result |
|------|---------------------|--------|
| Image with `role: 'reference_image'` | `{ type: 'image_url', image_url: { url }, role: 'reference_image' }` | **400 error** — invalid role |
| Image with `role: 'subject'` | `{ type: 'image_url', image_url: { url }, role: 'subject' }` | **400 error** — invalid role |
| Image with `role: 'style'` | `{ type: 'image_url', image_url: { url }, role: 'style' }` | **400 error** — invalid role |
| Image with **no `role` field** | `{ type: 'image_url', image_url: { url } }` | **Success** — influences style/subject |
| 2 images without role | Two no-role entries | **400 error** — max 1 no-role image |
| No-role + `first_frame` | Reference + frame constraint | **Success** — both applied |
| No-role + `first_frame` + `last_frame` | All three combined | **Success** — all applied |
| `last_frame` without `first_frame` | Only last frame | **400 error** — requires first frame |

### Key Discovery

BytePlus Seedance 1.5 recognizes exactly three image behaviors in the content array:
1. `role: 'first_frame'` — constrains video start frame
2. `role: 'last_frame'` — constrains video end frame
3. **No `role` field** — acts as style/subject reference (undocumented)

Any other role value (e.g., `reference_image`, `subject`, `style`) returns a validation error.

## Solution

### Implementation Pattern

Followed the established first/last frame pattern exactly — 5 files changed, 1 file unchanged (auto-passthrough).

### 1. Type Interfaces

```typescript
// ai-video-providers.ts — SeedanceOptions
referenceImageUrl?: string  // optional — influences style/subject without constraining frames

// ai-video-models.ts — SeedanceFormOptions
referenceImageUrl?: string
```

### 2. Provider — Content Array (ai-video-providers.ts)

Reference image inserted **before** frame images, **without** a `role` field:

```typescript
// Reference image — no role field (influences style/subject without constraining frames)
if (options.referenceImageUrl) {
  content.push({ type: 'image_url', image_url: { url: options.referenceImageUrl } })
}
// Then first_frame (with role), last_frame (with role), text prompt
```

Order: reference (no role) -> first_frame -> last_frame -> text. BytePlus convention: images before text.

### 3. POST Handler — Validation (route.ts)

```typescript
const referenceImageUrl = (typeof safeOptions.referenceImageUrl === 'string' && safeOptions.referenceImageUrl) || undefined

// SSRF validation — same isValidFrameUrl() check as first/last frame
if (!isValidFrameUrl(firstFrameUrl, user.id) || !isValidFrameUrl(lastFrameUrl, user.id) || !isValidFrameUrl(referenceImageUrl, user.id)) {
  return NextResponse.json({ error: 'Image URLs must be uploaded via the frame upload endpoint' }, { status: 400 })
}

// New validation: last frame requires first frame (BytePlus rejects this anyway)
if (lastFrameUrl && !firstFrameUrl) {
  return NextResponse.json({ error: 'Last frame requires a first frame' }, { status: 400 })
}
```

### 4. DELETE Handler — Storage Cleanup ([id]/route.ts)

```typescript
for (const key of ['firstFrameUrl', 'lastFrameUrl', 'referenceImageUrl'] as const) {
  // cleanup loop now includes reference image
}
```

### 5. Frontend — Advanced Options (VideoGeneratorForm.tsx)

- State: `referenceImageUrl`, `isUploadingRef`
- Extended `handleFrameUpload` to accept `'reference'` slot
- Prefill from retry data, reset after submit
- `isUploadingRef` added to submit button disabled condition
- **UI placement**: Reference slot moved into "Advanced options" collapsible (not main form)

### 6. Queue Drain — No Changes Needed

`drain-pending-jobs.ts` casts `row.options` directly as `SeedanceOptions`. Since `referenceImageUrl` was added to the interface, it flows through automatically. No extraction code needed.

## Key Decisions

| Decision | Rationale |
|----------|-----------|
| No `role` field for reference images | BytePlus rejects custom roles — omitting `role` is the only working approach |
| Reference in "Advanced options" | 3 upload slots in main form was too cluttered; reference is optional and less common |
| SSRF validation on all 3 URLs | Same `isValidFrameUrl()` — prevents arbitrary external URLs reaching BytePlus |
| Server-side lastFrame-without-firstFrame rejection | BytePlus rejects this too, but a clear 400 is better than a cryptic API error |
| No DB schema change | Stored in existing `options` JSONB — consistent with first/last frame pattern |
| No credit impact | Reference images don't increase BytePlus pricing |

## What Did NOT Change (and Why)

| Component | Why No Change |
|-----------|---------------|
| `drain-pending-jobs.ts` | Casts `row.options` as `SeedanceOptions` — new field flows through automatically |
| Upload endpoint | Generic — handles any image regardless of slot type |
| Credit billing | Reference images don't affect cost |
| Database schema | `options` JSONB already flexible |
| Webhook handler | Only cares about video output, not input metadata |

## Prevention & Best Practices

### For Future Seedance Options

1. **Curl test first**: Before writing TypeScript, test the API behavior with curl. Save commands and responses in the brainstorm doc.
2. **Check all role values**: BytePlus only recognizes specific roles. Don't assume custom role names work.
3. **Follow the frame pattern**: Extract -> validate (isValidFrameUrl) -> pass to seedanceOpts -> include in cleanup loop -> add frontend state + upload handler + prefill + reset + disabled guard.
4. **SSRF checklist**: Every new URL field needs `isValidFrameUrl()` validation in the POST handler.
5. **Type interface sync**: Adding a field to `SeedanceOptions` automatically flows through `drain-pending-jobs.ts` (cast passthrough) and DB storage (JSONB). But verify the cast still works after changes.

### Testing Checklist for New Seedance Fields

- [ ] Curl baseline test against BytePlus API
- [ ] Type added to `SeedanceOptions` and `SeedanceFormOptions`
- [ ] POST handler extracts, validates, passes through
- [ ] DELETE handler includes in cleanup loop
- [ ] Frontend: state, upload handler, prefill, reset, disabled guard
- [ ] Queue drain: verify automatic passthrough (no manual extraction needed)
- [ ] `npm run build` passes

## Related Documentation

- `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` — SSRF allowlist and response path fix
- `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md` — CAS idempotency for webhook/polling (PR #111)
- `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md` — Global queue system
- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — P1/P2 code review fixes
- `docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md` — Per-user concurrency and rate limiting
- `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md` — OmniHuman timeout fix
- `docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md` — Webhook P1 fixes (PR #109)
- Brainstorm: `docs/brainstorms/2026-03-16-seedance-reference-image-brainstorm.md`
- Plan: `docs/plans/2026-03-16-feat-seedance-reference-image-support-plan.md`
- Branch: `feat/seedance-reference-image`
