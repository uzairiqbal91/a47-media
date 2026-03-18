---
title: "AI Video Error Handling UX Improvements"
type: enhancement
date: 2026-03-17
modules: [ai-videos, VideoRow, AiVideoStudio]
---

# AI Video Error Handling UX Improvements

## What We're Building

Better error feedback and job state visibility for the AI Video Generator:

1. **Friendly error messages**: Map raw API errors to user-friendly categories with actionable suggestions (e.g., "Content policy violation — try rephrasing your prompt")
2. **Cancelled job visibility**: Keep cancelled jobs in the history list with a grey "Cancelled" badge, showing prompt + thumbnail so users can easily retry
3. **Failed job thumbnails**: Show the attached first-frame/reference image thumbnail on failed rows (currently only shows a red error icon)

## Why This Approach

- **Smart error mapping (Approach A)**: Client-side string matching against `error_message` → friendly category + suggestion. No DB schema changes, no JSON parsing. Simple and covers all known error types.
- **Cancelled row component**: New `CancelledRow` sub-component mirrors `FailedRow` styling but with grey/muted theme. Shows prompt, images, retry + delete actions.
- **YAGNI**: No structured error codes, no error analytics, no error reporting. Just make the user understand what happened and what to do next.

## Key Decisions

1. **Error detail level**: Simple + actionable. No raw API errors shown to users.
2. **Error mapping location**: Client-side utility function that maps `error_message` string → `{ label, suggestion, icon }`.
3. **Cancelled jobs**: Remain in history list with "Cancelled" badge. Retry and delete actions available.
4. **Image visibility**: Both failed and cancelled rows show the first-frame/reference thumbnail if one was attached.
5. **No DB changes**: Use existing `error_message TEXT` column and `status='cancelled'` state.

## Error Category Mapping

| error_message contains | User-facing label | Suggested action |
|------------------------|-------------------|------------------|
| content policy / moderation / safety / prohibited | Content policy violation | Try rephrasing — avoid restricted subjects |
| timeout / timed out | Generation timed out | Try a simpler prompt or shorter duration |
| rate limit / 429 / too many | Service busy | Please try again in a few minutes |
| expired | Job expired | Please try again |
| model / unsupported / no longer supported | Model unavailable | Try a different model |
| invalid.*url / ssrf / video url | Download error | Please try again |
| submit / failed to submit | Submission failed | Check your prompt and try again |
| *(default fallback)* | Generation failed | Try again or simplify your prompt |

## Server-Side Improvements

Currently, some error paths write generic messages. Improve these to capture more detail from BytePlus:

- **BytePlus webhook `failed`**: Parse response body for rejection reason (content policy, etc.) instead of just `"Generation failed"`
- **Poll `failed`**: Same — parse BytePlus response for detail
- **Submit failure**: Include HTTP status code context

## UI Changes

### FailedRow Enhancements
- Replace single-line `error_message` display with mapped `{ label, suggestion }` display
- Show label in red/destructive color, suggestion in muted text below
- Show first-frame/reference thumbnail if available (from `options` JSONB)

### New CancelledRow Component
- Grey/muted styling (not red like failed)
- "Cancelled" badge
- Shows prompt text + image thumbnail
- Actions: Retry (repopulate form), Delete (hard-delete)
- Credits refund note: "Credits refunded"

### Video History List
- Include `status='cancelled'` in the query (currently may be filtered out)
- Sort cancelled jobs normally by `created_at`

## Open Questions

*(None — all resolved during brainstorm)*

## Resolved Questions

1. **Error detail level?** → Simple + actionable, no raw API errors
2. **Show images on failed/cancelled?** → Yes, thumbnail + prompt
3. **Cancelled jobs in list?** → Keep with grey "Cancelled" badge
4. **Approach?** → Smart client-side mapping (Approach A), no DB changes
