---
title: "feat: Add Google OAuth Sign-In"
type: feat
status: active
date: 2026-03-10
origin: docs/brainstorms/2026-03-10-google-oauth-signin-brainstorm.md
---

# feat: Add Google OAuth Sign-In

## Overview

Add "Sign in with Google" as an authentication option alongside the existing email/password flow. The Google buttons already exist in the UI but are not wired up — this plan covers wiring them, configuring external services, and handling edge cases discovered during SpecFlow analysis.

## Problem Statement / Motivation

Users currently must create an email/password account to use the platform. Google OAuth provides a frictionless one-click sign-up/sign-in experience, reducing registration drop-off and simplifying repeat logins. (See brainstorm: `docs/brainstorms/2026-03-10-google-oauth-signin-brainstorm.md`)

## Proposed Solution

Wire the existing Google buttons to `supabase.auth.signInWithOAuth({ provider: 'google' })`. The `/auth/callback` route already handles PKCE code exchange, and the `handle_new_user()` DB trigger auto-creates publisher records. Minimal code changes — most work is external configuration.

## Implementation Steps

### Step 0: External Configuration (Manual — Not Code)

**Google Cloud Console** (existing project):

1. Go to [Google Cloud Console](https://console.cloud.google.com/) → select existing project (same one used for YouTube OAuth)
2. **OAuth consent screen** (if not already configured):
   - APIs & Services → OAuth consent screen
   - User type: External
   - App name: "A47 Media Workbench"
   - User support email: your email
   - Authorized domains: `supabase.co`
   - Scopes: `email`, `profile` (defaults)
   - Publish or leave in Testing mode
3. **Create OAuth credentials**:
   - APIs & Services → Credentials → Create Credentials → OAuth client ID
   - Application type: Web application
   - Name: "A47 Media Workbench - Auth"
   - Authorized JavaScript origins:
     - `http://localhost:3000`
     - `https://a47-newsroom-platform-andre.vercel.app` (or custom domain)
   - Authorized redirect URIs:
     - `https://cfsktcwxalknmohpuocg.supabase.co/auth/v1/callback`
   - Copy **Client ID** and **Client Secret**

**Supabase Dashboard**:

1. Project Settings → Authentication → Providers → Google
2. Enable Google provider
3. Paste Client ID and Client Secret
4. Under Authentication → URL Configuration → Redirect URLs, add:
   - `http://localhost:3000/auth/callback`
   - `https://a47-newsroom-platform-andre.vercel.app/auth/callback`
5. **Verify "Link by email" is enabled** under Authentication → Providers (general settings) — this ensures existing email/password users who sign in with Google (same email) get their accounts linked, not duplicated

### Step 1: Wire Google Buttons

**Files**: `src/app/auth/login/page.tsx`, `src/app/auth/sign-up/page.tsx`

Add `handleGoogleSignIn` function and attach to existing Google buttons:

```typescript
const handleGoogleSignIn = async () => {
  setError('')
  setLoading(true)
  const supabase = createClient()
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${window.location.origin}/auth/callback`,
    },
  })
  if (error) {
    setError(error.message)
    setLoading(false)
  }
  // On success, browser navigates to Google — no further client code runs
}
```

Add `onClick={handleGoogleSignIn}` to the existing `<Button>` elements (login ~line 83, sign-up ~line 134).

### Step 2: Handle OAuth Errors in Callback

**File**: `src/app/auth/callback/route.ts`

Currently, when OAuth fails (user cancels, token error, state mismatch), the route silently redirects to `/auth/login` with no feedback.

Update to read `error` and `error_description` from query params and forward them:

```typescript
const error = searchParams.get('error')
const errorDescription = searchParams.get('error_description')

if (error) {
  const errorMessage = errorDescription || 'Authentication failed. Please try again.'
  return NextResponse.redirect(
    new URL(`/auth/login?error=${encodeURIComponent(errorMessage)}`, origin)
  )
}
```

**File**: `src/app/auth/login/page.tsx`

Read `?error=` from `searchParams` and display in the existing error banner (the page already handles `?reset=success` via `useSearchParams`).

### Step 3: Fix Display Name for Google Users

Google OAuth populates `user_metadata.full_name`, not `display_name` (which email/password signup uses). Two places read only `display_name`:

**File**: `src/app/dashboard/page.tsx` (~line 140)
```typescript
// Before:
user?.user_metadata?.display_name || user?.email?.split('@')[0]
// After:
user?.user_metadata?.display_name || user?.user_metadata?.full_name || user?.email?.split('@')[0]
```

**File**: `src/components/dashboard/DashboardHeader.tsx` (~line 54)
```typescript
// Same change as above
```

### Step 4: Update `handle_new_user()` Trigger

The DB trigger creates publisher records but only reads `display_name`. Update to also check `full_name` (Google's field):

```sql
-- Run in Supabase SQL Editor
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public.publishers (id, display_name)
  VALUES (
    NEW.id,
    COALESCE(
      NEW.raw_user_meta_data ->> 'display_name',
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.email
    )
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
```

### Step 5: Hide Change Password for Google-Only Users

**File**: `src/components/settings/SettingsForm.tsx` (~line 921)

Google-only users have no password. Conditionally hide the Change Password section:

```typescript
const hasPasswordIdentity = user?.identities?.some(
  (i: { provider: string }) => i.provider === 'email'
)
// Only render ChangePasswordModal when hasPasswordIdentity is true
```

## Technical Considerations

- **Account linking**: Supabase's "Link by email" setting must be enabled. If disabled, a returning email/password user signing in with Google creates a duplicate account and orphans all their content. Verify this in the Supabase dashboard before deploying.
- **No middleware currently active**: `src/proxy.ts` was renamed from `middleware.ts` — route protection at the middleware level is a separate issue. API routes have their own `getUser()` checks. OAuth sessions will work correctly without middleware.
- **Credits initialization**: Already handled by lazy-init in `src/app/dashboard/layout.tsx` (PGRST116 → auto-create with service client). No changes needed.
- **Publishers table gotcha**: Always use `.eq('id', user.id)`, never `.eq('publisher_id', user.id)`. (See `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`)

## Acceptance Criteria

- [ ] Google OAuth credentials configured in GCP Console *(manual — see Step 0)*
- [ ] Google provider enabled in Supabase with correct Client ID/Secret *(manual — see Step 0)*
- [ ] "Link by email" verified as enabled in Supabase auth settings *(manual — see Step 0)*
- [x] Google buttons on login and sign-up pages call `signInWithOAuth`
- [x] New Google user lands on `/dashboard` with correct display name
- [ ] Existing email/password user can sign in with Google (same email) — accounts linked *(QA after config)*
- [x] OAuth error/cancel shows error message on login page (not silent redirect)
- [ ] `handle_new_user()` trigger uses `full_name` fallback for Google users *(manual SQL — see Step 4)*
- [x] Change Password hidden for Google-only users in Settings
- [ ] Publisher + credits rows created correctly for new Google users *(QA after config)*

## Files Changed

| File | Change |
|------|--------|
| `src/app/auth/login/page.tsx` | Add `handleGoogleSignIn` onClick + read `?error=` param |
| `src/app/auth/sign-up/page.tsx` | Add `handleGoogleSignIn` onClick |
| `src/app/auth/callback/route.ts` | Forward OAuth error/error_description to login |
| `src/app/dashboard/page.tsx` | Add `full_name` fallback for display name |
| `src/components/dashboard/DashboardHeader.tsx` | Add `full_name` fallback for display name |
| `src/components/settings/SettingsForm.tsx` | Conditionally hide ChangePasswordModal |
| Supabase SQL (migration) | Update `handle_new_user()` trigger |

## Out of Scope (Deferred)

- Other OAuth providers (Apple, GitHub, etc.)
- Middleware restoration (`proxy.ts` → `middleware.ts`) — separate issue
- Post-OAuth redirect to original destination (storing `next` in sessionStorage)
- Forgot Password flow for Google-only users (works but confusing — low priority)
- Avatar/initials logic for multi-word names
- Styling consistency on forgot-password/reset-password pages

## Sources & References

- **Origin brainstorm**: [docs/brainstorms/2026-03-10-google-oauth-signin-brainstorm.md](docs/brainstorms/2026-03-10-google-oauth-signin-brainstorm.md) — Key decisions: auto-create accounts, enable account linking, reuse existing GCP project, no new UI needed
- Institutional learning: `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md`
- Institutional learning: `docs/solutions/database-issues/missing-credits-rows-signup-initialization-gap.md`
- Institutional learning: `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`
