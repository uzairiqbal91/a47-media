---
title: ENG-316 Guideline Approval Visibility - Plan
type: feat
date: 2026-08-18
topic: eng316-guideline-approval-visibility
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# ENG-316 Guideline Approval Visibility - Plan

## Goal Capsule

- **Objective:** A client running without its drafted editorial guideline ever being approved is impossible to miss: staff see it on the client's page before any run, and Mission Control alerts when a run actually proceeds without it.
- **Means:** Three-state classification inside the guideline loader (KTD1), a new deduplicated `ops_alerts` kind raised from the loader's default path (KTD2), and staff-facing banners on the two operator surfaces (per R2, KD1).
- **Product authority:** Linear ENG-316; surfaces and visibility settled 2026-08-18 (banner pages corrected after code verification; live-client banner staff-only per operator decision).
- **Stop conditions:** Any edit to `src/lib/automation/orchestrator.ts`, `src/lib/agent/workspace-context.ts`, or anything under `src/lib/agent/` is out of bounds — stop and report instead (those files belong to in-flight ENG-334/ENG-335).
- **Open blockers:** None.

---

## Product Contract

### Summary

Distinguish the three states behind the guideline loader's silent `none` answer, banner the alertable one on the operator's two client surfaces, and raise one deduplicated ops alert per workspace when generation proceeds in that state. Both surfaces, not one.

### Problem Frame

`readApprovedEditorialGuideline` returns `none` for three different states — never seeded, drafted-but-never-approved, and approved-but-empty-view — and generation proceeds silently in all three. A guideline read *failure* already raises a deduplicated ops alert; a guideline that was never *approved* raises nothing, with the same visible outcome and opposite diagnosability. `south asian desk`, a live client, ran 8 days with 21,053 characters of policy one click from live — its social footer, opposing-outlet cross-referencing, and no-side-picking rules never reaching its writer — and was found only by reading the table. Precedent: the refund reporter exists because a swallowed logged error cost 616 unrefunded generations.

### Requirements

> **Correction (2026-08-18, post-merge).** This plan originally called the alertable state
> "re-drafted-after-approval" at R2 and in U1's test scenarios. That name is misleading and was
> read, by the implementing session, as "edited after approval" — which is the one operation that
> provably cannot produce the state: the saver deliberately leaves `is_approved` true on an
> in-place edit, so the agent keeps serving the last approved snapshot. Only re-generating the
> guideline or rolling back to an earlier version inserts a new unapproved current version. The
> state has been renamed below. See
> `docs/solutions/conventions/a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`.

**State discrimination**

- R1. The three no-guideline states are distinguished: never seeded (no guideline parent), drafted-but-never-approved (a current, unarchived draft with real content and no current approved version), and approved-but-empty-view (deliberate; asserts no rules). Only drafted-but-never-approved is alertable.

**Banner — before any run**

- R2. Both operator surfaces show a prominent banner for a workspace in the alertable state — the current guideline draft is not approved and the agent runs without it (wording that stays true when a prior version was approved and an unapproved one has since replaced it): the Mission Control onboarding page for a client mid-onboarding, and the workspace view (`/w/[workspaceId]`) for a live client. On the workspace view the banner is visible to staff viewers only — the client who owns the workspace never sees it.

**Run-time alert — when it costs something**

- R3. When generation runs for a workspace in the alertable state (agent turn or pipeline), a deduplicated `ops_alerts` row is raised — one row per workspace, recurrences increment it, a resolved alert reopens — visible in Mission Control.
- R4. The other two states stay silent everywhere: never-seeded is an ordinary state, and an approved-empty view is a deliberate assertion of no rules.

### Key Decisions

- KD1. **Both surfaces, not one.** The banner catches it before a run; the alert catches it when it costs something. A cron sweep would be a third surface for the same fact and is rejected. Ticket-decided. Governs R2, R3.
- KD2. **Detection lives inside the guideline loader; its call sites stay untouched** (session-settled: user-approved — chosen over hooking the pipeline and agent call sites: both calling files are in ENG-334/ENG-335's active touch-set, and the loader is where the three states are computed and where the sibling read-failure alert already lives). Governs R1, R3.
- KD3. **The banner's home is Mission Control's client surfaces, not the ticket's named page** (session-settled: user-approved — chosen over the ticket's `/dashboard/clients/[workspaceId]`: that page is retired and only redirects). Governs R2.
- KD4. **The live-client banner is staff-eyes-only** (session-settled: user-directed — chosen over showing it to the client too: the workspace view is also the client's own surface, and the never-approved nag is the operator's to act on, not the client's to worry about). Governs R2.

### Acceptance Examples

- AE1. **Covers R1, R2.** Given a live workspace with a fully drafted, never-approved guideline, when a staff member opens its workspace view, then the never-approved banner is shown.
- AE2. **Covers R3.** Given the same workspace, when the agent or pipeline generates content twice, then exactly one ops alert row exists for it, with its occurrence count increased — generation reads the guideline more than once per run, and every read in the alertable state increments the same row.
- AE3. **Covers R4.** Given a workspace that never had a guideline seeded, when generation runs, then no new alert fires and no banner shows.
- AE4. **Covers R1, R4.** Given a workspace whose approved guideline renders an empty view, then no banner and no alert.
- AE5. **Covers R2, KD4.** Given the live workspace from AE1, when the client who owns it opens the workspace view, then no banner is shown.
- AE6. **Covers R2.** Given a mid-onboarding workspace with a drafted, never-approved guideline, when a staff member opens its Mission Control onboarding page, then the banner is shown — including when the workspace has no master-lens version yet or the writer-constraints read fails.

### Success Criteria

- A repeat of the `south asian desk` incident surfaces within one page view or one generation run — not after 8 days of silence.

### Scope Boundaries

- This work does not modify `src/lib/automation/orchestrator.ts`, `src/lib/agent/workspace-context.ts`, or anything else under `src/lib/agent/` — those files belong to in-flight ENG-334 and upcoming ENG-335 (per KD2).
- No cron sweep, no auto-approval, no email or notification channel — Mission Control visibility only.
- Approving guidelines, and what an approval means, are untouched.
- No changes to the Mission Control alerts panel — it renders alert kinds generically (verified: it renders `alert.kind` as a raw string).
- Deferred to follow-up: a matching notice on the Brand tab (the brand-doc surface) — same state, a third banner surface; out of this plan.

### Dependencies / Assumptions

- The `ops_alerts` dedupe-upsert core (unique on kind + dedupe key, CAS reopen) is reused as-is; a new `kind` needs no migration (`ops_alerts.kind` carries no CHECK constraint — "evolving vocabulary", `src/lib/ops/report-ops-alert.ts:23`).
- `New York Times` (a shell) and `ZZ U9b Test` (a fixture) are also in the alertable state: the banner showing on their pages is acceptable and truthful, and the run-time alert stays quiet for them because they do not generate and non-generation surfaces read through the silent/suppressed paths (KTD1).
- Preview deployments cannot exercise agent generation, so the run-time alert's live verification happens via tests plus production observation after merge.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns ENG-316, one of three tickets planned 2026-08-18 for parallel execution; the breakdown is the current understanding, not a committed roadmap.

- Can proceed independently of ENG-304 (different repo) and ENG-287 (investigation-only, no code).
- Can proceed independently of in-flight ENG-334 and upcoming ENG-335/ENG-276 — but only while KD2's placement rule holds; hooking the call sites instead would put this work inside ENG-334/335's files.
- Shares nothing with the held PR #586 (§15 publish block): that draft touches the guideline *compliance* files under `src/lib/content/`, not the loader in `src/lib/brand/brand-identity.ts`.

### Sources

Verified 2026-08-18 (repo-relative):

- The loader and its three-state collapse: `src/lib/brand/brand-identity.ts:298` (`readApprovedEditorialGuideline`; parent query `:302-307`, never-approved exit `:352`, empty-view exit `:353-357`), `:365` (`loadApprovedEditorialGuideline`); the sibling read-failure alert beside it at `:316-319` (`dedupeKey: '${workspaceId}:editorial-guideline'`).
- Tables: `editorial_guidelines` (partial unique on `client_workspace_id` where unarchived); `editorial_guideline_versions` with independent `is_current` / `is_approved` flags, `json_payload` (draft content), `rendered_markdown` (set at approval), `rendered_generation_markdown` (post-U16). DDL under `supabase/migrations-archive/20260511_*` and `supabase/migrations/20260807_guideline_rendered_generation_markdown.sql`.
- Loader callers: `src/lib/automation/orchestrator.ts:523` (pipeline `prepareRun`), `src/lib/brand/brand-identity.ts:419` inside `loadBrandIdentity` — consumed by `src/lib/agent/workspace-context.ts:73` (agent), per-format render paths (`src/lib/automation/pipeline.ts:980`, `:2330`, `src/lib/content/infographic-image.ts:364`, `render-native-graphic.ts:178`, `render-html-carousel.ts:431`), and one NON-generation caller: `src/app/api/w/[workspaceId]/brand-doc/route.ts:63` (the Brand tab — gets the suppress option per KTD1) — plus `src/app/mission-control/onboard/[workspaceId]/page.tsx:314` (UI, best-effort). No caching anywhere: the loader fires several times per run, which the alert dedupe absorbs.
- Alert infrastructure: `src/lib/ops/report-ops-alert.ts` (core, `:33-36`), wrapper pattern `src/lib/ops/report-brand-voice-failure.ts:28-49`; read side `src/lib/mission-control/ops-alerts.ts` (`listOpsAlerts`), rendered by `src/components/mission-control/OpsAlertsPanel.tsx` via `MissionControlDashboard.tsx:115`.
- Banner surfaces: onboard page is an async server component passing props to `src/components/mission-control/OnboardingFlow.tsx` (the `showLockedNotice` prop at `page.tsx:409` is the pattern); live-client server data lives in `src/app/w/[workspaceId]/layout.tsx` — its publisher select fetches display fields only and its `is_staff` RPC runs only on the not-the-owner fallback (`:71-73`), so U3 adds an unconditional `is_staff` call; `src/components/mission-control/ClientRoster.tsx:115-118` routes live clients to `/w/[id]`.
- Test conventions: scripted Supabase double per `src/lib/mission-control/__tests__/exceptions.test.ts` (`vi.mock('@/lib/supabase/server')` + thenable per-table builders); ops-wrapper mocking per `src/lib/content/__tests__/render-native-graphic-context.test.ts:22-24`. No existing test file covers `brand-identity.ts` or `report-ops-alert.ts`.

---

## Planning Contract

Product Contract preservation: changed — R2 gained the two named surfaces and the staff-only qualifier, with new KD4 carrying that session-settled decision; AE2's occurrence wording now reflects multi-read runs; AE5 added; the banner-placement Outstanding Question is resolved into KD3/KD4 and removed.

### Key Technical Decisions

- KTD1. **The exported loader alerts by default; non-generation reads go silent** (session-settled: user-approved — inherits KD2, citing R1, R3 — chosen over call-site hooks: every generation path reaches the guideline through `loadApprovedEditorialGuideline`, directly or via `loadBrandIdentity`, so alerting inside it covers pipeline, agent, and per-format renders with zero edits to their files). Two silent paths exist for non-generation callers: a new exported classifier returning the full three-way state plus the approved guideline when present (used by the banner pages), and a `loadBrandIdentity` option that suppresses the guideline alert (used by the brand-doc route, the one non-generation caller that reaches the loader through `loadBrandIdentity` — viewing the Brand tab must not raise the "generation ran" alert).
- KTD2. **New alert kind via a new sibling wrapper, never a reuse of `brand_voice_failure`.** That kind means "the guideline read *failed*"; this alert means "the read worked and found an unapproved draft" — a state, not an error. Workspace-scoped dedupe key (the `'${workspaceId}:…'` pattern of the sibling at `brand-identity.ts:317`) yields one Mission Control row per broken workspace however many reads occur. No migration needed.
- KTD3. **Detection cost lands only on the unhealthy path, and detection can never hurt.** The extra classification query (is there a current, unarchived draft with content?) runs only after the existing lookups have already returned `none` — healthy workspaces pay nothing new per read. The query is best-effort: its failure never alters the loader's returned outcome (`none` stays `none`, so an observability query can never escalate into the run-blocking `error` outcome), classifies as not-alertable for the generation alert, reports through the existing read-failure kind with a distinct context marker, and surfaces as an explicit `unknown` state from the silent classifier so the banner goes absent rather than asserting health.
- KTD4. **Banner state is computed server-side on each surface, following each surface's existing pattern:** the onboard page passes a new prop into `OnboardingFlow` exactly like `showLockedNotice`; the workspace view computes it in `src/app/w/[workspaceId]/layout.tsx`, which already loads the viewer's publisher row, so the staff-only gate (KD4) is a server-side conditional, not client logic.

### High-Level Technical Design

Directional shape — one classifier, three routes:

```mermaid
flowchart TB
  L[guideline loader - brand-identity.ts] --> C{classify the none answer}
  C -->|no parent| S1[never seeded - silent]
  C -->|current draft, content, no approval| B[ALERTABLE]
  C -->|approved, view renders empty| S2[approved-but-empty-view - silent]
  B --> A[new ops_alerts kind, dedupe per workspace - fires on generation-path reads]
  B --> O[onboard page banner via OnboardingFlow prop]
  B --> W[workspace-view banner in /w layout - staff viewers only]
  A --> M[Mission Control alerts panel - no changes]
```

---

## Implementation Units

### U1. Three-state classification, silent classifier export, and the new alert

- **Goal:** The loader distinguishes the three `none` states, raises the new deduplicated alert on the alertable one by default, and exposes a silent classifier for UI reads.
- **Requirements:** R1, R3, R4. Cites KTD1, KTD2, KTD3.
- **Dependencies:** None.
- **Files:** `src/lib/brand/brand-identity.ts`, `src/app/api/w/[workspaceId]/brand-doc/route.ts` (passes the suppress option), new `src/lib/ops/report-guideline-never-approved.ts` (name and kind string follow the `report-brand-voice-failure.ts` sibling pattern), new `src/lib/brand/__tests__/guideline-approval-state.test.ts`.
- **Approach:**
  1. At the loader's never-approved exit, run KTD3's classification query; on the alertable result, call the new wrapper (best-effort, `.catch(() => {})` like the sibling at `:320`). Define the "real drafted content" predicate against `json_payload` explicitly — an empty structured payload is still non-null and must not count as content.
  2. On a classification-query failure, apply KTD3's containment: outcome unchanged, no new-kind alert, existing read-failure kind with a distinct context marker, classifier reports `unknown`.
  3. Export the silent classifier for UI callers — its return is a superset of today's load result (three-way state plus the approved guideline when present), so U2's constraints card can consume the same read. The default exported loader keeps alerting (KTD1).
  4. Add the `loadBrandIdentity` suppress option and set it in the brand-doc route (`route.ts:63`), the one non-generation `loadBrandIdentity` caller (KTD1). Generation callers stay untouched with alerting as the default.
  5. New wrapper mirrors `reportBrandVoiceFailure`'s shape: new kind constant, workspace-scoped dedupe key, message matching R2's wording ("the current guideline draft is not approved").
  6. During implementation, confirm the Mission Control alerts panel renders the new kind with no changes (verified pre-plan: it renders `alert.kind` as a raw string; if that no longer holds, stop and report).
- **Patterns to follow:** `report-brand-voice-failure.ts:28-49` (wrapper), `exceptions.test.ts` scripted Supabase double (tests), `render-native-graphic-context.test.ts:22-24` (mocking the wrapper).
- **Test scenarios:**
  - Covers AE3. No guideline parent → outcome `none`, classifier says never-seeded, wrapper NOT called.
  - Alertable: parent + current unarchived draft with content, no current approved version → wrapper called once with the workspace-scoped dedupe key and the new kind.
  - Covers AE4. Current approved version whose resolved markdown is blank → outcome `none`, classifier says approved-but-empty-view, wrapper NOT called.
  - Unapproved-current-with-prior-approval: an old approved version exists but the current version is unapproved → alertable, wrapper called. Produced by re-generating the guideline or rolling back to an earlier version — NEVER by editing in place, which leaves the approval intact (`editorial-guideline-saver.ts`).
  - Error paths unchanged: a failing parent or version query still reports the existing `brand_voice_failure` kind, never the new one.
  - Classification-query failure: the loader still returns `none` (never `error`), the new-kind wrapper is NOT called, the existing read-failure kind IS reported with the classification context marker, and the classifier returns `unknown`.
  - Silent classifier: same alertable fixture through the classifier export → correct state, wrapper NOT called, and the approved-guideline payload is present when the fixture is approved.
  - `loadBrandIdentity` with the suppress option in the alertable state → wrapper NOT called; without it → called.
  - Covers AE2 (unit-level). Two loader calls in the alertable state → wrapper called twice with identical kind + dedupe key (the dedupe row semantics live in `report-ops-alert.ts`, not re-tested here).
- **Verification:** `npx vitest run src/lib/brand/__tests__/guideline-approval-state.test.ts` green; `git diff --name-only` contains nothing under `src/lib/agent/` and not `src/lib/automation/orchestrator.ts`.

### U2. Onboarding-page banner

- **Goal:** A client mid-onboarding with a drafted, never-approved guideline shows the banner where the Approve action lives.
- **Requirements:** R2 (onboarding surface). Cites KTD4.
- **Dependencies:** U1.
- **Files:** `src/app/mission-control/onboard/[workspaceId]/page.tsx`, `src/components/mission-control/OnboardingFlow.tsx`, test file per the repo's component-test conventions (extend an existing `OnboardingFlow` test if one exists; otherwise a focused new one).
- **Approach:**
  1. Compute the banner state unconditionally on every page load by calling U1's silent classifier outside the `if (masterLens)` / constraints `read_failed` branches — the read at `:314` sits inside those conditionals today, and a banner gated by them would vanish for exactly the broken-mid-onboarding workspaces R2 exists to expose.
  2. Feed the same classifier result into the constraints-card branch where `:314` reads the guideline today (the classifier returns the approved guideline when present, per U1), so the page makes one read and never calls the alerting loader.
  3. Pass the banner state into `OnboardingFlow` as a new prop beside `showLockedNotice` (`page.tsx:409`) and render a prominent notice with R2's wording.
- **Test scenarios:**
  - Banner prop true → notice rendered; false → absent.
  - Covers AE6. Banner state is computed when no master-lens version exists and when the constraints read fails (the classifier call is unconditional).
  - The page path calls the silent classifier, not the alerting loader (mock-level assertion).
- **Verification:** targeted vitest green; opening the onboard page for an alertable workspace shows the banner in dev.

### U3. Workspace-view banner for live clients, staff-only

- **Goal:** Staff opening a live client's workspace view see the never-approved banner; the client who owns the workspace never does.
- **Requirements:** R2 (live surface). Cites KD4, KTD4.
- **Dependencies:** U1.
- **Files:** `src/app/w/[workspaceId]/layout.tsx` (plus a small banner component if the layout stays cleaner that way), new or extended test for the visibility rule.
- **Approach:**
  1. Determine staffness for EVERY viewer by calling the `is_staff` RPC unconditionally in the layout's parallel load. The layout's publisher select fetches only display fields, and its existing `is_staff` call runs only on the not-the-owner fallback (`layout.tsx:71-73`) — staff often OWN the workspaces they created (the `New York Times` shell is one), so inheriting the fallback signal would hide the banner from exactly those viewers.
  2. When the viewer is staff, run U1's silent classifier and render the banner (R2's wording) on the alertable state.
  3. Keep the visibility rule a pure decision (staff AND alertable → show) so it is unit-testable without rendering the layout.
- **Test scenarios:**
  - Covers AE1. Staff viewer + alertable state → banner shown — including when the staff viewer OWNS the workspace.
  - Covers AE5. Owner (non-staff) viewer + alertable state → no banner, and the classifier is not consulted for non-staff viewers.
  - Staff viewer + approved, never-seeded, or `unknown` state → no banner.
- **Verification:** targeted vitest green; in dev, the same workspace shows the banner to a staff login and not to the owner login.

---

## Verification Contract

| Check | Command | Applies to | Done signal |
|---|---|---|---|
| New lib + UI tests | `npx vitest run src/lib/brand/__tests__/guideline-approval-state.test.ts` plus the U2/U3 test files | U1-U3 | All green |
| Forbidden files untouched | `git diff --name-only main...HEAD` | U1-U3 | No `src/lib/agent/**`, no `src/lib/automation/orchestrator.ts`, no `src/lib/agent/workspace-context.ts` |
| Full suite (in the worktree) | `npm run test:run` | pre-PR | Green in the worktree. A `rewrite-selection` repo-scan failure appearing in the MAIN checkout while worktrees exist is environmental (see `docs/solutions/`), not this branch. |

Live verification of the run-time alert (AE2 end-to-end) happens on production after merge — preview deployments cannot exercise agent generation. The operator (Andre) triggers a generation on a known alertable workspace and confirms the Mission Control row.

## Definition of Done

- U1-U3 complete; all Verification Contract checks pass.
- The new alert kind appears in Mission Control for an alertable workspace when generation runs, and never for never-seeded or approved-empty workspaces.
- The live-surface banner is provably staff-only (AE5 test green).
- Zero edits to ENG-334/335's files; no abandoned experimental code remains in the diff.
