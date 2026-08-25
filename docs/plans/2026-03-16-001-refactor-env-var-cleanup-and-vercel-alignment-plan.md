---
title: "refactor: Environment variable cleanup and Vercel alignment"
type: refactor
status: completed
date: 2026-03-16
origin: docs/brainstorms/2026-03-16-env-var-audit-brainstorm.md
---

# refactor: Environment Variable Cleanup & Vercel Alignment

## Overview

Remove 8 redundant env vars from Vercel, add 7 missing ones, fix the `BYTEPLUS_MODELARK_API_KEY` naming mismatch in code, and sync `.env.local` with Vercel for local dev parity. (See brainstorm: `docs/brainstorms/2026-03-16-env-var-audit-brainstorm.md`)

---

## Phase 1: Fix Code Naming Mismatch (the only code change)

Update 2 files to read `BYTEPLUS_MODELARK_API_KEY` first, falling back to `ARK_API_KEY` then `BYTEPLUS_API_KEY`:

### `src/lib/ai/ai-video-providers.ts`

**Line 68** (inside `submitSeedanceJob`):
```typescript
// Before:
const apiKey = process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY

// After:
const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
```

**Line 139** (inside `pollSeedanceJob`):
```typescript
// Same change as above
const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
```

Update both error messages to: `'BYTEPLUS_MODELARK_API_KEY / BYTEPLUS_API_KEY not configured'`

### `src/app/api/generate-image/route.ts`

**Line 10**:
```typescript
// Before:
const ARK_API_KEY = process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY

// After:
const ARK_API_KEY = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
```

---

## Phase 2: Remove redundant vars from Vercel (8 vars)

Run these commands:

```bash
# Dead keys — never read by code
vercel env rm NEXT_PUBLIC_GEMINI_API_KEY production preview development -y
vercel env rm VERCEL_OIDC_TOKEN production preview development -y

# X/Twitter v1.1 leftovers — app uses OAuth2 v2
vercel env rm X_Client_ID production preview development -y
vercel env rm X_Client_Secret production preview development -y
vercel env rm X_Consumer_Key production preview development -y
vercel env rm X_Consumer_Key_Secret production preview development -y
vercel env rm X_Bearer_Token production preview development -y

# META_REDIRECT_URI — code uses FACEBOOK_REDIRECT_URI / INSTAGRAM_REDIRECT_URI
vercel env rm META_REDIRECT_URI production preview development -y
```

---

## Phase 3: Add missing vars to Vercel (7 vars)

### 3a. DashScope (HIGH priority — TTS and image gen broken without it)

```bash
vercel env add DASHSCOPE_API_KEY production preview development
# Value: copy from .env.local (DASHSCOPE_API_KEY)
```

### 3b. Facebook OAuth (3 vars)

Facebook and Instagram both use Meta's platform. The existing `META_APP_ID` / `META_APP_SECRET` on Vercel are likely the same credentials. Verify, then:

```bash
vercel env add FACEBOOK_APP_ID production preview development
# Value: likely same as META_APP_ID already on Vercel

vercel env add FACEBOOK_APP_SECRET production preview development
# Value: likely same as META_APP_SECRET already on Vercel

# Redirect URIs are environment-specific — add separately per env:
vercel env add FACEBOOK_REDIRECT_URI production
# Value: https://<production-domain>/dashboard/settings/facebook-callback

vercel env add FACEBOOK_REDIRECT_URI preview
# Value: https://<production-domain>/dashboard/settings/facebook-callback

vercel env add FACEBOOK_REDIRECT_URI development
# Value: http://localhost:3000/dashboard/settings/facebook-callback
```

### 3c. Instagram OAuth (3 vars)

```bash
vercel env add INSTAGRAM_APP_ID production preview development
# Value: likely same as META_APP_ID already on Vercel

vercel env add INSTAGRAM_APP_SECRET production preview development
# Value: likely same as META_APP_SECRET already on Vercel

# Redirect URIs are environment-specific — add separately per env:
vercel env add INSTAGRAM_REDIRECT_URI production
# Value: https://<production-domain>/dashboard/settings/instagram-callback

vercel env add INSTAGRAM_REDIRECT_URI preview
# Value: https://<production-domain>/dashboard/settings/instagram-callback

vercel env add INSTAGRAM_REDIRECT_URI development
# Value: http://localhost:3000/dashboard/settings/instagram-callback
```

---

## Phase 4: Clean up `.env.local`

### Remove 2 dead vars:
- `NEXT_PUBLIC_GEMINI_API_KEY` — delete line 2
- `VERCEL_OIDC_TOKEN` — delete line 8

### Add 6 missing social OAuth vars for local dev:
```env
# LinkedIn (already on Vercel — pull values from there)
LINKEDIN_CLIENT_ID=<from vercel>
LINKEDIN_CLIENT_SECRET=<from vercel>
LINKEDIN_REDIRECT_URI=http://localhost:3000/dashboard/settings/linkedin-callback

# X/Twitter (already on Vercel — pull values from there)
X_CLIENT_ID=<from vercel>
X_CLIENT_SECRET=<from vercel>
X_REDIRECT_URI=http://localhost:3000/dashboard/settings/x-callback
```

**Do NOT use `vercel env pull`** — it overwrites the entire `.env.local` file, which may clobber local-only values (e.g. `FIGMA_API_URL` pointing to a local IP). Add vars manually instead.

---

## Phase 5: Update CLAUDE.md env table

Update the Environment Variables table:
- Change the `BYTEPLUS_MODELARK_API_KEY` row description to: `Seedance 1.5 T2V + Seedream T2I (read first, falls back to BYTEPLUS_API_KEY)`
- Add: `FACEBOOK_APP_ID/SECRET/REDIRECT_URI`, `INSTAGRAM_APP_ID/SECRET/REDIRECT_URI`, `X_CLIENT_ID/SECRET/REDIRECT_URI`, `LINKEDIN_CLIENT_ID/SECRET/REDIRECT_URI`
- Remove `NEXT_PUBLIC_GEMINI_API_KEY` if listed

---

## Phase 6: Deploy verification

After all changes:
1. Push the code change (Phase 1) to `main` — triggers Vercel auto-deploy
2. Wait for deployment to complete: `vercel ls`
3. Verify: visit `/dashboard/ai-videos` and confirm Seedance generation still works (uses the renamed key)
4. Verify: `npm run build` locally passes with the updated `.env.local`

---

## Acceptance Criteria

- [x] Code reads `BYTEPLUS_MODELARK_API_KEY` first (2 files, 3 locations)
- [x] 8 redundant vars removed from Vercel
- [x] 7 missing vars added to Vercel (all environments)
- [x] `NEXT_PUBLIC_GEMINI_API_KEY` and `VERCEL_OIDC_TOKEN` removed from `.env.local`
- [x] 6 social OAuth vars added to `.env.local`
- [x] `vercel env ls` output matches expected state (51 → 50 vars: -8 removed, +7 added)
- [x] `npm run build` passes locally with updated `.env.local`
- [x] Vercel production deployment succeeds after code push
- [ ] AI video generation still works on prod (Seedance key reads correctly) — manual verification needed

## Sources

- **Origin brainstorm:** [docs/brainstorms/2026-03-16-env-var-audit-brainstorm.md](docs/brainstorms/2026-03-16-env-var-audit-brainstorm.md)
- Code: `src/lib/ai/ai-video-providers.ts:68,139` — Seedance API key fallback chain
- Code: `src/app/api/generate-image/route.ts:10` — Seedream API key fallback
- Learning: `docs/solutions/code-review/byteplus-tos-video-storage-pr118-p1-p2-fixes.md` — env var validation patterns
- Learning: `docs/solutions/code-review/social-posting-pr117-code-review-fixes.md` — LinkedIn OAuth requirements
