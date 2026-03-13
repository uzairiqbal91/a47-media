# TikTok Direct Posting Integration

> **Update (2026-03-12):** Posting state is now normalized in `content_output_posts` and the UI entry point is the Library “Publish” modal (not the wizard). This brainstorm remains as historical context.

**Date**: 2026-02-26
**Status**: Brainstorm Complete
**Author**: Andre + Claude
**Related**: [YouTube Direct Posting Brainstorm](./2026-02-26-youtube-direct-posting-brainstorm.md)

---

## What We're Building

A TikTok direct posting integration that lets users publish AI-generated videos from A47 Media Workbench directly to their TikTok accounts. This mirrors the YouTube Direct Posting feature, following the same OAuth + upload + status tracking pattern.

**User flow**: Connect TikTok in Settings > Integrations > Generate video in wizard > Click "Post to TikTok" > Fill caption + privacy > Video uploads in background > Poll for completion.

---

## Why This Approach

The YouTube Direct Posting pattern (built on this same branch) established a clean, repeatable architecture for social media integrations. TikTok maps almost 1:1 to this pattern:

- **Same OAuth 2.0 flow** (different provider, same pattern)
- **Same token storage** (Supabase Storage, `videos/{userId}/tiktok/token.json`)
- **Same `social_connections` table** (already includes `'tiktok'` in CHECK constraint)
- **Same `after()` background upload** pattern for Vercel serverless
- **Same status tracking** on `content_outputs` table
- **Same Settings UI** (TikTok card already exists as "Coming Soon" placeholder)

The main technical difference is TikTok's FILE_UPLOAD (chunked) mechanism vs YouTube's single `videos.insert()` call, but both follow the same download-to-tmp-then-upload approach.

---

## Key Decisions

### 1. Upload Method: FILE_UPLOAD (Chunked)
**Decision**: Download video from Supabase to `/tmp/` on Vercel, then upload chunks to TikTok.
**Rationale**: Mirrors the YouTube pattern exactly. PULL_FROM_URL would require domain verification of Supabase storage domain, adding unnecessary complexity.

### 2. Callback Route: `/dashboard/settings/tiktok-callback`
**Decision**: Follow the YouTube callback pattern.
**Rationale**: Consistent OAuth callback routing. The existing redirect URI in `.env.local` (`/dashboard/video`) needs updating on TikTok Developer Portal.

### 3. AI Disclosure: Always `is_aigc: true`
**Decision**: Automatically set AI-generated content flag on all posts.
**Rationale**: All A47 content flows through AI pipeline. Simpler, safer compliance. No toggle needed.

### 4. Modal Fields: Caption + Privacy Only
**Decision**: Keep the TikTok post modal simple with just caption (pre-filled, 2200 char limit) and privacy level selector.
**Rationale**: Matches YouTube modal simplicity. Interaction toggles (disable_duet, disable_stitch, disable_comment) and cover timestamp can be added later if needed.

### 5. Token Refresh Strategy
**Decision**: TikTok access tokens expire in 24 hours (vs YouTube's longer-lived tokens). Refresh token lasts 1 year. Token refresh happens automatically before upload if expired.
**Rationale**: Same pattern as YouTube's token event handler, but needs proactive refresh check given shorter lifetime.

---

## Feasibility Assessment

### Architecture Alignment: HIGH
Every layer maps directly to an existing YouTube equivalent:

| Layer | YouTube (exists) | TikTok (new) |
|-------|-----------------|--------------|
| OAuth initiation | `GET /api/youtube` | `GET /api/tiktok` |
| Token exchange | `POST /api/youtube/access-token` | `POST /api/tiktok/access-token` |
| Callback page | `/settings/youtube-callback` | `/settings/tiktok-callback` |
| Disconnect | `DELETE /api/youtube/disconnect` | `DELETE /api/tiktok/disconnect` |
| Upload/Post | `POST /api/youtube/post-video` | `POST /api/tiktok/post-video` |
| DB columns | `youtube_upload_status/id/url` | `tiktok_upload_status/id/url` |
| Connection hook | `useYouTubeConnection` | `useTikTokConnection` |
| Post modal | `YouTubePostModal` | `TikTokPostModal` |

### What's Already In Place
- `social_connections` table CHECK constraint includes `'tiktok'`
- `SOCIAL_PLATFORMS` array renders TikTok card with icon and brand color
- `SocialConnectModal` has extension point for `platformId === 'tiktok'`
- Generic disconnect URL pattern (`/api/${platformId}/disconnect`) already works
- TikTok developer app already registered (credentials in `.env.local`)

### Video Format Compatibility: PERFECT
VPS worker outputs MP4/H.264/AAC at 1080x1920 (9:16) — TikTok's native format. No conversion needed.

### TikTok API Specifics
- **Content Posting API (Direct Post)**: `POST /v2/post/publish/video/init/` + FILE_UPLOAD
- **OAuth scopes**: `video.publish` + `user.info.basic`
- **Rate limits**: 6 posts/min per user (more than sufficient)
- **Caption**: 2200 UTF-16 chars, supports inline #hashtags and @mentions
- **Privacy levels**: PUBLIC_TO_EVERYONE, MUTUAL_FOLLOW_FRIENDS, FOLLOWER_OF_CREATOR, SELF_ONLY
- **Sandbox**: Available with up to 5 sandboxes, 10 test users (posts are private in sandbox)

### Risks
1. **Audit gate for public posting** (HIGH) — Until TikTok audits the app, all API posts are private-only. This is the #1 blocker for production use.
2. **24-hour token expiry** (LOW) — Shorter than YouTube. Need proactive refresh before upload.
3. **Chunked upload complexity** (LOW) — Sequential chunks with Content-Range headers, but well-documented.
4. **Scope denial** (LOW) — Users can decline scopes during OAuth. Need to check returned scopes.

---

## Resolved Questions

1. **Upload method?** → FILE_UPLOAD (chunked), matching YouTube's download-to-tmp pattern.
2. **Callback route?** → `/dashboard/settings/tiktok-callback`, matching YouTube pattern.
3. **AI disclosure?** → Always `is_aigc: true`, no toggle.
4. **Modal complexity?** → Caption + privacy only. Keep it simple.
5. **App registration?** → Already done. Credentials exist in `.env.local`.

---

## New Files Needed

1. `/src/app/api/tiktok/route.ts` — OAuth URL generation
2. `/src/app/api/tiktok/access-token/route.ts` — Token exchange + storage
3. `/src/app/api/tiktok/disconnect/route.ts` — Token deletion + connection update
4. `/src/app/api/tiktok/post-video/route.ts` — Chunked upload (init → upload → poll status)
5. `/src/app/dashboard/settings/tiktok-callback/page.tsx` — OAuth callback handler
6. `/src/components/wizard/TikTokPostModal.tsx` — Caption + privacy modal
7. `/src/components/wizard/hooks/useTikTokConnection.ts` — Connection check hook
8. DB migration: Add `tiktok_upload_status`, `tiktok_video_id`, `tiktok_url` to `content_outputs`

## Files to Modify

1. `/src/components/settings/SocialConnectModal.tsx` — Add `platformId === 'tiktok'` branch
2. `/src/components/settings/SettingsForm.tsx` — Add `?tiktok=connected` handler
3. `/src/components/wizard/Step6GenerateContent.tsx` — Add "Post to TikTok" button
4. `/src/components/wizard/hooks/useVideoPolling.ts` — Add TikTok fields to poll query
5. `/src/types/database.ts` — Add TikTok columns to `ContentOutput` type
