---
title: Video Studio Page Overhaul - Monolith Decomposition, Security Hardening, and Design System Migration
date: 2026-02-22
category: security-issues
tags:
  - component-decomposition
  - authentication
  - rls
  - privacy-filter
  - design-system
  - csp
  - heygen
  - refactor
  - video-studio
  - api-security
severity: high
component: src/app/dashboard/video/page.tsx
symptoms:
  - 1700-line monolith with ~40 useState hooks and no component decomposition
  - Hardcoded user ID bypassing authentication
  - 8 HeyGen proxy API routes accessible without auth
  - Article queries missing privacy filter exposing other users' content
  - Raw bg-white and inline SVGs violating design system conventions
  - Generic error messages hiding actual HeyGen failure reasons (e.g. MOVIO_PAYMENT_INSUFFICIENT_CREDIT)
  - HeyGen voice preview audio blocked by missing media-src CSP directive
  - /api/videos accepting user_id from request body instead of session
root_causes:
  - No auth middleware on HeyGen proxy routes allowing unauthenticated API credit consumption
  - Missing RLS policy on videos table
  - Session not used as source of truth for user identity in API routes
  - Privacy filter omitted from article DB queries
  - Component never refactored from initial prototype state
  - CSP next.config.js lacked media-src directive for external audio domains
  - HeyGen error details swallowed at API route and polling layer
resolution_type: refactor
---

# Video Studio Page Overhaul

## Problem

The `/dashboard/video` page was a 1700-line monolithic component with critical security, quality, and UX issues:

1. **No auth on 8 HeyGen proxy routes** — anyone could call these endpoints and burn API credits
2. **No RLS on `videos` table** — data accessible across users
3. **`user_id` accepted from request body** — spoofable identity
4. **Privacy filter missing** on article queries (exposing other users' content)
5. **~40 useState hooks** in a single component with hardcoded user IDs
6. **Generic error messages** hiding actual HeyGen API errors (e.g. `MOVIO_PAYMENT_INSUFFICIENT_CREDIT` showed as "failed")
7. **CSP missing `media-src`** — blocked voice preview audio from HeyGen domains
8. **Polling not cancelled** on modal close — React memory leak

## Solution

The page was rebuilt from scratch into 14 decomposed components, with security hardening, error surfacing, and CSP fixes applied throughout.

### 1. Monolithic Component Decomposed

**Problem**: Single 1700-line file with ~40 `useState` hooks, hardcoded user ID, and a component named `LibraryPage()`.

**Solution**: Server/client split following the `ContentWizard` pattern.

```
page.tsx (server — auth + data fetch)
  └─ VideoStudio.tsx (client — tab orchestrator)
       ├─ VideoCreateTab.tsx
       ├─ VideoLibraryGrid.tsx → VideoPreviewModal.tsx
       └─ VideoWizardModal.tsx
            └─ steps/{Language,Script,Avatar,Settings,Background,Voice,Generate}Step.tsx
```

- `page.tsx`: auth gate + data fetching with privacy filter (server component)
- `VideoStudio.tsx`: tab management + modal state (client orchestrator)
- `VideoWizardModal.tsx`: single `useState<VideoWizardData>` with partial updater pattern
- 7 step components in `steps/` directory
- Separate library grid and preview modal components

### 2. Security Hardening

**Problem**: No auth checks on 8 HeyGen proxy routes, no RLS on `videos` table, `user_id` derived from request body instead of session.

**Solution**: Auth guard added to each of the 8 routes:

```typescript
const supabase = await createClient()
const { data: { user } } = await supabase.auth.getUser()
if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
```

RLS migration applied to `videos` table:

```sql
ALTER TABLE videos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can view own videos" ON videos FOR SELECT USING (user_id = auth.uid());
CREATE POLICY "Users can insert own videos" ON videos FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users can update own videos" ON videos FOR UPDATE USING (user_id = auth.uid());
CREATE POLICY "Users can delete own videos" ON videos FOR DELETE USING (user_id = auth.uid());
```

`/api/videos/route.ts` updated to derive `user_id` from the authenticated session rather than the request body.

### 3. HeyGen Error Opacity Resolved

**Problem**: Video generation showed a generic "Video generation failed on HeyGen side" message. Actual HeyGen errors were swallowed.

**Solution**: Two-layer fix.

API route (`generate-video/route.ts`) — surface the raw error detail:

```typescript
if (!response.ok) {
  const detail = data?.error?.detail || data?.error?.message || 'Failed to generate video'
  return NextResponse.json({ error: detail }, { status: response.status })
}
```

Polling code (`VideoWizardModal.tsx`) — map known error codes to user-friendly messages:

```typescript
if (status === 'failed') {
  const errorDetail = statusData.data?.error?.detail || statusData.data?.error?.message
  const errorCode = statusData.data?.error?.code || ''
  let message = 'Video generation failed on HeyGen side'
  if (errorCode.includes('INSUFFICIENT_CREDIT')) {
    message = 'HeyGen account has insufficient credits. Please top up your HeyGen plan.'
  } else if (errorDetail) {
    message = `HeyGen error: ${errorDetail}`
  }
  setVideoError(message)
}
```

### 4. CSP Blocking Voice Previews

**Problem**: `next.config.js` had no `media-src` directive in the Content Security Policy.

**Solution**: Added `media-src` to CSP headers:

```javascript
"media-src 'self' https://*.heygen.ai https://static.heygen.ai https://resource.heygen.ai https://resource2.heygen.ai"
```

### 5. Privacy Filter on Article Query

**Problem**: Article query exposed all articles regardless of ownership.

**Solution**: Standard platform privacy filter in `page.tsx`:

```typescript
.or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
```

### 6. Polling Cancellation on Modal Close

**Problem**: Polling continued after modal close — React memory leak.

**Solution**: `AbortController` pattern:

```typescript
const abortRef = useRef<AbortController | null>(null)

// Inside poll function:
const controller = new AbortController()
abortRef.current = controller

// On modal close:
if (abortRef.current) abortRef.current.abort()
```

## Prevention & Best Practices

### Code Review Checklist

#### When Adding a New Page or Component

- [ ] Component has fewer than 300 lines. If longer, decompose before merging.
- [ ] State hooks number fewer than 8. More than 8 is a decomposition signal.
- [ ] No hardcoded user IDs, publisher IDs, or any other identity values.
- [ ] Article/content queries include the privacy filter: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`.
- [ ] Polling intervals have a corresponding cleanup function or `useEffect` return.
- [ ] Modal close handlers cancel any pending async operations.

#### When Adding a New API Route

- [ ] Route extracts user identity from session, not from `req.body` or query params.
- [ ] Service role (`createServiceClient()`) is used only for intentional RLS bypass — justify it in a comment.
- [ ] Route returns the actual upstream error message (log full body server-side).
- [ ] CSP in `next.config.js` covers any new external domain the route interacts with.
- [ ] Proxy routes that call paid external APIs are gated behind auth.

#### When Adding a New Database Table

- [ ] RLS is enabled before any data is inserted.
- [ ] Policies cover: SELECT (owner), INSERT (authenticated), UPDATE/DELETE (owner).
- [ ] Run Supabase security advisors after the migration.

### Patterns to Follow

**Identity always from session:**
```typescript
const supabase = createClient()
const { data: { user } } = await supabase.auth.getUser()
if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
// Never: const { userId } = await req.json() // spoofable
```

**Privacy filter on every `news` table query:**
```typescript
.or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
```

**Surface real errors from external APIs:**
```typescript
if (!response.ok) {
  const body = await response.json().catch(() => ({}))
  const message = body?.error?.message ?? body?.message ?? response.statusText
  console.error('[HeyGen] API error:', body)
  return NextResponse.json({ error: message }, { status: response.status })
}
```

**Decompose at the feature boundary, not after:** When adding a new feature to an existing page, create a dedicated subdirectory under `/src/components/[feature]/`. The `ContentWizard.tsx` step decomposition is the reference pattern.

### Anti-Patterns to Avoid

- **Growing a component past its seam**: If a component has 15+ state hooks, any new feature must be extracted — not added inline.
- **Trusting request body for identity**: The session is the only source of truth.
- **Adding a proxy route without auth**: Every proxy to a paid API is a financial control surface.
- **Catching errors and returning generic messages**: Generic catch blocks are a debugging tax paid on every future incident.
- **Omitting `media-src` when adding audio/video features**: Every new external media domain must update CSP in the same PR.

## Related Documentation

- [Inconsistent Error Sanitization and Auth Guards](../security-issues/inconsistent-error-sanitization-and-auth-guards.md) — Error message leakage in API routes and missing auth null guards
- [Lens Detail Page Redesign](../ui-bugs/lens-detail-two-panel-editor-redesign.md) — Monolithic component decomposition pattern (server/client split)
- [Video Studio Overhaul Plan](../../plans/2026-02-22-feat-video-studio-page-overhaul-plan.md) — Full implementation plan with architecture and acceptance criteria
- [Video Page Overhaul Brainstorm](../../brainstorms/2026-02-22-video-page-overhaul-brainstorm.md) — Key decisions: 7th sidebar item, simplified article picker, modal wizard, full rebuild scope
- CLAUDE.md: Database query conventions (RLS, privacy filters, service client bypass), error handling patterns, design system tokens
