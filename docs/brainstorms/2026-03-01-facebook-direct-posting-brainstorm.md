# Facebook Direct Posting Integration

> **Update (2026-03-12):** Posting state is now normalized in `content_output_posts` and the UI entry point is the Library “Publish” modal (not the wizard). This brainstorm remains as historical context.

**Date**: 2026-03-01
**Status**: Brainstorm
**Author**: Claude (pair session)

## What We're Building

Bring the existing Facebook API routes (PR #65) to full parity with YouTube and TikTok as a content posting channel. PR #65 added 3 bare API routes (`/api/facebook`, `/api/facebook/access-token`, `/api/facebook/post-video`) but they lack security hardening, UI integration, and the supporting infrastructure that YouTube and TikTok have.

**User story**: As a publisher, I want to connect my Facebook account in Settings, then post generated videos to my Facebook Page (or personal profile) directly from the content wizard — just like I can with YouTube and TikTok.

## Why This Approach

The YouTube and TikTok integrations are production-ready with a proven 5-layer architecture:
1. **OAuth route** (CSRF-protected) → **Token exchange** (auth-checked) → **Token storage** (Supabase Storage + `social_connections` table)
2. **Post route** with `after()` fire-and-forget pattern + DB status tracking
3. **Callback page** to complete the OAuth redirect
4. **Disconnect route** to revoke tokens
5. **UI layer**: `SocialConnectModal` branch, `FacebookPostModal`, `useFacebookConnection` hook, Step 6 post button

We should follow this exact architecture for Facebook rather than inventing something new.

## Key Decisions

### 1. Post target: Page + Personal Profile
Facebook uniquely supports posting to managed Pages (via page access token) and personal profiles (via user access token). The post modal will include a target selector:
- Default: first connected Page (most common publisher use case)
- Toggle to "Post as yourself" for personal profile
- If user manages multiple Pages, show a page dropdown

The existing `post-video/route.ts` already supports this via `target_type` + `page_id` params — we just need to wire the UI.

**Edge case**: If the user's Facebook account has zero Pages, the modal defaults to personal profile only (no page selector shown). The `pages` array from token exchange can be empty.

### 2. Graph API v22.0
Upgrade all 3 routes from v19.0 to v22.0 (latest stable). Just URL prefix changes — the resumable upload API is unchanged.

### 3. Token refresh: Auto-disconnect on expiry
Match the YouTube pattern:
- Long-lived user tokens last ~60 days, page tokens never expire
- On upload auth failure → mark `social_connections.connected = false` → prompt reconnection
- No proactive refresh needed (60-day window is generous)
- Consistent with YouTube's approach; TikTok only adds proactive refresh because its tokens expire in 24h

### 4. Token storage: Supabase Storage + social_connections table
Same dual approach as YouTube/TikTok:
- Token JSON at `{user_id}/facebook/token.json` in `videos` bucket
- Connection status in `social_connections` table (platform='facebook')
- Settings UI already reads from `social_connections` — will show connected status automatically

### 5. Database columns for content_outputs
Add Facebook-specific columns matching the YouTube/TikTok pattern:
- `facebook_upload_status`: 'uploading' | 'completed' | 'failed' | null
- `facebook_video_id`: text | null
- `facebook_url`: text | null

### 6. Security fixes (Critical)
The existing routes have two security gaps that must be fixed:

**a) No authentication** — Both `access-token` and `post-video` routes accept `user_id` from the request body. Any caller can impersonate any user. Fix: derive `user_id` from `supabase.auth.getUser()` session, and use `createServiceClient()` from `@/lib/supabase/server.ts` for service-role operations — same as YouTube/TikTok.

**b) No CSRF state validation** — The OAuth route generates a `state` param but never stores it in a cookie. The token exchange route never validates it. Fix: store state in HTTP-only cookie (`facebook_oauth_state`, 10-min TTL, secure, samesite=lax) and validate on callback — same pattern as YouTube/TikTok.

## Implementation Scope

### Files to modify (existing)
1. `/src/app/api/facebook/route.ts` — Add CSRF cookie storage, upgrade to v22.0
2. `/src/app/api/facebook/access-token/route.ts` — Add auth check, CSRF validation, social_connections upsert, upgrade to v22.0
3. `/src/app/api/facebook/post-video/route.ts` — Add auth check, `after()` pattern, content_outputs status tracking, auto-disconnect on auth error, upgrade to v22.0
4. `/src/components/settings/SocialConnectModal.tsx` — Add Facebook branch (like YouTube/TikTok branches)
5. `/src/components/settings/SettingsForm.tsx` — Add `facebook=connected` searchParam handling
6. `/src/components/wizard/Step6GenerateContent.tsx` — Add "Post to Facebook" button + modal trigger
7. `/src/components/wizard/hooks/useVideoPolling.ts` — Add `facebook_upload_status` to polled fields
8. `/src/types/database.ts` — Add facebook columns to ContentOutput interface

### Files to create (new)
9. `/src/app/dashboard/settings/facebook-callback/page.tsx` — OAuth callback page (follow YouTube/TikTok pattern)
10. `/src/app/api/facebook/disconnect/route.ts` — Token deletion + social_connections update
11. `/src/components/wizard/FacebookPostModal.tsx` — Post modal with page selector (follow YouTube/TikTok pattern)
12. `/src/components/wizard/hooks/useFacebookConnection.ts` — Connection status hook
13. `supabase/migrations/20260301_add_facebook_upload_columns.sql` — DB migration

### Environment variables needed
- `FACEBOOK_APP_ID` — Facebook App ID
- `FACEBOOK_APP_SECRET` — Facebook App Secret
- `FACEBOOK_REDIRECT_URI` — OAuth redirect URI (e.g., `https://a47.media/dashboard/settings/facebook-callback`)

## Facebook-Specific Considerations

### Post modal fields
- **Title**: Pre-filled from article title + angle (same as YouTube, max 100 chars)
- **Description**: Article summary + thesis + credit (same pattern)
- **Target**: Page selector dropdown OR "Post as yourself" toggle
- **No privacy setting**: Facebook Page posts are always public; personal profile posts use default privacy

### Page access tokens
Page access tokens obtained during OAuth never expire (as long as the user remains an admin of the page). This is better than user tokens — the `post-video` route should prefer page tokens when `target_type = 'page'`.

### Prerequisites
Facebook App must be created in Meta Developer Console with `publish_video` and `pages_manage_posts` permissions approved. App Review may be required before these permissions work for non-admin users.

## Open Questions

None — all key decisions resolved during brainstorming.
