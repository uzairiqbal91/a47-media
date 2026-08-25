---
title: "ENG-28: www/apex host split bounced payers to /auth/login after Stripe Checkout"
category: integration-issues
date: 2026-07-22
module: Checkout / Authentication Middleware
problem_type: integration_issue
component: authentication
related_components:
  - payments
  - middleware
severity: high
symptoms:
  - "User pays on www.a47media.com, is returned by Stripe to apex, and middleware bounces them to /auth/login despite the successful payment"
  - "Credits are granted by the webhook but the user cannot see them — they appear logged out on the return host"
  - "Reproduced only for users on the www host; apex (a47media.com) checkouts returned correctly"
  - "Any cross-host navigation between www.a47media.com and a47media.com makes the session appear lost"
root_cause: config_error
resolution_type: code_fix
tags:
  - stripe
  - checkout
  - www-apex-canonicalization
  - supabase-auth-cookies
  - host-header
  - middleware-redirect
  - open-redirect
  - vercel-env-vars
---

# ENG-28: www/apex host split bounced payers to /auth/login after Stripe Checkout

## Problem

`POST /api/checkout/session` built Stripe `success_url`/`cancel_url` from a fixed `NEXT_PUBLIC_SITE_URL` while both `www.a47media.com` and `a47media.com` were served with no canonical redirect; because Supabase auth cookies are host-only, a user who paid while browsing www was returned to apex — a host whose cookie jar has no session — and middleware bounced them to `/auth/login` instead of the billing page showing their new credits.

## Symptoms

- After a successful Stripe payment started on `www.a47media.com`, the success redirect landed on `https://a47media.com/dashboard/settings?tab=billing&success=true`, where middleware found no session cookie and redirected to `/auth/login`. The user appeared logged out at the exact moment they had just paid.
- The credits **were** granted — the Stripe webhook is server-to-server and succeeded independently of the browser redirect — so the report shape was "paid but no credits visible," which was actually "paid but session split across hosts."
- More generally, any cross-host navigation (www ↔ apex) made the user appear logged out. Checkout was merely the sharpest edge, because Stripe's hosted page forces a server-chosen return URL and therefore forced the host switch at the worst possible moment.
- This was the second same-shaped incident in this file: the March 2026 incident ([stripe-checkout-credit-purchase-integration.md](./stripe-checkout-credit-purchase-integration.md), "Stripe Redirect to Wrong Domain") had `VERCEL_URL` (a `*.vercel.app` deployment host) playing the wrong-host role instead of the www/apex pair.

## What Didn't Work

### (a) The March 2026 fix — pinning `NEXT_PUBLIC_SITE_URL` — was necessary but not sufficient

The March fix set `NEXT_PUBLIC_SITE_URL=https://www.a47media.com` (the custom domain, then www) as a Vercel env var so `getSiteUrl()` would stop falling back to the deployment-specific `VERCEL_URL` (predecessor doc, "Issues Encountered During Deployment" #2 and #3). That cured the vercel.app incident but left the underlying geometry untouched: the function still returned **one fixed host for all users**, and both www and apex were still both served. Whichever single host the env var names, users browsing the *other* host lose their session on return — pinning to www stranded apex browsers just as the later apex value would have stranded www browsers. The fix treated the symptom (wrong fallback host) rather than the cause (a fixed host at all, with two live hosts and host-only cookies).

### (b) Review hypothesis: "the middleware 308 kills www-registered webhooks" (P1 — rejected at validation)

During the multi-agent review of PR #420, a validator raised a P1: the new middleware 308 on www would break any webhook registered against a www URL, because webhook senders do not follow POST redirects — a scar this repo already carries ([postforme-social-integration-webhook-svix-and-poller-fallback.md:115](./postforme-social-integration-webhook-svix-and-poller-fallback.md)). The hypothesis was **rejected at validation**, per the review session's probes, on two grounds:

1. The Vercel edge **already 308s all www traffic today** (the platform-level domain redirect), so any www-registered webhook was already broken before this PR — the feared regression pre-existed independently of the middleware change.
2. The Stripe webhook endpoint is **apex-registered**, and credit delivery was verified live after the env flip + redeploy.

The middleware block is currently shadowed by the platform redirect in prod (recorded in-tree at `src/middleware.ts:11-12`), so it changes nothing for webhooks today; it exists as the durable in-code owner of canonicalization if that platform config ever changes. A documentation test (`__tests__/middleware.test.ts`, "308s POSTs to www API paths too") pins the behavior so the webhook-sender constraint stays visible.

### (c) Review hypothesis: "`getSiteUrl` now trusts client-supplied Host headers" (host-header injection — closed)

Deriving the return origin from `x-forwarded-host`/`host` raises the obvious open-redirect question: can a caller send `Host: evil.com` and get a Stripe `success_url` pointing at evil.com? Closed at validation: per the review session's verification, Vercel's edge sets `x-forwarded-host` from the connection's actual Host and **overwrites client-supplied `x-forwarded-*` headers**, and unknown hosts never reach the function because Vercel only routes configured domains. The in-tree record of this guarantee lives in the helper's header comment (`src/lib/net/request-host.ts:12-15`), which also flags the portability caveat: any future non-Vercel ingress must make the same overwrite guarantee before these values are trusted for absolute URLs.

## Solution

Shipped in PR #420 (merged 2026-07-22; fix commit `b9bb4292` + review-hardening commit `c825f36f`). Five parts:

### 1. Checkout derives the return origin from the request's own host

Before (pre-PR):

```ts
function getSiteUrl(): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return 'http://localhost:3000'
}
```

After (`src/app/api/checkout/session/route.ts:8-25`):

```ts
function getSiteUrl(req: Request): string {
  const forwardedHost = getRequestHost(req.headers)
  if (forwardedHost) {
    const proto = req.headers.get('x-forwarded-proto') ??
      (forwardedHost.startsWith('localhost') || forwardedHost.startsWith('127.0.0.1') ? 'http' : 'https')
    return `${proto}://${forwardedHost}`
  }
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`
  return 'http://localhost:3000'
}
```

The request's own host wins because that is where the browser's cookie jar lives. Proto comes from `x-forwarded-proto`, defaulting to `http` on localhost/127.0.0.1 and `https` elsewhere (route.ts:18-19). The env chain remains, but only as the no-headers fallback. `success_url`/`cancel_url` are then built as `${siteUrl}/dashboard/settings?tab=billing&…` (route.ts:89-90).

### 2. Middleware 308: www → apex

`src/middleware.ts:16-23`, at the top of `middleware()` before any Supabase client work:

```ts
const host = getRequestHost(request.headers)
if (host === 'www.a47media.com') {
  const url = request.nextUrl.clone()
  url.protocol = 'https:'
  url.hostname = 'a47media.com'
  url.port = ''
  return NextResponse.redirect(url, 308)
}
```

Exact-host match only: no loop on apex, and preview / `*.vercel.app` / localhost hosts are untouched. Path and query are preserved.

### 3. Review hardening (commit `c825f36f`)

- **Shared `getRequestHost()`** extracted to `src/lib/net/request-host.ts:17-19`. The `x-forwarded-host ?? host` chain had been inlined twice (checkout route + middleware) and the two copies had **already diverged** within the same PR — one coalesced to `''`, the other stayed `string | null`. That is the exact failure mode `src/lib/net/public-base-url.ts:6-15` was created to kill ("It WAS two lines inlined twice, and the two copies disagreed"). One derivation, one null contract.
- **Clone-based redirect construction** replaced the original `new URL(request.nextUrl.pathname + request.nextUrl.search, 'https://a47media.com')`. Concatenating a pathname into `new URL(path, base)` is an open-redirect sink: a protocol-relative pathname like `//evil.com/x` is re-parsed as a scheme-relative URL and escapes the base host. Mutating a clone of `nextUrl` assigns host *after* parsing, so `//evil.com/x` stays a path on apex.
- **Stale comment corrected**: the original `getSiteUrl` comment asserted "both served with no canonical redirect" — no longer true once the middleware + Vercel domain redirect exist, so the comment now scopes the derivation to preview/localhost hosts and any host the user genuinely browses (route.ts:13-15).
- **`docs/MASTER-LENS-EXPORT-API.md` base URLs flipped www→apex** — Bearer clients following the doc would lose the `Authorization` header on the cross-host 308.

### 4. Tests (15) — including the fetch forbidden-host gotcha

`__tests__/api/checkout/session.test.ts` (8 tests): the header/proto/env-fallback matrix — `x-forwarded-host` + `x-forwarded-proto` used verbatim; `x-forwarded-host` preferred over `host`; `host` fallback with `https` default; localhost and 127.0.0.1 defaulting to `http`; and the `NEXT_PUBLIC_SITE_URL` → `VERCEL_URL` → `http://localhost:3000` fallback chain when no host headers are present.

`__tests__/middleware.test.ts` (7 tests): www 308 preserves path + query; redirect fires on an `x-forwarded-host`-only www request; POST to a www API path also 308s (documents current behavior — webhook senders must register on apex); the open-redirect regression (`//evil.com/x` stays a path on apex); and apex / vercel.app preview / localhost all pass through unredirected.

**The gotcha** (documented at `__tests__/middleware.test.ts:29-32`): `new Request(url)` and `new NextRequest(url)` do **not** populate the `host` header from the URL — `host` is a forbidden header name in fetch. Tests must pass it explicitly in the headers init (`req('https://www.a47media.com/x', { host: 'www.a47media.com' })`), which also mirrors what Vercel's edge actually sends. The checkout suite additionally constructs a plain `Request` rather than a `NextRequest` so the header set is exactly what the test declares (`__tests__/api/checkout/session.test.ts:56-59`). Without this, the env-fallback tests silently exercise the wrong branch (a URL-implied host would short-circuit the fallback chain) — or the www tests never fire at all.

### 5. Release completion: env flip + redeploy

`NEXT_PUBLIC_SITE_URL` and `PUBLIC_BASE_URL` were flipped from www to apex in Vercel, followed by a production redeploy. The redeploy is not optional: `NEXT_PUBLIC_*` values are inlined into the client bundle at build time, so an env change without a redeploy is a no-op — the same lesson as issue #3 in the March predecessor doc ("Vercel bakes env vars into the deployment at build time"). Env flip done; the live-purchase retest on both hosts was still pending at time of writing (auto memory [claude]).

## Why This Works

**Host-only cookies are the mechanism, not a detail.** Supabase auth cookies are scoped to the exact host that set them (asserted in-tree at `src/middleware.ts:7-9` and `src/app/api/checkout/session/route.ts:9-12`; the March doc's issue #2 observed the same from the `*.vercel.app` side). `www.a47media.com` and `a47media.com` are therefore two separate cookie jars. Any flow that moves the user across hosts mid-session — and Stripe's hosted checkout is exactly such a flow, since the return URL is chosen server-side — must either return the user to the host they started on or canonicalize so there is only one host. The fix does both.

**Request-host derivation returns users to their own cookie jar.** The checkout route cannot know which host the user is browsing from any env var — the only place that information exists is the request itself. `x-forwarded-host ?? host` is trustworthy on Vercel because the edge sets it from the connection's Host and overwrites client-supplied forwarding headers (`src/lib/net/request-host.ts:12-15`, verified by the review session). The env chain stays as a fallback for contexts with no request host, but it can no longer override the truth.

**Apex canonicalization prevents future splits instead of healing them one flow at a time.** Request-host derivation fixes checkout; the middleware 308 fixes the *class*. With one canonical host there is one cookie jar, and no future absolute-URL builder can accidentally strand a user on the wrong host. Matching only the exact `www.a47media.com` host keeps apex loop-free and leaves preview and localhost hosts alone — which is what keeps preview deployments and local dev usable.

**Clone-based construction removes the open-redirect sink.** `new URL('//evil.com/x', 'https://a47media.com')` yields `https://evil.com/x` — the WHATWG parser treats a leading `//` as protocol-relative and discards the base's host. With the clone, `url.hostname = 'a47media.com'` is an assignment *after* parsing, so the pathname string is never re-parsed as a URL: `//evil.com/x` remains a path on apex. The regression test asserts the security property directly on the parsed `Location` header (hostname is apex, pathname is `//evil.com/x`) rather than on string shape.

**The platform redirect and the middleware block coexist by shadowing.** Vercel's domain redirect fires at the edge before middleware, so in prod today the middleware rule is shadowed — www requests are already 308'd before the function sees them (per the review session's probe; the code records this at `src/middleware.ts:11-12`). That is deliberate: platform config is mutable and invisible to code review, so the durable owner of canonicalization lives in the repo. If the Vercel config is ever removed or changed, the middleware block becomes the active canonicalizer with zero gap.

## Prevention

- **(a) Any absolute URL built from request headers must go through the shared `getRequestHost()` helper** (`src/lib/net/request-host.ts`). Never inline `x-forwarded-host ?? host` again. The precedent is documented in `src/lib/net/public-base-url.ts:6-15` — "It WAS two lines inlined twice, and the two copies disagreed" — and it happened *again* here, within a single PR, before the helper was extracted. Two copies of any derivation that feeds a session- or security-relevant value will drift; the only fix that sticks is one derivation with one null contract.
- **(b) Never build redirect URLs by concatenating paths into `new URL(path, base)`.** Mutate a clone of `request.nextUrl` and assign protocol/hostname/port. Concatenation hands an attacker-influenceable string to the URL parser, and the parser's protocol-relative handling turns `//evil.com` pathnames into cross-origin redirects.
- **(c) Webhook/OAuth/callback registrations must use the canonical host.** Repo postmortem [postforme-social-integration-webhook-svix-and-poller-fallback.md:115](./postforme-social-integration-webhook-svix-and-poller-fallback.md): *"Webhook senders do not follow POST redirects. Always register the webhook URL against the same host the app serves on (check with `curl -sIL https://<host>/api/path`)."* (That doc predates the canonical-direction flip — it records apex 307-redirecting *to* www; the direction is now www → apex, the principle unchanged.) Docs count as registrations too: Bearer-token API documentation must use the canonical host, because clients lose the `Authorization` header on cross-host redirects (the MASTER-LENS-EXPORT-API.md fix in this PR).
- **(d) `NEXT_PUBLIC_*` env changes require a redeploy to take effect** — they are build-time inlined. Rotating the value in the Vercel dashboard changes nothing until a new deployment. (Third time this repo has paid this tax: the March Stripe key rotation, the postforme webhook-secret rotation, and now the canonical-host flip.)
- **(e) The host-header test gotcha**: `new Request(url)` / `new NextRequest(url)` do not populate the `host` header from the URL (forbidden header name). Pass `host` / `x-forwarded-host` explicitly in the headers init, and prefer a plain `Request` when testing a route typed `req: Request` so the header set is exactly what the test declares — otherwise fallback-chain tests silently test the wrong branch.
- **(f) Canonicalization release checklist** (the ENG-28 runbook): (1) verify the Stripe dashboard webhook endpoint is registered on the canonical host; (2) flip `NEXT_PUBLIC_SITE_URL` + `PUBLIC_BASE_URL` to the canonical host; (3) redeploy production (see (d)); (4) live-purchase smoke on **both** hosts — buy on www, confirm the 308 to apex lands authenticated and the credits appear; then buy on apex directly. Step 4 is the only one that proves the cookie-jar story end to end.

## Related Issues

- [stripe-checkout-credit-purchase-integration.md](./stripe-checkout-credit-purchase-integration.md) — March 2026 predecessor (the `VERCEL_URL`-fallback incident); its `NEXT_PUBLIC_SITE_URL=www` pin is now superseded by the apex canonicalization in this doc
- [postforme-social-integration-webhook-svix-and-poller-fallback.md](./postforme-social-integration-webhook-svix-and-poller-fallback.md) — webhook senders do not follow POST redirects
- [byteplus-stress-testing-webhook-concurrency-and-completion-tracking.md](./byteplus-stress-testing-webhook-concurrency-and-completion-tracking.md) — same `NEXT_PUBLIC_SITE_URL` family (empty-callback-URL failure mode)
- [env-var-naming-mismatch-vercel-drift.md](./env-var-naming-mismatch-vercel-drift.md) — Vercel env drift catalog
- [multi-agent-review-fork-pr-security-hardening.md](../code-review/multi-agent-review-fork-pr-security-hardening.md) — the inverse request-header-trust precedent (Origin header P1)
- PR #420 (merged 2026-07-22): fix commit `b9bb4292` + review-hardening commit `c825f36f`
