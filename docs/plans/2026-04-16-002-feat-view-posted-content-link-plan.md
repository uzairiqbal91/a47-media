---
title: "feat: Add clickable link to view posted content on social platforms"
type: feat
status: active
date: 2026-04-16
---

# feat: Add clickable link to view posted content on social platforms

## Overview

After a successful social post, show a clickable "View" link on the platform button that opens the posted content on the target platform. The data model and polling already support this, but two gaps prevent it from working end-to-end.

## Problem Frame

When a user posts content to a social platform (YouTube, TikTok, etc.), the PlatformButton shows "Posted" with a "View" label — but the button is disabled, so users can't actually click through. Additionally, the unified posting route marks the post as completed without extracting the URL from the Post for Me response, and the webhook's idempotency guard then skips the URL update. Result: the URL field is often NULL even after successful posting.

## Requirements Trace

- R1. PlatformButton must show a clickable link to the posted content when a URL is available
- R2. The `url` field in `content_output_posts` must be reliably populated after successful posting
- R3. The existing UnifiedPostModal success screen (already has a clickable link) must continue working

## Scope Boundaries

- No changes to the UnifiedPostModal success screen (already works correctly)
- No changes to the webhook handler (already extracts URLs correctly)
- No new database columns or migrations
- No changes to legacy platform-specific modals (YouTube, X, Instagram — these are superseded by UnifiedPostModal)

## Context & Research

### Relevant Code and Patterns

- `src/components/library/PlatformButton.tsx` — receives `postUrl` but renders non-clickable "View" text inside a disabled button
- `src/components/library/PublishModal.tsx:271` — already passes `postUrl={post?.url}` to PlatformButton
- `src/app/api/social/post/route.ts:120-125` — calls `markPostCompleted` without `url` field
- `src/lib/social/postforme-client.ts:218-232` — `SocialPost` type includes `results?: PostResult[]` with `url`
- `src/app/api/social/webhook/route.ts:118-125` — webhook handler correctly extracts and saves URL
- `src/lib/social/post-helpers.ts:83-108` — `markPostCompleted` accepts optional `url` param

## Key Technical Decisions

- **Separate the "View" link from the button element**: Rather than making the disabled button clickable, render the "View" link as a standalone `<a>` element that sits alongside the posted button. This avoids conflating "post again" (disabled) with "view result" (always available).
- **Extract URL from `createPost` response AND allow webhook to overwrite**: The `after()` callback should extract `results[0]?.url` from the Post for Me response. The webhook handler should be updated to overwrite the URL even on already-completed rows (since the webhook may have a more accurate URL than the initial response).

## Open Questions

### Resolved During Planning

- **Should the webhook update URL on already-completed rows?** Yes — the initial `createPost` response may not include the URL (still processing), while the webhook's `social.post.result.created` event will have the final permalink. Change the idempotency guard to skip status-update but still update URL.

### Deferred to Implementation

- **Does Post for Me's `createPost` response include URLs synchronously?** The type says `results?: PostResult[]`. If the response is always empty at creation time, the URL will come exclusively via webhook — which is fine as long as the webhook can update completed rows.

## Implementation Units

- [ ] **Unit 1: Make PlatformButton "View" link clickable**

  **Goal:** When a post is completed and has a URL, show a clickable link to view it on the platform.

  **Requirements:** R1

  **Dependencies:** None

  **Files:**
  - Modify: `src/components/library/PlatformButton.tsx`

  **Approach:**
  - When `posted && postUrl`, render the "View" text as an `<a>` tag with `href={postUrl}`, `target="_blank"`, `rel="noopener noreferrer"` instead of a plain `<span>`
  - Use `onClick={(e) => e.stopPropagation()}` to prevent the event from reaching the disabled button
  - Style consistently with the existing "View" span (small, uppercase, muted)

  **Patterns to follow:**
  - The `UnifiedPostModal` success screen link at line 177-184 uses the same pattern: `<a href={postUrl} target="_blank" rel="noopener noreferrer">`

  **Test scenarios:**
  - Posted with URL → "View" is a clickable link opening in new tab
  - Posted without URL → no "View" label shown (existing behavior)
  - Not posted → button is clickable to open post modal (existing behavior)

  **Verification:**
  - Click "View" on a posted platform button and confirm it opens the correct platform page in a new tab

- [ ] **Unit 2: Extract URL from Post for Me response and fix webhook idempotency**

  **Goal:** Ensure the `url` field in `content_output_posts` is reliably populated after posting.

  **Requirements:** R2

  **Dependencies:** None (independent of Unit 1)

  **Files:**
  - Modify: `src/app/api/social/post/route.ts`
  - Modify: `src/app/api/social/webhook/route.ts`

  **Approach:**
  - In `post/route.ts` `after()` callback: extract `post.results?.[0]?.url` from the `createPost` response and pass it to `markPostCompleted` as `url`
  - In `webhook/route.ts` `handlePostUpdate`: when the existing row is already `completed` but the webhook has a URL, update the URL field instead of returning early. This ensures the webhook's permalink overwrites any initial URL (or fills in NULL).

  **Patterns to follow:**
  - The webhook handler's existing URL extraction pattern at line 118-125

  **Test scenarios:**
  - Post via API → `createPost` returns with results containing URL → URL saved immediately
  - Post via API → `createPost` returns without URL → webhook fires with URL → URL saved
  - Post via API → both paths fire → webhook URL takes precedence (most accurate)
  - Post via API → neither has URL → `url` stays NULL, "View" link not shown

  **Verification:**
  - After posting, query `content_output_posts` and confirm `url` is populated
  - PlatformButton shows clickable "View" link after page refresh

## System-Wide Impact

- **Interaction graph:** The webhook idempotency change means completed rows can receive URL updates — no status change, just data enrichment. No risk of duplicate notifications since the webhook already guards against status regression.
- **Error propagation:** No change — URL is optional, NULL is acceptable.
- **API surface parity:** The UnifiedPostModal already handles `postUrl` correctly. PlatformButton is the only surface that needs fixing.

## Risks & Dependencies

- **Post for Me response shape**: If `results` is always empty on `createPost`, Unit 2's extraction in `post/route.ts` is a no-op (harmless). The webhook path remains the primary URL source.

## Sources & References

- Social posting docs: `docs/SOCIAL-POSTING.md`
- Post for Me client: `src/lib/social/postforme-client.ts`
