---
title: "Podcast-into-Audio-Wizard Merge: 21-Issue Code Review and Full Fix Pass"
date: 2026-03-11
category: code-review
severity: p1
modules:
  - src/app/api/runs/[id]/content/route.ts
  - src/app/api/runs/[id]/discover-articles/route.ts
  - src/app/api/runs/[id]/audio/route.ts
  - src/components/wizard/Step3SelectFormat.tsx
  - src/components/wizard/Step6GenerateContent.tsx
  - src/lib/audio/synthesize-audio.ts
  - src/lib/automation/pipeline.ts
  - src/types/database.ts
  - supabase/migrations/20260311_add_news_roundup_format_and_run_articles.sql
  - supabase/migrations/20260311_migrate_podcast_episodes_to_runs.sql
symptoms:
  - Vercel function timeouts on content generation routes (missing maxDuration)
  - Duplicate articles inserted on repeated calls to discover-articles (no idempotency)
  - Slow article discovery due to N+1 query pattern (14 sequential DB calls)
  - Race condition in fire-and-forget discovery callback causing stale state writes
  - Seed article omitted from run_articles in migration (incomplete data)
  - Automation pipeline failing silently on multi-article podcast runs
  - Magic string 'News Roundup Podcast' scattered across 4 files
  - Service client bypassing RLS unnecessarily
  - Prompt injection risk from unsanitized AI-discovered article content
  - Missing privacy filter on article queries
  - Type safety holes from unsafe `as` casts after type guard checks
root_cause: >
  The podcast feature was developed as a standalone module and merged into the
  audio wizard without a unified architecture review. The integration introduced
  duplicated constants, mismatched DB access patterns, missing serverless config,
  and query patterns that did not account for batch operations or idempotency.
resolution: >
  All 21 issues (5 P1, 13 P2, 3 P3) fixed in a single pass across 11 files.
tags:
  - podcast
  - audio-wizard
  - merge-integration
  - vercel-timeout
  - n-plus-one-query
  - idempotency
  - race-condition
  - prompt-injection
  - rls
  - type-safety
  - supabase-migration
  - automation-pipeline
---

# Podcast-into-Audio-Wizard Merge: 21-Issue Code Review

## Problem

The `feat/merge-podcast-into-audio-wizard` branch integrated a standalone podcast feature into the existing content creation wizard as a 4th audio format. A comprehensive multi-agent code review (security-sentinel, performance-oracle, architecture-strategist, kieran-typescript-reviewer, code-simplicity-reviewer, agent-native-reviewer, data-migration-expert) found 21 distinct issues spanning security, performance, data integrity, architecture, and TypeScript quality. All were fixed in a single pass.

## Root Cause

The podcast module was developed in isolation without aligning to the platform's established patterns for DB access, serverless configuration, and shared constants. Key gaps:

1. **No `maxDuration` export** on the content route — guaranteed Vercel timeout for multi-article generation
2. **No idempotency** on the `discover-articles` endpoint — duplicate `run_articles` rows on retry
3. **N+1 queries** — sequential per-article DB lookups in a loop (14 calls instead of 2)
4. **Race condition** — fire-and-forget discovery callback could write stale state after format change
5. **Migration excluded seed article** from `run_articles`, creating an asymmetric data model
6. **Automation pipeline** had no multi-article content generation branch

## All 21 Fixes

### P1 Critical (5)

| # | Issue | Fix | File |
|---|-------|-----|------|
| 162 | Missing `maxDuration = 120` on content route | Added export at line 1 | `content/route.ts` |
| 163 | No idempotency on discover-articles | Check for existing `run_articles` before inserting; return cached results | `discover-articles/route.ts` |
| 170 | Migration excludes seed from run_articles | Removed `!= v_first_news_id` filter — all articles now in run_articles | Migration SQL |
| 171 | Automation pipeline missing multi-article | Added `isMultiArticle` branch to `generateContentForRun()` | `pipeline.ts` |
| 172 | Race condition in discovery callback | Added `AbortController` + stale-response guard on format change | `Step3SelectFormat.tsx` |

### P2 Important (13)

| # | Issue | Fix |
|---|-------|-----|
| 164 | N+1 queries (14 sequential DB calls) | Batched into 2 queries: `.in('original_url', urls)` + batch INSERT |
| 165 | Service client bypasses RLS for run_articles | Switched to user client for `run_articles` insert (RLS enforced) |
| 166 | Prompt injection via article content | Added `<articles>` delimiters + "DATA ONLY" instruction |
| 167 | Migration not idempotent | Added `NOT EXISTS (SELECT 1 FROM runs WHERE migrated_from_episode_id = pe.id)` |
| 168 | Fire-and-forget has no AbortController | Combined with #172 — AbortController on discovery fetch |
| 169 | Error message leakage to client | Returns generic "Article discovery failed" instead of `error.message` |
| 173 | `as` casts after type guards | Restructured to use inline `isPodcastScriptOutput()`/`isAudioScriptOutput()` for narrowing |
| 174 | Magic string in 4 files | Replaced with `spec_details.multi_article === true` |
| 175 | Missing privacy filter on news query | Added `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` |
| 176 | Voice configs inline in Step6 | Imported `HARDCODED_HOST_VOICE`/`HARDCODED_GUEST_VOICE` constants |
| 177 | Multi-article query no ordering | Preserve seed-first ordering via Map lookup against ordered ID array |
| 178 | Missing index on `migrated_from_episode_id` | Added partial index + unique index on `(run_id, news_id)` |
| 179 | Unnecessary topic extraction AI call | Folded into Grok search: pass title+summary directly (saves 1-3s) |

### P3 Nice-to-Have (3)

| # | Issue | Fix |
|---|-------|-----|
| 180 | Unused imports `Loader2`, `Newspaper` | Removed from Step3SelectFormat |
| 181 | `migrated` field not in TypeScript type | Added `migrated?: boolean` to `AudioFileMetadata` |
| 182 | Missing UPDATE RLS policy on run_articles | Added UPDATE policy scoped to run ownership |

## Key Patterns

### 1. Shared utility extraction over call-site duplication

When the same async orchestration logic (TTS chunking, silence interleaving, WAV concatenation) appeared in three API routes, it was extracted into `src/lib/audio/synthesize-audio.ts` with typed options and a result interface. Callers resolve their own domain concerns (voice selection, storage paths) and pass them as parameters.

### 2. `spec_details` JSONB as feature flag carrier

Boolean flags like `multi_article: true` live in `format_specs.spec_details` (already fetched in every run query). The content route and UI both read `format.spec_details.multi_article` rather than hard-coding format names:

```typescript
const isMultiArticle = !!(format.spec_details as Record<string, unknown>)?.multi_article
```

### 3. Fire-and-forget with discoveryStatus state machine

Long-running background steps (article discovery) are not awaited before advancing the wizard. A status string (`'discovering' | 'complete' | 'failed'`) in `WizardData` drives a `useEffect` dependency in Step 6, creating a natural gate without blocking the user:

```typescript
const discoveryReady = !isMultiArticle
  || wizardData.articleDiscoveryStatus === 'complete'
  || wizardData.articleDiscoveryStatus === 'failed'

useEffect(() => {
  if (!content && !isGenerating && wizardData.runId && discoveryReady) {
    generateContent()
  }
}, [discoveryReady])
```

### 4. Idempotent insert via existence check

Before inserting articles, batch-query existing rows by URL. On hit, reuse the existing ID. This makes repeated calls safe:

```typescript
const { data: existingRunArticles } = await supabase
  .from('run_articles').select('news_id').eq('run_id', runId)

if (existingRunArticles && existingRunArticles.length > 0) {
  // Return cached results instead of re-discovering
}
```

### 5. AbortController for fire-and-forget race protection

Store an `AbortController` in a ref, abort on format change, and check `signal.aborted` before updating state:

```typescript
const abortController = new AbortController()
discoveryAbortRef.current = abortController

fetch(url, { signal: abortController.signal })
  .then(data => {
    if (abortController.signal.aborted) return
    updateWizardData({ articleDiscoveryStatus: 'complete' })
  })
  .catch(err => {
    if (err?.name === 'AbortError') return
    updateWizardData({ articleDiscoveryStatus: 'failed' })
  })
```

## Prevention Strategies

| Category | Rule | How to Check |
|----------|------|--------------|
| **Vercel Routes** | Every route calling external APIs or AI MUST export `maxDuration` | Grep new `route.ts` files for `fetch(`, `callOpenRouter(` — if present without `maxDuration`, flag it |
| **Idempotency** | POST endpoints with side effects MUST be idempotent | Ask: "What happens if this fires twice?" Duplicate rows = needs a guard |
| **Query Efficiency** | Never issue DB queries inside a loop — batch via `.in()` | Scan for `for`/`forEach` blocks containing `supabase.from(...)` calls |
| **Async Safety** | Fire-and-forget that mutates state MUST have an AbortController or staleness guard | Flag any `void asyncFn()` pattern that updates shared state |
| **Migrations** | Every migration MUST use `IF NOT EXISTS` or `ON CONFLICT` guards | Reject any DDL statement without the appropriate idempotency guard |
| **Magic Strings** | Shared literals MUST be constants in a single source-of-truth file | Search for raw strings appearing in more than one file |
| **RLS / Service Client** | `createServiceClient()` only for privileged operations — user routes use scoped client | Confirm each `createServiceClient()` usage has a documented justification |
| **Prompt Injection** | User-sourced strings in AI prompts MUST be wrapped in delimiters | Audit `callOpenRouter()` calls that interpolate user data |
| **Privacy Filters** | Every `news` table query MUST include `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` | Verify the filter on every `news` query in route handlers |
| **TypeScript** | `as` casts banned except at validated external boundaries | Grep for `as ` in new files — each hit requires justification |
| **Feature Parity** | Wizard logic changes MUST be mirrored in automation pipeline | Open `pipeline.ts` side-by-side with wizard changes |
| **RLS Completeness** | New tables need SELECT, INSERT, UPDATE, DELETE policies | List policies with `pg_policies` after each migration |

## Related Documentation

- [`video-generator-code-review-p1-p2-fixes.md`](../security-issues/video-generator-code-review-p1-p2-fixes.md) — Prior code review covering `maxDuration`, storage RLS, poll debounce
- [`multi-agent-code-review-wizard-overhaul.md`](../security-issues/multi-agent-code-review-wizard-overhaul.md) — 21-finding wizard review: auth guards, stale closures, AbortSignal
- [`multi-agent-review-fork-pr-security-hardening.md`](./multi-agent-review-fork-pr-security-hardening.md) — `AbortSignal.timeout()` on fire-and-forget webhooks
- [`pr96-multi-category-security-and-quality-review.md`](./pr96-multi-category-security-and-quality-review.md) — SSRF, unbounded buffers, prompt injection via social media
- [`fire-and-forget-hero-image-generation.md`](../architecture-decisions/fire-and-forget-hero-image-generation.md) — Canonical fire-and-forget pattern doc
- [`inconsistent-error-sanitization-and-auth-guards.md`](../security-issues/inconsistent-error-sanitization-and-auth-guards.md) — Error message leakage pattern
- [`credits-table-backfill-for-existing-publishers.md`](../data-operations/credits-table-backfill-for-existing-publishers.md) — Idempotent migration patterns
