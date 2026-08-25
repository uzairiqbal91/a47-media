---
title: "Wan 2.7 Multi-Provider Video Integration — 14 Code Review Hardening Fixes"
date: 2026-04-06
category: integration-issues
module: ai-videos
problem_type: integration_issue
component: service_object
symptoms:
  - "Wan I2V/R2V image URLs accepted without server-side validation (SSRF)"
  - "User negative prompts silently dropped on direct DashScope submissions"
  - "Poll cron showed generic error instead of DashScope-specific messages"
  - "DashScope jobs permanently failed on 429 rate limits instead of retrying"
  - "NULL provider column defaulted to byteplus, misrouting DashScope jobs"
root_cause: missing_validation
resolution_type: code_fix
severity: high
tags:
  - ssrf
  - dashscope
  - wan-2-7
  - multi-provider
  - drain-queue
  - negative-prompt
  - rate-limit-retry
  - code-review
---

# Wan 2.7 Multi-Provider Video Integration — 14 Code Review Hardening Fixes

## Problem

PR #172 added Wan 2.7 (T2V, I2V, R2V) video generation via DashScope alongside existing Seedance 1.5 via BytePlus. A 13-agent parallel code review discovered 14 issues (7 P1, 5 P2, 2 P3) spanning SSRF vulnerabilities, missing data passthrough, inverted error logic, unsafe fallbacks, missing retry logic, and code duplication. All issues were fixed, browser-tested, and merged.

## Symptoms

- Wan I2V/R2V image URLs accepted without server-side validation — any URL passed to DashScope API (SSRF)
- User negative prompts silently dropped on direct DashScope submissions (drain queue path was correct)
- Poll cron displayed "Video generation failed" instead of provider-specific DashScope error codes
- DashScope 429 rate limits permanently failed jobs (BytePlus correctly retried via reset-to-pending)
- NULL/missing provider column defaulted to `'byteplus'`, misrouting DashScope jobs to Seedance handler
- Quantity accepted up to 4 but model configs capped at 2, causing credit over-billing
- GET `/api/ai-videos` exposed internal `provider` field to clients
- R2V accepted arbitrary media type strings without whitelist validation

## What Didn't Work

- **No automated test coverage**: New provider code had zero unit or integration tests. Manual test scripts (`test-ref-*.mjs`) were exploratory only and didn't cover error paths.
- **SSRF validation intentionally skipped**: Comment read "Wan uses different URL patterns" but no alternative validation was implemented. The `if (provider === 'byteplus')` guard meant DashScope URLs bypassed all checks.
- **No shared validation pattern**: Route handler and drain queue duplicated provider input construction independently, making validation drift inevitable.

## Solution

### 1. SSRF — Enforce Supabase-upload-only URLs for Wan (route.ts)

```typescript
// Before: DashScope URLs skipped entirely
if (provider === 'byteplus') { /* validation */ }

// After: Both providers validated
if (provider === 'dashscope') {
  if (modelConfig.requiresImage) {
    const imgUrl = String(safeOptions.imgUrl || safeOptions.img_url || '')
    if (!imgUrl.startsWith(`${FRAME_URL_PREFIX}${user.id}/uploads/`)) {
      return NextResponse.json({ error: 'Image URLs must be uploaded through the upload endpoint' }, { status: 400 })
    }
  }
  if (modelConfig.requiresReferences && Array.isArray(safeOptions.media)) {
    for (const m of media) {
      if (!m.url.startsWith(`${FRAME_URL_PREFIX}${user.id}/uploads/`)) {
        return NextResponse.json({ error: 'Reference image URLs must be uploaded through the upload endpoint' }, { status: 400 })
      }
    }
  }
}
if (provider === 'byteplus') { /* existing validation */ }
```

### 2. negative_prompt passthrough (route.ts)

```typescript
// Before: all 3 WanInput branches omitted negative_prompt
wanInput = { prompt: prompt.trim(), media: [...] }

// After: included in all branches
wanInput = { prompt: prompt.trim(), negative_prompt: negativePromptStr, media: [...] }
```

### 3. Error message inversion (poll-dashscope/route.ts)

```typescript
// Before: checked errorMessage existence, used errorCode (could be undefined)
const errMsg = result.errorMessage
  ? getDashScopeUserMessage(result.errorCode)
  : 'Generation failed'

// After: prioritize errorCode, fall back to errorMessage
const errMsg = result.errorCode
  ? getDashScopeUserMessage(result.errorCode)
  : (result.errorMessage || 'Generation failed')
```

### 4. Provider column validation (drain-pending-jobs.ts)

```typescript
// Before: unsafe fallback
const rowProvider = (row as Record<string, unknown>).provider ?? 'byteplus'

// After: explicit validation
const rowProvider = (row as Record<string, unknown>).provider as string | undefined
if (!rowProvider || !['byteplus', 'dashscope'].includes(rowProvider)) {
  console.error(`[drain] Invalid or missing provider '${rowProvider}' for job ${row.id}, skipping`)
  result.skipped++
  continue
}
```

### 5. DashScope 429 retry (drain-pending-jobs.ts)

```typescript
// Before: all errors permanently failed the job
catch (err) {
  await client.from('ai_video_generations')
    .update({ status: 'failed', error_message: message })
    .eq('id', row.id)
}

// After: detect 429/Throttling, reset to pending (matches BytePlus pattern)
catch (err) {
  const is429 = message.includes('429') || message.includes('Throttling')
  if (is429) {
    await client.from('ai_video_generations')
      .update({ status: 'pending' })
      .eq('id', row.id)
    result.skipped++
    continue
  }
  // Non-retryable errors still fail permanently
}
```

### 6. Shared helpers (dashscope-video-provider.ts)

Extracted `buildWanInput()` and `buildWanOptions()` to eliminate duplication between `route.ts` and `drain-pending-jobs.ts`. Includes R2V media type whitelist (`reference_image`, `reference_video`, `first_frame`).

### 7. Model-aware quantity clamp (route.ts)

```typescript
// Before: hardcoded max 4
const quantity = Math.min(Math.max(Number(safeOptions.quantity ?? 1), 1), 4)

// After: model-aware max
const maxQuantityForModel = (modelConfig.options as Record<string, { max?: number }>).quantity?.max ?? 2
const quantity = Math.min(Math.max(Number(safeOptions.quantity ?? 1), 1), maxQuantityForModel)
```

### 8. Additional fixes

- **Provider field stripped** from GET response (`account_index` and `provider` both excluded)
- **Error code regex** improved from `\w+` to `[A-Za-z0-9._-]+` to match hyphenated DashScope codes
- **Debug logging** gated with `process.env.NODE_ENV !== 'production'`
- **Migration** status CHECK constraint updated to include `'completing'`
- **DashScope drain concurrency** bounded to `MAX_DASHSCOPE_PER_DRAIN = 3`

## Why This Works

The root cause was **missing validation at multiple boundaries in a multi-provider integration**. When adding DashScope alongside BytePlus, provider-specific validation (SSRF checks, retry patterns, concurrency limits) was not replicated for the new provider. The comment "Wan uses different URL patterns" acknowledged the gap but left it open.

The fix applies the same validation principles to both providers: SSRF checks at route entry, data passthrough verified in all code paths, error routing tested, fallback defaults eliminated, retry patterns matched, and shared extraction prevents future drift.

## Prevention

1. **Multi-provider integration checklist** — when adding a new provider, audit ALL provider-specific validation:
   - SSRF/URL validation replicated
   - Rate-limit handling consistent (retry vs fail)
   - User input passthrough tested in both hot path (route) and async path (queue)
   - Provider column validated with no unsafe fallback defaults
   - Quantity/concurrency limits match provider model configs
   - Error codes mapped provider-specifically
   - Input construction centralized in shared helpers before merge

2. **13-agent parallel review** — effective for multi-provider code. Security catches SSRF gaps, correctness catches inverted logic, reliability catches retry inconsistency, adversarial catches edge cases.

3. **Never skip validation with a TODO comment** — "uses different URL patterns" is not validation. If a new provider needs different validation, implement it before merge.

4. **Extract shared helpers early** — provider input construction should be centralized from the start, not duplicated across route handlers and queue processors.

## Related Issues

- [DashScope SSRF+CSP dual allowlist](dashscope-video-url-ssrf-csp-dual-allowlist.md) — established the triple-update pattern (SSRF allowlist + media-src + connect-src)
- [Dual prompt enhancement gating](dual-prompt-enhancement-seedance-wan-gating.md) — model-aware feature gating pattern
- [SSRF redirect bypass](../security-issues/ssrf-redirect-bypass-proxy-video-allowlist.md) — SSRF checklist for video endpoints
- [AI video queue P1/P2 fixes](../code-review/ai-video-queue-pr119-p1-p2-fixes.md) — earlier drain queue hardening with 429 retry
- [BytePlus 429 concurrency](byteplus-omnihuman-429-concurrency-limit-timeout.md) — escalating backoff pattern for provider rate limits
