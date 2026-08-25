---
title: "AI Video Reference Image: Hidden Prefill in Collapsed Advanced Options"
category: code-review
date: 2026-03-17
severity: P2
component: "AI Video Generator (VideoGeneratorForm.tsx, route.ts)"
pr: "120"
found_by: "architecture-strategist agent (multi-agent code review)"
status: resolved
tags:
  - ux-bug
  - prefill-state
  - reference-images
  - form-visibility
  - collapsible-section
---

## Problem

When a user clicked "Try Again" on a failed video that had a reference image but **no negative prompt**, the Advanced options section stayed collapsed. The reference image URL was set in state but the upload slot was hidden — the user couldn't see their prefilled reference image.

**Symptoms**: Retry appeared to work but the reference image was silently dropped from the user's view. If they submitted without noticing, the image would still be included (it was in state), but they had no way to verify or remove it.

**Why it's sneaky**: The feature works fine on first use (user manually opens Advanced). It only fails on the retry/prefill path, and the data IS in state — it's just visually hidden.

## Root Cause

The prefill `useEffect` in `VideoGeneratorForm.tsx` only auto-expanded the Advanced section when `negativePrompt` was truthy. The reference image upload slot lives inside that same collapsible, but the expansion condition wasn't updated when the reference image feature was added.

```typescript
// Before — only checks negativePrompt
if (prefillData.negativePrompt) setShowAdvanced(true)
```

The reference image feature (PR #120) placed the upload slot inside "Advanced options" for UI cleanliness, creating a coupling: any field inside the collapsible needs to participate in the expansion trigger.

## Solution

### Fix 1: Auto-expand Advanced on reference image prefill

**File**: `src/components/ai-videos/VideoGeneratorForm.tsx` (line 161)

```typescript
// After — checks both fields that live in Advanced options
if (prefillData.negativePrompt || prefillData.options?.referenceImageUrl) setShowAdvanced(true)
```

### Fix 2: Clarify error message

**File**: `src/app/api/ai-videos/route.ts` (line 145)

```typescript
// Before — "frame upload" is misleading for reference images
'Image URLs must be uploaded via the frame upload endpoint'

// After — generic and accurate for all image types
'Image URLs must be uploaded through the upload endpoint'
```

## Prevention: Collapsible Section Pattern

**General rule**: When adding a new field to a collapsible/accordion/expandable section, always update the show/expand trigger to include the new field.

**Checklist for collapsible sections**:
1. List ALL fields that live inside the collapsible
2. The expand trigger must OR all of them: `if (fieldA || fieldB || fieldC) setShow(true)`
3. Test the prefill/retry path specifically — manual open always works, auto-expand is where bugs hide
4. Consider extracting a `shouldShowSection()` predicate that documents which fields trigger expansion

**Why this pattern recurs**: Collapsible sections create a coupling between field placement (which section contains it) and visibility logic (when to auto-expand). Adding a field to the section without updating the trigger is easy to miss because:
- The field works on manual open (first use)
- The data is present in state (no error)
- Only the automated expansion path (retry/prefill) is broken

## Related Documentation

- [AI Video Queue PR #119 Fixes](ai-video-queue-pr119-p1-p2-fixes.md) — Queue system code review
- [Video Generator P1/P2 Fixes](../security-issues/video-generator-code-review-p1-p2-fixes.md) — Initial AI video release review
- [Seedance Reference Image API Behavior](../integration-issues/seedance-reference-image-undocumented-api-behavior.md) — Undocumented BytePlus no-role image behavior
- [BytePlus Webhook Race Condition](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — CAS idempotency pattern

## Files Changed

| File | Change |
|------|--------|
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Expand condition includes `referenceImageUrl` |
| `src/app/api/ai-videos/route.ts` | Error message wording clarified |
