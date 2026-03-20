# Hackathon Security Hardening — Brainstorm

**Date:** 2026-03-17
**Status:** Draft
**Context:** 600 participants, 4-hour event (March 28), shared $20K BytePlus budget, open URL sign-up

---

## What We're Building

Targeted security controls to prevent abuse at the hackathon — specifically multi-account credit farming, outsider access, NSFW prompt abuse, and basic DDoS resilience.

## Why This Approach (Lightweight Event-Day Controls)

A 4-hour hackathon doesn't warrant Cloudflare, phone verification, or admin approval queues. The realistic threats are:
1. Someone creates 5 Google accounts to get 5x credits
2. The URL leaks outside the event and strangers drain the $20K budget
3. Participants submit NSFW/illegal prompts (BytePlus TOS violation, reputational risk)
4. Script kiddies automate video generation to hog resources

Full-fortress solutions add friction for 600 legitimate users to stop maybe 5 bad actors. Lightweight controls block 90% of abuse with minimal UX impact.

---

## Key Decisions

### 1. Invite Code Gate on Sign-Up

**What:** Add a required "Event Code" field to the sign-up page. A single shared code (e.g., `A47HACK2026`) is displayed on-screen at the venue or printed on name badges.

**Why:** Prevents outsiders from creating accounts if the URL leaks. Not bulletproof (attendees could share the code), but raises the bar significantly.

**Implementation:** Simple string comparison in the sign-up handler. No database table needed. Code stored as env var `HACKATHON_INVITE_CODE`. Can be disabled post-event by removing the env var.

**Trade-off:** Adds one field to sign-up. Minimal friction for legitimate attendees who can see the code on the big screen.

### 2. Multi-Account Detection via Browser Fingerprint

**What:** Generate a browser fingerprint hash (canvas + screen + timezone + user agent) on sign-up. Store it in the user's profile. If a new sign-up has the same fingerprint as an existing account, either:
- (a) Block sign-up with "Account already exists for this device"
- (b) Allow sign-up but flag it for monitoring and don't allocate fresh credits

**Why:** The main attack is: create Google Account A → get 1,000 credits → create Google Account B → get 1,000 more. Same browser/device = same fingerprint = caught.

**Limitations:**
- Different devices bypass this (someone uses phone + laptop)
- Incognito mode may change some fingerprint signals
- This is a deterrent, not a guarantee

**Trade-off:** ~80% effective against casual multi-accounting. Determined attackers with multiple devices still get through, but the effort-to-reward ratio makes it unattractive for 1,000 credits.

### 3. Prompt Blocklist (Content Moderation)

**What:** Keyword-based filter that rejects prompts containing NSFW terms, violence, copyrighted brand names, or illegal content before the request reaches BytePlus.

**Why:** 600 unknown participants with zero content moderation = reputational risk + potential BytePlus TOS violation that could suspend the $20K account mid-event.

**Implementation:** Server-side check in the POST handler. Return 400 with a generic "Prompt contains prohibited content" message. A static list of ~200 blocked terms/phrases. No AI moderation API needed — keyword matching is sufficient for a 4-hour event.

**Trade-off:** False positives are possible (e.g., "kill" in "killer marketing campaign"). Accept some false positives over zero moderation.

### 4. DDoS & Abuse Protection (Layered)

**L3/L4 (Network):** Vercel Pro handles volumetric attacks at the edge. No action needed.

**L7 (Application) — Existing:** Per-user rate limits (50/hr, max 2 concurrent), global queue (10 concurrent BytePlus), budget circuit breaker (500/hr global cap).

**L7 (Application) — Recommended additions (all free, ~35 min total):**

1. **Supabase Turnstile on Auth (~5 min):** Enable in Supabase Dashboard → Auth → Bot and Abuse Protection. Cloudflare Turnstile runs a silent browser challenge (no puzzle). Stops automated sign-up/sign-in. Zero code changes.

2. **Vercel WAF Rate Limiting (~20 min):** Configure in Vercel Dashboard → Firewall:
   - `/api/ai-videos*`: 20 req/60s per IP
   - `/api/auth*`: 30 req/60s per IP
   - Generic: 500 req/60s per IP
   - **Deploy tip:** Use "Log" action first, switch to "Rate Limit" 48 hours before event.

3. **Supabase Auth Rate Limits (~10 min):** Set explicitly in dashboard. Keep OTP/email limits low. Known enforcement bug ([GitHub #41947](https://github.com/supabase/supabase/issues/41947)) — treat as defence-in-depth.

**Critical constraint — venue WiFi NAT:** 600 participants share ~2-5 public IPs. All IP-based limits must be generous (hundreds/min). Per-user ID limits (already built) are immune to NAT and are the real protection layer.

**What we're NOT doing:** Cloudflare proxy mode (Vercel warns against it — breaks their native bot detection and edge optimizations), custom Edge Middleware rate limiting (WAF handles it), IP-based rate limiting in application code (NAT problem).

---

## Existing Protections (Already Built)

These are confirmed working and merged into main:

| Protection | Status |
|---|---|
| Per-user concurrency limit (max 2 active jobs) | Merged (PR #119) |
| Per-user hourly rate limit (50 videos/hr) | Merged (PR #119) |
| Global queue (max 10 concurrent BytePlus jobs) | Merged (PR #119) |
| Stale job cleanup (30min auto-fail) | Merged |
| 429 retry with exponential backoff (3x, 1s/2s/4s) | Merged |
| Graceful 429 UI toast | Merged |
| Webhook + CAS idempotency (reduces polling 90%) | Merged |
| RLS on ai_video_generations (full CRUD scoped to publisher_id) | Active |
| SSRF allowlist on video downloads | Active |
| Auth guard on all /dashboard routes | Active |
| Frame upload MIME validation (4MB max) | Active |

---

## Attack Vectors & Mitigations

| Attack | Current Protection | Proposed Fix | Residual Risk |
|---|---|---|---|
| Multi-account credit farming | None — anyone can sign up, auto-gets 1,000 credits | Invite code + fingerprint | Low — requires multiple devices |
| Outsider access (URL leak) | None — open registration | Invite code gate | Low — code only visible at venue |
| NSFW/illegal prompts | None | Prompt blocklist (~200 terms) | Low — keyword filter catches obvious cases |
| Script automation of video gen | Auth-only, no CAPTCHA | Per-user rate limits + Turnstile on auth + WAF rules | Low — multiple layers block bots |
| DDoS on the app (L3/L4) | Vercel Pro built-in | No change needed | Low — Vercel handles at edge |
| DDoS on the app (L7) | Per-user rate limits | Vercel WAF rules + Supabase auth rate limits | Low — WAF rejects before functions |
| API key compromise | Server env var only | No change for hackathon | Medium — single key = full $20K |
| Video URL enumeration | Public bucket, guessable paths | Accept for hackathon (not sensitive content) | Low — videos are user-generated, not confidential |
| Credit RPC manipulation | Service client only (not exposed to browser) | No change needed | Low |

---

## What We're NOT Doing (YAGNI)

- **Cloudflare proxy mode** — Vercel warns against it; breaks native bot detection and edge optimizations
- **Phone number verification** — Too much friction, kills onboarding speed
- **Admin approval queue** — Can't have a human approving 600 sign-ups in 30 minutes
- **Email domain allowlist** — Participants use personal Gmail, not corporate domains
- **IP-based rate limiting** — Venue likely shares IPs (WiFi NAT), would block legitimate users
- **AI-powered content moderation** — Keyword blocklist is sufficient for a time-bounded event
- **Per-user credit caps lower than 1,000** — The BytePlus cost is the real constraint, not internal credits

---

## Resolved Questions

1. **Credit amount for hackathon:** Change auto-init from 1,000 → **240 credits**. Matches the $33/user budget allocation and limits per-user damage from multi-accounting.

2. **Post-event cleanup:** Participants **keep access** after March 28. No deactivation needed.

## Resolved Questions (continued)

3. **Invite code distribution:** **Single shared code** displayed on screen at venue. Simple to implement, env var driven (`HACKATHON_INVITE_CODE`). Accept the small risk of attendees sharing it — the fingerprint check provides a second layer.
