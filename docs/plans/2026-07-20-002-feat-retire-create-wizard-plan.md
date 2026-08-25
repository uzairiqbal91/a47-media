# Retire the `/dashboard/create` content wizard — implementation plan

*Created 2026-07-20. Issue: **#370** (Transformation Phase 4). Status: **EXECUTED 2026-07-20** on branch `feat/retire-create-wizard` — operator directed combining Stage 1 + Stage 2 into a single PR (safe: wizard is 100% internal, no DDL, git-revertable). Blocker #369 closed, decisions locked. Verified against `main` (code + prod) this session via three parallel code audits.*

> **Execution note (2026-07-20):** shipped as ONE PR rather than the two staged PRs below — the owner opted to combine (the dogfood buffer is low-value for a 0-external-user internal tool). What landed: deleted the `src/components/wizard/**` tree (54 files) + the whole `src/app/api/runs/[id]/**` route tree (10 wizard-only routes) + the 4 wizard-only generators (`generate-{carousel,video,infographic,text-audio}`) + the background-job poller + 2 obsolete guard tests; turned `/dashboard/create` into a redirect stub (staff → agentic home, non-staff → `/dashboard`); repointed all entry-point fallbacks + the stray `not-found.tsx` link. Kept every shared file (figma libs, automation pipeline, render-native-graphic, format-config, types/wizard, wizard-accordion). **Verified: `next build` green (0 errors, no `/api/runs` routes remain), full `vitest` suite green (updated one canary count — content_outputs insert sites 10→4 — since the wizard held 6).** The staged plan below is retained as the design record.

---

## Plain-English summary (for the non-technical owner)

We're removing the **old step-by-step "Create" wizard** at `/dashboard/create` and making the **AI agent** the way content gets made. This is the last big step of the "agentic-native" transformation.

Why it's safe to do now:
- **Nobody outside the team uses it.** 12 runs in the last 60 days, *100% A47 staff, zero outside customers*, last used 5 days ago.
- **Most of the wiring is already done.** Last week's work already redirected 9 of the ~10 buttons that pointed at the wizard, and quietly fixed the timeout risk the original ticket worried about.
- **The delete is clean.** The wizard's own screens and its behind-the-scenes generators are used by nothing else — the automated/scheduled content path and the agent path run on completely separate code.

How we'll do it — **two steps, so it's reversible**:
- **Step 1 (this week): switch it off, keep the code.** Anyone who lands on the old wizard is redirected to the agent (staff) or their dashboard (everyone else). The old code stays in place, so if a team member finds something the agent can't do yet, we flip it back on in one line. We watch for ~1 week.
- **Step 2 (after the week is clear): delete it.** Remove the wizard screens and its now-unused generators for good, and confirm the app still builds and all tests pass.

Two decisions you already made, baked into this plan:
- **Self-serve customers keep the standalone Studio tools** (AI Videos / Images / Story Studio / Reels) — the "lens → branded content" pipeline becomes a team/agency capability.
- **We retire now; the wizard's one-tap "tweak this" buttons become a small follow-up on the agent** (tracked separately, not blocking).

---

## Locked decisions (from the owner, 2026-07-20)

1. **Non-staff path → Studio tools only.** No non-staff agentic path is built. The agent workspace stays deliberately staff-only (the #357 security posture is preserved). Retirement strands no current user (0 active non-staff workspace creators in prod; 0 non-staff wizard runs/60d).
2. **Retire without building refine first.** The wizard's refine/iterate presets (Shorter/Longer/Bolder + version compare) are NOT ported before retirement. A follow-up `refine_content` agent tool is tracked as a fast-follow (see § Fast-follow).

---

## Verified current state (this session)

**Usage (prod, last 60 days):**

| Surface | Runs | Staff | Non-staff | Distinct users | Last run |
|---|---:|---:|---:|---:|---|
| Wizard (`/dashboard/create`) | 12 | 12 | **0** | 6 | 2026-07-15 |
| Agent (`/w/…` chat) | 46 | 46 | 0 | 1 | 2026-07-19 |
| Automation/cron | 314 | — | — | 3 | 2026-07-19 |

**Two facts that changed since #370 was written (both favourable):**
- The timeout hazard in the ticket is **already fixed** — `POST /api/runs/[id]/content` is now `maxDuration = 300` (the ticket cited 120).
- The "~12 entry points to unlink" are **~90% done** — PR #406 (D2) already repointed 9 via `useAdHocCreateHref` / `useAgenticHome`. **Only one live hardcoded wizard link remains:** `src/app/not-found.tsx:168`.

**Access model (why non-staff aren't stranded):** the agentic workspace `/w/[workspaceId]` is staff-only in practice — its layout reads via a user-JWT RLS query whose sole policy (`client_workspaces.owner_all`) requires `created_by AND is_staff`, with an `is_staff`-only fallback then `notFound()`. Non-staff who were batch-provisioned a personal workspace (C2/#344) still 404 at `/w/`. Non-staff + *gated* users are already redirected off the wizard by `DashboardRouteGuard` (+ `feature-gating.ts`) and use the standalone Studio tools; non-staff + *unlocked* users lose the wizard but keep those same Studio tools. Signup is still open, but self-serve *content* was already retired (#354), and prod attests `active_nonstaff_creator = 0`.

**Clean-separation audit (what's safe to delete vs. what must survive):**

| Artifact | Verdict |
|---|---|
| `src/app/api/runs/[id]/content/route.ts` (`maxDuration=300`) | **WIZARD-ONLY** — only caller is `wizard/Step6GenerateContent.tsx:348` |
| `src/app/api/runs/[id]/content/refine/route.ts` | **WIZARD-ONLY** — only caller is `Step6GenerateContent.tsx:543`; agent has no refine wiring |
| `src/lib/content/generate-video.ts` (VPS-worker trigger) | **WIZARD-ONLY** — only importer is the content route; agent video path is fully independent |
| `src/lib/content/generate-carousel.ts` | **WIZARD-ONLY** — automation/agent use `render-native-graphic.ts` instead |
| `src/lib/content/generate-infographic.ts` | **WIZARD-ONLY** — automation uses `infographic-image.ts` |
| `src/lib/content/generate-text-audio.ts` | **WIZARD-ONLY** |
| `src/app/api/runs/[id]/render-figma-slides/route.ts` (`maxDuration=300`) | **WIZARD-ONLY (trigger)** — only fetched by Step6; dormant internal-secret branch has no caller |
| `src/components/wizard/**` (54 files) + `TemplateAssigner.tsx` | **WIZARD-ONLY** |
| `useBackgroundJobPoller` + `BackgroundJobManager` + `stores/background-jobs.ts` | **WIZARD-ONLY (functionally)** — the wizard's Step6 is the only producer of jobs |

> ⚠️ **Three files that LOOK wizard-owned but are SHARED — DO NOT DELETE** (verified by grep): `src/lib/wizard/format-config.ts` (imported by `automation/pipeline.ts` + `infographic-image.ts`), `src/types/wizard.ts` (8 non-wizard importers incl. `useNewsSearch`, social-post routes, `DashboardArticleCard`), and `src/components/ui/wizard-accordion.tsx` (Story Studio + Lens QA/Samples wizards).

---

## Stage 1 — Switch off + dogfood (PR 1, reversible)

**Goal:** make the wizard unreachable by navigation while keeping every line of its code, so a gap found during dogfooding is a one-line revert, not a resurrection.

1. **Turn the wizard page into a staffness-aware redirect** — `src/app/dashboard/create/page.tsx`:
   - Resolve the visitor's `is_staff` (the page already authenticates and fetches the publisher).
   - **Staff** → their agentic home via `resolveAgenticCreateHrefForUser(user.id)` (the server-side helper D2 already ships in `src/lib/workspace/ad-hoc-create.ts`), i.e. `/w/{personalWorkspace}`; if it returns null for any reason, fall back to `/dashboard`.
   - **Non-staff** → `/dashboard` (they then reach the Studio tools; per the locked decision there is no agentic path for them).
   - Keep the file as a thin redirect (mirrors the existing `/dashboard/brand-rag` redirect-stub pattern) so bookmarks never 404.
2. **Fix the one remaining hardcoded link** — `src/app/not-found.tsx:168`: change `href="/dashboard/create"` → `href="/dashboard"` (the 404 page is outside the dashboard layout, so it has no `AdHocCreateProvider` context; `/dashboard` is the safe universal landing that then routes correctly).
3. **Leave all wizard components, hooks, stores, and API routes untouched** — this stage deletes nothing.
4. **Heads-up to the 6 staff users** (Slack): "the Create wizard now routes to the agent — ping us this week if anything the agent can't do."

**Verify (Stage 1):** `npm run build` green · `tsc --noEmit` clean on the two touched files · manually confirm `/dashboard/create` redirects (staff → `/w/…`, non-staff → `/dashboard`) and the 404 CTA lands on `/dashboard`.

**Rollback (Stage 1):** revert the redirect in `page.tsx` (one commit) — the full wizard is instantly live again.

**Dogfood window:** ~1 week. Exit criteria: no staff report a capability the agent can't cover (format coverage is already handled by #369). If a real gap surfaces, pause here, address it, then resume.

---

## Stage 2 — Delete (PR 2, after dogfood clears)

**Pre-flight safety sweep (do this first):** grep every file under `src/components/wizard/` for importers *outside* `src/components/wizard/`. Expected result: none (except the page, which is now a redirect). This catches any stray shared component before deletion. Pay special attention to the three social modals (`FacebookPostModal`, `TikTokPostModal`, `YouTubePostModal`) under `wizard/` — confirm nothing outside the wizard imports them (note the *separate* `src/components/library/YouTubePostModal.tsx` is a different file and stays).

**Delete — frontend:**
- `src/components/wizard/**` (entire tree, 54 files, incl. `TemplateAssigner.tsx`).
- `src/hooks/useBackgroundJobPoller.ts`, `src/components/BackgroundJobManager.tsx`, `src/stores/background-jobs.ts` — and remove the `BackgroundJobManager` import + mount in `src/app/dashboard/layout.tsx` (lines 8 and 95).
- Reduce `src/app/dashboard/create/page.tsx` to nothing more than the redirect stub (or delete it if bookmarks are deemed unimportant — redirect stub preferred).

**Delete — backend (wizard-only):**
- `src/app/api/runs/[id]/content/route.ts`
- `src/app/api/runs/[id]/content/refine/route.ts`
- `src/app/api/runs/[id]/render-figma-slides/route.ts`
- `src/lib/content/generate-carousel.ts`
- `src/lib/content/generate-video.ts`
- `src/lib/content/generate-infographic.ts`
- `src/lib/content/generate-text-audio.ts`

**Repoint the non-staff fallback (entry points):** the 9 D2-repointed callers currently pass `/dashboard/create` as the *non-staff* fallback. Change that fallback target to `/dashboard` in each (mechanical; grep `'/dashboard/create'` across `src/`). Files: `NavSheetContent.tsx`, `OnboardingChecklist.tsx`, `ContentPipeline.tsx`, `TrendingSources.tsx` (×2), `DashboardArticleCard.tsx`, `lens/LensDetailView.tsx`, `articles/[id]/page.tsx`, `history/[id]/page.tsx`, `useBackgroundJobPoller.ts` (the last is being deleted anyway). Also remove the now-dead literals: `NavSheetContent.tsx:28` (`navItems` href) and the `'/dashboard/create'` key in `DashboardHeader.tsx:40` `PAGE_TITLES`.

**Do NOT delete (shared / surviving) — reconfirm before the PR:**
- `src/lib/figma/**` (compose-slide-server, template-resolver, api, types, format-presets) — carousel editor, templates dashboard, `api/figma/**`.
- `src/lib/content/render-native-graphic.ts`, `src/lib/content/infographic-image.ts` — automation/agent carousel + infographic renderers.
- `src/lib/automation/pipeline.ts` (`generateContentForRun`) and the `cron/automation` path.
- `src/lib/wizard/format-config.ts`, `src/types/wizard.ts`, `src/components/ui/wizard-accordion.tsx` (the three shared-but-wizard-looking files).
- `src/lib/carousel/**`, `src/components/carousel-editor/**`, `src/components/figma/**`, `src/components/brand-kit/**`.
- VPS worker infra: `VIDEO_WORKER_URL`, the drain/poll crons (`reels-drain`, `ai-video-queue`, `ai-video-reupload`, `poll-byteplus`, `poll-dashscope`), and the agent's own trigger in `agent-tools.ts`.
- All standalone Studio tools: `/dashboard/ai-videos`, `/dashboard/ai-images`, `/dashboard/story-studio`, `/dashboard/reels`.

**Verify (Stage 2):**
- `npm run build` green (this is the real test — Next 16 fails the build on any dangling import from a deleted module).
- `npm run test:run` (Vitest) green.
- `tsc --noEmit` clean.
- `npm run lint` clean.
- `rg "dashboard/create" src` returns only intended results (the redirect stub, if kept); `rg "Step[1-6]" src/components` shows no dangling wizard-step references.
- Manual: every "Create" entry point (nav, onboarding, pipeline, trending, article card, lens, history) lands staff on `/w/…` and non-staff on `/dashboard`; `/dashboard/create` still redirects; automation cron + a manual agent run both still produce content (smoke).

**Rollback (Stage 2):** `git revert` the deletion PR — everything is recoverable from git; no data or migrations are touched (this is a pure code change, no DDL).

---

## Fast-follow (out of scope here, tracked)

**Agent `refine_content` tool.** The wizard's one-tap refine presets (`src/lib/wizard/format-config.ts` presets: text → Shorter/Longer/More Casual/More Formal/Add Data/More Story; graphics → Bolder Colors/Simpler Layout/More Detail) and version-compare have no agent equivalent yet. Per the locked decision this does NOT block retirement. Open a small issue/plan to add a `refine_content` agent tool that re-runs generation on an existing output with an instruction string (the deleted `content/refine/route.ts` logic is recoverable from git as a reference). Already flagged as a Phase-1 sub-item in the transformation backlog.

---

## Acceptance criteria (from #370)

- [ ] No user-facing path reaches the interactive wizard; `/dashboard/create` redirects (staff → agent, non-staff → dashboard).
- [ ] All content generation goes through the agent (or automation/Studio); the agent can produce any user-requested format (satisfied by #369, already closed).
- [ ] No dead wizard components, hooks, stores, or unreferenced API routes remain.
- [ ] `build` + `test:run` + `tsc` + `lint` all green; automation cron and a manual agent run both still produce content.
- [ ] The three shared files (`format-config.ts`, `types/wizard.ts`, `wizard-accordion.tsx`) and `src/lib/figma/**` are intact.

## Risk register

- **A staff member relies on a wizard-only capability we didn't spot.** → Mitigated by the Stage-1 redirect + 1-week dogfood with instant revert (code retained).
- **A shared file gets deleted by accident.** → Mitigated by the explicit DO-NOT-DELETE list + the Stage-2 pre-flight import sweep + the `build` gate (dangling imports fail the build loudly).
- **Non-staff customer signs up mid-retirement and wants lens-based content.** → Accepted per the locked decision (Studio tools are their path); revisit only if self-serve agentic content becomes a goal (would reopen the staff-only `/w/` gate deliberately).
- **No DDL / no data risk.** This is a pure code change; nothing in the database is touched.
