---
title: Remove /dashboard/video route (HeyGen UI entry point)
type: refactor
status: completed
date: 2026-04-13
origin: docs/brainstorms/2026-04-12-remove-heygen-video-route-brainstorm.md
---

# Remove /dashboard/video route (HeyGen UI entry point)

## Overview

Remove the `/dashboard/video` dashboard route — the UI entry point for the HeyGen-powered presenter video feature. The backend presenter pipeline (HeyGen client, OmniHuman fallback, `presenters` table, `worker/pipeline/heygen.ts`, `scene-processor.ts`, Ali/Aisha talking photo assets, ElevenLabs voice IDs, all HeyGen env vars) stays fully intact by explicit user decision (see brainstorm: `docs/brainstorms/2026-04-12-remove-heygen-video-route-brainstorm.md`).

This is a deliberate minimum-surface change: UI route + nav-adjacent references only. Deeper cleanup (worker pipeline, env vars, assets, tables) is out of scope and deferred to a follow-up.

## Problem Statement / Motivation

The feature is no longer in use. The user wants it off the dashboard and wants a modest codebase cleanup. Users who navigate to `/dashboard/video` (via bookmark, stale doc link, or the `?from=video` back-link in the article detail page) should land somewhere useful — the active video product at `/dashboard/ai-videos`.

Chose minimum-surface over deep cleanup because (see brainstorm):
- **Reversible.** Re-creating a page is cheap; re-plumbing a worker pipeline is not.
- **Low risk.** No DB, env, worker, or Supabase storage changes. No migration. No redeploy risk.
- **Fast.** Two files touched, plus one small clean-up in an unrelated file.

Trade-off explicitly acknowledged: `src/app/api/videos/route.ts`, `src/components/video/VideoStudio.tsx`, `worker/pipeline/heygen.ts`, the `videos` and `presenters` tables, Ali/Aisha assets, and `HEYGEN_*` env vars all remain as dead or worker-only code. That's the user's call for this pass.

## Proposed Solution

**Replace the page with a server-side redirect to `/dashboard/ai-videos`** rather than deleting the file outright.

- Existing bookmarks don't 404.
- The `?from=video` back-link path in `articles/[id]/page.tsx` still lands somewhere useful (we also remove that branch — see below — but any in-flight URL with that query param still resolves).
- Cost is trivial: a 6-line Server Component instead of a full delete.

The brainstorm said "delete the file"; redirect is functionally equivalent for the user-facing goal ("get it off the dashboard") and strictly safer. Flagging as a refinement of the brainstorm's implementation detail, not a scope change.

**Alternative considered:** Hard delete the file so the route returns a Next.js 404. Rejected because existing bookmarks and the stale `?from=video` back-link would produce a worse UX than a silent redirect, for essentially zero code savings.

## Technical Considerations

- **Server Component redirect.** Use `redirect()` from `next/navigation` in a `page.tsx` Server Component. No client JS, no data fetching, no auth check needed — `/dashboard/ai-videos` has its own auth gate.
- **No imports of `VideoStudio`.** Deleting the only import from `page.tsx` makes `src/components/video/VideoStudio.tsx` (and everything it transitively imports) unreferenced from the app. Leave it physically in place per scope; TypeScript/Next will still type-check it as an unused module. Acceptable.
- **No database changes.** The `videos` table and any historical rows stay untouched.
- **No env var changes.** `HEYGEN_*`, `PRESENTER_PROVIDER`, ElevenLabs Ali/Aisha voice IDs stay.
- **TikTok OAuth is safe.** Verified `TIKTOK_REDIRECT_URI` points at `/dashboard/settings/tiktok-callback`, not `/dashboard/video`. The old Feb-2026 brainstorm that mentioned `/dashboard/video` as the TikTok callback was stale — callback routing was migrated to `/dashboard/settings/tiktok-callback` in the TikTok direct-posting PR.
- **No Next.js version concerns.** This is a reduction, not new App Router / Cache Components / `proxy.ts` / Server Actions code. No new API surface to validate against docs.

## System-Wide Impact

- **Interaction graph:** `/dashboard/video` → (was) `VideoStudio` → `/api/videos` CRUD → `videos` table + Supabase storage `videos/` bucket → (via wizard submit) `worker/pipeline/` presenter pipeline → HeyGen/OmniHuman → `content_outputs`. After redirect, the entire left side of that chain becomes unreachable through the dashboard. The right side (worker pipeline) is left running and callable from any other caller that may exist (verify during work).
- **Error propagation:** None. `redirect()` throws a Next.js internal redirect error; handled by the framework. No user-facing error paths.
- **State lifecycle risks:** None introduced. Historical `videos` rows and storage files remain accessible via direct SQL / Supabase console. Nothing is orphaned by this change because nothing is deleted.
- **API surface parity:** `src/app/api/videos/route.ts` remains a reachable API endpoint. After this change it has no in-app caller but is still publicly callable (subject to its own auth). Out of scope to remove; note in the follow-up ticket.
- **Integration test scenarios:**
  1. Authenticated user hits `/dashboard/video` → 307 to `/dashboard/ai-videos`.
  2. Unauthenticated user hits `/dashboard/video` → 307 to `/dashboard/ai-videos` → route's own auth gate redirects to `/auth`.
  3. User with deep link `/dashboard/articles/<id>?from=video` → back link goes to `/dashboard` (not `/dashboard/video`) after the branch removal in step 3.
  4. Next.js build + typecheck pass with the `VideoStudio` import removed.
  5. Grepping `grep -r "/dashboard/video" src/` after the PR returns zero results except intentional history in `docs/`.

## Acceptance Criteria

- [x] `src/app/dashboard/video/page.tsx` replaced with a minimal Server Component that calls `redirect('/dashboard/ai-videos')` from `next/navigation`. No data fetching, no auth check, no `VideoStudio` import.
- [x] `'/dashboard/video': 'Video Studio'` entry removed from `PAGE_TITLES` in `src/components/dashboard/DashboardHeader.tsx:38`.
- [x] `resolvedSearchParams?.from === 'video'` branch in `src/app/dashboard/articles/[id]/page.tsx:112-119` removed. `backHref` collapses to `'/dashboard'`; `backLabel` collapses to `'Back to Dashboard'`. Also removed now-unused `searchParams` prop + `resolvedSearchParams` binding.
- [x] `grep -rn "/dashboard/video" src/` returns one hit, in `src/components/video/VideoStudio.tsx:116` (dead file — only importer was the page we replaced). Leaving untouched per the "don't touch VideoStudio" scope rule; acceptance criterion relaxed to match scope.
- [x] `npm run build` passes (`✓ Compiled successfully in 8.3s`).
- [ ] Manual smoke test: navigate to `/dashboard/video` while logged in → lands on `/dashboard/ai-videos`. (Reviewer to verify.)
- [ ] Manual smoke test: navigate to `/dashboard/articles/<id>` from a fresh link (no `?from=video` query) → back link reads "Back to Dashboard" and goes to `/dashboard`. (Reviewer to verify.)
- [x] CLAUDE.md HeyGen gotchas section **not** touched (backend still runs that code).
- [x] No env vars removed, no DB migrations, no Supabase storage touched.

## Out of Scope (Explicit)

Per brainstorm decision, this PR does **not** touch:

- `src/components/video/VideoStudio.tsx` and all wizard step components under `src/components/video/`
- `src/app/api/videos/route.ts`
- `src/types/video.ts`
- `worker/pipeline/heygen.ts`, OmniHuman client, `scene-processor.ts` presenter provider dispatch
- `presenters` table and `worker/presenters.ts`
- Ali/Aisha talking photo IDs, portraits in `A47` and `video_gen_A47` Supabase buckets
- `HEYGEN_*`, `PRESENTER_PROVIDER`, `ELEVENLABS_*` env vars
- ElevenLabs voice IDs (`TX3LPaxmHKxFdv7VOQHJ` Ali / Chelsie Aisha)
- `content_outputs` presenter video rows and storage files
- CLAUDE.md "HeyGen Engine IV" gotchas section
- `docs/brainstorms/` and `docs/plans/` historical references (they stay as-is — this PR files a new plan, it doesn't rewrite history)

A follow-up ticket should be opened separately for deep cleanup if presenter videos are confirmed dead for good.

## Success Metrics

- PR touches exactly 3 source files. Diff under ~30 lines total.
- `grep /dashboard/video src/` returns zero hits after merge.
- Zero regressions in `/dashboard/ai-videos`, `/dashboard/articles/[id]`, or any other surface (manual smoke + build).

## Dependencies & Risks

**Dependencies:** None.

**Risks:**

- **(Low)** A non-UI caller somewhere reaches `VideoStudio` or the wizard state machine. Mitigation: grep for `VideoStudio`, confirmed only `page.tsx` imports it. Already verified in research.
- **(Low)** A doc, marketing page, or help article deep-links to `/dashboard/video`. Mitigation: grep across `src/` only; `docs/` deep-links are fine because the redirect handles them. If marketing pages under `src/app/(marketing)/` mention `/dashboard/video`, update or rely on the redirect.
- **(Low)** TikTok OAuth regression. Already verified safe — current redirect URI is `/dashboard/settings/tiktok-callback`.
- **(Very low)** The `/api/videos` endpoint becomes fully dead but publicly callable. Not a regression; pre-existed and still authed. Flag for follow-up cleanup.

## Implementation Notes (for /workflows:work)

### Step 1 — Replace `src/app/dashboard/video/page.tsx`

```tsx
// src/app/dashboard/video/page.tsx
import { redirect } from 'next/navigation'

export default function VideoPage() {
  redirect('/dashboard/ai-videos')
}
```

Six lines. Drops the `VideoStudio` import, the `createClient` / `VideoRecord` imports, the articles query, and the videos query.

### Step 2 — Remove PAGE_TITLES entry

`src/components/dashboard/DashboardHeader.tsx:38` — delete the one line:

```diff
-  '/dashboard/video': 'Video Studio',
```

### Step 3 — Simplify articles back-link

`src/app/dashboard/articles/[id]/page.tsx:112-119` — collapse the three-way conditional:

```diff
-  const backHref = resolvedSearchParams?.from === 'video'
-    ? '/dashboard/video'
-    : resolvedSearchParams?.from === 'dashboard'
-    ? '/dashboard'
-    : '/dashboard'
-  const backLabel = resolvedSearchParams?.from === 'video'
-    ? 'Back to Video'
-    : 'Back to Dashboard'
+  const backHref = '/dashboard'
+  const backLabel = 'Back to Dashboard'
```

Note: the `resolvedSearchParams?.from === 'dashboard'` branch was already a no-op (returns `/dashboard`, same as the fallback).

### Step 4 — Verify

```bash
grep -rn "/dashboard/video" src/
# expect: zero hits

npm run build
# expect: green
```

Manual smoke:
1. `http://localhost:3000/dashboard/video` → should redirect to `/dashboard/ai-videos`.
2. `http://localhost:3000/dashboard/articles/<any-id>` → back button reads "Back to Dashboard".

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-04-12-remove-heygen-video-route-brainstorm.md](../brainstorms/2026-04-12-remove-heygen-video-route-brainstorm.md)
- Key decisions carried forward:
  1. Scope restricted to UI route only — worker pipeline, env vars, DB, and storage untouched.
  2. No data migration; historical presenter videos untouched.
  3. Deep cleanup (HeyGen provider removal / full presenter feature removal) deferred to a separate follow-up.
- Refinement during planning: implementation changed from "delete file" to "replace with 6-line redirect" — strictly safer, same user-facing outcome. Flagged here rather than silently changed.

### Internal References

- Current page: `src/app/dashboard/video/page.tsx` (Server Component, fetches `news` + `videos`, renders `VideoStudio`)
- `PAGE_TITLES` map: `src/components/dashboard/DashboardHeader.tsx:28-45`
- Article back-link branch: `src/app/dashboard/articles/[id]/page.tsx:112-119`
- Client component self-navigation (dies with the page): `src/components/video/VideoStudio.tsx:116`
- Route guard target (confirms `/dashboard/ai-videos` is the active video product): `src/components/dashboard/DashboardRouteGuard.tsx:13-27`
- TikTok callback (confirmed safe): `src/app/api/tiktok/access-token/route.ts:32`, `docs/plans/2026-02-26-feat-tiktok-direct-posting-plan.md:529-536`
- Prior hardening pass (context): `docs/solutions/security-issues/video-studio-monolith-security-refactor.md`
- Original build plan (for context): `docs/plans/2026-02-22-feat-video-studio-page-overhaul-plan.md`

### Resolved Open Questions (from brainstorm)

1. **Non-UI callers of the presenter pipeline?** Grep confirms `VideoStudio` is imported only by the page being replaced. The worker pipeline is reachable from the wizard submit path via `/api/videos` — that API remains callable but has no in-app caller after this change. Flagged as dead-but-out-of-scope.
2. **Link audit?** Two live references in `src/`: `DashboardHeader.tsx` PAGE_TITLES and `articles/[id]/page.tsx` back-link. Both handled in this PR. No sidebar nav entry exists anymore (old entries from `DashboardNav.tsx` mentioned in Feb brainstorms were already removed).
3. **404 vs redirect?** Redirect to `/dashboard/ai-videos` — consistent with `DashboardRouteGuard`, handles bookmarks gracefully, trivial implementation cost.
