# A47 Workbench — Resume State (after the Onboarding Lifecycle + Canonical Brand Doc + Chat Overhaul)

*Snapshot: 2026-07-16. Work lives on branch `feat/client-onboarding-lifecycle-brand-doc` → **PR #354** (open, under review). Supersedes the relevant "resume points" in `2026-07-15-002-run1-resume-state.md`.*

This is the single handoff doc for this line of work. In a new session, point me here (or say "continue the onboarding-lifecycle work") and I'll rebuild the task list.

## Done — PR #354 (open, not yet merged)

Implements the plan `docs/plans/2026-07-16-001-feat-client-onboarding-lifecycle-brand-doc-plan.md` (units O1–O8) plus a live-e2e-driven follow-up round. Commits: `67a633c8` (O1–O8), `d69db22a` (unblock e2e), `9a990f87` (409 copy), `aa0e7520` (library + brand cleanup), `f7ff2733` (chat overhaul), `955417fc` (token streaming).

- **Client lifecycle** — `client_workspaces.onboarding_status` (`onboarding`/`onboarded`) + `onboarded_at/by` + `content_language`. A client's life begins in **Mission Control → Add Client** (name only → `onboarding`, creator auto-assigned as AM). Approving the editorial guideline is a **hard gate**: it flips `onboarded`, stamps the approver (CAS), and unlocks the workspace.
- **The guideline is the deliverable; the lens is under the hood.** Generating the House Lens during onboarding **auto-promotes it to Definitive** (no manual lens/Definitive step). The operator only builds & approves the 23-section Editorial Guideline.
- **`rendered_markdown` on save + insert (O2)** — approval now actually reaches the agent (`loadBrandIdentity` reads only the current+approved version).
- **Canonical Brand tab (O3)** — `GET /api/w/[id]/brand-doc` + a rewritten `/w/[id]/brand`: Voice (lens) · the guideline editor (markers + inline edit + approve CAS) · Visual Identity · Brand Sources. Manual colours/guidelines/AI-avatar editors **removed** (colours derive from the scraped `visual_identity` palette, which drives image gen; the guideline supersedes freeform text).
- **Deep-research engine (O5)** — staff-triggered, cost-capped, poll-based (Vercel `after()` + `withAdvisoryLock`); reuses `research_topic` (Tavily/Grok) + revived `extractWebsiteBrand`; merges §17/§18/§19 as `INFERRED_NEEDS_VALIDATION`, **never clobbering a confirmed field**, and un-approves the guideline so re-approval is required. New `brand_research_runs` table.
- **Hard gate (O6)** — `requireOnboarded()` on agent-chat / automations / publish / social-post-generate + the `/w` layout redirect. `/dashboard/clients` retired to redirects (the `api/clients/**` engine untouched).
- **content_language (O7)** — injected into the agent prompt as a "WRITE IN X" directive.
- **Chat overhaul** — SSE anti-buffering headers + `force-dynamic` (fixes "only appears after refresh"); `done`-reconcile against persisted messages; **source citations** (research returns real `sources`; clickable chips; model prompted to cite); **markdown** replies; and **token-by-token streaming** (`streamAssistantTurn` streams content tokens live while reassembling fragmented tool-call deltas — 5 unit tests).
- **Content Library** — list/grid view toggle.

**Verified:** `npm run build` green; `npm run test:run` green (1608+ pass; the only failure is the pre-existing unrelated `compliance-intake` test); `tsc` clean (bar 4 pre-existing unrelated errors); live e2e Tests A–E passed by the operator; chat confirmed working.

**Migrations — APPLIED to prod 2026-07-16** (hand-run, verified): `20260716_client_onboarding_status.sql` (0 existing clients left non-onboarded; berita ks onboarded) and `20260716_brand_research_runs.sql` (RLS on; no TRUNCATE/INSERT for `authenticated`). Also a targeted `am_user_id = created_by` backfill for the in-flight test client `xyz`.

## ⚠️ At/near merge — do these (migrations are live, code is not)

1. **Interim-window grandfather.** The migrations are applied but the code isn't deployed to `main` yet. Any client created via the **old** prod flow between now and merge lands `onboarding` (locked) with no AM once the new code ships. This is the **one canonical copy** of this SQL — the PR body links here; do not paste a second variant anywhere.

   > **🚫 This runs BEFORE the deploy, never after.** It is idempotent in the trivial sense (running it twice = once), but its *safety is time-dependent*, which is the trap: before the deploy, every `onboarding` row is by definition an old-code accident and flipping it is correct. After the deploy, `onboarding` is the **correct** state for a genuine new Add Client — and this UPDATE would silently unlock a half-onboarded client, handing its unreviewed guideline to the agent. That is the exact bug this release exists to prevent. If a client is locked *after* the deploy, fix that one row by id; never re-run the sweep.

   **1a. Look before you fire.** Never run the UPDATE blind — read what it would touch:
   ```sql
   SELECT id, name, slug, created_at, created_by, am_user_id
   FROM public.client_workspaces
   WHERE onboarding_status='onboarding' AND archived_at IS NULL
   ORDER BY created_at;
   ```
   Expect: nothing but old-code accidents and known e2e throwaways. Anything that looks like a **genuine in-progress onboarding** (started on the preview deploy, which writes to this same prod DB) must be excluded by id below — flipping it would unlock a client whose guideline nobody has approved.

   **1b. Sweep, bounded by time.** Paste the current UTC instant as `:cutoff` (it must be *before* the deploy goes live). The `created_at < :cutoff` bound is what stops a late or careless re-run from reaching a row created by the new code:
   ```sql
   UPDATE public.client_workspaces
     SET onboarding_status='onboarded',
         onboarded_at=COALESCE(onboarded_at, created_at, now()),
         am_user_id=COALESCE(am_user_id, created_by)
   WHERE onboarding_status='onboarding'
     AND archived_at IS NULL
     AND created_at < :cutoff                                -- e.g. '2026-07-16T19:00:00Z'
     AND id <> '0e4d45e6-cb59-41d2-b2ba-c6d1320a3255';       -- exclude the xyz throwaway
   ```

   **1c. Confirm.** Re-run 1a — it must return only rows you deliberately excluded.
2. **Archive the `xyz` test client** (and any other e2e throwaways).
3. **Decide: approve existing clients' guidelines?** berita ks / Myco / South Era have drafted-but-**unapproved** guidelines, so the agent does not read them yet (O2 gate). One-click approve on each Brand tab opts them in. Optionally backfill `content_language='ms'` for berita ks.

## Pending work — resume points

### 1. Chat — remaining polish *(from the overhaul)*
- **Per-source freshness**: citations show outlet + link but not per-source dates. Thread Tavily's `published` date into `research_topic`'s `sources` and render "· 2h ago" on the chips (`src/lib/ai/research-topic.ts` + `ChatMessage.tsx`).
- **Reconcile-on-done replaces messages wholesale** → the client-only "✅ Content ready" note vanishes and there's a possible micro-flicker at turn-end. Refine to merge (dedupe by DB id) instead of replace (`ChatPanel.tsx` `case 'done'`).
- **"Thinking…" status** doesn't auto-clear when tokens start (cosmetic); clear it on the first `text_delta`.
- **Mid-stream retry is partial.** `streamAssistantTurn` now retries transient 429/502/503 (3×, backoff — matching `callOpenRouterBase`), but only while **no tokens have been emitted yet**; retrying after that would replay visible text as a duplicated reply. So a hiccup *mid-reply* still surfaces partial text + an error. A truly resumable mid-stream retry would need the partial content persisted and the request continued from it.

### 2. Gate ergonomics — fold `requireOnboarded` into the shared authorizer
`requireOnboarded` is an opt-in second call after `resolveWorkspaceActor`; a future side-effecting workspace route could forget it. Consider `resolveWorkspaceActor(..., { requireOnboarded: true })` (read surfaces opt out explicitly) or a test/lint guard, per CLAUDE.md's "one predicate, every surface" altitude.

### 3. Client-reviewer tier *(designed-for, not built)*
`canApprove` is modeled as a capability (currently `is_staff`) so a `client_reviewer` role drops in without a route rewrite. Building the login/invite + role is out of scope for #354 (plan Decision 1). Approvals must stay server-verified — never a client-held token.

### 4. Retire the legacy per-user `brand_kits` readers + voice re-key *(the north-star)*
Voice is still mis-keyed by `publisher_id` with no workspace link (`resolveAutomationVoice`); `loadBrandIdentity` deliberately omits voice until that's re-keyed. Carries over from `2026-07-15-002`'s point #2.

### 5. Slice 6 — the durable agent runtime *(the last big infra piece)*
Trigger.dev v4 (`wait.forToken` for human-in-the-loop; DB-CAS exactly-once for paid tool calls; crash-resume reconciler). Deep research is intentionally Vercel async/poll for now, NOT the durable runtime. Plan: `docs/plans/2026-07-14-003-…`.

### 6. Testing gaps
- **Integration suite (`npm run test:integration`) not run** — needs a local Postgres + `TEST_DATABASE_URL`. Both new migrations ARE registered in `__tests__/integration/global-setup.ts`; run it once to confirm the schema + REVOKE assertions.
- **CI fresh-replay still self-skips** (see memory `ci-fresh-replay-silent-pass` / resume-state #6): the migrations-fresh-replay + REVOKE security probe never actually run, so the new migrations' grants aren't CI-verified (I verified `brand_research_runs` grants by hand against prod).
- Chat UI components have no unit tests (presentational; covered by typecheck + manual e2e).

### 7. Deferred, out of scope for #354
The 6-step Create wizard; and the pre-existing repo debts noted in `2026-07-15-002` (rename legacy migration filenames so fresh-replay runs; robust agent article search).

## Security — confirm before anything else
- `brand_research_runs` (and any new SECURITY DEFINER RPC) MUST keep the full REVOKE footer (`sec-new-01`). Verified live: RLS on, `authenticated` has SELECT only (no TRUNCATE/INSERT), anon denied.
- Approve attribution is server-verified (`onboarded_by` / `approved_by` = the signed-in staff actor, never client-supplied).
- Research merge writes only `INFERRED/NEEDS_VALIDATION` targets and un-approves — it can never publish unvalidated content as approved.

## How to resume
1. Read this file. 2. Check PR #354 status (merged? if so, run the interim-window grandfather + archive `xyz`). 3. Pick a resume point above. Chat polish (#1) and the `requireOnboarded` fold-in (#2) are the smallest next wins.
