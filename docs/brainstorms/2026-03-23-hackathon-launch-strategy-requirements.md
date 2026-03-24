---
date: 2026-03-23
topic: hackathon-launch-strategy
---

# Hackathon Launch Strategy — Seedance 2.0

## Problem Frame

A47 Media is sponsoring the Seedance 2.0 hackathon (March 28, 2026) with 619 registered attendees — 40% decision-makers in media, marketing, and content-heavy industries. This is A47's first major user acquisition event. The platform beyond AI Video/Image generation is not yet stable enough for a polished first impression. We need a launch strategy that maximizes conversion to paid credits while positioning A47 as more than just a video tool — without risking a poor experience that damages the brand.

## Strategy: Focused Launch + Strategic Tease

**Hackathon day (March 28):** Deliver a focused, high-quality experience around AI Video + AI Image generation only. Strip away all other platform features to eliminate confusion and instability risk.

**Post-hackathon (March 29 – April 30):** Manually whitelist high-value prospects for full platform access as features are stabilized.

**Full unlock (May 1):** Open the entire platform to all users, announced via email campaign as a re-engagement event.

## Requirements

### Hackathon Day Experience

- R1. After sign-in, redirect hackathon users directly to `/dashboard/ai-videos` instead of the default dashboard.
- R2. Display a one-time dismissible welcome overlay on first visit to `/dashboard/ai-videos` showing: the three hackathon themes (AI Avatar for Social Media Marketing, Educational Explainer, AI Explaining the News), credit balance (240), and a "Start Creating" CTA.
- R3. Show a simplified sidebar with only 4 items: AI Videos, AI Images, Settings (billing tab accessible), Help.
- R4. Hide all other sidebar items (Dashboard, Create, Library, Templates, Mission Control) for non-whitelisted users.

### Whitelist & Feature Gating

- R5. Implement a user-level whitelist flag (e.g., `full_platform_access` on the user/publisher record or a separate table) that controls sidebar visibility.
- R6. Non-whitelisted users see the simplified 4-item sidebar. Whitelisted users see the full sidebar.
- R7. A47 team can manually add users to the whitelist (via admin UI or direct DB update — whatever is fastest to build).
- R8. On May 1, 2026, all users are automatically unlocked to the full platform regardless of whitelist status. This can be a hard-coded date check or a global feature flag.
- R9. The May 1 unlock will be accompanied by an email campaign (out of scope for platform implementation, but the unlock mechanism must be in place).

### Credit Pricing — Immediate

- R10. Update content output credit costs from the current flat 1-credit-per-output to tiered pricing:
  - Text output: 1 credit
  - Graphic/Carousel output: 5 credits
  - Audio output: 10 credits
  - Video output (from /create workflow): 30 credits
- R11. AI Image generation costs 1 credit per image (enforce via credit deduction if not already implemented).
- R12. Remove the 20-images-per-day rate limit on AI image generation. Max 4 concurrent images per user remains unchanged.
- R13. AI Video generation credit costs remain unchanged (1 credit/sec @ 720p, 2 credits/sec @ 1080p).

### Credit Nudge

- R14. When a user's credit balance drops below 20 credits, display a contextual banner on AI Videos and AI Images pages: "Running low on credits? Get more to keep creating." with a link to the billing/purchase page.

## Success Criteria

- 619 users can sign up and start generating videos within 60 seconds of authentication on hackathon day
- Zero exposure to unstable platform features for non-whitelisted users
- Measurable credit purchases during the hackathon and within the 30-day credit window
- Successful re-engagement via May 1 email campaign driving return visits and further credit purchases

## Scope Boundaries

- **In scope:** Sidebar gating, redirect logic, welcome overlay, credit pricing update, rate limit removal, low-credit nudge, whitelist mechanism
- **Out of scope:** Email campaign content/sending, in-app onboarding tour, stabilization of non-video features, hackathon leaderboard or live scoring, new admin dashboard for whitelist management (simple DB-level or minimal UI is sufficient)
- **Out of scope:** Changes to the AI Video or AI Image generation UX itself — these pages remain as-is

## Key Decisions

- **Direct-to-creation over dashboard landing:** Reduces time-to-value and cognitive load for 619 simultaneous new users. High-touch floor support compensates for lack of in-app onboarding.
- **Hybrid whitelist (manual + time-based):** Gives A47 team control over who sees unstable features while guaranteeing a hard unlock date to work toward.
- **May 1 hard unlock date:** Provides ~5 weeks post-hackathon to stabilize the full platform before exposing it to all users.
- **Tiered credit pricing effective immediately:** Ensures existing full-platform users and whitelisted users are charged correctly from day one.
- **Remove daily image rate limit:** Credits serve as the natural rate limiter. Removing the artificial cap reduces friction during the hackathon.

## Dependencies / Assumptions

- Supabase auth and credit system can handle 619 concurrent sign-ups (previously stress-tested per brainstorm history)
- BytePlus Seedance/Seedream infrastructure can handle hackathon-day load (previously stress-tested)
- A47 team has capacity for high-touch in-person support on hackathon day
- Credit expiry (30 days) is already implemented

## Outstanding Questions

### Deferred to Planning

- [Affects R5][Technical] What's the simplest implementation for the whitelist — a boolean column on `publishers`, a separate `feature_access` table, or an edge config flag?
- [Affects R2][Technical] Should the welcome overlay state (dismissed or not) be stored in localStorage or in the database?
- [Affects R8][Technical] Should the May 1 unlock be a hard-coded date check or a global feature flag that can be toggled manually?
- [Affects R10][Technical] Where are credit costs currently defined — are they hardcoded in API routes or in a constants file? What's the minimal change to implement tiered pricing?
- [Affects R14][Needs research] What credit threshold triggers the low-credit nudge? 20 credits suggested, but should be validated against typical usage patterns.

## Next Steps

→ `/ce:plan` for structured implementation planning
