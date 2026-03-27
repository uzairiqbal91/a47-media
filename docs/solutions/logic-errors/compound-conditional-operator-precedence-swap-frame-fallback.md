---
title: "JavaScript Operator Precedence Bug in Swap Frame Error Fallback"
date: "2026-03-27"
category: "logic-errors"
tags:
  - javascript
  - operator-precedence
  - ai-video
  - swap-frame
  - error-handling
severity: high
component: src/app/api/ai-videos/swap-frame/route.ts
symptom: "OversizeImage errors triggered incorrect fallback logic regardless of refUrl, masking real errors and causing 500 responses"
status: fixed
---

# Operator Precedence Bug in Swap Frame Error Fallback

## Symptom

The swap-frame endpoint (`/api/ai-videos/swap-frame`) returned 500 errors when Seedream image generation failed with `OversizeImage` or content safety errors, even when no reference image was provided. The fallback retry logic triggered inappropriately.

## Root Cause

Line 328 mixed `&&` and `||` without explicit parentheses:

```typescript
// BUG: evaluates as (A && B) || C — C alone triggers the block
if (refUrl && (imgErr as Error).message.includes('content safety filter') || (imgErr as Error).message.includes('OversizeImage')) {
```

JavaScript operator precedence: `&&` binds tighter than `||`. So this evaluates as:

```
(refUrl && msg.includes('content safety filter')) || msg.includes('OversizeImage')
```

The `OversizeImage` check runs **independently** of `refUrl`, meaning:
1. User requests swap without reference image
2. Seedream returns OversizeImage error
3. Fallback triggers (shouldn't — no reference to remove)
4. Same error repeats, gets swallowed differently → confusing 500

## Fix

Add explicit parentheses to group the OR conditions under the AND:

```typescript
// FIXED: evaluates as A && (B || C) — requires refUrl AND one of the errors
if (refUrl && ((imgErr as Error).message.includes('content safety filter') || (imgErr as Error).message.includes('OversizeImage'))) {
```

Intent: "If we provided a reference image AND hit a recoverable error (content filter or oversize), retry without the reference."

## Prevention

### ESLint Rule

Enable `no-mixed-operators` to catch this at lint time:

```json
{
  "rules": {
    "no-mixed-operators": ["error", { "allowSamePrecedence": false }]
  }
}
```

### Code Pattern

Extract complex conditionals to named variables:

```typescript
const isRecoverableWithoutRef = refUrl && (
  msg.includes('content safety filter') || msg.includes('OversizeImage')
);
if (isRecoverableWithoutRef) { /* fallback */ }
```

### Quick Reference: JS Logical Operator Precedence

| Precedence | Operator | Direction |
|------------|----------|-----------|
| High       | `!`      | Right-to-left |
| Medium     | `&&`     | Left-to-right |
| Low        | `||`     | Left-to-right |

**Rule of thumb**: Always parenthesize when mixing `&&` and `||`.

## Related Documentation

- [swap-frame-cache-and-rate-limit-tuning.md](../ui-bugs/swap-frame-cache-and-rate-limit-tuning.md) — Rate limit and frame cache for swap-frame
- [swap-frame-img2img-dual-prompt-ux-polish.md](../integration-issues/swap-frame-img2img-dual-prompt-ux-polish.md) — OversizeImage prevention via 720p JPEG capture, content safety auto-fallback
- [seedream-5-0-size-keyword-ratio-parameter-format.md](../integration-issues/seedream-5-0-size-keyword-ratio-parameter-format.md) — Seedream API parameter gotchas
