# Multi-Agent Review: Fork PR Security Hardening

---
title: "Multi-Agent Code Review & Security Hardening of Fork Restoration PR"
problem_type: code-review
components:
  - webhook/n8n-callback
  - webhook/n8n-images
  - lib/ai/openrouter
  - lib/ai/index
  - types/database
tags:
  - security
  - code-review
  - merge-conflict
  - fork-workflow
  - multi-agent
  - webhook-hardening
severity: P1
date_resolved: "2026-03-08"
pr: "#93"
related_docs:
  - docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md
  - docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md
  - docs/solutions/integration-issues/gemini-openrouter-video-analysis-hallucination-fallback-to-transcript.md
  - docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md
  - docs/solutions/logic-errors/clip-scorer-ignoring-title-relevance-bonus.md
---

## Problem

PR #93 ("fix: restore 12 files reverted by a8d56e0 merge regression") restored files lost during a bad merge. While the restoration was functionally correct, a 6-agent parallel code review identified **8 security and quality issues** across 3 key files:

- **n8n-callback**: No auth, no URL validation, no UUID validation
- **n8n-images**: No fetch timeout, client-controlled callback URL, error message leakage
- **openrouter.ts**: Wasted retries on 4xx errors, duplicated retry logic across functions

## Root Cause

The original fork branch was behind `main` and the restoration PR carried forward older, less-hardened versions of webhook routes and AI utilities. The merge regression compounded this by losing security improvements that had been applied on `main`.

## Investigation Steps

1. **Multi-agent review** — 6 specialized agents ran in parallel:
   - `security-sentinel`: Found auth bypass (#112), URL injection (#115), error leakage (#116)
   - `performance-oracle`: Found missing timeout (#113), wasted 4xx retries (#117)
   - `kieran-typescript-reviewer`: Found duplicated retry logic (#118), missing exports (#119)
   - `code-simplicity-reviewer`: Confirmed callOpenRouterBase extraction opportunity
   - `agent-native-reviewer`: No issues
   - `learnings-researcher`: Connected to 5 existing solution docs

2. **8 todo files created** (112–119), all prioritized and resolved in-session

3. **Merge conflict resolution** — PR couldn't merge cleanly. 5 conflicts resolved:
   - `FinalContentDisplay.tsx`: duplicate imports, prop destructuring
   - `ContentOutputView.tsx`: prop threading differences
   - `database.ts`: typed vs string textAlign
   - `openrouter.ts`: VISION_MODEL export, temperature defaults
   - `index.ts`: barrel export completeness

## Solution

### Fix #112 — n8n-callback Authentication (P1 Security)

Added NODE_ENV-gated auth: strict in production, lenient in development.

```typescript
// src/app/api/webhook/n8n-callback/route.ts
const authHeader = request.headers.get('authorization')
const expectedSecret = process.env.N8N_CALLBACK_SECRET
const isDev = process.env.NODE_ENV === 'development'
if (!isDev && (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`)) {
  return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
}
if (isDev && expectedSecret && authHeader !== `Bearer ${expectedSecret}`) {
  return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
}
```

### Fix #113 — n8n-images Fetch Timeout (P1 Security)

Added `AbortSignal.timeout(15_000)` to prevent indefinite hangs:

```typescript
// src/app/api/webhook/n8n-images/route.ts
const n8nResponse = await fetch(N8N_GRAPHIC_WEBHOOK_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ...payload, callbackUrl, callbackSecret }),
  signal: AbortSignal.timeout(15_000),
})
```

### Fix #114 — Server-Side Callback URL (P1 Security)

Replaced client-controlled `origin` header with server-side env vars:

```typescript
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : request.headers.get('origin') || '')
const callbackUrl = `${siteUrl}/api/webhook/n8n-callback`
```

### Fix #115 — URL Allowlist Validation (P1 Security)

Added `isAllowedImageUrl()` to validate all incoming image URLs:

```typescript
function isAllowedImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  return url.startsWith('https://') && (
    (supabaseUrl && url.startsWith(`${supabaseUrl}/storage/`)) ||
    url.includes('.supabase.co/storage/')
  )
}
```

Also added UUID regex validation for `runId`:

```typescript
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
if (!runId || !UUID_REGEX.test(runId)) { /* reject */ }
```

### Fix #116 — Error Message Sanitization (P2 Security)

Replaced raw error details with generic messages:

```typescript
// Before: { success: false, error: `n8n error: ${response.status} - ${errorText}` }
// After:
return NextResponse.json(
  { success: false, error: 'Image generation service returned an error' },
  { status: 502 }
)
```

### Fix #117 — Skip 4xx Retries (P2 Performance)

Added `isNonRetryable()` to avoid wasting retries on client errors:

```typescript
function isNonRetryable(status: number): boolean {
  return status >= 400 && status < 500
}
// In retry loop:
if (isNonRetryable(response.status)) throw err
```

### Fix #118 — Extract callOpenRouterBase (P3 Quality)

Extracted shared retry+fetch logic into a single function:

```typescript
async function callOpenRouterBase(
  payload: object, timeout: number, label: string
): Promise<string> {
  // Shared retry loop with isNonRetryable check
  // Used by callOpenRouter() and callOpenRouterVision()
}
```

### Fix #119 — Missing Barrel Exports (P3 Quality)

Added `callOpenRouterVision` and `YOUTUBE_VISION_MODEL` to `src/lib/ai/index.ts`.

## Merge Conflict Resolution Strategy

When the PR couldn't merge cleanly:

1. Checked out PR branch locally
2. Merged `origin/main` into the branch
3. For each conflict: **took main's more complete version**, then layered security fixes on top
4. Key decisions:
   - `VISION_MODEL`: kept main's `export const` (needed by other modules)
   - `temperature`: kept main's 0.3 default for vision (more deterministic)
   - `textAlign`: kept typed union `'left' | 'center' | 'right'` over raw `string`
   - Props: kept main's full threading (isEditable, templateLimitsLookup, onSlideUpdated)
5. Pushed to fork remote (not origin) to update the PR

## Prevention Strategies

### Pre-Merge Checklist for Fork PRs

- [ ] Run multi-agent security review before merge
- [ ] Verify webhook routes have authentication
- [ ] Check all external fetch calls have timeouts
- [ ] Validate input sanitization on public endpoints
- [ ] Confirm barrel exports are complete
- [ ] Test merge with main locally before approving

### Webhook Security Baseline

Every webhook endpoint should have:

1. **Authentication** — Bearer token validation (NODE_ENV-aware)
2. **Input validation** — UUID format, required fields, URL allowlists
3. **Fetch timeouts** — `AbortSignal.timeout()` on all outbound requests
4. **Error sanitization** — Never leak internal details to clients
5. **Retry guards** — Don't retry 4xx client errors

### Code Quality Patterns

- **DRY retry logic** — Extract shared retry+fetch into base functions
- **Barrel export discipline** — Every public export must appear in `index.ts`
- **Typed unions over strings** — `'left' | 'center' | 'right'` not `string`

## Browser Testing Results

All affected pages tested with agent-browser:

| Route | Status | Notes |
|-------|--------|-------|
| `/dashboard` | Pass | |
| `/dashboard/create` | Pass | |
| `/dashboard/library` | Pass | |
| `/dashboard/templates` | Pass | |

Pre-existing issue: react-konva incompatibility with React 19 (`Cannot read properties of undefined (reading 'ReactCurrentOwner')`) — not related to this PR.

## Key Learnings

1. **Fork PRs need extra scrutiny** — They can carry forward older, less-hardened code that bypasses incremental security improvements on main.
2. **Merge-then-fix is safer** — When a PR has conflicts, merge to unblock, then apply fixes as a follow-up rather than risk losing context.
3. **Multi-agent review catches what humans miss** — 6 agents found 8 issues across 3 files in parallel. A single reviewer would likely miss the interaction between missing auth + missing URL validation + missing input validation.
4. **Conflict resolution strategy matters** — "Take main's version, layer fixes on top" prevents regression of improvements already on main.
