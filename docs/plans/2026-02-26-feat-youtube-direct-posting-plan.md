---
title: "feat: YouTube Direct Video Posting"
type: feat
status: completed
date: 2026-02-26
origin: docs/brainstorms/2026-02-26-youtube-direct-posting-brainstorm.md
---

# feat: YouTube Direct Video Posting

> **Update (2026-03-12):** Social posting UI is now **Library-only** and posting state is tracked in `content_output_posts` (legacy `content_outputs.youtube_*` columns were dropped). This plan remains as historical context.

## Overview

Add a "Post to YouTube" feature that lets users publish generated videos directly to their YouTube channel from Step 7 of the content wizard. Users connect their YouTube account via Settings > Integrations (OAuth), then post with pre-filled metadata (title, description, tags, privacy) derived from the article/storyboard context.

## Problem Statement

Generated videos currently end at a Download button. Users must manually upload to YouTube — downloading the file, opening YouTube Studio, filling in metadata, and uploading. This friction breaks the content automation promise. The YouTube backend (OAuth + upload) is ~80% built but never wired to the frontend.

## Proposed Solution

Wire up the existing YouTube API routes to the frontend with 5 changes:

1. **Replace the placeholder "Coming Soon" modal** in Settings > Integrations with a real YouTube OAuth flow
2. **Add an OAuth callback page** to handle Google's redirect after consent
3. **Add a "Post to YouTube" button** in Step 7 next to the Download button
4. **Build a YouTube metadata modal** with pre-filled title/description/tags
5. **Fix security issues** in the existing YouTube API routes

(See brainstorm: `docs/brainstorms/2026-02-26-youtube-direct-posting-brainstorm.md` for key decisions)

## Technical Considerations

### Vercel Serverless Execution Constraint

**Critical**: The current `post-video/route.ts` uses a fire-and-forget pattern (`uploadToYoutube().catch(...)`) that **will not work on Vercel**. Vercel terminates serverless function execution after the response is sent. The background upload Promise gets killed mid-upload.

**Solution**: Use Next.js `waitUntil()` from `next/server`. This extends the function lifetime after the response is sent (up to the Vercel function timeout — 60s on Pro). For typical A47 videos (30-90s, ~20-50MB), this should be sufficient. If larger videos become common, the upload would need to move to the VPS worker.

```typescript
import { after } from 'next/server'

// In POST handler:
after(async () => {
  await uploadToYoutube(userId, title, description, privacy, tags, videoUrl)
})
return NextResponse.json({ message: 'Upload started' })
```

### Security Issues to Fix

1. **No auth on `post-video/route.ts`**: Anyone can call it with any `user_id`. Must add Supabase auth check and derive `user_id` from session.
2. **`user_id` from request body in `access-token/route.ts`**: Must derive from authenticated session.
3. **Raw `createClient` from `@supabase/supabase-js`**: Both routes create a module-level service client. Refactor to use `createServiceClient()` from `@/lib/supabase/server`.
4. **Credentials from disk**: `credentials/youtube_secret.json` is read via `fs.readFileSync`. Move `client_id` and `client_secret` to environment variables for Vercel compatibility.
5. **No CSRF `state` parameter**: OAuth flow should include a random `state` value to prevent CSRF attacks. Store in a cookie, validate on callback.

### Token Storage

Current: tokens stored in Supabase Storage at `videos/{user_id}/youtube/token.json`. This works but the `videos` bucket may have overly permissive access. Keep this pattern but ensure the bucket has appropriate RLS (tokens are only read server-side via service client).

### Upload Status Tracking

Add `youtube_upload_status`, `youtube_video_id`, and `youtube_url` columns to `content_outputs` table so the frontend can show upload progress and success/failure. This matches the existing `video_status` polling pattern.

## Acceptance Criteria

- [x] User can connect YouTube account from Settings > Integrations (real OAuth flow)
- [x] Connected status shows correctly in Settings after OAuth completes
- [x] User can disconnect YouTube account from Settings
- [x] "Post to YouTube" button appears in Step 7 when video is ready
- [x] Button is disabled with tooltip if YouTube is not connected
- [x] Clicking "Post to YouTube" opens metadata modal with pre-filled fields
- [x] Modal has title, description, tags, and privacy selector (Unlisted default)
- [x] YouTube field limits enforced (title: 100 chars, description: 5,000 chars)
- [x] Posting triggers upload and shows success/failure feedback
- [x] Duplicate posting is prevented (button shows "Posted" state after success)
- [x] All YouTube API routes require authentication
- [x] `user_id` derived from session, never from request body
- [x] OAuth flow includes CSRF `state` parameter

## Implementation Phases

### Phase 1: Security Fixes & Route Refactoring

Fix existing YouTube routes before building new features.

**Files to modify:**

#### `/src/app/api/youtube/route.ts`
- Add `state` parameter to OAuth URL generation
- Store `state` in an HTTP-only cookie
- Move credentials from JSON file to env vars (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`)

#### `/src/app/api/youtube/access-token/route.ts`
- Add auth check: `const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser()`
- Derive `user_id` from `user.id` (remove from request body)
- Replace raw `createClient` with `createServiceClient()` for storage operations
- After storing token, upsert `social_connections` row with `connected: true`, `connected_at: new Date()`
- Validate `state` parameter against cookie

#### `/src/app/api/youtube/post-video/route.ts`
- Add auth check (same pattern)
- Derive `user_id` from `user.id`
- Replace raw `createClient` with `createServiceClient()`
- Replace fire-and-forget with `after()` from `next/server`
- Update `content_outputs` with `youtube_upload_status`, `youtube_video_id`, `youtube_url` on completion/failure
- Accept `content_output_id` instead of `video_s3_url` — look up the URL server-side
- Use `/tmp/` for temp files (Vercel-compatible, not `process.cwd()`)

---

### Phase 2: OAuth Callback & Settings Integration

#### New file: `/src/app/dashboard/settings/youtube-callback/page.tsx`
- Client component that reads `?code=` and `?error=` from URL search params
- On `?error=access_denied`: show "Connection cancelled" message, link back to Settings
- On `?code=`: call `POST /api/youtube/access-token` with the code (no `user_id` — route derives from session)
- On success: redirect to `/dashboard/settings?tab=integrations&youtube=connected`
- On failure: show error message with retry link
- Update `YOUTUBE_REDIRECT_URI` env var to point to this new callback path

Note: Also update the redirect URI in Google Cloud Console and `credentials/youtube_secret.json` (or env vars after Phase 1).

#### Modify: `/src/components/settings/SocialConnectModal.tsx`
- For YouTube platform: instead of showing "Coming Soon", initiate the OAuth flow
- Call `GET /api/youtube` to get `auth_url`
- Redirect browser to `auth_url` via `window.location.href`
- Keep "Coming Soon" placeholder for other platforms (Facebook, TikTok, etc.)

#### Modify: `/src/components/settings/SettingsForm.tsx`
- Handle `?youtube=connected` query param to show success toast on return from OAuth
- Add "Disconnect" button for connected YouTube (next to the green "Connected" badge)
- Disconnect: call a new `DELETE /api/youtube/disconnect` route → deletes token from storage, updates `social_connections.connected = false`

#### New file: `/src/app/api/youtube/disconnect/route.ts`
- Auth check
- Delete `videos/{user_id}/youtube/token.json` from Supabase Storage
- Update `social_connections` SET `connected = false`, `connected_at = null` WHERE `publisher_id = user.id AND platform = 'youtube'`
- Return success

---

### Phase 3: Database Migration

#### New migration: `supabase/migrations/YYYYMMDDHHMMSS_add_youtube_upload_columns.sql`

```sql
-- Add YouTube upload tracking columns to content_outputs
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS youtube_upload_status TEXT CHECK (youtube_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS youtube_video_id TEXT,
  ADD COLUMN IF NOT EXISTS youtube_url TEXT;
```

#### Update: `/src/types/database.ts`
- Add `youtube_upload_status`, `youtube_video_id`, `youtube_url` to `ContentOutput` interface

---

### Phase 4: "Post to YouTube" Button & Connection Check

#### New file: `/src/components/wizard/hooks/useYouTubeConnection.ts`
- Simple hook that queries `social_connections` for YouTube connection status
- `const { isConnected, isLoading } = useYouTubeConnection()`
- Fetches on mount via Supabase client: `.from('social_connections').select('connected').eq('platform', 'youtube').maybeSingle()`
- Returns `{ isConnected: boolean, isLoading: boolean }`

#### Modify: `/src/components/wizard/Step6GenerateContent.tsx`
- Import `useYouTubeConnection` hook
- In the "Video Ready" section (line 887), add a "Post to YouTube" button after the Download button:
  - If connected: enabled, onClick opens the metadata modal
  - If not connected: shows tooltip "Connect YouTube in Settings" with a link
- Import and render `YouTubePostModal`

---

### Phase 5: YouTube Metadata Modal

#### New file: `/src/components/wizard/YouTubePostModal.tsx`

A dialog modal for YouTube posting metadata. Pattern follows `ChangePasswordModal.tsx`.

**Props**: `open`, `onOpenChange`, `wizardData` (article, angle, storyboard context), `videoUrl`, `contentOutputId`

**Pre-filled fields** (template-based, no AI call needed):
- **Title**: `{article.title} | {angle.angle_title}` (truncated to 100 chars)
- **Description**: `{article.summary}\n\n{storyboard.narrative_strategy}\n\nProduced with A47 Media Workbench`
- **Tags**: Derived from `angle.tags` + `article.category` (unique, max 500 chars total)
- **Privacy**: Select dropdown — Unlisted (default), Public, Private

**Validation**:
- Title: required, max 100 characters (with counter)
- Description: max 5,000 characters (with counter)
- Tags: max 500 characters total, comma-separated
- Show character counts in real-time

**States**:
- `idle`: form is editable
- `uploading`: form disabled, button shows "Posting..." spinner
- `success`: show success message with YouTube link, "Posted" badge
- `error`: show error message, allow retry

**Submit handler**:
- `POST /api/youtube/post-video` with `{ content_output_id, title, description, privacy, tags }`
- On 200: show "Posted" state
- Poll `content_outputs` for `youtube_upload_status` for final confirmation (every 5s, max 2 min)

#### Modify: `/src/components/wizard/hooks/useVideoPolling.ts`
- Add `youtubeUploadStatus`, `youtubeVideoId`, `youtubeUrl` to the polled fields
- Expose in return value so Step 6 can show "Posted to YouTube" state persistently

---

## System-Wide Impact

- **Interaction graph**: "Post to YouTube" click → modal submit → `POST /api/youtube/post-video` → `after()` background: download video from Supabase → write temp file → YouTube `videos.insert()` → update `content_outputs` row → frontend polls and shows status
- **Error propagation**: YouTube API errors (quota, auth, size) caught in `after()` callback, written to `content_outputs.youtube_upload_status = 'failed'`. Frontend picks up via polling.
- **State lifecycle risks**: If the serverless function is killed mid-upload (timeout), `youtube_upload_status` stays as `'uploading'` indefinitely. Mitigation: frontend shows "Upload may still be processing" after 2 min timeout.
- **API surface parity**: Only Step 7 gets the posting button (per brainstorm decision). History page is a future extension.

## Dependencies & Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Vercel function timeout for large videos | Medium | `after()` has same timeout as the function (60s Pro). Most A47 videos are 20-50MB, well within limits. Monitor and move to VPS if needed. |
| YouTube API quota (6 uploads/day) | Low initially | Show clear error on `403 quotaExceeded`. Apply for higher quota if needed. |
| Token revocation without notification | Low | Check for auth errors on upload, update `social_connections.connected = false` if token invalid. |
| OAuth callback URL mismatch | Low | Test carefully in both dev (`localhost:3000`) and prod (`a47media.com`). |

## Sources & References

### Origin
- **Brainstorm document**: [docs/brainstorms/2026-02-26-youtube-direct-posting-brainstorm.md](docs/brainstorms/2026-02-26-youtube-direct-posting-brainstorm.md) — Key decisions: YouTube only, Step 7 only, Settings OAuth, pre-filled metadata, Unlisted default.

### Internal References
- YouTube OAuth URL: `/src/app/api/youtube/route.ts`
- YouTube token exchange: `/src/app/api/youtube/access-token/route.ts`
- YouTube video upload: `/src/app/api/youtube/post-video/route.ts`
- Social connect modal (placeholder): `/src/components/settings/SocialConnectModal.tsx`
- Settings form integrations tab: `/src/components/settings/SettingsForm.tsx:729-785`
- Step 6 video ready section: `/src/components/wizard/Step6GenerateContent.tsx:865-900`
- Video polling hook: `/src/components/wizard/hooks/useVideoPolling.ts`
- Change password modal (UI pattern reference): `/src/components/settings/ChangePasswordModal.tsx`
- Fire-and-forget pattern: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- Database types: `/src/types/database.ts:29-40` (SocialConnection)

### Institutional Learnings Applied
- Fire-and-forget + polling pattern from `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- Publishers table `.eq('id', user.id)` gotcha from `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`
- YouTube bot detection patterns from `docs/solutions/integration-issues/clip-acquisition-youtube-bot-detection-pexels-schema-fix.md`

## Verification Plan

1. **OAuth flow**: Connect YouTube from Settings → verify Google consent screen → verify redirect back to Settings with "Connected" badge
2. **OAuth denial**: Cancel on consent screen → verify graceful error in callback page
3. **Disconnect**: Click disconnect → verify "Connect" button reappears, token deleted from storage
4. **Post video**: Generate a video → click "Post to YouTube" → verify metadata modal pre-fills correctly → post → verify video appears on YouTube channel (unlisted)
5. **Duplicate prevention**: After posting, verify button changes to "Posted" and is disabled
6. **Not connected state**: With YouTube disconnected, verify "Post to YouTube" button is disabled with tooltip
7. **Auth security**: Try calling `/api/youtube/post-video` without auth cookie → verify 401
8. **Token refresh**: Wait >1 hour after connecting, then post → verify auto-refresh works
9. **Vercel deploy**: Deploy to Vercel, test full flow on production URL
