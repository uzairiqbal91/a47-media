---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
title: Workspace Content Visibility (ENG-68 + ENG-40) - Plan
date: 2026-07-22
linear: [ENG-68, ENG-40]
---

# Workspace Content Visibility (ENG-68 + ENG-40) - Plan

## Summary

Content generated inside a client workspace is visible only to the staff member whose run produced it. This breaks two ways: a colleague's content is invisible on the content hub feed and the agent-chat feed panel (**ENG-68**), and new content never arrives live — it only surfaces on a manual full-page refresh, and cross-staff/background content not even then (**ENG-40**). Both are the same root cause: `content_outputs` visibility is keyed on the run's `publisher_id`, not workspace membership.

The fix is two-layer: (1) switch the content-feed route's primary query from the RLS user client to the already-authorized `actor.client` — closing the **fetch** path for the hub and chat feeds; (2) add an `is_staff` / workspace-membership arm to the `content_outputs` SELECT RLS policy — so the existing Supabase realtime subscription **delivers** colleague and background INSERTs live. Plus creator attribution on each feed card.

**Product Contract preservation:** Product Contract unchanged. Planning resolved the deferred fix-shape and attribution-source questions (see Key Technical Decisions); no product scope was altered.

**Depth:** Standard (security-sensitive — touches `content_outputs` RLS; mandatory security review before the policy migration lands).

---

## Goal Capsule

**Objective.** Make generated content in a client workspace visible to *every* authorized staff viewer — not just the run's producer — and make new content (colleague's and background/automation) appear **live**, without a manual refresh. Label each item with its creator.

**Product authority.** Andre Teow.

**Open blockers.** None. One mandatory gate: RLS security review of U3 before merge (see Verification Contract).

---

## Problem Frame

Root cause (verified against the codebase):

- **Fetch path (ENG-68).** `src/app/api/content-feed/route.ts:58` builds the primary content query on `supabase` — the RLS-bound user client — even though `resolveWorkspaceActor` was already called (`:48`) and returns a service-role `actor.client`. The intended `.eq('client_workspace_id', workspaceId)` filter (`:99`) is silently AND-ed with the `content_outputs_select_own` RLS policy (`runs.publisher_id = auth.uid()`), so a staff viewer sees only content whose run *they* triggered. The comment at `:45-47` already states the feed must be workspace-scoped — the client choice on `:58` violates its own stated intent. The agent-chat feed panel reuses this same endpoint with a `conversation_id` param (`:110-112`), so both halves of ENG-68 are one bug.
- **Live-delivery path (ENG-40).** `src/components/workspace/WorkspaceProvider.tsx` subscribes to `content_outputs` INSERTs filtered by `client_workspace_id`, but realtime evaluates events as `authenticated` under the same `content_outputs_select_own` policy — so colleague/background INSERTs are filtered out of the stream. Background/automation (cron) content has no live chat stream to bump the feed either. Net: new content appears only on manual refresh, and cross-staff/background content not even then (the refresh re-runs the same RLS-scoped query).

The `content_outputs_select_own` SELECT policy (`supabase/baseline/0001_public_schema.sql:7871-7873`) has no `is_staff` or workspace-membership arm — the deferred "Option B" every related code comment references.

---

## Requirements

Carried from the Product Contract (unchanged), tagged for traceability:

- **R1** — Content hub feed shows all current content in a workspace to any authorized staff viewer, regardless of the run's producer.
- **R2** — The agent-chat feed panel (conversation-scoped) shows a colleague's content, not only threads the viewer started.
- **R3** — New content auto-appears live (no manual refresh) for three cases the current build misses: a colleague's run, background/automation (cron) runs, and runs started after the viewer opened the page.
- **R4** — Each feed item is labeled with its creator (name + avatar or equivalent).
- **R5** — No cross-workspace leak: visibility is conferred only by *this* workspace's authorization (`created_by = actor OR is_staff(actor)`). Non-staff/owner scoping is unchanged.

Acceptance signals: see the Product Contract's "Acceptance signals" and the per-unit test scenarios below.

---

## Key Technical Decisions

**KTD1 — Two-layer fix, not one.** The route-client switch (U1) alone fixes the fetch path but *not* live cross-staff delivery, because realtime is evaluated per-event under RLS. The RLS arm (U3) alone is more invasive and does not change that the feed route ignores its authorized client. Both are required to satisfy R1–R3. *Rationale:* R3 explicitly requires live delivery of colleague/background content; only the RLS arm makes the existing realtime subscription carry those events.

**KTD2 — Reuse the established `actor.client` pattern.** `active-runs/route.ts` and `conversations/route.ts` already query workspace data through `actor.client` (service role) with `.eq('workspace_id'/'client_workspace_id', …)` as the real boundary. U1 makes the feed route follow the same pattern it already uses for its own automation sub-queries (`content-feed/route.ts:123,182`). No new pattern invented.

**KTD3 — RLS arm mirrors the resolver predicate.** The new `content_outputs` SELECT arm grants visibility when the viewer is authorized for the row's `client_workspace_id` under the *same* predicate `resolveWorkspaceActor` uses — `is_staff(auth.uid()) OR the workspace's created_by = auth.uid()` — so DB-level and route-level authorization agree. *Rationale:* divergent predicates are how cross-workspace leaks happen; keep one boundary definition.

**KTD4 — Attribution via `publisher_id` → publishers profile.** Resolve `runs.publisher_id` to a display name + avatar through the `publishers` table (`id = publisher_id`) as a bounded batch lookup in the feed route, attached to each item. *Rationale:* `publisher_id` is already selected; a page-bounded batch keyed on the current page's ids avoids per-row queries. Confirm the exact display columns during U2.

**KTD5 — `runs` SELECT RLS left unchanged (scoped out).** Every path these two bugs touch — the feed query (post-U1), the realtime subscription (on `content_outputs`), the chat conversation list, and active-runs — reads through `actor.client` (service, RLS-bypassing) or subscribes to `content_outputs` only. No RLS-client read of `runs` gates these bugs, so the `runs_select_own` policy is not modified here. If a future RLS-client `runs` read needs cross-staff visibility, that is separate work.

---

## High-Level Technical Design

Two delivery paths, one shared RLS gate. U1 fixes the left path; U3 fixes the right.

```mermaid
flowchart TD
    subgraph Fetch["Fetch path — ENG-68"]
      A[Staff viewer opens hub / chat feed] --> B[GET /api/content-feed]
      B --> C{query client?}
      C -->|"today: RLS user client<br/>(publisher_id = auth.uid)"| D[only own content ❌]
      C -->|"U1: actor.client (service)<br/>+ .eq client_workspace_id"| E[all workspace content ✅]
      E --> F[U2: join publisher_id → creator label]
    end
    subgraph Live["Live-delivery path — ENG-40"]
      G[Colleague / cron run inserts content_outputs] --> H[Supabase realtime<br/>filter client_workspace_id]
      H --> I{RLS SELECT policy}
      I -->|"today: publisher_id = auth.uid only"| J[event dropped for co-viewer ❌]
      I -->|"U3: + is_staff / workspace arm"| K[event delivered → bumpFeedRefresh → refetch via U1 feed ✅]
    end
```

*Directional guidance, not implementation specification.*

---

## Implementation Units

### U1. Switch content-feed query to the authorized actor client

**Goal.** Fix the fetch path so an authorized staff viewer sees all workspace content on both the hub feed and the chat-scoped feed. (R1, R2, R5)

**Dependencies.** None.

**Files.**
- `src/app/api/content-feed/route.ts` (modify)
- `src/app/api/content-feed/route.test.ts` (create, if a colocated test harness exists for route handlers; otherwise place under the repo's API-route test location)

**Approach.** Change the primary query builder at `:58` from `supabase` to `actor.client` (the service-role client already resolved at `:48` and used by the automation sub-queries at `:123,182`). The `.eq('client_workspace_id', workspaceId)` filter (`:99`) becomes the real authorization boundary, backed by the `resolveWorkspaceActor` check at `:48-49` (defense-in-depth). Do not weaken any input validation (cursor/conversation UUID guards at `:110,147-148` stay). Leave the `runs!inner` embed intact — under the service client it is no longer RLS-filtered.

**Patterns to follow.** `src/app/api/agent/[workspaceId]/active-runs/route.ts` and `.../conversations/route.ts` — actor-resolved, service-client, workspace-scoped reads.

**Test scenarios.**
- Covers AE (staff cross-visibility). Staff B, authorized for workspace W, requests the feed for W → sees a content item whose run was triggered by staff A. (R1)
- Chat-scoped: same request with `conversation_id` of a thread A started → B sees A's content in that thread. (R2)
- Isolation: staff B authorized only for W requests the feed for workspace X → 403/empty, no rows from X leak. (R5)
- Solo preserved: a staff member sees their own content exactly as before.
- Unauthorized caller (no `resolveWorkspaceActor` pass) still gets the existing error response.

**Verification.** Two staff accounts in one workspace each see the other's content via the endpoint; a third account not in the workspace sees nothing from it.

### U2. Creator attribution on feed items

**Goal.** Label each feed item with who created it. (R4)

**Dependencies.** U1.

**Files.**
- `src/app/api/content-feed/route.ts` (modify — add creator resolution + response fields)
- `src/components/workspace/ContentFeed.tsx` (modify — render creator name/avatar on the card)
- test file alongside the route (extend U1's) and, if component tests exist for `ContentFeed`, a rendering assertion

**Approach.** After the page is fetched, collect the distinct `runs.publisher_id` values for the page and batch-resolve them against the `publishers` table (`id IN (…)`) for display name + avatar — a single page-bounded query, mirroring the automation-marker batch lookup at `:177-196`. Attach `creator: { id, name, avatarUrl } | null` to each formatted item. Render a compact creator marker on the feed card. Confirm the exact `publishers` display columns before wiring (KTD4); if avatar is absent, fall back to name/initials.

**Patterns to follow.** The page-bounded batch-lookup + `Set`/`Map` enrichment already in `content-feed/route.ts:177-196`. `publishers` access convention (`.eq('id', …)`) per project DB rules.

**Test scenarios.**
- A feed item produced by staff A carries `creator.name` = A's display name. (R4)
- Multiple items from different creators each resolve to the correct creator; a single batch query is issued for the page (no N+1).
- Missing/unresolvable publisher → `creator` is null and the card falls back to initials/placeholder, no crash.

**Verification.** Feed cards visibly show "by \<creator\>" and match the producing account.

### U3. Add is_staff / workspace-membership arm to content_outputs SELECT RLS

**Goal.** Make realtime deliver colleague and background INSERTs to authorized staff viewers, live. (R3, R5)

**Dependencies.** None (independent of U1, but the end-to-end live result depends on U1's feed refetch).

**Files.**
- `supabase/migrations/<timestamp>_content_outputs_select_workspace_staff_arm.sql` (create — manual-run migration per project convention)
- Update the schema baseline/reference if the repo graduates applied migrations into `supabase/baseline/` (follow the established process; do not hand-edit baseline as the source of truth).

**Approach.** Replace `content_outputs_select_own` with a policy that keeps the existing owner arm AND adds a workspace-membership/staff arm mirroring the resolver predicate (KTD3): a row is visible when `is_staff(auth.uid())` is true, OR its `client_workspace_id` belongs to a `client_workspaces` row the viewer is authorized for (`created_by = auth.uid()`), OR the existing `runs.publisher_id = auth.uid()` owner path. The `is_staff` arm is what lets a staff co-viewer receive realtime events for content they did not produce. Do **not** broaden INSERT/UPDATE policies — this is a SELECT-visibility change only. Preserve cross-workspace isolation: the workspace arm must be membership-scoped, never `USING (true)`.

**Execution note.** Security-sensitive. Draft the policy, then run the mandatory RLS security review (Verification Contract) *before* merge — confirm no anon/authenticated broadening, no cross-workspace leak, and that TRUNCATE/other grants are untouched (per the project's SECURITY DEFINER / default-privileges rules).

**Patterns to follow.** `supabase/migrations/20260718_harden_client_workspaces_owner_all_staff_gate.sql` and `20260720_brand_kits_workspace_rls.sql` — both add `is_staff` arms to workspace-scoped RLS. `20260720_enable_content_outputs_realtime.sql` — the realtime publication this arm activates for cross-staff events.

**Test scenarios.**
- Realtime: with staff B's workspace feed open, staff A (or a cron automation) inserts a `content_outputs` row for workspace W → B's client receives the INSERT event and the feed refetches. (R3)
- Background/automation: a cron run (no live chat stream) inserts content for W → it appears in B's open feed without a refresh. (R3)
- Late-started run: a run started after B opened the page lands live. (R3)
- Isolation (critical): staff B authorized only for W does **not** receive realtime events, and cannot SELECT rows, for workspace X. (R5)
- Non-staff/owner scoping unchanged: an owner-only (non-staff) viewer's visibility is exactly as before.
- Policy audit: INSERT/UPDATE policies and non-SELECT grants are unchanged by the migration.

**Verification.** Manual two-account realtime smoke on a preview/staging DB: colleague and cron content appear live in a co-viewer's feed; a non-member account receives nothing. RLS security review signed off.

### U4. End-to-end live-delivery verification and wiring gap-check

**Goal.** Confirm the realtime subscription → feed-refetch loop actually surfaces the now-permitted cross-staff/background events, and close any client-side wiring gap. (R3)

**Dependencies.** U1, U3.

**Files.**
- `src/components/workspace/WorkspaceProvider.tsx` (verify/adjust the `content_outputs` subscription + `bumpFeedRefresh`)
- `src/components/workspace/ContentFeed.tsx` (verify the refetch consumes `feedRefreshKey` and shows new items)
- `src/components/workspace/useInFlightRunWatcher.ts` (assess only — confirm whether background runs still need poll-adoption once realtime carries them; adjust only if a gap remains)

**Approach.** With U1 + U3 in place, trace one colleague INSERT and one cron INSERT through: realtime event → `bumpFeedRefresh()` → `ContentFeed` refetch (now via `actor.client`, so it returns cross-staff content). Confirm no client-side filter re-imposes creator scoping. Only if background/automation content is still missed (e.g., the subscription filter or refetch path excludes it) add the minimal wiring — do not expand the watcher's scope speculatively (route tangential improvements to Deferred).

**Execution note.** Verification-first; treat code changes here as gap-fills, not planned rewrites.

**Test scenarios.**
- Integration: a simulated colleague INSERT event triggers a feed refetch that includes the new item. (R3)
- Integration: a cron/background INSERT (no chat stream) surfaces in the open feed. (R3)
- No regression: the viewer's own chat-driven content still lands live via the existing SSE `done` bump.

**Verification.** The R3 acceptance signal holds end-to-end in a live two-account test with U1+U3 deployed.

---

## Verification Contract

- **Gate 1 — RLS security review (mandatory, blocks merge of U3).** Before the U3 migration lands: confirm the new SELECT policy adds no anon/authenticated broadening, is membership-scoped (never `USING (true)`), leaves INSERT/UPDATE and TRUNCATE/other grants untouched, and mirrors the `resolveWorkspaceActor` predicate. Cross-workspace isolation test (R5) must pass.
- **Gate 2 — Cross-staff visibility (R1, R2).** Two-account test: each staff member sees the other's content on the hub feed and in a shared chat thread.
- **Gate 3 — Live delivery (R3).** Two-account realtime smoke on a preview DB: colleague, cron/background, and late-started content appear in a co-viewer's open feed with no manual refresh.
- **Gate 4 — Isolation (R5).** A staff account not authorized for a workspace sees none of its content, via neither the feed endpoint nor realtime.
- **Gate 5 — Attribution (R4).** Feed cards show the correct creator.
- Existing unit/integration suite (Vitest) green; no regression to solo-viewer live behavior.

---

## Scope Boundaries

**In scope.** R1–R5 as above: fetch-path fix (U1), attribution (U2), RLS arm for live delivery (U3), end-to-end live verification (U4).

### Deferred to Follow-Up Work
- `runs` SELECT RLS staff arm — not needed by these bugs (KTD5); only if a future RLS-client `runs` read requires it.
- Poll-watcher scope expansion beyond the minimal U4 gap-fill (e.g., adopting all background runs proactively).
- Richer attribution (per-item activity history, filter-by-creator).
- Reworking the watcher time windows (`GIVE_UP_MS` 15 min / `RECENT_WINDOW_MS` 30 min) except where they block R3.

### Out of scope (working as intended)
- The chat-thread **reply-permission** gate (`canReply`: see a colleague's thread, reply only to your own). This is a write gate, unchanged.
- Client-side (non-staff) multi-user sharing semantics.

---

## Definition of Done

- U1–U4 implemented; all per-unit test scenarios pass.
- Verification Contract Gates 1–5 satisfied; RLS security review signed off before U3 merges.
- Two authorized staff members see each other's content on the hub feed and in a shared chat thread; colleague/background/late content appears live without refresh; each item shows its creator; a non-member account sees nothing from the workspace.
- Vitest suite green; no regression to solo-viewer live behavior.
- ENG-68 and ENG-40 acceptance criteria met and both issues resolvable as one fix track.

---

## Sources & Research

- Grounding scan of the content-hub feed, visibility filters, RLS, and realtime paths (this session).
- Verified: `src/app/api/content-feed/route.ts` (full read), `src/lib/workspace/resolve-workspace-actor.ts`, `src/components/workspace/WorkspaceProvider.tsx`, RLS `content_outputs_select_own` in `supabase/baseline/0001_public_schema.sql`.
- Pattern references: `active-runs/route.ts`, `conversations/route.ts`, `20260718_harden_client_workspaces_owner_all_staff_gate.sql`, `20260720_brand_kits_workspace_rls.sql`, `20260720_enable_content_outputs_realtime.sql`.
- Origin: this file's Product Contract (ce-brainstorm, 2026-07-22).
