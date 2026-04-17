---
date: 2026-04-16
topic: social-posting-api-migration
---

# Social Posting API Migration

## Problem Frame

Engineering time spent maintaining 6 direct social platform integrations (~6,800 lines of OAuth flows, token refresh, platform-specific upload logic) is better spent on core product features. Each platform has its own API quirks (X's chunked video upload, Facebook's 3-phase resumable upload, Instagram's container polling, etc.) and API changes require ongoing maintenance.

## Requirements

- R1. Replace all 6 direct platform integrations (YouTube, TikTok, Facebook, Instagram, LinkedIn, X/Twitter) with a single third-party social posting API
- R2. Migration should be all-at-once — no interim period maintaining two systems
- R3. All current posting capabilities must be preserved: video, image, multi-image/carousel, and text posting
- R4. Third-party provider must handle OAuth flows for connecting user social accounts
- R5. Existing `content_output_posts` table schema and status lifecycle (`queued → uploading → completed → failed`) should be preserved to minimize frontend changes
- R6. The `PublishModal` UI and platform capability detection (`post-capabilities.ts`) should adapt to the new provider with minimal user-facing changes
- R7. Monthly cost must stay under $50/mo at current usage levels

## Recommended Provider

**Post for Me** ($10/mo, Quickstart mode) — primary recommendation

- **Managed app model**: Post for Me provides their own pre-approved developer apps on all platforms. NO need to register our own apps, go through Meta review, record demo videos, or get platform approvals.
- 9 platforms covering all 6 current integrations + Threads, Bluesky, Pinterest
- TypeScript SDK (fits Next.js stack)
- Users see "Post for Me" on OAuth consent screens (accepted trade-off)
- Open source (AGPL-3.0) — can inspect implementation
- Supports mixed media carousels (photos + videos)

**bundle.social** (~$100/mo) — fallback if Post for Me doesn't meet needs

- Also managed app model (no platform approvals)
- 14+ platforms
- Higher cost but more established

## Success Criteria

- All 6 platforms post successfully through the unified API (video, image, text)
- ~6,800 lines of direct platform integration code removed
- OAuth connection flow works for end users on all platforms
- No regression in posting reliability or content type support
- Monthly API cost under $50 at current posting volume

## Scope Boundaries

- **In scope**: Posting, OAuth account connection, removing direct integrations
- **Out of scope**: Post scheduling, analytics/insights, multi-account per platform, batch posting — these are v2 features regardless of provider
- **Out of scope**: Migrating existing connected accounts — users will need to reconnect via the new provider's OAuth flow

## Key Decisions

- **Post for Me over Outstand**: Outstand is BYOK (bring your own key) — still requires platform developer app registration, Meta review, demo videos. Post for Me Quickstart uses managed apps, eliminating all platform approval grunt work. $10/mo vs $5/mo is worth the trade-off.
- **Post for Me over Ayrshare**: $10/mo vs $499/mo. Ayrshare is most mature but cost is prohibitive.
- **Quickstart over White Label**: Users see "Post for Me" branding on OAuth consent. Acceptable — avoids all platform app registration. Can upgrade to White Label later if branding matters.
- **All-at-once migration**: Avoids maintaining two systems. Acceptable risk given this is a well-bounded replacement (same capabilities, different plumbing).
- **Users must reconnect accounts**: OAuth tokens from direct integrations won't transfer to Post for Me. This is a one-time cost.

## Dependencies / Assumptions

- Outstand's API supports all content types we currently post (especially video uploads and Instagram carousels)
- Outstand's OAuth flow can be embedded/redirected from our Settings page
- Provider uptime and reliability are acceptable (no published SLA found — evaluate during spike)

## Outstanding Questions

### Resolve Before Planning

- None — all product decisions resolved

### Deferred to Planning

- [Affects R1][Needs research] Does Outstand support Instagram carousel posts and X/Twitter thread splitting, or do we lose those capabilities?
- [Affects R3][Needs research] What is Outstand's video upload size limit? Current integrations handle large files via chunked uploads.
- [Affects R4][Technical] How does Outstand's OAuth embedding work — redirect-based, popup, or embeddable widget? How does this map to our Settings page UX?
- [Affects R5][Technical] How do we map Outstand's post status webhooks/polling to our existing `content_output_posts` status lifecycle?
- [Affects R2][Technical] What is the migration sequence — can we build the new integration behind a feature flag and cut over atomically?
- [Affects R7][Needs research] Confirm Outstand pricing is accurate and no hidden per-account or per-platform fees exist

## Next Steps

→ `/ce:plan` for structured implementation planning
