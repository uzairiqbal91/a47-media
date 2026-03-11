---
title: "PR #97 Code Review: YouTube Upload API Security & Code Quality Issues"
date: 2026-03-10
category: security-issues
severity: critical
modules: [youtube-api, video-library]
symptoms: [idor-vulnerability, memory-leak, error-leakage, duplicate-oauth-setup, implicit-state-machine, silent-polling-failures, missing-input-validation, client-controlled-video-url, dead-css-variable, unsafe-error-cast, design-system-violation]
root_cause: Multiple security and code quality issues in YouTube upload feature — missing ownership checks on content_output, uncleared AbortController on modal unmount, raw Google API error forwarding to client, and 9 additional P2/P3 issues spanning state management, input validation, and design system adherence
frameworks: [nextjs, react, supabase, googleapis]
---

# PR #97: YouTube Upload + Share Dropdown — Security & Quality Review

**PR**: feat: YouTube posting improvements + 6-platform share dropdown
**Review date**: 2026-03-10
**Findings**: 12 total (2 P1, 7 P2, 3 P3) — all resolved

## Files Modified

- `src/app/api/youtube/post-video/route.ts` — YouTube upload API route
- `src/components/video/VideoStudio.tsx` — Upload modal + polling
- `src/components/video/VideoLibraryGrid.tsx` — 6-platform share dropdown

## Findings & Fixes

### P1: Poll Loop Memory Leak (todo #135)

**Problem**: Polling loop continued running after modal close, leaking memory and causing state updates on unmounted components.

**Fix**: Added `useRef<AbortController>` to VideoStudio. Before starting a new poll loop, abort the previous controller. On `handleCloseYoutubeModal`, call `pollAbortRef.current?.abort()`. Each polling iteration checks `abortController.signal.aborted` before proceeding.

### P1: IDOR Vulnerability (todo #136)

**Problem**: API used `createServiceClient()` (RLS bypass), allowing any authenticated user to upload any video by guessing a `content_output_id`.

**Fix**: Two-step ownership check. First query `content_outputs` for the given `content_output_id` to get its `run_id`. Then verify `runs.publisher_id === user.id`. Returns generic "Video not found" for both missing and unauthorized — no information leakage.

```typescript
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
```

### P2: Error Message Leakage (todo #137)

**Problem**: Raw Google API errors exposed to client responses.

**Fix**: Pre-check returns "YouTube pre-check failed. Please try again or reconnect your account." Outer catch returns "An unexpected error occurred." Detailed errors logged server-side only.

### P2: Duplicate OAuth Setup (todo #138)

**Problem**: OAuth client construction, token download, and credential setting duplicated between pre-check and upload paths.

**Fix**: Extracted shared `getAuthenticatedYoutubeClient()` helper:

```typescript
async function getAuthenticatedYoutubeClient(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
  userId: string
) {
  const { data: tokenData, error: tokenError } = await serviceClient.storage
    .from("videos")
    .download(`${userId}/youtube/token.json`)
  if (tokenError) throw new Error(`Token download failed: ${tokenError.message}`)
  const tokens = JSON.parse(await tokenData.text())
  const oauth2Client = createOAuthClient()
  oauth2Client.setCredentials(tokens)
  oauth2Client.on("tokens", async (newTokens) => {
    const merged = { ...tokens, ...newTokens }
    await serviceClient.storage
      .from("videos")
      .upload(`${userId}/youtube/token.json`, Buffer.from(JSON.stringify(merged), "utf8"), {
        contentType: "application/json",
        upsert: true,
      })
  })
  return { oauth2Client, tokens }
}
```

### P2: Implicit State Machine (todo #139)

**Problem**: Three independent booleans (`uploadingToYoutube`, `youtubeUploadSuccess`, `youtubeUploadError`) allowed impossible combined states.

**Fix**: Replaced with discriminated union:

```typescript
const [youtubeModalPhase, setYoutubeModalPhase] = useState<
  | { phase: 'form' }
  | { phase: 'uploading' }
  | { phase: 'success' }
  | { phase: 'error'; message: string }
>({ phase: 'form' })
```

### P2: Silent Polling Failures (todo #140)

**Problem**: Individual poll request failures swallowed silently; loop ran indefinitely.

**Fix**: Added consecutive failure counter (`MAX_CONSECUTIVE_FAILURES = 5`). Each failed poll increments counter; success resets to zero. After 5 consecutive failures, loop exits and shows error.

### P2: Missing Input Validation (todo #141)

**Problem**: No server-side validation for privacy, title length, or description length.

**Fix**: Added constants and checks:

```typescript
const VALID_PRIVACY = ["private", "unlisted", "public"] as const
const MAX_TITLE_LENGTH = 100
const MAX_DESCRIPTION_LENGTH = 5000
```

Returns 400 with specific error messages for each violation.

### P2: Client-Controlled video_url (todo #145)

**Problem**: Client sent `video_url` in request body — could supply arbitrary URL.

**Fix**: Removed `video_url` from accepted request body. API resolves it from `content_outputs` table after ownership check.

### P3: Dead CSS Variable (todo #142)

**Problem**: Unused `style={{ '--hover-color': platform.color }}` on share dropdown buttons.

**Fix**: Removed the unused inline style attribute.

### P3: Unsafe Error Cast (todo #144)

**Problem**: `(err as Error).message` casts without type guard — throws if `err` is a string.

**Fix**: Added type-safe helper:

```typescript
function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}
```

### P3: Design System Violations (todo #146)

**Problem**: Hardcoded neutral colors in share dropdown.

**Fix**:

| Before | After |
|--------|-------|
| `hover:bg-neutral-100` | `hover:bg-muted` |
| `text-neutral-700` | `text-foreground` |
| `bg-white border-neutral-200` | `bg-card border` |
| `text-neutral-400` | `text-muted-foreground` |

## Patterns to Reuse

### Service Client Ownership Check Pattern

Every route using `createServiceClient()` must include an ownership assertion derived from `getUser()`:

1. Authenticate user via `createClient()` + `getUser()`
2. Use service client for the query
3. Join or two-step verify that the resource belongs to `user.id`
4. Return generic error for both "not found" and "not yours"

### Discriminated Union for Async UI State

Replace boolean trios (`isLoading` + `isSuccess` + `isError`) with:

```typescript
type AsyncPhase<T> =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'success'; data: T }
  | { phase: 'error'; message: string }
```

### AbortController for Polling Cleanup

```typescript
const pollAbortRef = useRef<AbortController | null>(null)

// Before starting new poll:
pollAbortRef.current?.abort()
const controller = new AbortController()
pollAbortRef.current = controller

// In cleanup / modal close:
pollAbortRef.current?.abort()
pollAbortRef.current = null
```

## Prevention Checklist

### Security
- [ ] Every `createServiceClient()` call has ownership assertion from `getUser()`
- [ ] No client-supplied URLs used in server-side fetch without allowlist
- [ ] No raw `error.message` forwarded to client responses

### Correctness
- [ ] Every `useEffect` with a timer/polling loop has cleanup
- [ ] Polling loops have max retry count and surface errors to user
- [ ] Multi-phase async state uses discriminated union, not multiple booleans
- [ ] All API route bodies validated before field access

### Code Quality
- [ ] No duplicated initialization/factory logic across files
- [ ] No dead code or commented-out blocks
- [ ] All catch blocks use `instanceof Error` guard or `getErrorMessage()` utility

### Design System
- [ ] No hardcoded `neutral-*`, `gray-*`, `bg-white/40 backdrop-blur` classes
- [ ] No inline `style={{ color }}` or `style={{ background }}` with raw values

## Remaining Gaps (Not in This PR)

Found during review but outside PR #97 scope:

1. **Error leakage in sibling routes** (P2): `route.ts`, `access-token/route.ts`, `disconnect/route.ts` return raw `(err as Error).message`. Only `post-video/route.ts` is sanitized.
2. **UUID validation missing** (P2): `content_output_id` not validated against UUID regex before DB lookup.
3. **Hardcoded color in YouTubePostModal** (P3): `text-emerald-500` on line 224 — should use semantic token.

## Related Documentation

- [YouTube Direct Posting Architecture](../architecture-decisions/youtube-direct-posting-vercel-after-pattern.md) — original IDOR fix (user_id from body to session)
- [Error Sanitization Patterns](../security-issues/inconsistent-error-sanitization-and-auth-guards.md) — sibling route pattern
- [PR #93 Security Hardening](multi-agent-review-fork-pr-security-hardening.md) — UUID validation, error leakage
- [PR #96 Multi-Category Review](pr96-multi-category-security-and-quality-review.md) — discriminated union types
- [Facebook API Security Hardening](../integration-issues/facebook-api-security-hardening-and-ui-integration.md) — 5-layer auth checklist
