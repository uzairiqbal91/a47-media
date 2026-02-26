# YouTube Direct Video Posting

**Date**: 2026-02-26
**Status**: Brainstorm Complete
**Scope**: YouTube only (Step 7 post-generation)

---

## What We're Building

A "Post to YouTube" feature that lets users publish generated videos directly to their YouTube channel from Step 7 of the content wizard. Users connect their YouTube account via Settings > Integrations, then post with AI-pre-filled metadata (title, description, tags) from the article/storyboard context.

## Why This Approach

YouTube backend is ~80% built already (OAuth URL generation, token exchange, video upload routes exist at `/src/app/api/youtube/`). The main gaps are:
1. No frontend OAuth flow wired up (Settings "Connect" button shows "Coming Soon" placeholder)
2. No "Post to YouTube" button anywhere in the UI
3. No metadata generation for social posting
4. YouTube connection status not tracked in `social_connections` table

Building on existing infrastructure minimizes new code.

## Key Decisions

1. **Platform**: YouTube only (TikTok, Instagram, X deferred)
2. **Post location**: Step 7 only (after video generation completes)
3. **Connection flow**: Settings > Integrations tab (replace placeholder modal with real OAuth)
4. **Metadata**: Pre-filled form — AI generates title, description, tags from article context; user edits before posting
5. **Default privacy**: Unlisted (user can change to Public/Private in the form)

## Existing Infrastructure to Reuse

| Component | Path | Status |
|---|---|---|
| YouTube OAuth URL generation | `/src/app/api/youtube/route.ts` | Working |
| YouTube token exchange | `/src/app/api/youtube/access-token/route.ts` | Working (needs security fix) |
| YouTube video upload | `/src/app/api/youtube/post-video/route.ts` | Working |
| SocialConnection type | `/src/types/database.ts` (lines 29-40) | Defined |
| SOCIAL_PLATFORMS array | `/src/components/settings/SettingsForm.tsx` (lines 75-91) | YouTube entry exists |
| SocialConnectModal | `/src/components/settings/SocialConnectModal.tsx` | Placeholder — needs replacement |
| social_connections table | Supabase | Exists |
| YouTube credentials | `/credentials/youtube_secret.json` | On disk |
| googleapis npm package | `package.json` | v171.4.0 installed |

## What Needs to Be Built

### 1. Settings OAuth Flow (replace placeholder)
- Replace `SocialConnectModal` with real YouTube OAuth flow
- On "Connect YouTube" click → call `/api/youtube` GET → redirect to Google consent
- Handle OAuth callback (redirect URI) → call `/api/youtube/access-token` POST
- Update `social_connections` table with `connected: true`
- Show connected status in Settings

### 2. OAuth Callback Handler
- Page or route at the redirect URI to capture the `?code=` parameter
- Exchange code for tokens via existing API route
- Redirect back to Settings with success state

### 3. "Post to YouTube" Button in Step 7
- Appears next to Download button when video is ready
- Disabled/hidden if YouTube not connected (link to Settings)
- Opens metadata modal on click

### 4. YouTube Metadata Modal
- AI-pre-filled fields: title, description, tags
- Privacy selector (Unlisted default, Public, Private options)
- "Post" button triggers `/api/youtube/post-video`
- Loading state during upload, success/error feedback

### 5. AI Metadata Generation
- Derive YouTube title from article headline + angle
- Generate description from storyboard summary
- Extract tags from article topics/keywords
- Could be a simple prompt or template-based (no AI call needed if context is rich enough)

### 6. Security Fix
- Token exchange route currently accepts `user_id` from POST body — should derive from authenticated session instead

## Open Questions

None — all key decisions resolved during brainstorm.
