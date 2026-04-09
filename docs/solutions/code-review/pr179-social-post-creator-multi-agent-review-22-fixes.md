---
title: "PR #179 Social Post Creator – Multi-Agent Review & 22-Fix Hardening"
date: 2026-04-10
category: code-review
module: Social Post Creator
severity: P1
modules:
  - src/app/api/social-post/generate/route.ts
  - src/app/api/social-post/generate-script/route.ts
  - src/app/api/social-post/generate-template/route.ts
  - src/app/api/social-post/video-status/route.ts
  - src/components/wizard/Step1SelectArticle.tsx
  - src/components/wizard/right-panels/SocialPostInputPanel.tsx
  - src/lib/rag/vector-store.ts
  - src/types/wizard.ts
tags:
  - social-post
  - carousel
  - video-generation
  - ssrf-prevention
  - cross-user-access
  - rls-bypass
  - timeout-hardening
  - input-validation
  - type-safety
  - dead-code
  - code-review
  - multi-agent-review
pr: 179
symptoms:
  - Missing SSRF prevention on productImageUrls allowing arbitrary image hosts
  - Cross-user template read vulnerability via missing publisher_id filter on serviceClient
  - Carousel generation timeout risk (270s possible vs 180s maxDuration)
  - Dead code paths (sora.ts 151 lines, upload-video route 81 lines) shipped in PR
  - 20+ as-any casts due to missing TypeScript interface definitions
  - No server-side input length validation on generation endpoints
  - Error messages leaking internal implementation details
  - Video polling using fixed 5s interval with no backoff
root_cause: >
  Large greenfield PR (4131 additions, 29 files) for Social Post Creator feature
  introduced security gaps (SSRF, cross-user access), reliability issues (timeout,
  polling), and code quality problems (dead code, type-unsafety, missing validation).
  Built rapidly without prior security review pass. 6 parallel review agents identified
  22 issues: 3 P1 security, 10 P2 quality/performance, 9 P3 polish.
---

# PR #179 Social Post Creator – Multi-Agent Review & 22-Fix Hardening

## Problem Statement

PR #179 added a Social Post Creator feature — a multi-step wizard for generating branded social media content (images, videos, carousels) with AI-generated captions. The PR spanned 4,131 additions across 29 files with 6 new API routes, 3 new frontend components, and changes to the RAG pipeline.

A 6-agent parallel code review identified **22 issues** spanning security vulnerabilities, dead code, TypeScript quality problems, performance gaps, and architectural concerns.

## Review Process

Six specialized agents ran in parallel:

| Agent | Focus | Findings |
|-------|-------|----------|
| security-sentinel | SSRF, auth, IDOR, input validation | 2 P1, 3 P2, 5 P3 |
| performance-oracle | Timeouts, memory, polling, caching | 2 P1, 3 P2, 2 P3 |
| architecture-strategist | SRP, DRY, dead code, coupling | 2 P1, 4 P2, 3 P3 |
| kieran-typescript-reviewer | Type safety, `as any`, interfaces | 3 P1, 7 P2, 5 P3 |
| code-simplicity-reviewer | YAGNI, dead code, premature abstractions | 2 P1, 2 P2, 2 P3 |
| learnings-researcher | Past solutions cross-reference | 10 relevant docs surfaced |

After deduplication: **3 P1, 10 P2, 9 P3** unique findings.

The learnings-researcher was critical — it surfaced `docs/solutions/security-issues/pr167-carousel-rls-bypass-template-batching.md` which documented the **exact same RLS bypass pattern** being repeated in this PR.

## Root Cause Analysis

The issues existed because the feature was a large greenfield addition built rapidly:

- **SSRF vulnerability**: `productImageUrls` from user input passed directly to Seedream/Seedance without host validation — even though `isAllowedImageHost()` already existed in the codebase.
- **RLS bypass**: `createServiceClient()` (bypasses RLS) used to query `figma_templates` without scoping to authenticated user's `publisher_id`. **This is the same bug documented in PR #167.**
- **Dead code**: `sora.ts` (OpenAI Sora integration, 150 lines, zero imports) and `upload-video/route.ts` (81 lines, no frontend caller) shipped without any consumer.
- **TypeScript shortcuts**: 20+ `as any` casts used to ship fast, deferring proper interface definitions.
- **No input validation**: Server routes accepted unbounded string inputs, creating cost amplification risk via massive AI prompts.

## Solution Applied

### P1 — Critical (Security)

**1. SSRF Prevention** (`src/app/api/social-post/generate/route.ts`):

```typescript
// BEFORE: productImageUrls passed directly to external AI services
const { productImageUrls } = body

// AFTER: validate every URL against the allowlist
import { isAllowedImageHost } from '@/lib/ai/ai-image-models'

if (productImageUrls?.length) {
  for (const url of productImageUrls) {
    if (!isAllowedImageHost(url)) {
      return NextResponse.json(
        { error: 'Product image URLs must be uploaded through the platform' },
        { status: 400 }
      )
    }
  }
}
```

**2. Cross-User Template Read** (`src/app/api/social-post/generate/route.ts`):

```typescript
// BEFORE: serviceClient with no user scope — any user could read any template
serviceClient.from('figma_templates').select('...').eq('id', templateId).single()

// AFTER: scoped to authenticated user
serviceClient.from('figma_templates').select('...').eq('id', templateId).eq('publisher_id', user.id).single()
```

**3. Carousel Timeout** (`src/app/api/social-post/generate/route.ts`):

Changed `maxDuration` from 180s to 300s. Carousel with 7 slides can take 3 sequential batches of Seedream calls (up to 270s worst case).

### P2 — Important (Quality/Performance)

| # | Fix | Detail |
|---|-----|--------|
| 4 | Video status IDOR | Added taskId regex validation (`/^[\w-]{8,64}$/`) |
| 5 | Input length validation | Topic: 1000 chars, creative direction: 2000 chars — both routes |
| 6 | Delete `sora.ts` | 150 lines of unused OpenAI Sora integration removed |
| 7 | Delete `upload-video/route.ts` | 81-line route with no frontend caller removed |
| 8 | Remove `upload_video` type | Removed from `SocialContentType` union + all dead branches |
| 9 | Auto-template cleanup | Delete old `auto-%` templates before creating new ones |
| 10 | TypeScript: `TemplateLayerDef` interface | Eliminated 13 `(layer as any).` casts in generate-template |
| 11 | TypeScript: `LensWithVersions`, `LensVersionResult` | Eliminated 7+ `as any` on Supabase results |
| 12 | Trim platform constants | Removed LinkedIn, X, Facebook, TikTok (only Instagram wired) |
| 13 | Metadata filter order | `{ ...metadataFilter, uid: userId }` prevents uid override |

### P3 — Polish

| # | Fix | Detail |
|---|-----|--------|
| 14 | Generic error messages | All routes return safe static strings (no internal detail leakage) |
| 15 | Polling backoff | 15s initial delay, 5s for first 60s, then 10s (was fixed 5s) |
| 16 | `maxDuration` on video-status | Added `export const maxDuration = 15` |
| 17 | `SocialResultsState` interface | Extracted from 200+ char union line |
| 18 | Consolidate useState | 5 model appearance hooks → single state object |
| 19 | Fix typo | `bodyCandiates` → `bodyCandidates` |
| 20 | Fix broken ternary | Voice characteristics prompt: broken conditional → `join(', ')` |
| 21 | Prompt construction | Removed nonsensical linguistic rule from AI system prompt |
| 22 | `maxDuration` export | Added to video-status route (was missing per CLAUDE.md P2 issue) |

## Verification

- **`tsc --noEmit`**: Zero TypeScript errors after removing 20+ `as any` casts
- **`npm run build`**: Full production build passed
- **Net line delta**: -190 lines (247 added, 437 removed)
- **Commit**: `6ebef3e3` on `feat/social-post-creator`, merged via `06006986`

## Related Documentation

| Topic | Document | Relevance |
|-------|----------|-----------|
| RLS Bypass | `docs/solutions/security-issues/pr167-carousel-rls-bypass-template-batching.md` | **Same bug repeated** — serviceClient without publisher_id filter |
| SSRF Hardening | `docs/solutions/code-review/pr165-duplicate-functions-ssrf-narrowing-reliability-fixes.md` | SSRF allowlist narrowing patterns |
| Multi-Agent Review | `docs/solutions/code-review/multi-agent-parallel-pr-review-pattern.md` | 8-agent pattern documentation |
| TypeScript Safety | `docs/solutions/code-review/pr166-reference-url-parsing-cdn-fallback-type-safety.md` | Type narrowing at API boundaries |
| Dead Code | `docs/solutions/security-issues/multi-agent-code-review-wizard-overhaul.md` | YAGNI mandate from code-simplicity-reviewer |
| Error Sanitization | `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` | Auth guard and error message patterns |
| maxDuration | `docs/solutions/code-review/pr177-wan27-audio-pagination-reupload-review-fixes.md` | Missing maxDuration as recurring issue |

## Prevention Strategies

### Pre-Merge Checklist

These checks would have caught all 22 issues:

- [ ] **SSRF scan**: Every URL that leaves the server must pass through an allowlist. Search diff for `fetch(` and any field named `*url*` or `*Url*` — trace each to validation.
- [ ] **Service client audit**: Search diff for `createServiceClient()`. Every read query MUST have `.eq('publisher_id', ...)`. If admin access needed, add comment explaining why.
- [ ] **Dead code check**: Every new `.ts` file must have at least one import. Run `grep -r "from.*<new-file>" src/` — zero hits means it does not ship.
- [ ] **`as any` budget**: Count `as any` in the diff. More than 2 requires justification per cast.
- [ ] **Input validation**: Every new API route must enforce `maxLength` server-side on string inputs.
- [ ] **No orphan routes**: Every new API route must have a frontend caller. Search for the route path in `src/`.
- [ ] **maxDuration export**: Every route doing file upload, CDN fetch, or multi-step AI calls must export `maxDuration`.

### Key Recurring Patterns

| Pattern | Recurrence | Fix |
|---------|-----------|-----|
| RLS bypass via serviceClient | PR #167, PR #179 | Always add `publisher_id` filter; consider scoped wrapper |
| SSRF via user URLs | PR #48, #93, #96, #118, #121, #122, #179 | Unified `isAllowedExternalHost()` module |
| Missing maxDuration | PR #177, #179 | Add to every I/O route |
| Dead code shipped | PR #44, #179 | Zero-import check in CI |

### Architectural Recommendations (Deferred)

1. **Unified URL validation module** at `src/lib/security/url-validation.ts` — single source of truth for all host allowlists
2. **Scoped service client wrapper** — `createScopedServiceClient(userId)` that auto-appends publisher_id filters
3. **Zod schema-first routes** — schema validation + type inference, eliminates both input validation and `as any` issues
4. **Grep-based CI checks** — shell script checking for unvalidated fetch calls, unscoped serviceClient, orphan files

### Remaining Known Limitations

These were documented but deferred as follow-up work:

- **Monolithic route handler**: `generate/route.ts` is ~870 lines. Should be refactored into service modules.
- **Brand knowledge caching**: generate-script + generate flow makes 12 redundant queries (6 each). Need shared `fetchSocialBrandKnowledge()` utility.
- **Credit deduction**: Social post generation has no credit cost, unlike AI video/image pipelines.
- **Carousel async pattern**: With `maxDuration=300`, most carousels complete, but an async job pattern would be more robust.
- **Social flow architecture**: Feature is shoehorned into wizard container; standalone `/dashboard/social-post` page would be cleaner.
