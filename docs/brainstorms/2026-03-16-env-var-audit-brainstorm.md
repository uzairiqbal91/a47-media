# Environment Variable Audit — Vercel Side

**Date:** 2026-03-16
**Scope:** Vercel-deployed Next.js app (`src/` only, excludes VPS `worker/`)

---

## 1. REDUNDANT — Remove from Vercel & .env.local

These env vars exist on Vercel and/or `.env.local` but are **never read by any code in `src/`**.

| Variable | On Vercel? | In .env.local? | Why redundant |
|----------|-----------|----------------|---------------|
| `NEXT_PUBLIC_GEMINI_API_KEY` | Yes (all envs) | Yes | Legacy. Gemini models are routed through OpenRouter — no direct Gemini SDK usage. Only referenced in old docs. |
| `VERCEL_OIDC_TOKEN` | Yes (all envs) | Yes | Internal Vercel token, auto-injected at build time. Should NOT be manually set — manual value may conflict with Vercel's own injection. |
| `X_Client_ID` | Yes (all envs) | No | **Wrong casing.** Code reads `X_CLIENT_ID` (uppercase). This duplicate does nothing. |
| `X_Client_Secret` | Yes (all envs) | No | **Wrong casing.** Code reads `X_CLIENT_SECRET` (uppercase). This duplicate does nothing. |
| `X_Consumer_Key` | Yes (all envs) | No | Twitter API v1.1 key. App uses OAuth2 v2 — this is unused. |
| `X_Consumer_Key_Secret` | Yes (all envs) | No | Twitter API v1.1 secret. App uses OAuth2 v2 — this is unused. |
| `X_Bearer_Token` | Yes (all envs) | No | Twitter API v1.1 bearer token. App uses OAuth2 v2 — this is unused. |
| `META_REDIRECT_URI` | Yes (all envs) | No | Not referenced in code. Facebook uses `FACEBOOK_REDIRECT_URI`, Instagram uses `INSTAGRAM_REDIRECT_URI`. |

**Action:** Remove all 8 from Vercel. Remove `NEXT_PUBLIC_GEMINI_API_KEY` and `VERCEL_OIDC_TOKEN` from `.env.local`.

---

## 2. NAMING MISMATCH — Fix code or rename on Vercel

| Vercel Variable | What code actually reads | Impact | Recommendation |
|----------------|------------------------|--------|----------------|
| `BYTEPLUS_MODELARK_API_KEY` | `process.env.ARK_API_KEY \|\| process.env.BYTEPLUS_API_KEY` | **`BYTEPLUS_MODELARK_API_KEY` is never read.** Seedance T2V and Seedream T2I both fall through to `BYTEPLUS_API_KEY` (which IS set). So it works, but the dedicated ModelArk key is silently ignored. | **Option A (recommended):** Update code in `ai-video-providers.ts` and `generate-image/route.ts` to read `BYTEPLUS_MODELARK_API_KEY` first, then fall back to `ARK_API_KEY` / `BYTEPLUS_API_KEY`. This lets you use separate keys for ModelArk vs other BytePlus services. **Option B:** Remove `BYTEPLUS_MODELARK_API_KEY` from Vercel and `.env.local` — just use `BYTEPLUS_API_KEY` for everything. |

**Current values in `.env.local`:**
- `BYTEPLUS_MODELARK_API_KEY=731266fc-...` (different key)
- `BYTEPLUS_API_KEY=4b70f4bd-...` (different key)

These are **two different API keys**. The ModelArk-specific one is being ignored. If they're meant for different services, go with Option A.

---

## 3. MISSING from Vercel — Code needs these but they're not configured

| Variable | Used in | Priority |
|----------|---------|----------|
| `DASHSCOPE_API_KEY` | `lib/ai/dashscope-tts.ts`, `lib/ai/dashscope-t2i.ts` — TTS synthesis and text-to-image generation | **HIGH** — TTS and image gen will fail without it |
| `FACEBOOK_APP_ID` | `app/api/facebook/route.ts`, `app/api/facebook/access-token/route.ts` — Facebook OAuth initiation | **HIGH** — Facebook OAuth won't start. `META_APP_ID` is set but code reads `FACEBOOK_APP_ID` for the initial flow |
| `FACEBOOK_APP_SECRET` | `app/api/facebook/access-token/route.ts` — Facebook token exchange | **HIGH** — Facebook token exchange will fail |
| `FACEBOOK_REDIRECT_URI` | `app/api/facebook/route.ts`, `app/api/facebook/access-token/route.ts` — Facebook OAuth callback | **HIGH** — Facebook OAuth redirect will fail |
| `INSTAGRAM_APP_ID` | `app/api/instagram/route.ts`, `app/api/instagram/access-token/route.ts` — Instagram OAuth | **HIGH** — Instagram OAuth won't work |
| `INSTAGRAM_APP_SECRET` | `app/api/instagram/access-token/route.ts` — Instagram token exchange | **HIGH** — Instagram token exchange will fail |
| `INSTAGRAM_REDIRECT_URI` | `app/api/instagram/route.ts`, `app/api/instagram/access-token/route.ts` — Instagram OAuth callback | **HIGH** — Instagram OAuth redirect will fail |

**Note on Facebook/Instagram:** Both use Meta's platform. You likely need ONE Meta app with both Facebook Login and Instagram Basic Display enabled. The `META_APP_ID`/`META_APP_SECRET` already on Vercel may be the same credentials — you'd set `FACEBOOK_APP_ID = META_APP_ID` and `INSTAGRAM_APP_ID = META_APP_ID` (same app, different env var names read by different routes).

---

## 4. MISSING from .env.local — On Vercel but not in local dev

These are configured on Vercel but missing from your `.env.local`, meaning local development can't test them:

| Variable | On Vercel | Needed locally? |
|----------|-----------|----------------|
| `LINKEDIN_CLIENT_ID` | Yes (all envs) | Yes, if testing LinkedIn OAuth locally |
| `LINKEDIN_CLIENT_SECRET` | Yes (all envs) | Yes, if testing LinkedIn OAuth locally |
| `LINKEDIN_REDIRECT_URI` | Yes (all envs) | Yes — should point to `http://localhost:3000/dashboard/settings/linkedin-callback` |
| `X_CLIENT_ID` | Yes (all envs) | Yes, if testing X OAuth locally |
| `X_CLIENT_SECRET` | Yes (all envs) | Yes, if testing X OAuth locally |
| `X_REDIRECT_URI` | Yes (all envs) | Yes — should point to `http://localhost:3000/dashboard/settings/x-callback` |
| `BYTEPLUS_WEBHOOK_SECRET` | Yes (all envs) | Optional — polling fallback works without it |
| `NEXT_PUBLIC_SITE_URL` | Yes (Production only) | Optional — falls back to `VERCEL_URL` or `localhost:3000` |
| `META_APP_ID` | Yes (all envs) | Yes, if testing Facebook token debug locally |
| `META_APP_SECRET` | Yes (all envs) | Yes, if testing Facebook token debug locally |

**Action:** Run `vercel env pull` to sync, or manually add the ones you need for local testing.

---

## 5. ENV SCOPE ISSUES on Vercel

Some variables are only set for Production but probably should be on all environments:

| Variable | Current scope | Should be |
|----------|--------------|-----------|
| `TOS_SECRET_KEY` | Production only | All envs (if testing TOS locally) |
| `TOS_ACCESS_KEY` | Production only | All envs (if testing TOS locally) |
| `BYTEPLUS_SK` | Production only | All envs (if testing BytePlus locally) |
| `BYTEPLUS_AK` | Production only | All envs (if testing BytePlus locally) |
| `TOS_ENDPOINT` | Production only | All envs |
| `TOS_REGION` | Production only | All envs |
| `TOS_BUCKET` | Production only | All envs |
| `VIDEO_STORAGE_PROVIDER` | Production only | All envs |
| `NEXT_PUBLIC_SITE_URL` | Production only | All envs (with env-specific values) |
| `STRIPE_*` (all 7) | Production only | All envs (use test keys for Dev/Preview) |

---

## 6. OPTIONAL — Not configured anywhere, code has graceful fallbacks

These are referenced in code but have fallback behavior. Add only if you need the feature:

| Variable | Purpose | Fallback |
|----------|---------|----------|
| `ELEVENLABS_API_KEY` | ElevenLabs TTS (alternative provider) | Returns undefined, DashScope TTS used instead |
| `NEXT_PUBLIC_APP_URL` | HTTP-Referer for OpenRouter in lens routes | Falls back to `http://localhost:3000` |
| `DASHSCOPE_BASE_URL` | DashScope endpoint override | Falls back to `https://dashscope-intl.aliyuncs.com/api/v1` |

---

## 7. DUPLICATE / OVERLAPPING keys on Vercel

| Keys | Relationship | Action |
|------|-------------|--------|
| `TOS_ACCESS_KEY` + `BYTEPLUS_AK` | `TOS_ACCESS_KEY` is primary, `BYTEPLUS_AK` is fallback in `tos-client.ts`. Both set to same value. | Keep both — `BYTEPLUS_AK` is also used by VPS `worker/` for OmniHuman |
| `BYTEPLUS_API_KEY` + `BYTEPLUS_MODELARK_API_KEY` | Different values but `BYTEPLUS_MODELARK_API_KEY` is never read by code (see Section 2) | Fix naming mismatch, then keep both if they're for different services |
| `X_CLIENT_ID` + `X_Client_ID` | Same purpose, different casing | Remove `X_Client_ID` (wrong case) |
| `X_CLIENT_SECRET` + `X_Client_Secret` | Same purpose, different casing | Remove `X_Client_Secret` (wrong case) |

---

## Summary Checklist

### Remove from Vercel (8 vars)
- [ ] `NEXT_PUBLIC_GEMINI_API_KEY`
- [ ] `VERCEL_OIDC_TOKEN`
- [ ] `X_Client_ID` (wrong casing duplicate)
- [ ] `X_Client_Secret` (wrong casing duplicate)
- [ ] `X_Consumer_Key` (v1.1 legacy)
- [ ] `X_Consumer_Key_Secret` (v1.1 legacy)
- [ ] `X_Bearer_Token` (v1.1 legacy)
- [ ] `META_REDIRECT_URI` (not used in code)

### Remove from .env.local (2 vars)
- [ ] `NEXT_PUBLIC_GEMINI_API_KEY`
- [ ] `VERCEL_OIDC_TOKEN`

### Add to Vercel (7 vars)
- [ ] `DASHSCOPE_API_KEY`
- [ ] `FACEBOOK_APP_ID` (may equal `META_APP_ID`)
- [ ] `FACEBOOK_APP_SECRET` (may equal `META_APP_SECRET`)
- [ ] `FACEBOOK_REDIRECT_URI`
- [ ] `INSTAGRAM_APP_ID` (may equal `META_APP_ID`)
- [ ] `INSTAGRAM_APP_SECRET` (may equal `META_APP_SECRET`)
- [ ] `INSTAGRAM_REDIRECT_URI`

### Fix naming mismatch (1 code change)
- [ ] Update `ai-video-providers.ts` + `generate-image/route.ts` to read `BYTEPLUS_MODELARK_API_KEY` first

### Add to .env.local for local dev (6 vars)
- [ ] `LINKEDIN_CLIENT_ID`
- [ ] `LINKEDIN_CLIENT_SECRET`
- [ ] `LINKEDIN_REDIRECT_URI`
- [ ] `X_CLIENT_ID`
- [ ] `X_CLIENT_SECRET`
- [ ] `X_REDIRECT_URI`
