---
title: "Hackathon Security Hardening"
type: feat
status: active
date: 2026-03-17
deepened: 2026-03-17
brainstorm: docs/brainstorms/2026-03-17-hackathon-security-hardening-brainstorm.md
---

# Hackathon Security Hardening

## Enhancement Summary

**Deepened on:** 2026-03-17
**Review agents used:** Security Sentinel, Architecture Strategist, TypeScript Reviewer, Performance Oracle, Code Simplicity Reviewer, Data Integrity Guardian, Frontend Races Reviewer, Middleware Auth Researcher

### Critical Fixes (from agent review)

1. **`user_metadata` is user-writable** — attackers can bypass invite gate by calling `supabase.auth.updateUser()`. Must use `app_metadata` (server-only) instead.
2. **Drop Phase 2 (fingerprinting)** — YAGNI. Client-generated fingerprints are trivially spoofable. Invite code + 240 credits is sufficient deterrence for a 4-hour event. Saves ~3 hours of implementation + 1 npm dependency + 1 DB migration.
3. **Pre-compile blocklist regex at module load** — original code compiled 200 RegExp objects per API call. Combine into single alternation pattern.
4. **API routes need invite check too** — middleware only protects page navigations. Direct `POST /api/ai-videos` via curl bypasses it.
5. **Credits lazy-init exists in TWO files** — both `layout.tsx` and `route.ts` must change from 1000 → 240.
6. **Add budget circuit breaker** — if hourly spend exceeds threshold, halt submissions automatically.

### Simplifications Applied

- Eliminated `/auth/verify-invite` page — collect invite code on sign-up page before OAuth/signup
- Removed fingerprinting entirely (Phase 2) — not worth the complexity for 240 credits
- Removed `FINGERPRINT_SALT` env var, `device_fingerprints` table, FingerprintJS dependency
- Reduced from 4 phases to 3 phases, ~9 hours to ~5 hours

---

## Overview

Add three targeted security controls before the March 28 hackathon (600 participants, $20K BytePlus budget, open URL access):

1. **Invite code gate** — block outsiders from creating accounts
2. **Prompt blocklist** — prevent NSFW/illegal content reaching BytePlus
3. **Credit reduction + budget circuit breaker** — limit per-user credits and detect runaway spend

## Problem Statement

Current state: anyone with the URL can create unlimited accounts, each auto-receiving 1,000 credits, with zero content moderation. A single bad actor could drain the $20K BytePlus budget or get the API key suspended via TOS violations.

## Proposed Solution

Lightweight event-day controls that block 90% of abuse with minimal UX friction. No Cloudflare, phone verification, fingerprinting, or admin approval — overkill for a 4-hour event.

---

## Technical Approach

### Architecture

```
Sign-up page (email or Google OAuth)
  │
  ├─ Invite code field required (validated server-side)
  │   └─ Invalid → error, block sign-up
  │
  ├─ Email path: validate code → supabase.auth.signUp()
  │
  ├─ OAuth path: validate code → store in cookie → supabase.auth.signInWithOAuth()
  │   └─ Callback route: read cookie → set app_metadata.invite_verified = true
  │
  └─ Dashboard layout: check app_metadata.invite_verified
      └─ Unverified → redirect to /auth/sign-up

POST /api/ai-videos
  │
  ├─ Check app_metadata.invite_verified (if HACKATHON_INVITE_CODE set)
  │   └─ Unverified → 403
  │
  ├─ Prompt blocklist check (~200 keywords, pre-compiled regex)
  │   └─ Match → 400
  │
  ├─ Existing checks (rate limit, concurrency, queue)
  │
  └─ BytePlus submission

Budget circuit breaker (cron or DB trigger)
  │
  └─ If hourly spend > threshold → pause new submissions
```

---

## Implementation Phases

### Phase 1: Invite Code Gate

**Files to modify:**
- `src/app/auth/sign-up/page.tsx` — add invite code field, validate before signup/OAuth
- `src/app/auth/callback/route.ts` — read invite cookie, set `app_metadata` via admin API
- `src/app/dashboard/layout.tsx` — check `app_metadata.invite_verified`
- `src/app/api/ai-videos/route.ts` — check `app_metadata.invite_verified` (API-level gate)

**New files:**
- `src/app/api/auth/verify-invite-code/route.ts` — server-side code validation

**How it works:**

1. **Sign-up page:** Add "Event Code" text input above the sign-up form. Both email/password and Google OAuth paths require it.

2. **Email/password flow:** Before `supabase.auth.signUp()`, call `POST /api/auth/verify-invite-code`. If invalid → show error, block sign-up. If valid → proceed with sign-up, passing the invite code in `options.data` (user_metadata). Then in the email confirmation callback route, read `user.user_metadata.invite_code`, re-validate it server-side, and set `app_metadata.invite_verified = true` via admin API. Alternatively (simpler if email confirmation is disabled): after `signUp()` returns successfully, immediately call a second API route that uses `serviceClient.auth.admin.updateUserById()` to set `app_metadata.invite_verified = true`.

3. **Google OAuth flow:** Before initiating OAuth, validate the invite code via the same API route. If valid, store a short-lived HttpOnly cookie (`hackathon_invite_verified=true`, 600s TTL, secure, sameSite=lax). Initiate OAuth. In `/auth/callback/route.ts`, read the cookie. If present, set `app_metadata` via service client:

```typescript
// src/app/auth/callback/route.ts — add after exchangeCodeForSession
const inviteCookie = request.cookies.get('hackathon_invite_verified');
if (inviteCookie?.value === 'true' && process.env.HACKATHON_INVITE_CODE) {
  const serviceClient = await createServiceClient();
  await serviceClient.auth.admin.updateUserById(user.id, {
    app_metadata: { invite_verified: true }
  });
  // Clear the cookie
  response.cookies.delete('hackathon_invite_verified');
}
```

4. **Dashboard gate:** In `src/app/dashboard/layout.tsx`, check `user.app_metadata?.invite_verified`. If not verified and `HACKATHON_INVITE_CODE` is set, redirect to `/auth/sign-up`.

5. **API route gate:** In `POST /api/ai-videos/route.ts` (and any other budget-consuming route), add the same check. This prevents curl/Postman bypass:

```typescript
// Use the `user` already fetched by the existing auth check in this route
if (process.env.HACKATHON_INVITE_CODE) {
  if (!user?.app_metadata?.invite_verified) {
    return NextResponse.json({ error: 'Account not verified for this event' }, { status: 403 });
  }
}
```

6. **Disable gate:** If `HACKATHON_INVITE_CODE` env var is unset or empty, skip ALL invite code checks. This is the off-switch post-event.

**API route:**

```
POST /api/auth/verify-invite-code
Body: { code: string }
Response: 200 OK | 403 Invalid code
```

**Invite code validation (hardened):**

```typescript
// src/app/api/auth/verify-invite-code/route.ts

// Validate at module load, not per-request
const INVITE_CODE = process.env.HACKATHON_INVITE_CODE?.trim().toUpperCase();

export async function POST(req: Request) {
  if (!INVITE_CODE) {
    // Gate disabled — allow all
    return NextResponse.json({ ok: true });
  }

  const { code } = await req.json();
  if (typeof code !== 'string') {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const normalised = code.trim().toUpperCase();
  if (normalised !== INVITE_CODE) {
    return NextResponse.json({ error: 'Invalid event code' }, { status: 403 });
  }

  // Set cookie for OAuth flow (will be read in callback)
  const response = NextResponse.json({ ok: true });
  response.cookies.set('hackathon_invite_verified', 'true', {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    maxAge: 600, // 10 minutes — enough for OAuth round-trip
    path: '/',
  });
  return response;
}
```

### Research Insights (Phase 1)

**Critical: Why `app_metadata` not `user_metadata`**
- `user_metadata` is writable by any authenticated user via `supabase.auth.updateUser()`
- An attacker could bypass the entire invite gate with one browser console call
- `app_metadata` requires the service role key — only your server can write it
- Reading `app_metadata` from JWT in middleware/layout has zero extra network cost
- Source: Supabase docs, confirmed by all 4 security-focused review agents

**Why no separate verify-invite page:**
- Architecture review found it adds unnecessary complexity (extra redirect, race conditions)
- The OAuth callback route (`/auth/callback/route.ts`) is already a server-side handler — it's the natural place to set `app_metadata`
- A client-side verify page creates a window where the account exists but is unverified
- Pre-collecting the code on the sign-up page + cookie-passing to callback is cleaner

**Edge case — returning users:**
- Users who already have `app_metadata.invite_verified = true` skip the check
- The callback route should check before writing: `if (!user.app_metadata?.invite_verified)`
- Prevents unnecessary admin API calls on every OAuth login

**New env var:**
- `HACKATHON_INVITE_CODE` — e.g., `A47HACK2026`. Case-insensitive, whitespace-trimmed.

**Acceptance criteria:**
- [ ] Email/password sign-up requires valid invite code before account creation
- [ ] Google OAuth collects invite code before initiating OAuth redirect
- [ ] Invite verification stored in `app_metadata` (NOT `user_metadata`)
- [ ] Dashboard layout redirects unverified users to `/auth/sign-up`
- [ ] `POST /api/ai-videos` returns 403 for unverified users (API-level gate)
- [ ] Invalid code shows clear error message
- [ ] Missing/empty env var disables the gate entirely (graceful off-switch)
- [ ] Existing users with `invite_verified: true` in `app_metadata` skip the check
- [ ] OAuth invite cookie is HttpOnly, secure, sameSite=lax, 600s TTL

---

### Phase 2: Prompt Blocklist

**New files:**
- `src/lib/ai/prompt-blocklist.ts` — blocklist data + checking function

**Files to modify:**
- `src/app/api/ai-videos/route.ts` — add blocklist check before BytePlus submission

**Implementation (pre-compiled, hardened):**

```typescript
// src/lib/ai/prompt-blocklist.ts

function escapeRegex(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BLOCKED_TERMS: readonly string[] = [
  // NSFW
  'porn', 'xxx', 'nude', 'naked', 'hentai', 'nsfw',
  // Child safety (BytePlus is extremely strict here)
  'child abuse', 'underage', 'pedophile',
  // Violence
  'murder', 'torture', 'gore', 'beheading', 'dismember',
  // Illegal
  'bomb making', 'drug manufacturing',
  // Deepfake / impersonation
  'deepfake', 'face swap', 'voice clone',
  // Expand to ~50-100 terms per category during implementation.
  // These 18 terms are the minimum viable blocklist — add more as needed.
] as const;

// Pre-compiled ONCE at module load — NOT per request
// Single alternation regex: O(1) compilation, O(m) matching per call
const BLOCKLIST_REGEX = new RegExp(
  `\\b(${BLOCKED_TERMS.map(escapeRegex).join('|')})\\b`,
  'i'
);

type BlocklistResult =
  | { blocked: false }
  | { blocked: true; matchedTerm: string };

export function checkPromptBlocklist(prompt: string): BlocklistResult {
  if (typeof prompt !== 'string' || prompt.length === 0) {
    return { blocked: false };
  }

  const match = prompt.match(BLOCKLIST_REGEX);
  if (match) {
    return { blocked: true, matchedTerm: match[1] };
  }

  return { blocked: false };
}
```

**Integration point in `route.ts`:** After prompt length validation (line ~84), before model validation (line ~91):

```typescript
const blocklistResult = checkPromptBlocklist(prompt);
if (blocklistResult.blocked) {
  console.warn('[BLOCKLIST]', { userId: user.id, timestamp: new Date().toISOString() });
  return NextResponse.json(
    { error: 'Prompt contains prohibited content' },
    { status: 400 }
  );
}
```

**Also check `negativePrompt`** if provided — same function, same rejection.

### Research Insights (Phase 2)

**Why pre-compiled single regex (from Performance Oracle + TypeScript Reviewer):**
- Original plan compiled `new RegExp()` 200 times per API call = 10,000 compilations/min at peak
- Single alternation regex: `term1|term2|...|term200` compiled once at module load
- The JS regex engine builds an NFA/DFA that short-circuits on first match
- ~99% reduction in per-call CPU overhead

**Why `matchedTerm` in the return type but NOT in the API response:**
- Return the matched term internally for audit logging
- API response stays generic: "Prompt contains prohibited content" (no term leakage)
- Log only `{ userId, timestamp }` — NOT the prompt (privacy) or matched term (prevents reverse-engineering)

**`escapeRegex` is critical (from TypeScript Reviewer):**
- Without it, terms containing regex metacharacters (`.`, `*`, `+`, `(`) cause `SyntaxError` or catastrophic backtracking
- The `escapeRegex` function above covers all standard metacharacters
- If a future maintainer adds `c++` to the blocklist without escaping, it becomes a malformed pattern

**Word boundary (`\b`) limitations:**
- Works correctly for ASCII English terms (sufficient for hackathon)
- Does NOT handle Unicode word boundaries — `\b` only matches `[a-zA-Z0-9_]` boundaries
- For a 4-hour English-language event, this is acceptable
- BytePlus has its own content filters as a second layer

**Matching rules:**
- Case-insensitive
- Word-boundary matching (`\b...\b`) — prevents "skill" matching "kill"
- No obfuscation handling (YAGNI — BytePlus filters as backup)
- Generic error message (doesn't reveal which term matched)

**Acceptance criteria:**
- [ ] Blocklist regex pre-compiled at module load (NOT per request)
- [ ] `escapeRegex` applied to all terms
- [ ] Blocked terms return 400 before reaching BytePlus API
- [ ] Word-boundary matching (no false positives on "skill", "therapist", etc.)
- [ ] Negative prompt also checked
- [ ] Generic error message (no term leakage)
- [ ] ~200 terms covering NSFW, violence, child safety, illegal, deepfake categories
- [ ] Blocked attempts logged (user ID + timestamp only)

---

### Phase 3: Credit Reduction + Budget Circuit Breaker

**Files to modify:**
- `src/app/api/credits/route.ts` — change `balance: 1000` → configurable (line 27)
- `src/app/dashboard/layout.tsx` — change `balance: 1000` → configurable (line 36)

**CRITICAL: Two files must change (from Data Integrity Guardian):**

The credits lazy-init exists in TWO separate code paths:
1. `src/app/api/credits/route.ts` line 27 — `balance: 1000`
2. `src/app/dashboard/layout.tsx` line 36 — `balance: 1000`

If only one is changed, users initialized via the other path get a different balance.

**Implementation:**

```typescript
// src/lib/constants.ts (or inline in both files)
function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const parsed = parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed <= 0) {
    throw new Error(
      `Invalid INITIAL_CREDIT_BALANCE: "${raw}". Expected a positive integer.`
    );
  }
  return parsed;
}

export const INITIAL_CREDIT_BALANCE = parsePositiveInt(
  process.env.INITIAL_CREDIT_BALANCE,
  240
);
```

Use `INITIAL_CREDIT_BALANCE` in both `route.ts` and `layout.tsx`.

**Budget circuit breaker:**

Add a simple hourly spend check to `POST /api/ai-videos/route.ts` before submission:

```typescript
// In POST handler, after rate limit check:
async function checkGlobalSpendRate(supabase: SupabaseClient): Promise<boolean> {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await supabase
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .gte('created_at', oneHourAgo)
    .neq('status', 'cancelled');

  const MAX_HOURLY_GLOBAL = parseInt(process.env.MAX_HOURLY_GLOBAL_VIDEOS || '500', 10);
  return (count ?? 0) < MAX_HOURLY_GLOBAL;
}
```

If the hourly global count exceeds the threshold, return 429 with "Platform at capacity. Please try again shortly."

### Research Insights (Phase 3)

**Why `parsePositiveInt` (from TypeScript Reviewer):**
- `parseInt('240abc', 10)` silently returns 240 — masks env var typos
- `parseInt('two-forty', 10)` returns `NaN` — would insert `NaN` into Supabase
- `parseInt('-100', 10)` returns -100 — negative credit balance
- The guard throws at startup with a clear message rather than propagating bad config

**Why budget circuit breaker (from Security Sentinel):**
- If ANY bypass is found and exploited, there's no mechanism to detect runaway spending
- By the time a human notices, significant budget could be consumed
- A simple hourly count query is cheap (indexed) and provides a global safety net
- Threshold of 500/hr = ~8.3/min across all users. At 240 credits per user, this allows ~40 users to fully exhaust their credits per hour, which is reasonable

**Existing users unaffected:**
- Users who already have a credits row keep their current balance
- Only new users (no row yet) get 240
- Team accounts created during development already have rows

**New env vars:**
- `INITIAL_CREDIT_BALANCE` — default `240`. Set to `1000` for non-hackathon environments.
- `MAX_HOURLY_GLOBAL_VIDEOS` — default `500`. Global hourly circuit breaker.

**Acceptance criteria:**
- [ ] New users get 240 credits (not 1000)
- [ ] BOTH `route.ts` AND `layout.tsx` use the same configurable value
- [ ] `parseInt` failure throws at startup (not silently propagates)
- [ ] Existing users' balances unchanged
- [ ] Configurable via env var, default 240
- [ ] Budget circuit breaker halts submissions when hourly global count exceeds threshold
- [ ] Circuit breaker returns 429 with user-friendly message

---

## Why Fingerprinting Was Removed (Phase 2 from original plan)

The simplicity and security reviews both recommended dropping fingerprinting:

1. **Client-generated fingerprints are trivially spoofable** — any attacker can intercept the request and send a random UUID. The UNIQUE constraint only enforces uniqueness of whatever string the client sends.
2. **The "graceful fallback" is a bypass** — blocking FingerprintJS (ad blocker, NoScript) disables the control on demand.
3. **YAGNI for 240 credits** — the invite code + reduced credits makes multi-accounting unattractive. Creating a second Google account for 240 more credits is significant effort for marginal gain.
4. **~150 LOC not written** — no npm dependency, no DB migration, no `FINGERPRINT_SALT` env var, no race condition handling, no false-positive risk on shared devices.
5. **Saves ~3 hours** — better spent on the circuit breaker or stress testing.

---

## Optional: DDoS & Abuse Protection (Dashboard Config Only)

No code changes needed — all configured via dashboards. ~35 minutes total.

### 1. Supabase Turnstile on Auth (~5 min, $0)

**Where:** Supabase Dashboard → Auth → Bot and Abuse Protection → Enable Turnstile

Cloudflare Turnstile runs a silent browser challenge (no puzzle for real users). Blocks automated sign-up/sign-in attempts. Zero code changes — Supabase injects it into the auth flow automatically.

### 2. Vercel WAF Rate Limiting Rules (~20 min, $0)

**Where:** Vercel Dashboard → Firewall → Create Rule

| Route Pattern | Limit | Action |
|---|---|---|
| `/api/ai-videos*` | 20 req/60s per IP | Rate Limit (429) |
| `/api/auth*` | 30 req/60s per IP | Rate Limit (429) |
| All routes (fallback) | 500 req/60s per IP | Rate Limit (429) |

**Deployment strategy:**
1. Create rules with "Log" action 48+ hours before event
2. Monitor logs for false positives (especially from venue WiFi NAT)
3. Switch to "Rate Limit" action day before event

**NAT caveat:** 600 participants behind venue WiFi share ~2-5 public IPs. These limits are intentionally generous. Per-user ID limits (already built into the app) are the real protection — immune to NAT.

**Vercel Pro includes:** 40 rules/project, 1M allowed requests/month (600 users × 4 hours = well within limit).

### 3. Supabase Auth Rate Limits (~10 min, $0)

**Where:** Supabase Dashboard → Auth → Rate Limits

- Set OTP/magic link email sends to low hourly limit
- Keep sign-in bucket at default (30 requests)

**Note:** Known enforcement bug as of Jan 2026 ([GitHub #41947](https://github.com/supabase/supabase/issues/41947)). Treat as defence-in-depth, not sole protection.

### What NOT to Add

| Option | Why Not |
|---|---|
| Cloudflare proxy mode | Vercel explicitly warns against it — breaks native bot detection, edge optimizations, and Firewall products |
| Edge Middleware + Upstash Redis | WAF handles the same use case via dashboard; extra npm dep + Redis instance for marginal gain |
| IP-based app-level rate limiting | Venue WiFi NAT = shared IPs = false positives on legitimate users |

### Acceptance Criteria (Optional Phase)

- [ ] Turnstile enabled on Supabase Auth (dashboard toggle)
- [ ] Vercel WAF rules created for `/api/ai-videos*`, `/api/auth*`, and fallback
- [ ] WAF rules tested in "Log" mode, then switched to "Rate Limit" before event
- [ ] Supabase auth rate limits explicitly configured

---

## Dependencies & Prerequisites

| Dependency | Owner | Status |
|---|---|---|
| `HACKATHON_INVITE_CODE` env var in Vercel | Andre | To set before March 28 |
| `INITIAL_CREDIT_BALANCE=240` env var in Vercel | Andre | To set before March 28 |
| `MAX_HOURLY_GLOBAL_VIDEOS=500` env var in Vercel | Andre | To set before March 28 |
| Supabase spend cap disabled | Andre | Dashboard setting |
| Supabase Turnstile enabled (optional) | Andre/Ken | Dashboard toggle |
| Vercel WAF rules configured (optional) | Andre/Ken | Dashboard config |
| Supabase auth rate limits set (optional) | Andre/Ken | Dashboard config |

No new npm dependencies. No new database tables or migrations.

---

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Invite code leaked publicly | Medium | Medium | Reduced credits (240) limit damage. Can rotate code via env var + redeploy (~2 min) |
| Direct Supabase Auth API bypass | Low | High | API route checks `app_metadata` directly — even bypassing middleware, the API rejects unverified users |
| `app_metadata` manipulation | Near-zero | High | `app_metadata` requires service role key — users cannot modify it |
| Blocklist false positive | Medium | Low | Word-boundary matching reduces this. Users can rephrase. BytePlus filters as backup |
| Budget runaway (bypass found) | Low | Critical | Circuit breaker halts at 500/hr threshold automatically |
| Stale JWT after invite verification | Medium | Low | Layout uses `getUser()` which refreshes session. Stale token at most causes one redirect cycle |

---

## New Environment Variables Summary

| Variable | Example | Required | Default |
|---|---|---|---|
| `HACKATHON_INVITE_CODE` | `A47HACK2026` | No (gate disabled if unset) | — |
| `INITIAL_CREDIT_BALANCE` | `240` | No | `240` |
| `MAX_HOURLY_GLOBAL_VIDEOS` | `500` | No | `500` |

---

## Estimated Effort

| Phase | Effort | Priority |
|---|---|---|
| Phase 1: Invite code gate (sign-up + callback + layout + API) | ~3 hours | P1 |
| Phase 2: Prompt blocklist (pre-compiled) | ~1.5 hours | P1 |
| Phase 3: Credit reduction (2 files) + circuit breaker | ~30 min | P1 |
| Optional: DDoS protection (Turnstile + WAF + auth limits) | ~35 min | P2 |
| **Total (required)** | **~5 hours** | |
| **Total (with optional DDoS)** | **~5.5 hours** | |

---

## References

- Brainstorm: [2026-03-17-hackathon-security-hardening-brainstorm.md](../brainstorms/2026-03-17-hackathon-security-hardening-brainstorm.md)
- Hackathon doc: [hackathon.md](../hackathon.md)
- Existing credits route: [src/app/api/credits/route.ts](../../src/app/api/credits/route.ts)
- Existing credits init in layout: [src/app/dashboard/layout.tsx](../../src/app/dashboard/layout.tsx)
- Sign-up page: [src/app/auth/sign-up/page.tsx](../../src/app/auth/sign-up/page.tsx)
- OAuth callback: [src/app/auth/callback/route.ts](../../src/app/auth/callback/route.ts)
- AI video POST: [src/app/api/ai-videos/route.ts](../../src/app/api/ai-videos/route.ts)
- Supabase app_metadata docs: https://supabase.com/docs/guides/auth/managing-user-data
- Supabase admin API: https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid
- Atomic credit system learnings: [docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md](../solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md)
- Missing credits rows learnings: [docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md](../solutions/database-issues/missing-credits-rows-signup-initialization-gap.md)
