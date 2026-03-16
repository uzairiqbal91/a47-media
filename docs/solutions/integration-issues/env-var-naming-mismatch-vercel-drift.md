---
title: "Environment variable naming mismatch and Vercel env var drift"
category: integration-issues
date: "2026-03-16"
severity: P1
module: infrastructure/env-config
tags:
  - env-vars
  - vercel
  - byteplus
  - dashscope
  - oauth
  - configuration-drift
  - silent-failure
related_files:
  - src/lib/ai/ai-video-providers.ts
  - src/app/api/generate-image/route.ts
  - CLAUDE.md
---

# Environment Variable Naming Mismatch and Vercel Env Var Drift

## Problem Description

Three distinct issues caused by environment variable drift across four sources of truth (code, `.env.local`, Vercel, CLAUDE.md):

1. **Silent key mismatch**: `BYTEPLUS_MODELARK_API_KEY` was configured on Vercel and in `.env.local` with a dedicated ModelArk key, but code read `process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY` — the ModelArk-specific key was silently ignored. Two different API keys existed but only one was ever used.

2. **8 redundant vars on Vercel**: `NEXT_PUBLIC_GEMINI_API_KEY` (legacy, no code references), `VERCEL_OIDC_TOKEN` (auto-injected by Vercel, shouldn't be manually set), `X_Client_ID`/`X_Client_Secret` (wrong casing — code reads uppercase `X_CLIENT_ID`), `X_Consumer_Key`/`X_Consumer_Key_Secret`/`X_Bearer_Token` (Twitter v1.1 leftovers, app uses OAuth2 v2), `META_REDIRECT_URI` (code uses `FACEBOOK_REDIRECT_URI`/`INSTAGRAM_REDIRECT_URI` separately).

3. **7 missing vars on Vercel**: `DASHSCOPE_API_KEY` (TTS and text-to-image broken on production), `FACEBOOK_APP_ID`/`SECRET`/`REDIRECT_URI`, `INSTAGRAM_APP_ID`/`SECRET`/`REDIRECT_URI` (Facebook and Instagram OAuth broken on production).

## Root Cause Analysis

Organic growth of environment variables over time without periodic audits. Variable names were documented in CLAUDE.md but never cross-referenced against actual `process.env.*` references in code. Specific causes:

- **BytePlus key**: The variable was added to Vercel and docs as `BYTEPLUS_MODELARK_API_KEY`, but the code was written earlier using `ARK_API_KEY` with a `BYTEPLUS_API_KEY` fallback. The code references were never updated to read the new canonical name.
- **Redundant vars**: Platform migrations (Twitter v1.1 to OAuth2 v2), legacy experiments (Gemini API replaced by OpenRouter), Vercel auto-injected tokens manually duplicated, and inconsistent casing (`X_Client_ID` vs `X_CLIENT_ID` — environment variables are case-sensitive).
- **Missing vars**: Features were developed locally with `.env.local` values but corresponding vars were never propagated to Vercel. Social posting routes for Facebook/Instagram were added but only `META_APP_ID`/`META_APP_SECRET` were configured — the code reads `FACEBOOK_APP_ID` and `INSTAGRAM_APP_ID` as separate variables.

## Investigation Steps

1. **Grep all `process.env.` references** in `src/` to build a definitive list of variables the Vercel-deployed code actually reads.
2. **Run `vercel env ls`** to get the complete list of variables configured on Vercel across all environments.
3. **Read `.env.local`** to see what's configured for local development.
4. **Cross-reference all four sources** (code, Vercel, `.env.local`, CLAUDE.md) to identify mismatches, redundancies, and gaps.
5. **Trace specific failures**: For each mismatch, trace the code path to confirm impact (e.g., `DASHSCOPE_API_KEY` missing on Vercel means all TTS and T2I API calls fail in production).

## Working Solution

### Fix 1: Code — Add `BYTEPLUS_MODELARK_API_KEY` to fallback chain

In `src/lib/ai/ai-video-providers.ts` (lines 68 and 139) and `src/app/api/generate-image/route.ts` (line 10):

```typescript
// Before:
const apiKey = process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY

// After:
const apiKey = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
```

Backward compatible — existing `BYTEPLUS_API_KEY` still works as fallback.

### Fix 2: Remove 8 redundant Vercel env vars

```bash
vercel env rm NEXT_PUBLIC_GEMINI_API_KEY production -y
vercel env rm VERCEL_OIDC_TOKEN production -y
vercel env rm X_Client_ID production -y
vercel env rm X_Client_Secret production -y
vercel env rm X_Consumer_Key production -y
vercel env rm X_Consumer_Key_Secret production -y
vercel env rm X_Bearer_Token production -y
vercel env rm META_REDIRECT_URI production -y
```

### Fix 3: Add 7 missing Vercel env vars

```bash
# DashScope — required for TTS and T2I
vercel env add DASHSCOPE_API_KEY production
vercel env add DASHSCOPE_API_KEY preview
vercel env add DASHSCOPE_API_KEY development

# Facebook OAuth (same Meta app credentials)
vercel env add FACEBOOK_APP_ID production preview development
vercel env add FACEBOOK_APP_SECRET production preview development
vercel env add FACEBOOK_REDIRECT_URI production   # https://a47media.com/...
vercel env add FACEBOOK_REDIRECT_URI development   # http://localhost:3000/...

# Instagram OAuth (same Meta app credentials)
vercel env add INSTAGRAM_APP_ID production preview development
vercel env add INSTAGRAM_APP_SECRET production preview development
vercel env add INSTAGRAM_REDIRECT_URI production   # https://a47media.com/...
vercel env add INSTAGRAM_REDIRECT_URI development   # http://localhost:3000/...
```

**Note**: Redirect URIs are environment-specific — `vercel env add` must be called separately per environment with the correct URL.

### Fix 4: Clean `.env.local` and update CLAUDE.md

- Removed `NEXT_PUBLIC_GEMINI_API_KEY` and `VERCEL_OIDC_TOKEN` from `.env.local`
- Added LinkedIn and X/Twitter OAuth vars to `.env.local` for local dev parity
- Updated CLAUDE.md env table with all 6 social platform OAuth vars

## Verification Steps

1. `npm run build` passes locally with updated `.env.local`
2. `vercel env ls` shows clean state (no redundant vars, all required vars present)
3. Push to `main` triggers Vercel auto-deploy — deployment succeeds
4. AI video generation works on prod (Seedance key reads correctly via `BYTEPLUS_MODELARK_API_KEY`)
5. TTS/T2I works on prod (`DASHSCOPE_API_KEY` now available)

## Prevention Strategies

### 1. Periodic env var audit

Quarterly, cross-reference `grep -r 'process.env\.' src/` output against `vercel env ls`. Delete anything on Vercel not referenced in code. Takes 10 minutes, prevents accumulation of dead vars.

### 2. Central env accessor pattern

Instead of scattering `process.env.X` across files, export typed accessors from a single file (e.g., `src/lib/env.ts`). This makes it trivial to grep for usage and ensures each variable name is defined exactly once.

### 3. PR checklist item

When a PR adds/removes/renames env vars, the author should update: (1) code references, (2) `.env.local` / `.env.example`, (3) Vercel via `vercel env add/rm`, (4) CLAUDE.md env table.

### 4. Startup validation

Log warnings for missing optional vars at startup (e.g., `WARN: ELEVENLABS_API_KEY not set — fallback to DashScope`). This makes it immediately visible in Vercel logs what is and isn't configured.

## Related Documentation

- [BytePlus TOS endpoint configuration](../integration-issues/byteplus-tos-video-storage-endpoint-mismatch.md) — BytePlus international vs China domains
- [BytePlus TOS PR #118 code review](../code-review/byteplus-tos-video-storage-pr118-p1-p2-fixes.md) — Env var validation patterns, credential fallback
- [Social posting PR #117 code review](../code-review/social-posting-pr117-code-review-fixes.md) — LinkedIn OAuth requirements
- [OAuth tokens bucket migration](../oauth-tokens-bucket-migration.md) — Token storage organization

## Key Takeaway

**Environment variables are a contract between code and infrastructure.** When four sources of truth exist (code, local config, deployment platform, documentation) with no automated cross-check, drift is inevitable. The root fix is making the codebase the authoritative source and validating everything else against it.
