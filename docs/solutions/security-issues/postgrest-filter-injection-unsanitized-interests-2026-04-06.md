---
title: "PostgREST Filter Injection via Unsanitized User Interests"
date: 2026-04-06
category: security-issues
module: dashboard, interest-personalization
problem_type: security_issue
component: frontend_stimulus
symptoms:
  - "Custom interests containing PostgREST operator chars (,{}().) could break .or() filter syntax"
  - "Silently altered query semantics — no visible error, wrong articles returned"
  - "Batch script offset logic caused infinite loops after first classification error"
  - "Dashboard load ~100-150ms slower than needed due to sequential publisher fetch"
  - "Promise.all query failures silently swallowed — no error logging"
root_cause: missing_validation
resolution_type: code_fix
severity: high
tags:
  - postgrest
  - filter-injection
  - supabase
  - input-validation
  - dashboard
  - interest-personalization
  - batch-script
  - promise-all
---

# PostgREST Filter Injection via Unsanitized User Interests

## Problem

During code review of PR #173 (interest-personalized dashboard feed), user interests from `publishers.interests` were interpolated directly into PostgREST `.or()` filter strings without sanitization. This allowed special characters to break filter syntax or alter query semantics. Four additional issues were found in the same review: a batch script offset logic bug, sequential publisher fetch, suppressed query errors, and duplicated filter logic.

## Symptoms

- Custom interests containing `,`, `{`, `}`, `(`, `)`, or `.` could corrupt PostgREST filter syntax
- No error surfaced — the filter silently returned wrong results or failed
- CLAUDE.md already establishes: "Cursor values MUST be validated... before interpolation into PostgREST filters" — this principle was not applied to interest values
- Batch classification script entered infinite offset-increment loop after any article failed classification
- Dashboard loaded ~100-150ms slower due to serial publisher interests fetch before `Promise.all`

## What Didn't Work

- **Original code assumed interests were safe strings.** No validation existed between user-controlled data (`publishers.interests`) and PostgREST filter construction. A user interest like `tech,news` would split into two separate filter values.
- **Cumulative error counter for batch offset.** The `errors` variable was initialized once and never reset per chunk, making `errors === 0` permanently false after the first failure. The offset logic was also unnecessary since `IS NULL` queries auto-exclude classified articles.
- **Sequential await before Promise.all.** Publisher interests were fetched in a standalone `await`, then four queries ran in `Promise.all` — but interests had no data dependency on the other queries.

## Solution

### Fix 1: Sanitize interests before PostgREST interpolation (P1)

```typescript
// src/app/dashboard/interest-utils.ts — new sanitizer
export function sanitizeInterestForFilter(interest: string): string {
  return interest.replace(/[,{}().]/g, '').trim()
}
```

```typescript
// src/app/dashboard/page.tsx — applied at filter construction time
const allInterestsLower = [...presetInterests, ...customInterests]
  .map(i => sanitizeInterestForFilter(i.toLowerCase()))
  .filter(i => i.length > 0)

orParts.push(`topic_tags.ov.{${allInterestsLower.join(',')}}`)
```

### Fix 2: Batch script per-chunk error tracking (P2)

```typescript
// Before: cumulative errors + broken offset
let errors = 0  // never reset
let offset = 0
// ... if (errors === 0) offset = 0; else offset += CHUNK_SIZE

// After: per-chunk tracking + limit-only pagination
while (true) {
  const { data: articles } = await supabase
    .from('news').select('news_id, title, summary')
    .is('topic_tags', null)
    .limit(CHUNK_SIZE)  // no offset — IS NULL naturally skips classified articles

  let chunkErrors = 0
  for (const article of articles) {
    // ... classify, increment chunkErrors on failure
  }
  errors += chunkErrors
  if (chunkErrors === articles.length) break  // stop on total chunk failure
}
```

### Fix 3: Parallel publisher fetch (P2)

```typescript
// Before: serial then parallel
const publisherResult = await supabase.from('publishers')...  // blocks
const [lensResult, runsResult, articlesResult] = await Promise.all([...])

// After: all parallel
const [publisherResult, lensResult, runsResult, articlesResult] = await Promise.all([
  supabase.from('publishers').select('interests').eq('id', currentUser.id).single(),
  supabase.from('lenses')...,
  supabase.from('runs')...,
  supabase.from('news')...,
])
```

### Fix 4: Error logging on query results (P2)

```typescript
if (publisherResult.error) console.error('[dashboard] Publisher fetch error:', publisherResult.error.message)
if (articlesResult.error) console.error('[dashboard] Articles fetch error:', articlesResult.error.message)
```

### Fix 5: Deduplicated filter predicate (P3)

```typescript
// Shared filter callback instead of identical logic in two useMemo blocks
const filterArticle = useCallback((article: WizardArticle) => {
  const matchesSearch = searchQuery === '' ||
    article.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    article.summary?.toLowerCase().includes(searchQuery.toLowerCase())
  const matchesCategory = selectedCategories.size === 0 ||
    (article.category && selectedCategories.has(article.category))
  const matchesRegion = selectedRegions.size === 0 ||
    (article['Geo region'] && selectedRegions.has(article['Geo region']))
  return matchesSearch && matchesCategory && matchesRegion
}, [searchQuery, selectedCategories, selectedRegions])
```

## Why This Works

**Filter injection (root cause: missing_validation):** PostgREST operators are a fixed, known set. Stripping them at the interpolation boundary — not at input time — ensures no operator chars reach the query layer regardless of how interests are stored or modified upstream.

**Batch offset bug (root cause: logic_error):** When the WHERE clause itself changes as data is processed (`IS NULL` excludes classified articles), offset-based pagination is fundamentally wrong. The data is its own cursor. Per-chunk error tracking allows the loop to tolerate intermittent failures while still detecting persistent ones.

**Sequential fetch:** All four dashboard queries are independent reads. Moving them into `Promise.all` reduces total latency from `T_serial + T_parallel` to `max(T_all)`.

## Prevention

1. **Treat all user-sourced values as untrusted at PostgREST interpolation points.** Apply the same validation principle documented in CLAUDE.md for cursor values to any user data entering `.or()`, `.in()`, `.ov.`, or `.cs.` filters. Sanitize at the point of interpolation, not at input time.

2. **Question offset pagination when the query's WHERE clause changes during processing.** If successful processing causes rows to drop out of the result set (e.g., setting a column from NULL to a value), offset tracking is unnecessary and error-prone. Use `limit()` only.

3. **Check all `Promise.all` results for errors.** Supabase queries don't throw on failure — they return `{ data: null, error: {...} }`. Always check `.error` before using `.data`.

4. **Extract duplicated predicates immediately.** When the same filter logic appears in multiple `useMemo` blocks, extract to a shared `useCallback`. Three lines of identical code is a maintenance trap.

## Related Issues

- [PR #173](https://github.com/andreteow/a47-newsroom-platform-andre/pull/173) — Interest-personalized dashboard feed
- `docs/solutions/runtime-errors/postgrest-ambiguous-join-content-feed.md` — PostgREST safety patterns
- `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md` — Publishers table query gotcha
- `docs/solutions/integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md` — `.in()` URL length limits and batching
- `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` — Error handling consistency
- CLAUDE.md: "Cursor values MUST be validated as ISO timestamp + UUID before interpolation into PostgREST filters (injection prevention)"
