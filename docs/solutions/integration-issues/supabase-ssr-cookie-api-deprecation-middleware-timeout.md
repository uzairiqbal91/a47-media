---
title: "Supabase SSR v0.8.0 deprecated cookie API causes middleware timeout on Vercel edge runtime"
category: integration-issues
severity: critical
component: middleware
tags:
  - supabase-ssr
  - nextjs-16
  - vercel
  - edge-runtime
  - middleware-timeout
  - cookie-api
  - dependabot
  - cors
  - 504
  - MIDDLEWARE_INVOCATION_TIMEOUT
  - getAll-setAll
  - breaking-change
date_resolved: 2026-03-07
symptoms:
  - "504 GATEWAY_TIMEOUT on all pages (code: MIDDLEWARE_INVOCATION_TIMEOUT)"
  - "CORS errors on login page (downstream symptom of middleware timeout)"
  - "Site works in incognito but fails in normal browser"
  - "Site worked fine before Feb 20 Dependabot merges"
root_cause_summary: "@supabase/ssr v0.8.0 compatibility shim for deprecated get/set/remove cookie API performs 6+ sequential lookups per key, exceeding Vercel edge middleware timeout when session cookies exist"
---

# Supabase SSR v0.8.0 Deprecated Cookie API Causes Middleware Timeout

## Symptoms

- **Normal browser**: `504 GATEWAY_TIMEOUT` with code `MIDDLEWARE_INVOCATION_TIMEOUT` on all pages
- **Login page**: CORS errors to `cfsktcwxalknmohpuocg.supabase.co` with `net::ERR_FAILED`
- **Incognito**: Site loads fine
- **Timeline**: Started after Feb 20 Dependabot merges, surfaced consistently after Mar 6 redeployment

## Investigation Steps

1. **Browser console inspection** — Observed CORS errors to Supabase auth endpoint (`net::ERR_FAILED`). Initially suspected Supabase URL configuration.
2. **Supabase dashboard check** — Redirect URL config had old Vercel URLs and was missing `a47media.com`. Turned out to be a **red herring** — Supabase GoTrue allows CORS from any origin.
3. **`VITE_` env mapping in next.config.js** — Suspected the `VITE_SUPABASE_URL` → `NEXT_PUBLIC_SUPABASE_URL` mapping might produce `undefined`. Another **red herring** — this has been present since the first commit and works correctly.
4. **Middleware analysis** — `middleware.ts` calls `supabase.auth.getUser()` on every request, triggering cookie operations.
5. **Incognito vs normal browser** — Normal browser has session cookies that trigger expensive cookie parsing; incognito has none. This explained the behavioral difference.
6. **Second error screenshot** — Revealed `504 MIDDLEWARE_INVOCATION_TIMEOUT`, confirming middleware was timing out (not a CORS issue).
7. **Git history trace** — Dependabot bumped `@supabase/ssr` 0.1.0 → 0.8.0 (commit `013a5ae`) and `next` 14 → 16 (commit `c40b0ee`) on Feb 20, 2026.
8. **API compatibility check** — `@supabase/ssr` v0.8.0 uses new `getAll/setAll` cookie API; old `get/set/remove` is deprecated but shimmed.
9. **Runtime shim inspection** — The deprecated API shim in `node_modules/@supabase/ssr/dist/module/cookies.js` makes **6+ sequential `cookie.get()` calls per key hint** (scanning for chunked cookies).
10. **Timeout correlation** — Sequential cookie scanning + Supabase network call + Next.js 16's stricter edge timeout = `MIDDLEWARE_INVOCATION_TIMEOUT`.

## Root Cause Analysis

Two Dependabot upgrades landed on Feb 20, 2026:

| Commit | Change | Impact |
|--------|--------|--------|
| `013a5ae` | `@supabase/ssr` 0.1.0 → 0.8.0 | Deprecated `get/set/remove` cookie API |
| `c40b0ee` | `next` 14.2.35 → 16.1.6 | Stricter edge middleware timeout |

The middleware and server client code still used the deprecated `get`/`set`/`remove` cookie API. While `@supabase/ssr` v0.8.0 includes a backwards-compatibility shim, that shim:

1. Makes **6+ sequential `cookie.get()` calls per key hint** to scan for chunked cookies
2. The Supabase docs explicitly warn: *"difficult to use correctly and they do not cover important edge cases"*
3. Can cause *"random logouts, early session termination, or relying on garbage state"*

Every request hit the middleware → called `supabase.auth.getUser()` → triggered the slow shim path. The accumulated latency exceeded Next.js 16's edge middleware timeout → `504 MIDDLEWARE_INVOCATION_TIMEOUT`.

**Why CORS errors appeared on the login page**: The browser received a 504 timeout instead of proper CORS headers from the middleware, so Chrome reported it as a CORS failure. The actual Supabase auth request never executed.

**Why incognito worked**: No existing session cookies → no session to validate → `getUser()` returns null immediately without network call or chunked-cookie scanning.

## Working Solution

Updated 2 files from deprecated `get`/`set`/`remove` to `getAll`/`setAll` per `@supabase/ssr` v0.8.0 docs.

### `src/middleware.ts`

Before (deprecated — triggers slow 6+ sequential lookup shim):
```typescript
import { createServerClient, type CookieOptions } from '@supabase/ssr'

// In createServerClient options:
cookies: {
  get(name: string) {
    return request.cookies.get(name)?.value
  },
  set(name: string, value: string, options: CookieOptions) {
    request.cookies.set({ name, value, ...options })
    response = NextResponse.next({ request: { headers: request.headers } })
    response.cookies.set({ name, value, ...options })
  },
  remove(name: string, options: CookieOptions) {
    request.cookies.set({ name, value: '', ...options })
    response = NextResponse.next({ request: { headers: request.headers } })
    response.cookies.set({ name, value: '', ...options })
  },
}
```

After (new API — single bulk operation):
```typescript
import { createServerClient } from '@supabase/ssr'

// In createServerClient options:
cookies: {
  getAll() {
    return request.cookies.getAll()
  },
  setAll(cookiesToSet) {
    cookiesToSet.forEach(({ name, value }) =>
      request.cookies.set(name, value)
    )
    response = NextResponse.next({ request: { headers: request.headers } })
    cookiesToSet.forEach(({ name, value, options }) =>
      response.cookies.set(name, value, options)
    )
  },
}
```

### `src/lib/supabase/server.ts`

`createClient()` — same pattern:
```typescript
cookies: {
  getAll() {
    return cookieStore.getAll()
  },
  setAll(cookiesToSet) {
    try {
      cookiesToSet.forEach(({ name, value, options }) =>
        cookieStore.set(name, value, options)
      )
    } catch (error) {
      // Called from Server Component — ignored if middleware refreshes sessions
    }
  },
}
```

`createServiceClient()` — no-op cookies:
```typescript
cookies: {
  getAll() {
    return []
  },
  setAll() {},
}
```

### PR

- **PR #90**: https://github.com/andreteow/a47-newsroom-platform-andre/pull/90
- Branch: `fix/supabase-ssr-cookie-api` (off `upstream/main`)
- Files changed: `src/middleware.ts`, `src/lib/supabase/server.ts`

## What Didn't Work / Red Herrings

1. **Supabase redirect URL config** — Missing `a47media.com` from Supabase dashboard redirect URLs looked suspicious but was irrelevant. Redirect URLs only affect OAuth callback validation, not CORS on auth API endpoints.
2. **`VITE_` env variable mapping in next.config.js** — The `NEXT_PUBLIC_SUPABASE_URL: process.env.VITE_SUPABASE_URL` mapping was suspected of producing `undefined`, but has been present since the first commit and the error showed the real Supabase URL.
3. **Merge incident (commit `a8d56e0`)** — The earlier destructive merge was suspected but did not touch any auth-related files. It merely triggered a redeployment that surfaced the pre-existing middleware issue.

## Prevention Strategies

### Dependabot Configuration

Add to `.github/dependabot.yml`:
```yaml
version: 2
updates:
  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "weekly"
    # Block major version bumps for framework packages
    ignore:
      - dependency-name: "next"
        update-types: ["version-update:semver-major"]
      - dependency-name: "@supabase/*"
        update-types: ["version-update:semver-major"]
      - dependency-name: "react"
        update-types: ["version-update:semver-major"]
      - dependency-name: "react-dom"
        update-types: ["version-update:semver-major"]
```

Delete any auto-merge GitHub Action if one exists.

### Branch Protection

Enable on `main`:
- Require pull request before merging
- Require 1 approving review
- Require status checks: `build`, `typecheck`
- Add CODEOWNERS file requiring Ken/Andre approval for `package.json`, `middleware.ts`, `src/lib/supabase/`

### Post-Upgrade Checklist

- [ ] Read dependency CHANGELOG for every skipped version
- [ ] Search codebase for deprecated APIs mentioned in changelog
- [ ] `npx tsc --noEmit` — zero type errors
- [ ] `npm run build` — successful production build
- [ ] Manually test: login, middleware redirect, dashboard load
- [ ] For `@supabase/ssr`: verify `middleware.ts` cookie handling matches current API
- [ ] Monitor Vercel deployment logs for 15 minutes post-deploy

### Detection

- Add `/api/health` endpoint monitored by uptime service
- CI smoke test: start Next.js server, `curl` middleware-protected route, assert non-5xx
- Sentry or error tracking for server-side middleware failures
- Weekly Vercel Functions tab review for elevated 504s

## Related Documentation

- [`docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`](./byteplus-omnihuman-429-client-timeout-mismatch.md) — Similar timeout pattern (client timeout creates cascading failures)
- [`docs/solutions/integration-issues/fork-based-pr-merge-workflow-and-conflict-resolution.md`](./fork-based-pr-merge-workflow-and-conflict-resolution.md) — PR merge workflow and conflict handling
- [`docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`](../security-issues/inconsistent-error-sanitization-and-auth-guards.md) — Auth guard patterns for Supabase
- [`docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md`](../architecture-decisions/youtube-direct-posting-vercel-after-pattern.md) — Vercel serverless timeout patterns
- `@supabase/ssr` v0.8.0 migration: https://github.com/supabase/ssr/blob/main/CHANGELOG.md
