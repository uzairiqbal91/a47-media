---
title: "feat: Facebook Direct Posting Integration"
type: feat
status: completed
date: 2026-03-01
origin: docs/brainstorms/2026-03-01-facebook-direct-posting-brainstorm.md
---

# feat: Facebook Direct Posting Integration

> **Update (2026-03-12):** Social posting UI is now **Library-only** and posting state is tracked in `content_output_posts` (legacy `content_outputs.facebook_*` columns were dropped). This plan remains as historical context.

## Overview

Bring the existing Facebook API routes (PR #65) to full parity with YouTube and TikTok as a content posting channel. PR #65 added 3 bare API routes but they lack security hardening, UI integration, and the supporting infrastructure that the other two platforms have.

The YouTube and TikTok integrations are production-ready with a proven 5-layer architecture that we will replicate exactly for Facebook (see brainstorm: `docs/brainstorms/2026-03-01-facebook-direct-posting-brainstorm.md`).

## Problem Statement / Motivation

Publishers want to post generated videos to Facebook Pages directly from the content wizard — the same way they already can with YouTube and TikTok. PR #65 added the API skeleton, but it has:

- **3 critical security vulnerabilities**: no auth checks, no CSRF validation, client-supplied `user_id`
- **No UI integration**: no callback page, no post modal, no connection hook, no Settings wiring
- **No fire-and-forget pattern**: synchronous upload will timeout on Vercel (60s limit)
- **No status tracking**: no `content_outputs` columns, no polling, no disconnect route

## Proposed Solution

Follow the exact YouTube/TikTok architecture across 4 phases:

1. **Security fixes** — Rewrite 3 existing API routes with auth, CSRF, `createServiceClient()`
2. **Backend infrastructure** — Add disconnect route, DB migration, TypeScript types
3. **Frontend infrastructure** — Callback page, connection hook, SocialConnectModal branch, SettingsForm wiring
4. **Post flow** — FacebookPostModal with page selector, Step6 button wiring, video polling

## Technical Considerations

### Facebook-Specific vs YouTube/TikTok

| Aspect | YouTube/TikTok | Facebook |
|---|---|---|
| Post target | Single creator account | Page OR personal profile — needs target selector |
| Token expiry | YouTube ~1h (auto-refresh), TikTok 24h (proactive refresh) | User token ~60 days, page tokens never expire |
| Token refresh | Auto/proactive | Auto-disconnect on expiry (see brainstorm Decision 3) |
| Privacy setting | Yes (both platforms) | No — Page posts always public, personal uses account default |
| AI disclosure | TikTok: `is_aigc: true` | No API field — append disclosure to description |
| Upload API | YouTube: googleapis SDK, TikTok: chunked PUT | Resumable 3-phase (start → transfer → finish) — already implemented |

### Architecture Pattern (Identical Across All 3 Platforms)

```
/src/app/api/facebook/
  ├── route.ts                    # GET: OAuth URL + CSRF cookie
  ├── access-token/route.ts       # POST: Token exchange + social_connections upsert
  ├── disconnect/route.ts         # DELETE: Token cleanup + social_connections update
  └── post-video/route.ts         # POST: after() upload + status tracking
```

### Zero Pages Edge Case

If user has no Facebook Pages, the post modal shows personal-only target. If personal posting fails (likely — Meta rarely grants `user_videos` for unverified apps), show clear error: "Video posting requires a Facebook Page. Create one at facebook.com to get started." (see brainstorm Decision 1)

## Acceptance Criteria

### Security (Phase 1)
- [x] All 3 existing routes derive `user_id` from `supabase.auth.getUser()` session — never from request body
- [x] OAuth route stores CSRF state in HttpOnly cookie (`facebook_oauth_state`, 600s TTL, secure, samesite=lax)
- [x] Token exchange validates CSRF state from cookie, deletes cookie after use
- [x] All routes use `createServiceClient()` from `@/lib/supabase/server` (not raw `createClient`)
- [x] All routes upgraded from Graph API v19.0 → v22.0

### Backend (Phase 2)
- [x] `social_connections` row upserted on successful token exchange (`platform: 'facebook', connected: true`)
- [x] Disconnect route deletes token from Storage, updates `social_connections` to `connected: false`
- [x] DB migration adds `facebook_upload_status`, `facebook_video_id`, `facebook_url` to `content_outputs`
- [x] TypeScript `ContentOutput` interface includes Facebook columns

### Frontend (Phase 3)
- [x] Facebook callback page at `/dashboard/settings/facebook-callback` handles OAuth redirect
- [x] `SocialConnectModal` has Facebook branch with OAuth flow (brand color `#1877F2`)
- [x] `SettingsForm` shows success toast on `?facebook=connected` redirect
- [x] `useFacebookConnection` hook returns `{ isConnected, isLoading }`

### Post Flow (Phase 4)
- [x] `FacebookPostModal` shows title, description, and page/personal target selector
- [x] Page selector dropdown populated from stored token data (page_name + page_id)
- [x] Default target: first Page if available, otherwise personal profile
- [x] Post route uses `after()` pattern — immediate 200 response, background upload
- [x] Upload status tracked in `content_outputs.facebook_upload_status` (uploading → completed/failed)
- [x] Auto-disconnect on Facebook auth errors (expired token, revoked permissions)
- [x] "Post to Facebook" button appears in Step6 when video is ready + Facebook is connected
- [x] `useVideoPolling` hook polls `facebook_upload_status` alongside YouTube/TikTok fields
- [x] Modal polls `content_outputs` for completion (5s interval, 2min timeout)

## Implementation Phases

### Phase 1: Security Fixes (3 existing files)

#### `/src/app/api/facebook/route.ts`
- Add `createClient()` + `getUser()` auth check (match `youtube/route.ts` lines 22-25)
- Store CSRF state in HttpOnly cookie: `facebook_oauth_state` (match `youtube/route.ts` lines 41-48)
- Upgrade `v19.0` → `v22.0` in URL

#### `/src/app/api/facebook/access-token/route.ts`
- Replace `const { code, user_id } = await req.json()` with session-derived `user.id`
- Add CSRF state validation from cookie (match `youtube/access-token/route.ts` lines 23-26)
- Delete CSRF cookie after validation
- Replace raw `createClient()` with `createServiceClient()` from `@/lib/supabase/server`
- Add `social_connections` upsert with `onConflict: 'publisher_id,platform'` (match YouTube lines 49-59)
- Add scope verification: check token grants include `publish_video`
- Upgrade `v19.0` → `v22.0`
- Store pages data in token JSON (already done) + return pages in response (already done)

#### `/src/app/api/facebook/post-video/route.ts`
- Replace `const { user_id, ... } = await req.json()` — derive `user.id` from session
- Replace `video_url` from body — look up from `content_outputs` table using `content_output_id`
- Add `import { after } from "next/server"` — wrap upload in `after()` (match YouTube lines 150-160)
- Add `facebook_upload_status: 'uploading'` before `after()`, then `'completed'`/`'failed'` inside
- Construct `facebook_url` as `https://www.facebook.com/${target_id}/videos/${video_id}/` (Facebook upload API doesn't return a public URL)
- Add auto-disconnect on auth errors: detect `OAuthException`, expired token → mark `social_connections.connected = false`
- Replace raw `createClient()` with `createServiceClient()`
- Upgrade `v19.0` → `v22.0`
- Add `/tmp/` file-based approach for video download (match TikTok pattern) with cleanup in `finally`

### Phase 2: Backend Infrastructure (3 new items)

#### `supabase/migrations/20260301_add_facebook_upload_columns.sql` (NEW)
```sql
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS facebook_upload_status TEXT
    CHECK (facebook_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS facebook_video_id TEXT,
  ADD COLUMN IF NOT EXISTS facebook_url TEXT;
```

#### `/src/app/api/facebook/disconnect/route.ts` (NEW)
- Auth check: `createClient()` + `getUser()`
- Delete `{user.id}/facebook/token.json` from `videos` bucket
- Read token JSON first to get `facebook_user_id` for revocation
- Best-effort token revocation: `DELETE https://graph.facebook.com/v22.0/{facebook_user_id}/permissions?access_token={token}` (match TikTok's approach)
- Delete token file from Storage
- Update `social_connections`: `connected: false, connected_at: null`
- Return 200 even if revocation fails (graceful degradation)

#### `/src/types/database.ts`
- Add to `ContentOutput` interface:
  ```typescript
  facebook_upload_status?: 'uploading' | 'completed' | 'failed' | null
  facebook_video_id?: string | null
  facebook_url?: string | null
  ```

### Phase 3: Frontend Infrastructure (4 items)

#### `/src/app/dashboard/settings/facebook-callback/page.tsx` (NEW)
- Copy structure from `youtube-callback/page.tsx` (146 lines)
- `'use client'` component with `loading | success | error` state machine
- Read `code`, `error`, `state` from `searchParams`
- Call `POST /api/facebook/access-token` with `{ code, state }`
- On success: redirect to `/dashboard/settings?tab=integrations&facebook=connected` after 2s
- On error: show message + "Try Again" (re-initiates via `GET /api/facebook`) + "Back to Settings"
- Facebook icon (lucide `Facebook`) with brand color `#1877F2`

#### `/src/components/wizard/hooks/useFacebookConnection.ts` (NEW)
- Copy from `useYouTubeConnection.ts` (36 lines)
- Query `social_connections.select('connected').eq('platform', 'facebook').maybeSingle()`
- Return `{ isConnected: boolean, isLoading: boolean }`

#### `/src/components/settings/SocialConnectModal.tsx`
- Add `if (platformId === 'facebook')` branch after TikTok block (line 178), before fallback
- Call `GET /api/facebook`, redirect to `data.auth_url`
- Button color: `bg-[#1877F2] hover:bg-[#1877F2]/85`
- Permissions list: "Post videos to your Facebook Pages", "View your managed Pages"

#### `/src/components/settings/SettingsForm.tsx`
- Add `facebook: 'Facebook'` to `platformNames` map (line 157)
- No other changes needed — disconnect handler is already generic

### Phase 4: Post Flow (3 items)

#### `/src/components/wizard/FacebookPostModal.tsx` (NEW)
- Follow `YouTubePostModal.tsx` structure (377 lines) with these additions:
- **Props**: same interface (`open, onOpenChange, wizardData, videoUrl, contentOutputId, onPosted`)
- **Page selector**: On mount, fetch pages via `GET /api/facebook/pages` (reads `token.json` from Storage, returns `pages[]`). Keeps the modal stateless.
- **Target selector**: Radio group or dropdown:
  - If pages.length > 0: default to first page, show dropdown for multiple pages
  - If pages.length === 0: default to personal, show info banner "No Pages found"
  - "Post as yourself" option always available
- **Form fields**: Title (100 chars), Description (5000 chars) — pre-filled from `wizardData`
- **No privacy selector**: Facebook Page posts are always public
- **AI disclosure**: Auto-append "\n\nAI-generated content — produced with A47 Media Workbench" to description
- **Submit**: `POST /api/facebook/post-video` with `{ content_output_id, title, description, target_type, page_id }`
- **Polling**: Same 5s/24-poll pattern — query `facebook_upload_status, facebook_video_id, facebook_url`
- **Success state**: Show "View on Facebook" link if `facebook_url` available

#### `/src/components/wizard/Step6GenerateContent.tsx`
- Import `useFacebookConnection` and `FacebookPostModal`
- Add `facebook_upload_status` to `ContentOutputRow` interface (line 46)
- Add `const facebookConnection = useFacebookConnection()` + `const [showFacebookModal, setShowFacebookModal] = useState(false)`
- Add "Post to Facebook" button block (copy YouTube/TikTok pattern, lines 1550-1602):
  - Icon: `<Facebook className="w-4 h-4" />` from lucide
  - Disabled when `!facebookConnection.isConnected || isPosted`
  - Label: `isPosted ? 'Posted to Facebook' : 'Post to Facebook'`
  - Button color: default outline (matches YouTube/TikTok buttons)
- Add `<FacebookPostModal>` render block (copy pattern from lines 1617-1645)

#### `/src/components/wizard/hooks/useVideoPolling.ts`
- Add to select string (line 69): `facebook_upload_status, facebook_video_id, facebook_url`
- Add `useState` for: `facebookUploadStatus`, `facebookVideoId`, `facebookUrl`
- Set them in poll callback alongside YouTube/TikTok fields
- Return them from the hook

#### `/src/app/api/facebook/pages/route.ts` (NEW — lightweight helper)
- Auth check: `createClient()` + `getUser()`
- Download `{user.id}/facebook/token.json` from Storage via `createServiceClient()`
- Parse and return `{ pages: token_data.pages }` (page_id, page_name, category)
- Return `{ pages: [] }` if token not found (graceful — user needs to reconnect)

## Dependencies & Risks

### Prerequisites
- Facebook App created in Meta Developer Console
- `publish_video` and `pages_manage_posts` permissions approved via App Review (limits testing to app admins/testers until approved)
- Environment variables set: `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_REDIRECT_URI`

### Risks
| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Meta App Review delays | Medium | Blocks non-admin users | Test with admin accounts, submit review early |
| Personal posting blocked | High | Confusing UX for users without Pages | Default to Page posting, clear messaging for zero-pages |
| Video upload exceeds 60s `after()` timeout | Low | Upload fails silently | A47 videos are 20-50MB, well within 60s. Monitor and add chunking if needed |
| v22.0 API breaking changes vs v19.0 | Low | Upload flow breaks | Resumable upload API is stable across versions |

## Success Metrics

- Facebook appears as a connected platform in Settings alongside YouTube/TikTok
- Users can post videos to Facebook Pages from the wizard Step 6
- Upload status is tracked and polled identically to YouTube/TikTok
- All security patterns match the YouTube/TikTok implementations

## Sources & References

### Origin
- **Brainstorm document:** [docs/brainstorms/2026-03-01-facebook-direct-posting-brainstorm.md](../brainstorms/2026-03-01-facebook-direct-posting-brainstorm.md) — Key decisions: Page + personal posting with target selector, Graph API v22.0, auto-disconnect on token expiry, Storage + social_connections dual storage, security fixes for auth/CSRF

### Internal References
- YouTube OAuth pattern: `/src/app/api/youtube/route.ts` (CSRF cookie lines 41-48)
- YouTube token exchange: `/src/app/api/youtube/access-token/route.ts` (social_connections upsert lines 49-59)
- YouTube post-video: `/src/app/api/youtube/post-video/route.ts` (`after()` pattern lines 150-160)
- TikTok disconnect: `/src/app/api/tiktok/disconnect/route.ts` (token revocation lines 23-31)
- TikTok post-video: `/src/app/api/tiktok/post-video/route.ts` (auto-disconnect on auth error)
- YouTube migration: `supabase/migrations/20260226_add_youtube_upload_columns.sql`
- Architecture decision: `docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md`
- Architecture decision: `docs/solutions/architecture-decisions/tiktok-direct-posting-vercel-after-pattern.md`
- Security patterns: `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`

### File Inventory

**Files to MODIFY (8):**
| # | File | Changes |
|---|---|---|
| 1 | `/src/app/api/facebook/route.ts` | Auth check, CSRF cookie, v22.0 |
| 2 | `/src/app/api/facebook/access-token/route.ts` | Session auth, CSRF validation, `createServiceClient()`, social_connections upsert, scope verification, v22.0 |
| 3 | `/src/app/api/facebook/post-video/route.ts` | Session auth, `after()` pattern, `content_output_id` lookup, status tracking, auto-disconnect, `createServiceClient()`, v22.0 |
| 4 | `/src/components/settings/SocialConnectModal.tsx` | Add Facebook branch with OAuth flow |
| 5 | `/src/components/settings/SettingsForm.tsx` | Add `facebook: 'Facebook'` to platformNames |
| 6 | `/src/components/wizard/Step6GenerateContent.tsx` | Import + wire Facebook hook, modal, button |
| 7 | `/src/components/wizard/hooks/useVideoPolling.ts` | Add `facebook_*` fields to select, state, return |
| 8 | `/src/types/database.ts` | Add Facebook columns to ContentOutput |

**Files to CREATE (6):**
| # | File | Based On |
|---|---|---|
| 9 | `supabase/migrations/20260301_add_facebook_upload_columns.sql` | YouTube migration pattern |
| 10 | `/src/app/api/facebook/disconnect/route.ts` | TikTok disconnect + revocation |
| 11 | `/src/app/api/facebook/pages/route.ts` | New — lightweight pages helper |
| 12 | `/src/app/dashboard/settings/facebook-callback/page.tsx` | YouTube callback page pattern |
| 13 | `/src/components/wizard/hooks/useFacebookConnection.ts` | YouTube connection hook |
| 14 | `/src/components/wizard/FacebookPostModal.tsx` | YouTube modal + page selector |
