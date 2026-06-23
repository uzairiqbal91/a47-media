---
title: "Social Media Posting IDOR — Cross-Platform Hardening"
problem_type: security_issue
severity: critical
module: social-media-posting
components:
  - api/youtube/post-video
  - api/facebook/post-video
  - api/instagram/post-video
  - api/tiktok/post-video
  - api/x/post-video
  - components/video/VideoStudio
  - components/video/VideoLibraryGrid
tags:
  - idor
  - ownership-check
  - error-sanitization
  - oauth
  - content-outputs
  - runs
date_resolved: 2026-03-10
last_updated: 2026-06-23
pr: "#98"
---

# Social Media Posting IDOR — Cross-Platform Hardening

## Problem

PR #97 introduced YouTube posting improvements but left an **Insecure Direct Object Reference (IDOR)** vulnerability: several social media posting routes accepted a raw `video_url` from the client request body and used it directly without verifying that the authenticated user owned the referenced video. An attacker could post any user's video to their own social account by supplying a different `video_url` or `content_output_id`.

### Affected Routes

| Route | Original Vulnerability |
|-------|----------------------|
| `/api/facebook/post-video` | Accepted `video_url` directly from request body |
| `/api/instagram/post-video` | Accepted `video_url` directly from request body |
| `/api/tiktok/post-video` | Queried `content_outputs` but no ownership check via `runs.publisher_id` |
| `/api/x/post-video` | Accepted `video_url` directly from request body |
| `/api/youtube/post-video` | Had ownership check but used two sequential queries instead of joined query |

### Additional Issues

- **Error leakage**: Raw error messages (including Supabase internals, file paths, token details) returned directly in API responses
- **Unsafe error casting**: `(err as Error).message` used instead of type-safe `getErrorMessage()`
- **Design system violations**: Hardcoded `neutral-*` color classes instead of semantic tokens in YouTube modal
- **Missing polling cleanup**: `AbortController` in YouTube upload polling had no `useEffect` cleanup
- **Redundant OAuth download**: YouTube route downloaded OAuth tokens twice (once for pre-check, once for upload)

## Root Cause

The posting routes were built independently without a shared ownership-verification pattern. Each developer implemented their own approach — some skipped ownership checks entirely, others queried the wrong table. No cross-route security audit existed until PR #98.

## Solution

### Pattern 1: Ownership Check via `content_outputs` -> `runs`

Every route now accepts `content_output_id` (never `video_url`) and verifies ownership:

```typescript
// Two-query pattern (Facebook, Instagram, TikTok, X)
const { data: output } = await serviceClient
  .from("content_outputs")
  .select("video_url, run_id")
  .eq("id", content_output_id)
  .single()

if (!output?.run_id) {
  return NextResponse.json({ error: "Video not found" }, { status: 404 })
}

const { data: run } = await serviceClient
  .from("runs")
  .select("publisher_id")
  .eq("id", output.run_id)
  .single()

if (!run || run.publisher_id !== user.id) {
  return NextResponse.json({ error: "Video not found" }, { status: 404 })
}

// Resolve video_url from DB, never from request
const videoUrl = output.video_url
```

```typescript
// Single joined query pattern (YouTube — more efficient)
const { data: output } = await serviceClient
  .from("content_outputs")
  .select("video_url, run_id, runs!inner(publisher_id)")
  .eq("id", content_output_id)
  .eq("runs.publisher_id", user.id)
  .single()

if (!output) {
  return NextResponse.json({ error: "Video not found" }, { status: 404 })
}
```

Both patterns return identical generic 404 responses — never distinguishing "not found" from "not yours".

### Pattern 2: Type-Safe Error Helper

```typescript
function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}
```

Defined locally in each route file. Replaces all `(err as Error).message` casts.

### Pattern 3: Error Sanitization

Raw errors logged server-side; user-facing responses use generic messages:

```typescript
// Outer catch — sanitized response
catch (err) {
  console.error("[Platform Post] Error:", getErrorMessage(err))
  return NextResponse.json(
    { error: "An unexpected error occurred" },
    { status: 500 }
  )
}
```

For YouTube (which stores error in DB), known errors are mapped:

```typescript
const userFacingError = errorMessage.toLowerCase().includes("quota")
  ? "YouTube upload quota exceeded. Please try again later."
  : errorMessage.toLowerCase().includes("invalid_grant")
    ? "YouTube connection expired. Please reconnect in Settings."
    : "Upload failed. Please try again."
```

### Pattern 4: AbortController Polling Cleanup

```typescript
const pollAbortRef = useRef<AbortController | null>(null)

useEffect(() => {
  return () => {
    pollAbortRef.current?.abort()
  }
}, [])
```

### Pattern 5: OAuth Client Reuse (YouTube)

Pass pre-checked `oauth2Client` to background upload function to eliminate double token download:

```typescript
// Pre-check in handler
const { oauth2Client } = await getAuthenticatedYoutubeClient(serviceClient, user.id)
// ... channel check ...

// Pass to background function
after(uploadToYoutube(user.id, ..., oauth2Client))
```

### Pattern 6: Design System Compliance

All hardcoded color classes replaced with semantic tokens:

| Before | After |
|--------|-------|
| `bg-white` | `bg-card` |
| `border-neutral-200` | `border` |
| `text-neutral-900` | `text-foreground` |
| `text-neutral-500` | `text-muted-foreground` |
| `hover:bg-neutral-100` | `hover:bg-muted` |

## Prevention

### Checklist for New Platform Routes

1. Accept `content_output_id`, never `video_url`, from the client
2. Verify ownership: `content_outputs.run_id` -> `runs.publisher_id === user.id`
3. Return generic `"Video not found"` (404) for all ownership failures
4. Define `getErrorMessage()` locally; never cast `err as Error`
5. Log raw errors server-side; return generic messages to client
6. Use `after()` for long uploads; export `maxDuration = 300`
7. Insert notifications for both success and failure
8. On auth errors, mark `social_connections.connected = false`
9. Use semantic design tokens, never hardcoded `neutral-*` classes
10. Clean up polling with `useEffect` return + `AbortController`

### Testing Matrix

For every PR touching a `post-video` route, run:

| Scenario | Expected |
|----------|----------|
| Valid owner, valid `content_output_id` | 200 + upload starts |
| Wrong owner's `content_output_id` | 404 `"Video not found"` |
| Nonexistent `content_output_id` | 404 `"Video not found"` |
| No auth session | 401 `"Unauthorized"` |
| Force token download failure | 500 generic message (no internals leaked) |

Run this 5-platform x 5-scenario matrix (25 requests) on every PR.

## Known Remaining Gaps

1. **Missing `maxDuration`**: Facebook, TikTok, Instagram use `after()` but don't export `maxDuration = 300`
2. **No duplicate upload guard**: No check for an existing `content_output_posts` row with `status === 'uploading'` (per `{ content_output_id, platform }`) before starting a new upload
3. **Missing error details persistence**: Ensure failures persist a human-safe `error_message` in `content_output_posts` (and surface it in the UI), not ad-hoc `{platform}_upload_error` columns on `content_outputs`
4. **Server-side caption validation** (partially closed): for **regulated** finance workspaces the social caption is now validated server-side at the compliance publish chokepoint — screened against the workspace ruleset and blocked on a fail-severity prohibited phrase (see the compliance-gate caption writeup in Cross-References). Still open for **non-regulated** content: generic caption validation such as the TikTok 2200-char limit is enforced client-side only, and length is not part of the compliance screen.

## Cross-References

- [compliance-gate-ungated-social-caption-bypass.md](./compliance-gate-ungated-social-caption-bypass.md) — same "untrusted publish-time input must be validated server-side" class as this IDOR fix; adds server-side caption screening at the compliance publish chokepoint (partially addresses Gap #4)
- [docs/ARCHITECTURE.md](../ARCHITECTURE.md) — Database conventions, RLS bypass patterns
- [docs/solutions/integration-issues/youtube-posting-route-architecture.md](../integration-issues/youtube-posting-route-architecture.md) — YouTube route design
- [docs/solutions/integration-issues/tiktok-posting-route-architecture.md](../integration-issues/tiktok-posting-route-architecture.md) — TikTok route design
- PR #97 — Original YouTube posting improvements
- PR #98 — Security hardening (this fix)
