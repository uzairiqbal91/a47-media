# Brainstorm: Google OAuth Sign-In

**Date**: 2026-03-10
**Status**: Ready for planning

## What We're Building

Add "Sign in with Google" as an authentication option alongside the existing email/password flow. Users can sign up or log in with their Google account in one click. Existing email/password users can link their Google account for easier future logins (Supabase handles this automatically via email matching).

## Why This Approach

Google OAuth is the simplest social login to add because:
1. The Google sign-in buttons already exist in the UI (just not wired up)
2. The `/auth/callback` route already handles PKCE code exchange
3. Supabase's `handle_new_user()` trigger auto-creates `publishers` rows — works for OAuth signups too
4. Supabase handles account linking by email automatically when configured

## Scope

### In Scope
- Configure Google Cloud OAuth credentials (consent screen + client ID/secret)
- Enable Google provider in Supabase dashboard
- Wire existing Google buttons on login + sign-up pages to `signInWithOAuth()`
- Verify `/auth/callback` route handles OAuth redirects correctly
- Auto-create publisher record on first Google sign-in (already handled by DB trigger)
- Account linking for existing email/password users (Supabase default behavior)

### Out of Scope
- Other OAuth providers (Apple, GitHub, etc.)
- Custom onboarding flow for Google users
- Middleware changes (currently broken/renamed to proxy.ts — separate issue)

## Key Decisions

1. **Auto-create accounts**: First Google sign-in auto-creates user + publisher record, lands on `/dashboard`. No separate onboarding step.
2. **Account linking**: Enabled — if a user signs in with Google using the same email as an existing email/password account, Supabase links them.
3. **Use existing GCP project**: Reuse the Google Cloud project already set up for YouTube OAuth.
4. **No new UI needed**: The Google buttons already exist on both auth pages — just need onClick handlers.

## Implementation Overview (for /ce:plan)

### Part 1: External Configuration (Manual Steps)

**Google Cloud Console:**
1. Go to [Google Cloud Console](https://console.cloud.google.com/) > select existing project
2. APIs & Services > Credentials > Create Credentials > OAuth client ID
3. Application type: Web application
4. Name: "A47 Media Workbench"
5. Authorized JavaScript origins:
   - `http://localhost:3000` (dev)
   - `https://a47-newsroom-platform-andre.vercel.app` (prod, or custom domain)
6. Authorized redirect URIs:
   - `https://cfsktcwxalknmohpuocg.supabase.co/auth/v1/callback`
7. Copy the Client ID and Client Secret

**If OAuth consent screen not configured yet:**
1. APIs & Services > OAuth consent screen
2. User type: External
3. App name: "A47 Media Workbench"
4. User support email: your email
5. Authorized domains: `supabase.co`
6. Scopes: just `email` and `profile` (defaults)
7. Save (can stay in "Testing" mode for now, or publish for all Google users)

**Supabase Dashboard:**
1. Go to Project Settings > Authentication > Providers
2. Enable Google
3. Paste the Client ID and Client Secret from GCP
4. Save

### Part 2: Code Changes (Minimal)

1. **Login page** (`src/app/auth/login/page.tsx`): Add `onClick` to Google button calling `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + '/auth/callback' } })`
2. **Sign-up page** (`src/app/auth/sign-up/page.tsx`): Same handler on the Google button
3. **Callback route** (`src/app/auth/callback/route.ts`): Verify it handles the OAuth code exchange (likely already works)

## Open Questions

None — scope is clear and all decisions are made.

## Risk Assessment

- **Low risk**: Supabase handles all the OAuth complexity (token exchange, session management, account linking)
- **DB trigger coverage**: `handle_new_user()` fires on `auth.users` INSERT regardless of signup method, so publisher records will be created automatically
- **Rollback**: If anything goes wrong, just disable Google provider in Supabase dashboard — email/password continues to work
