---
title: Dashboard Consolidation — Public Creator Front + Staff Mission Control - Plan
type: refactor
date: 2026-07-21
topic: dashboard-consolidation
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Dashboard Consolidation — Public Creator Front + Staff Mission Control - Plan

## Goal Capsule

- **Objective:** Split the dashboard into two clean audiences — a public *creator* front (the five AI tools + Settings) for every non-staff user, and a staff-only Mission Control entry into per-client workspaces — retiring the dashboard-level ops pages and rebuilding automations as workspace-scoped, agent-driven jobs.
- **Product authority:** andreteow (operator).
- **Execution profile:** Two phases in dependency order — Phase 1 (IA cleanup, low-risk, ships first) then Phase 2 (automation rebuild). Retirements use the repo's replace-with-redirect method; `next build` + `vitest` + a manual runtime smoke are the safety net. No DDL runs automatically — the one schema change is a hand-run prepared migration, applied **before** the code that depends on it deploys.
- **Stop conditions / tail:** Phase 2's cutover must (1) hand-run the `format_spec_id` NOT NULL relaxation before the new create code deploys, (2) pause the legacy `automations` rows before the rewired cron goes live, and (3) have an operator recreate berita ks's automations in the new model. The migration is hand-run by Ken (repo convention for DDL); the berita ks recreation is owned by the operator.

---

## Product Contract

> **Product Contract preservation:** changed on two requirements, both driven by codebase facts surfaced in review; all other requirements, flows, and acceptance examples carried forward unchanged.
> - **R7** — softened from "the personal-workspace provisioner is retired" to "the *user-facing* personal-workspace entry is retired; the `provisionPersonalWorkspace` helper is retained as an internal brand-kit container." Review found `provisionPersonalWorkspace`/`findPersonalWorkspaceId` are also consumed by `src/lib/brand/personal-brand-kit.ts`, which backs live publisher brand-kit/avatar/voice routes — so a full removal is out of scope and would break public-creator surfaces. **This deviates from the brainstorm's "retire it entirely" — flagged for the operator.**
> - **R11** — `/dashboard/clients` kept as a redirect stub to Mission Control (bookmarks; repo replace-don't-delete convention) rather than deleted; only the staff nav entry is retired. Confirmed at plan synthesis.

### Summary

Collapse the dashboard to two tiers: every non-staff user is a *public creator* who sees only AI Videos, AI Images, AI Avatars, Story Studio, Reels, and Settings; staff get the same set plus a single **Mission Control** entry into the client-workspace surface. Retire the dashboard-level ops pages (the news home, Create, Templates, Automations, Clients), rehoming their still-useful parts into the client workspace or a staff resource. Rebuild automations as workspace-scoped, agent-driven jobs — a saved instruction on a schedule that runs the workspace agent against the client's own brand and drops one draft into the feed to review.

### Problem Frame

The product already serves two audiences, but the navigation conflates them. A "gated" non-staff account (the default) already sees exactly the target creator set, while an "unlocked" account additionally sees a stack of ops pages — a news feed home, a Create sentinel, a Templates hub, an Automations manager — and staff see a Clients entry on top. Those ops pages are the residue of a single-publisher era that the product has been migrating away from for months: client work now lives in per-client workspaces reached through Mission Control, each workspace already carries its own Brand Setup, Automations, Content Library, and Agent Config tabs, and the client roster + onboarding already moved into Mission Control. The dashboard-level surfaces are half-retired siblings of workspace-scoped equivalents that already exist — so the confusion is not that the new home is missing, it is that the old one was never torn down.

Automations are the one place where the workspace-scoped version is not yet real. Today an automation runs a legacy pipeline — a cron picks a matching article from the `news` table, then generates through a fixed lens + format spec — which predates the workspace agent entirely. The operator's mental model is now the opposite: come in each morning to content the agent already produced against the client's own brand, ready to review. That requires re-pointing automations at the workspace agent, which is a rebuild, not a repoint.

### Key Decisions

- **Two-tier persona model.** Every non-staff user is a public creator; the only privileged tier is staff, distinguished by `is_staff`. `full_platform_access` stops governing navigation — after this, gated and non-gated non-staff accounts see an identical sidebar — and is kept only as a dormant legacy flag rather than ripped out. Because that flag goes dormant, the staff Mission Control overlay is keyed on `is_staff` **alone**, not nested inside the current `full_platform_access` branch (see U1).
- **Automations become agent-driven and workspace-scoped.** An automation is a saved natural-language instruction + a schedule, run by the same workspace agent loop the chat uses, against the workspace's own brand identity. This replaces the legacy article-selection + lens + format pipeline; the workspace's Master Lens and brand kit *are* the lens, so there is nothing separate to choose.
- **Lean cron now, durable-ready later.** v1 runs on the existing Vercel cron with hard caps (iterations, wall-clock, credit spend), isolated behind an interface so the run step can later move onto the planned Trigger.dev durable runtime with no change to the automation model, schedule, or feed output.
- **Recreate live automations, do not migrate.** The old engine is turned off and staff recreate the handful of live automations in the new model — one engine, no migration logic — accepting a short content gap that the operator closes by recreating berita ks at cutover.
- **All *user-facing agentic* work is client-scoped.** The staff personal/scratch *agentic* entry is retired; ad-hoc creative work uses the public tools, and anything agentic happens inside a client workspace. The personal-workspace row itself survives as an internal brand-kit container (R7).
- **Video Templates stay a staff resource, not per-client brand.** The downloadable video-template catalog + Handbook are a shared production resource, kept for staff at `/dashboard/handbook` behind a server-side `is_staff` gate (they include licensed `.aep` files) rather than folded into any client workspace.
- **Integrations follow the persona split.** The Settings Integrations tab (social-account OAuth for publishing) is re-keyed from `full_platform_access` to `is_staff`, because publishing to social accounts is a staff/client concern and the public tools are download-oriented.

### Target navigation

| Sidebar entry | Public creator | Staff |
|---|---|---|
| AI Videos | ✓ | ✓ |
| AI Images | ✓ | ✓ |
| AI Avatars | ✓ | ✓ |
| Story Studio | ✓ | ✓ |
| Reels | ✓ | ✓ |
| Settings | ✓ | ✓ |
| Mission Control | — | ✓ |

Five creator tools + Settings for everyone; staff add Mission Control. Both personas land on AI Videos after sign-in; Mission Control is reached by explicit click. The current Dashboard / Create / Templates / Automations / Clients entries are gone.

### Retirement & rehoming

| Surface | Verdict | Rehomed to |
|---|---|---|
| `/dashboard` news home ("Trending Sources" feed + onboarding checklist) | Retire | redirect to AI Videos |
| `/dashboard/create` + user-facing personal-workspace entry | Retire | none — client workspaces only (provisioner kept internal, R7) |
| `/dashboard/templates` Brand Kit tab (publisher-level) | Retire | workspace Brand Setup (already the master) |
| `/dashboard/templates` Voices — cloned/custom | Rehome | workspace Brand Setup; stock voices stay in the AI Videos/Avatars picker for all users |
| `/dashboard/templates` Video Templates + Handbook | Keep (staff) | `/dashboard/handbook`, server-side `is_staff`-gated |
| `/dashboard/automations` list + wizard | Retire in Phase 2 | rebuilt workspace Automations tab |
| `/dashboard/clients` staff nav entry | Retire | Mission Control (already the canonical roster) — page kept as a redirect stub |

### Requirements

**Navigation & personas**

- R1. Every non-staff user sees one public creator sidebar: AI Videos, AI Images, AI Avatars, Story Studio, Reels, Settings — and nothing else.
- R2. Staff see the public creator set plus a single Mission Control entry, keyed on `is_staff`, which becomes the only sidebar route into the client-workspace surface (today Mission Control is reachable by URL only).
- R3. `full_platform_access` no longer controls sidebar visibility; gated and non-gated non-staff accounts see the identical set. The flag is retained as a dormant legacy marker, not removed.
- R4. Both personas land on AI Videos after sign-in, and the logo target unifies to it; Mission Control is reached only by explicit click.
- R5. The Settings Integrations tab is re-keyed from `full_platform_access` to `is_staff`: staff retain it, public creators no longer see it.

**Retirements & rehoming**

- R6. The `/dashboard` news home — the personalized editorial feed labeled "Trending Sources" and its onboarding checklist — is retired, and `/dashboard` redirects to the landing tool.
- R7. The user-facing personal-workspace entry is retired — `/dashboard/create`, the Create nav item, the ad-hoc-create href resolvers, and the two detail-page CTAs — so no user can open a personal agentic chat. The `provisionPersonalWorkspace` helper is retained as an internal container that still backs the publisher brand-kit/avatar/voice routes; it is no longer user-reachable as an agentic workspace.
- R8. `/dashboard/templates` is retired: the publisher-level Brand Kit tab is dropped in favor of the workspace Brand Setup, and cloned/custom voice management folds into the workspace Brand Setup.
- R9. Stock voices remain available to every user through the AI Videos/Avatars voice picker, independent of the retired Voices tab.
- R10. The Video Templates catalog and Handbook remain available to staff at `/dashboard/handbook` behind a server-side `is_staff` gate; they are not folded into any client workspace, and the retired `/dashboard/templates` redirects there so existing catalog bookmarks survive.
- R11. The "Clients" staff sidebar entry is retired; `/dashboard/clients` is kept as a redirect stub to Mission Control (bookmarks). Mission Control remains the canonical client roster, Add Client, and onboarding flow.

**Automation rebuild (agent-driven, workspace-scoped)**

- R12. An automation belongs to exactly one client workspace and is created and managed inside that workspace's Automations tab; there is no dashboard-level automations surface.
- R13. An automation stores a natural-language instruction plus a schedule (frequency + time and timezone), and no longer requires choosing a lens or an output format.
- R14. On each scheduled run, the workspace agent executes the instruction against the workspace's own brand identity — the same approved editorial guideline + brand kit the interactive chat uses.
- R15. A run produces one content draft into the workspace content feed for human review; it never auto-publishes, and a regulated workspace still routes the draft through the compliance gate and human approval.
- R16. A run executes as the staff member who owns the automation (the existing `automations.publisher_id`), so billing and compliance attribution inherit a real person; every automation has an owning human.
- R17. The run step is bounded by hard caps on agent iterations, wall-clock, and credit spend, and is isolated behind an interface so it can later move onto the durable runtime without changing the automation model, schedule contract, or feed output.
- R18. Existing automations are not migrated: the old engine is turned off, the legacy rows are paused, and staff recreate the live ones in the new model, with an operator step recreating berita ks's automations at cutover.
- R19. The legacy `/dashboard/automations` list and wizard are removed only as part of this rebuild (Phase 2), never before it, because the workspace Automations tab depends on that wizard until the new create flow exists.
- R21. The workspace content feed surfaces automation-produced drafts distinctly — a "from automation" marker and a filter keyed on `agent_tasks.trigger_type='automation'` — so a reviewer can pick out each morning's new automated drafts among their own chat and manual drafts.

**Help & docs**

- R20. `/dashboard/help` is updated to document only the public creator surface (the five tools plus Settings/credits), and stale or placeholder links (including the broken GitHub URL) are removed.

### Key Flows

- F1. Scheduled automation run
  - **Precondition:** The workspace is onboarded (its editorial guideline is approved) — the agent has no brand voice otherwise, so an un-onboarded workspace's automation does not run.
  - **Trigger:** The cron finds a due automation for a workspace (`getDueAutomations`, still gated on `last_run_at`).
  - **Steps:** Claim the automation (stamp `last_run_at` now, before running, so the every-minute cron cannot re-select it mid-run) → skip rows whose `selection_criteria` carries no instruction → load the workspace brand identity → run the workspace agent on the saved instruction, as the owning staff member, under the run-step caps → the agent produces one draft → the draft lands in the workspace content feed as unpublished. A run that ends without a draft (iteration-exhausted, or paused-for-input with no human) records an honest non-success terminal status.
  - **Outcome:** Staff see a new draft to review each morning; nothing publishes without a human; a single automation fires once per schedule window, not every minute.
  - **Covers R12, R14, R15, R16, R17.**

```mermaid
flowchart TB
  CRON[Cron: getDueAutomations] --> CLAIM[Claim: stamp last_run_at now]
  CLAIM --> HASINSTR{Instruction present?}
  HASINSTR -->|no legacy row| SKIP[Skip run]
  HASINSTR -->|yes| GUARD{Workspace onboarded?}
  GUARD -->|no| SKIP
  GUARD -->|yes| BRAND[Load workspace brand identity]
  BRAND --> AGENT[runWorkspaceAgentTurn: agent loop<br/>as owner, no-op writer, under caps]
  AGENT --> TERM{Draft produced?}
  TERM -->|no: exhausted/paused| HONEST[Honest non-success status]
  TERM -->|yes| FEED[content_outputs → feed: unpublished]
  FEED --> REVIEW[Human reviews / ships]
```

### Acceptance Examples

- AE1. Gated non-staff nav. **Given** a signed-in non-staff user, **When** they open the dashboard, **Then** the sidebar shows only the five creator tools + Settings, with no Dashboard, Create, Templates, Automations, Clients, or Mission Control entry. **Covers R1, R3.**
- AE2. Staff nav (dormant flag). **Given** a signed-in staff user whose `full_platform_access` is false, **When** they open the dashboard, **Then** the sidebar shows the five creator tools + Settings + Mission Control, and clicking Mission Control opens the client roster. **Covers R2, R3.**
- AE3. Settings by persona. **Given** the Settings page, **When** a public creator opens it, **Then** no Integrations tab is present; **When** a staff user opens it, **Then** the Integrations tab is present. **Covers R5.**
- AE4. Automation run, non-regulated workspace. **Given** an onboarded non-regulated workspace with an active automation, **When** its schedule fires, **Then** exactly one draft appears in the workspace feed as unpublished, nothing is posted to any social account, and the automation is not re-run on the following cron tick. **Covers R15, R17.**
- AE5. Automation run, regulated workspace. **Given** an onboarded regulated workspace with an active automation, **When** its schedule fires, **Then** the produced draft enters the compliance gate and cannot publish without independent human approval. **Covers R15.**

### Scope Boundaries

- Building the durable agent runtime (Trigger.dev) itself is out of scope; v1 rides the existing cron with hard caps and only leaves a clean seam for the later swap.
- Auto-publishing from automations, multi-piece/batch runs, and automatic migration of the old automations are all deferred — a run makes one draft and a human ships it.
- Consolidating the lens data model into the workspace model (the deeper data migration) is out of scope and unchanged from the prior template-retirement plan.
- The client-workspace internal tabs are not redesigned beyond folding cloned-voice management into Brand Setup and rebuilding the Automations tab's create flow (the sanctioned R12/R13 exception).
- Fully removing `provisionPersonalWorkspace` and migrating the publisher brand-kit/avatar/voice routes off the personal-workspace container is out of scope (R7) — the container stays; only the user-facing agentic entry is retired.
- No new public "creator hub" landing is built; AI Videos is the landing.
- Social integrations stay at their current publisher/staff level — reworking them into per-workspace connections is not part of this.

#### Deferred to Follow-Up Work

- A conservative later pass may fully delete the `/dashboard/clients` redirect stub and other retirement stubs once bookmark traffic is confirmed dead.
- A sized workstream to migrate the publisher brand-kit/avatar/voice routes off `provisionPersonalWorkspace` so the container can be fully removed (R7 follow-up).
- Moving automation execution onto the Trigger.dev durable runtime once it exists — the run-step interface is designed for this swap.

### Dependencies / Assumptions

- The rehoming is *finishing a migration*, not starting one: the client workspace already provides Chat + Feed, Content Library, Brand Setup (`/brand`), Automations (`/automations`), and Agent Config (`/config`); `client_workspaces` already FK-links a lens and a brand kit; and `brand_kits` already carries `cloned_voice_id` and `video_config`.
- Mission Control already hosts the canonical client roster, Add Client, and onboarding; `/dashboard/clients` is already a redirect stub, so retiring "Clients" is a nav-entry change, not a CRM deletion.
- `full_platform_access` currently drives three behaviors: sidebar nav, the client-side route guard, and the Settings Integrations tab. U1 removes its nav role (and re-keys the staff overlay to `is_staff`), U2 re-keys Integrations to `is_staff`; the route guard keeps redirecting non-allowlisted routes to AI Videos (harmless once the ops pages are gone). There is also a dead `isUnlocked` read in the AI Videos page to remove.
- `provisionPersonalWorkspace` / `findPersonalWorkspaceId` are consumed both by the legacy automation run pipeline AND by `src/lib/brand/personal-brand-kit.ts` (which backs the publisher brand-kit, brand-kit/avatar, brand-kit/auto-populate, voices/[id]/link, and related routes). The provisioner is therefore retained; only the user-facing agentic entry is retired (R7). U4/U10 must audit this consumer set before touching the helper.
- The lean cron run reuses the existing automation cron and the existing workspace agent loop; no durable runtime exists yet (it is planned, not built). `runAgentLoop` takes an injected one-method `SSEWriter` and reads nothing from the request (verified) — a headless no-op/collector writer drives it with no loop change.
- An automation only runs on an onboarded workspace, inheriting the agent's existing onboarding gate. `getDueAutomations` and the cron are otherwise reused unchanged.
- berita ks is the live operation; its automations are recreated at the Phase 2 cutover, and its legacy rows are paused first so they do not fire malformed through the new runner.

### Outstanding Questions

The review's five judgment calls were resolved by the operator and folded into the plan: feed triage (a "from automation" marker + filter) is now R21/U14; credit-safety is a dynamic wall-clock budget **and** an async-render preference (KTD7/U9); "Run now" is a background job (U11); Integrations enforcement stays UI-only + documented (U2); the onboarding-checklist drop is accepted with no first-run hint (U3).

**Deferred to planning/implementation (verify-first):**

- The exact reachability affordance for `/dashboard/handbook` beyond the templates redirect — whether staff also get a sidebar/Mission-Control link.
- Concrete hard-cap values (iteration ceiling ≤ the existing 15, wall-clock well under 300s, per-run credit ceiling).
- Whether `agent_tasks.trigger_type`/`task_type` carry a CHECK that must be widened for `'automation'` (verify empirically per the `23514` trap).
- Whether any live berita ks automation has a null `client_workspace_id` (nullable in baseline) — the runner's `resolveWorkspaceActor` would error each tick if so.

### Sources / Research

- Navigation & gating: `src/components/dashboard/NavSheetContent.tsx` (staff overlay currently nested in the `isUnlocked` branch — U1's key fix), `src/lib/constants/feature-gating.ts` (`ALLOWED_ROUTES_FOR_GATED_USERS`), `src/app/dashboard/layout.tsx`, `src/components/dashboard/DashboardRouteGuard.tsx` (keys on `full_platform_access`, not `is_staff`), `src/components/settings/SettingsForm.tsx` (Integrations gate).
- Retirement targets: `src/app/dashboard/page.tsx` (news home), `src/app/dashboard/create/page.tsx` + `src/lib/workspace/ad-hoc-create.ts` + `src/lib/workspace/provision-personal-workspace.ts` + `src/lib/brand/personal-brand-kit.ts` (the provisioner's second consumer), `src/app/dashboard/templates/page.tsx` (three tabs), `src/app/dashboard/clients/page.tsx` (redirect stub), `src/app/dashboard/handbook/page.tsx` (a `use client` page with no `is_staff` gate today).
- Automation engine: `src/app/w/[workspaceId]/automations/page.tsx` (create flow links to the dashboard wizard), `src/app/api/cron/automation/route.ts` (`CRON_SECRET`, `maxDuration=300`, `* * * * *`), `src/lib/automation/scheduler.ts` (`getDueAutomations` dedupes on `last_run_at`), `src/lib/automation/pipeline.ts` (`executeAutomation` stamps `last_run_at` via `updateAutomationStats`), the `automations` table (instruction rides in the `selection_criteria` JSON; `format_spec_id` is NOT NULL; `lens_id` already nullable; `publisher_id` is the owner), and the workspace agent path (`src/lib/agent/agent-loop.ts` — injected `SSEWriter`, `MAX_ITERATIONS=15`, iteration-exhaustion self-marks `completed`, paused-for-input branch sets `paused`; `src/lib/agent/agent-tools.ts` — `executeAgentTool` re-verifies actor per call; `src/lib/agent/tool-policy.ts` — `publish_content` in `GATED_TOOLS`; `resolveWorkspaceActor`; `loadBrandIdentity`; the chat route's `MAX_CONCURRENT_TASKS=3` guard).
- Workspace + Mission Control: `src/components/workspace/WorkspaceTabs.tsx`, `src/components/workspace/brand/VideoConfigSection.tsx` (narration-voice picker; `cloned_voice_id` linked via `PATCH /api/w/[id]/brand-kit`), `src/components/voices/VoiceManager.tsx`, `src/app/w/[workspaceId]/**`, `src/components/mission-control/**`.
- Prior plans: `docs/plans/2026-07-20-003-refactor-retire-templates-lens-figma-plan.md` (deferred workspace-scoped automations as "a separate later track" — this plan is that track), `docs/plans/2026-07-16-001-feat-client-onboarding-lifecycle-brand-doc-plan.md`, `docs/plans/2026-07-14-003-feat-mission-control-agent-runtime-brand-kit-plan.md` and `docs/plans/2026-07-13-001-feat-durable-agent-runtime-graft-plan.md` (the durable-runtime seam).
- Constraints from CLAUDE.md: `publish_content` off by default; agent executors run as `agent_tasks.triggered_by`; DDL is hand-run by Ken, never via MCP; the deduct-first / refund-idempotency and cap-and-reconcile billing patterns.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Drive the existing `runAgentLoop` headless, no loop refactor.** `runAgentLoop(input)` takes an injected one-method `SSEWriter` and persists all state via the injected `serviceClient` — nothing reads the request (verified). The headless runner passes a no-op/collector writer and replicates the *chat route's pre-flight* — resolve actor with `requireOnboarded`, **and the chat route's per-workspace `MAX_CONCURRENT_TASKS=3` guard**, then insert `agent_conversations` + `agent_tasks` (`triggered_by` = owner, a new `trigger_type='automation'`, `status='processing'`) — not the loop.
- KTD2. **One run-step interface = the durable-runtime seam.** `runWorkspaceAgentTurn(instruction, actor, caps) → draft` wraps the pre-flight + loop. v1 calls it inline on the existing Vercel cron; a later swap points it at Trigger.dev without touching the automations model, schedule, or feed contract. Durable constraints to honor at the seam: `wait.forToken` is v4-only; `idempotencyKey` caches success only, so exactly-once for any paid tool call needs a DB CAS taken *before* the provider call keyed on the stable `toolCallId`; `CRASHED` runs are not auto-retried; the default machine won't hold a long agent turn + a `pg` pool.
- KTD3. **Honest terminal state covers exhaustion AND pause-for-input.** `runAgentLoop` returns `void`; for iteration-exhaustion it self-writes `status='completed'` with `output.completed=false`, and for an ambiguous instruction it takes the "text reply, no tool call" branch and sets `status='paused'` with no draft. A headless cron run has no human to resume a pause, so the runner **re-reads `agent_tasks` after the loop returns** and rewrites an honest non-success terminal status for both cases, rather than trusting the loop's self-written status or leaving a stranded `paused` row.
- KTD4. **Reuse the `automations` table + cron + timezone scheduler; re-add re-fire protection.** The instruction rides in the existing `selection_criteria` jsonb; the owner is the existing `publisher_id`. **`getDueAutomations` dedupes solely on `last_run_at`, which the retired `executeAutomation` used to stamp — the cron loop must stamp `last_run_at` at *claim time* (before invoking the runner) so an in-flight run (up to the wall-clock cap) is not re-selected on the next minute**, and skip any row whose `selection_criteria` carries no instruction. Chosen over a new table because the cron and scheduler already read it, and recreate-clean-cut means no legacy rows survive.
- KTD5. **Retire only the automation-specific legacy path.** `prepareRun` and `routeByFormat` are shared with the agent's `generate_full_pipeline` executor and stay; the retirement removes the cron's `executeAutomation` call, the automation article-selection, and the `/dashboard/automations` pages + wizard.
- KTD6. **Replace-with-redirect retirement method** (mirrors the create-wizard #408 / templates #411 retirements): turn retired pages into small redirect stubs, repoint entry-point fallbacks, let `next build` (Next 16 fails on any dangling import — and `tsc` misses non-handler `route.ts` exports) + the full `vitest` suite be the net, and add a **manual runtime smoke** because `fetch`-string 404s to deleted routes compile fine. Verify-first before deleting any route (no `vercel.json`/cron, external webhook, or dynamic caller); audit the three link surfaces grep misses (breadcrumb/PAGE_TITLES maps, `?from=` back-links, in-component self-navigation); update any vitest canary count.
- KTD7. **Unattended-run safety.** `publish_content` stays OFF (gated allowlist, re-checked per tool call); the run executes as the automation owner (`agent_tasks.triggered_by` = `automations.publisher_id`), which `runs.publisher_id` / `deduct_credits.p_user_id` / `compliance_pieces.created_by` inherit. Credit safety cannot rely on a *static* `withDeadline` sum, because the agent picks its paid-tool sequence at runtime and `withDeadline` is not wrapped around every paid path today: the runner instead **tracks remaining wall-clock and refuses to start a paid tool whose deadline would exceed the budget**, and the per-run wall-clock cap is sized well under the 300s function budget so the cron's sequential loop over multiple due automations makes progress. It also **steers the agent toward async submit-then-cron render formats** (as video already is) so long paid work runs out-of-request where possible — belt-and-suspenders with the dynamic budget.
- KTD8. **Retire the personal-workspace *entry*, keep the container.** The user-facing entry (Create nav, ad-hoc-create href resolvers, the two detail-page CTAs) goes in Phase 1; `provisionPersonalWorkspace` / `findPersonalWorkspaceId` are **retained** because `personal-brand-kit.ts` (backing live publisher brand-kit/avatar/voice routes) consumes them. Fully removing the helper and migrating those routes is deferred (R7 follow-up).
- KTD9. **DDL is hand-run by Ken, BEFORE the code that needs it deploys, then graduated.** The migration relaxes `format_spec_id` NOT NULL (`lens_id` is already nullable). U11's new create API writes NULL for `format_spec_id`, and the relaxation is backward-compatible with the old code, so it is hand-run **before** U11 deploys — else every new-model create INSERT 23502s in the window between deploy and migration. It lands in `supabase/prepared/`, is hand-run by Ken, then graduated into `supabase/migrations/` with an `APPLIED TO PROD <date>` header. Verify any `agent_tasks.trigger_type` CHECK empirically with a control insert.

### High-Level Technical Design — the automation run-step seam

The load-bearing shape is that the *new* engine is almost entirely composition of parts that already exist: the existing cron + scheduler on the front (with re-fire protection re-added at claim time), the existing agent loop on the back, and one thin adapter in the middle that is the only new execution surface — and the only thing that later moves to a durable worker.

```mermaid
flowchart TB
  subgraph EXISTING_FRONT["Existing (kept), + claim-time stamp"]
    CRON["/api/cron/automation (Vercel, every min)"] --> SCHED["getDueAutomations — dedupe on last_run_at"]
    SCHED --> STAMP["cron: stamp last_run_at NOW (claim) + skip instruction-less rows"]
  end
  STAMP --> IFACE
  subgraph SEAM["New: the run-step interface (durable-ready)"]
    IFACE["runWorkspaceAgentTurn(instruction, actor, caps)"]
    IFACE --> PRE["pre-flight: resolveWorkspaceActor(requireOnboarded) + MAX_CONCURRENT_TASKS guard<br/>insert agent_conversations + agent_tasks (triggered_by=owner, trigger_type=automation)"]
    PRE --> CAPS["enforce caps + dynamic paid-tool budget"]
    CAPS --> RECON["post-loop: re-read agent_tasks → honest terminal state"]
  end
  CAPS --> LOOP
  subgraph EXISTING_BACK["Existing (kept, unchanged)"]
    LOOP["runAgentLoop — no-op SSEWriter sink"] --> TOOLS["executeAgentTool (publish_content OFF)"]
    TOOLS --> PIPE["prepareRun / routeByFormat (shared with chat agent)"]
    PIPE --> FEED["content_outputs → workspace feed (unpublished)"]
  end
  IFACE -. "v2 swap, no model/schedule/feed change" .-> DURABLE["Trigger.dev durable worker"]
```

Only `runWorkspaceAgentTurn`, the cron's claim-time stamp, and the workspace create UI are net-new; everything upstream and downstream is reused. The dashed edge is the deferred durable-runtime swap the interface exists to enable.

### Sequencing

Phase 1 (U1–U8) ships first as a self-contained IA cleanup — it removes the dashboard-level nav entries and pages but leaves the `/dashboard/automations` routes alive (the workspace Automations tab still links to the wizard until U11). Phase 2 (U9–U13) rebuilds the automation engine, then retires the legacy routes + wizard. Within Phase 1, U1 (sidebar) is the spine; U2–U5 and U7 are independent retirements/rehomes that can land in any order; **U6 depends on U5** (the Voices tab needs its Brand-Setup home before the Templates page is retired); U8 is the phase gate. Within Phase 2, U9 (the runner) precedes U10 (cron rewire) and U11 (workspace UI); **U12's migration is hand-run before U11's create code deploys**; U13 is the phase gate + operational cutover (pause legacy rows, then recreate berita ks); U14 (feed triage) follows U10/U11 since it keys on the automation trigger those units stamp.

---

## Implementation Units

### Unit Index

| U-ID | Unit | Key files | Depends on |
|---|---|---|---|
| U1 | Collapse sidebar to two-tier model + Mission Control entry (isStaff-keyed) | `NavSheetContent.tsx`, `layout.tsx` | — |
| U2 | Re-key persona gating; Integrations → `is_staff` | `SettingsForm.tsx`, `settings/page.tsx`, `ai-videos/page.tsx` | — |
| U3 | Retire news home → redirect | `dashboard/page.tsx` | — |
| U4 | Retire Create + personal-workspace user entry (keep provisioner) | `dashboard/create/page.tsx`, `AdHocCreateProvider.tsx`, `ad-hoc-create.ts`, `articles/[id]`, `history/[id]` | — |
| U5 | Fold cloned-voice management into workspace Brand Setup | `VideoConfigSection.tsx`, `VoiceManager.tsx` | — |
| U6 | Retire Templates page; rehome Video Templates to staff-gated Handbook | `dashboard/templates/page.tsx`, `dashboard/handbook/page.tsx`, `VoicesHub.tsx` | U5 |
| U7 | Update `/help` for the public creator surface | `dashboard/help/page.tsx` | — |
| U8 | Phase 1 green-gate | — | U1–U7 |
| U9 | Headless agent-turn runner (durable-ready interface) | `src/lib/automation/agent-runner.ts` (new) | — |
| U10 | Rewire cron to runner (claim-time stamp); retire legacy engine | `cron/automation/route.ts`, `automation/pipeline.ts` | U9 |
| U11 | In-workspace automation create/manage UI + API; retire dashboard automations | `w/[workspaceId]/automations/page.tsx`, `api/automations/route.ts`, `dashboard/automations/**` | U9 |
| U12 | Prepared schema migration (hand-run before U11 deploy) | `supabase/prepared/*.sql` | — |
| U13 | Phase 2 green-gate + operational cutover | — | U9–U12 |
| U14 | Feed triage: marker + filter for automation drafts | workspace feed component, `AutomationCard.tsx` | U10, U11 |

---

### Phase 1 — IA cleanup

### U1. Collapse the sidebar to the two-tier model + Mission Control entry

- **Goal:** Public creator sidebar (five tools + Settings) for all non-staff; staff add a single Mission Control entry keyed on `is_staff` alone; drop the ops entries; unify landing.
- **Requirements:** R1, R2, R3, R4, R11 (nav entry).
- **Dependencies:** none.
- **Files:** `src/components/dashboard/NavSheetContent.tsx` (rewrite `navItems` to the five creator tools + Settings; `staffOnlyNavItems` becomes the Mission Control entry, dropping Clients; remove the `useAdHocCreateHref` Create-sentinel wiring and the `/dashboard/create` special-case; unify `logoHref` to `/dashboard/ai-videos`), `src/app/dashboard/layout.tsx` (stop resolving the ad-hoc-create href; keep passing `isStaff`).
- **Approach:** The current nav computes `visibleItems = isUnlocked ? [...navItems, ...(isStaff ? staffOnlyNavItems : [])] : navItems.filter(allowlist)` — the staff overlay only appears inside the `isUnlocked` branch. Because R3 makes `full_platform_access` dormant, restructure to a single path: everyone gets `navItems` (all five routes are in `ALLOWED_ROUTES_FOR_GATED_USERS`, so no per-persona filter is needed anymore), and `staffOnlyNavItems` is appended when `isStaff` is true — **independent of `isUnlocked`** — so a staff account with a false dormant flag still sees Mission Control. Mission Control links to `/mission-control`.
- **Patterns to follow:** the existing `staffOnlyNavItems` overlay; the hackathon feature-gating shared-constant pattern (`src/lib/constants/feature-gating.ts`).
- **Test scenarios:** Covers AE1, AE2. Non-staff (dormant flag either value) → exactly the five tools + Settings; no Dashboard/Create/Templates/Automations/Clients/Mission Control. **Staff with `full_platform_access=false` → the five tools + Settings + Mission Control** (the regression guard). Logo href resolves to `/dashboard/ai-videos` for both. No `useAdHocCreateHref` import remains in the nav.
- **Verification:** the isStaff-keyed overlay renders Mission Control for a dormant-flag staff account; `next build` clean; no dangling `AdHocCreate` import.

### U2. Re-key persona gating; move Integrations to `is_staff`

- **Goal:** Stop `full_platform_access` from gating nav; gate the Settings Integrations tab on `is_staff`; remove the dead read.
- **Requirements:** R3, R5.
- **Dependencies:** none.
- **Files:** `src/components/settings/SettingsForm.tsx` (gate `visibleTabs` and the integrations `TabsContent` on an `isStaff` prop instead of `isUnlocked`), `src/app/dashboard/settings/page.tsx` (pass `is_staff` for the integrations gate; it is already selected alongside the publisher fields), `src/app/dashboard/ai-videos/page.tsx` (remove the dead `isUnlocked` computation at the top of the page).
- **Approach:** Keep the `full_platform_access` column and its self-update-protection trigger in place (dormant); only stop *reading* it for navigation and Integrations. The re-key is **UI-only and accepted as such**: the social OAuth/publish endpoints keep gating on ownership + compliance (not `is_staff`), which is contained because public creators have no bound `content_outputs`. Document this in the unit rather than adding a server-side assertion.
- **Patterns to follow:** the existing `isUnlocked ? TABS : TABS.filter(...)` shape, re-keyed to `isStaff`.
- **Test scenarios:** Covers AE3. Public creator (non-staff) Settings → no Integrations tab and the integrations content is not mounted. Staff Settings → Integrations tab present and mounted. No `full_platform_access` read remains in the nav or the AI Videos page.
- **Verification:** persona-conditional Integrations visibility holds in a render test; grep shows `full_platform_access` no longer read by nav/AI-videos.

### U3. Retire the news "home" → redirect to AI Videos

- **Goal:** Replace the `/dashboard` news feed home with a redirect to the landing tool.
- **Requirements:** R6.
- **Dependencies:** none.
- **Files:** `src/app/dashboard/page.tsx` (reduce to a redirect Server Component → `/dashboard/ai-videos`), plus verify-first removal of now-orphaned feed-only pieces (`src/components/dashboard/DashboardArticleCard.tsx`, `src/components/dashboard/OnboardingChecklist.tsx`) and any `PAGE_TITLES`/breadcrumb entry in `src/components/dashboard/DashboardHeader.tsx`.
- **Approach:** Replace-with-redirect (bookmarks). Audit the three link surfaces grep misses before deleting orphaned components; leave a component in place if any live surface still mounts it. New-creator orientation previously lived in `OnboardingChecklist`; its removal is accepted — no first-run hint is added (the creator tools are self-explanatory).
- **Test scenarios:** `/dashboard` redirects to `/dashboard/ai-videos`. No surviving page imports a deleted feed component. Covers R6.
- **Verification:** redirect works; `rg` for the retired feed components returns only intended results; build clean.

### U4. Retire Create + the user-facing personal-workspace entry (keep the provisioner)

- **Goal:** Remove the Create nav path and the ad-hoc-create href surface; repoint the two detail-page CTAs; **retain** `provisionPersonalWorkspace`/`findPersonalWorkspaceId`.
- **Requirements:** R7.
- **Dependencies:** none (the nav Create item is already dropped in U1).
- **Files:** `src/app/dashboard/create/page.tsx` (retire → redirect to `/dashboard/ai-videos`), `src/components/dashboard/AdHocCreateProvider.tsx` (remove), `src/lib/workspace/ad-hoc-create.ts` (remove the href resolvers), `src/app/dashboard/articles/[id]/page.tsx` (repoint the `agenticHome` CTA to `/dashboard/ai-videos`), `src/app/dashboard/history/[id]/page.tsx` (same), `src/app/dashboard/layout.tsx` (drop the provider mount).
- **Approach:** Non-staff already resolved to `null` → `/dashboard`; the CTAs now point to AI Videos for everyone. **Do not delete `provision-personal-workspace.ts`** — audit its consumers first: `src/lib/brand/personal-brand-kit.ts` uses `findPersonalWorkspaceId`/`provisionPersonalWorkspace` to back live publisher brand-kit/avatar/voice routes, so the helper stays as an internal container (R7). Only the user-facing agentic entry is removed here.
- **Execution note:** Verify-first — grep every `provisionPersonalWorkspace` / `findPersonalWorkspaceId` / `resolveAgenticCreateHref` / `AdHocCreate` consumer and confirm which are user-facing (removed) vs internal brand-kit (kept) before editing.
- **Test scenarios:** Create nav/path gone; article and history CTAs resolve to `/dashboard/ai-videos`; no dangling `AdHocCreate`/`resolveAgenticCreateHref` imports; the publisher brand-kit routes that call `personal-brand-kit.ts` still resolve a personal workspace. Covers R7.
- **Verification:** `rg "AdHocCreate|resolveAgenticCreateHref|dashboard/create"` returns only the intended redirect; the brand-kit route smoke passes; build clean.

### U5. Fold cloned-voice management into the workspace Brand Setup

- **Goal:** Surface cloned-voice create/manage inside the workspace Brand Setup's existing voice/config section.
- **Requirements:** R8 (voice half), R9.
- **Dependencies:** none.
- **Files:** `src/components/workspace/brand/VideoConfigSection.tsx` (add a cloned-voice management control next to the existing narration-voice picker), reuse `src/components/voices/VoiceManager.tsx` in the workspace context; `src/app/api/voices/**` stays as the cloned-voice API.
- **Approach:** The workspace already persists `cloned_voice_id` via `PATCH /api/w/[workspaceId]/brand-kit`; this unit surfaces the management UI there. Stock voice pickers in AI Videos/Avatars are untouched (R9). Confirm the cloned-voice list scoping (current `/api/voices` is publisher-scoped) is acceptable in the workspace context or narrow it per workspace.
- **Test scenarios:** Workspace Brand Setup renders cloned-voice management (list/create/remove) and can link a cloned voice to the workspace. Stock voice picker in AI Videos still lists stock voices unchanged. Covers R8, R9.
- **Verification:** Brand Setup shows the cloned-voice control; a cloned voice links to the workspace brand kit; stock pickers unaffected.

### U6. Retire the Templates page; rehome Video Templates to the staff-gated Handbook

- **Goal:** Retire `/dashboard/templates` (all three tabs), and keep the Video Templates catalog + Handbook reachable and **actually gated** to staff.
- **Requirements:** R8 (page retirement), R10.
- **Dependencies:** U5 (cloned-voice management must land in Brand Setup first, so the Voices tab has a home before the page is retired).
- **Files:** `src/app/dashboard/templates/page.tsx` (retire → **redirect to `/dashboard/handbook`** so catalog bookmarks survive), `src/app/dashboard/handbook/page.tsx` (host `VideoTemplateCatalog`; **add a server-side `is_staff` gate**), `src/components/voices/VoicesHub.tsx` (retire the dashboard mount; keep the stock-catalog pieces the tool pickers reuse — verify-first).
- **Approach:** The handbook page is a `use client` component with no auth check today, and `DashboardRouteGuard` keys on `full_platform_access`, not `is_staff`, so an unlocked non-staff user could reach the licensed `.aep` catalog. Wrap the handbook route in a server component that redirects non-staff (it hosts licensed files). The `/dashboard/templates` redirect targets the handbook (not AI Videos) so the catalog stays reachable without a new nav entry; whether staff also get a sidebar/Mission-Control link is an Outstanding Question.
- **Test scenarios:** `/dashboard/templates` redirects to `/dashboard/handbook`; a non-staff user hitting `/dashboard/handbook` is redirected away (does not see the `.aep` catalog); a staff user sees the catalog + Handbook; stock voice pickers still resolve their catalog. Covers R8, R10.
- **Verification:** templates redirects to handbook; handbook is staff-gated server-side; `rg "dashboard/templates|VoicesHub"` clean of live callers; build + vitest green.

### U7. Update `/help` for the public creator surface

- **Goal:** Document only the five creator tools + Settings/credits; remove stale links.
- **Requirements:** R20.
- **Dependencies:** none.
- **Files:** `src/app/dashboard/help/page.tsx` (refresh the hard-coded sections to cover AI Videos, AI Images, AI Avatars, Story Studio, Reels, and Settings/credits; remove the placeholder GitHub URL).
- **Approach:** The page already documents the creator/credits persona; extend it to the full five-tool set and drop the stale link.
- **Test scenarios:** Test expectation: none — static content. Manual check that the page renders and no placeholder link remains.
- **Verification:** page renders; no stale GitHub URL; content covers the five tools.

### U8. Phase 1 green-gate

- **Goal:** Prove the IA cleanup is clean and the surviving app is intact before Phase 2.
- **Requirements:** R1–R11, R20.
- **Dependencies:** U1–U7.
- **Files:** none (runs gates; fixes stragglers).
- **Approach:** Iterate `next build` → `vitest` → grep sweeps for retired surfaces → **manual runtime smoke**, and specifically **sign in as a staff account whose `full_platform_access` is false** to confirm Mission Control appears (the U1 regression guard), plus gated + staff nav sets, AI-Videos landing, Settings Integrations visibility by persona, `/dashboard` redirect, and a non-staff hit on `/dashboard/handbook` being blocked. Update any vitest canary count the retirements shift.
- **Test scenarios:** build compiles with zero dangling imports; full vitest green; grep sweeps return only intended results; manual smoke passes for both personas including the dormant-flag staff case and the handbook gate.
- **Verification:** build green, suite green, sweeps clean, smoke passes.

---

### Phase 2 — Automation rebuild

### U9. Headless agent-turn runner (the durable-ready interface)

- **Goal:** A single `runWorkspaceAgentTurn(instruction, actor, caps) → draft` that drives the existing agent loop headless, bounded, with an honest terminal state and dynamic paid-tool budgeting.
- **Requirements:** R14, R15, R16, R17.
- **Dependencies:** none (reuses the existing loop).
- **Files:** `src/lib/automation/agent-runner.ts` (new — the interface + a no-op/collector `SSEWriter` sink), reusing `runAgentLoop`, `resolveWorkspaceActor`, and the `agent_conversations` / `agent_tasks` insert shape from the chat route.
- **Approach:** Replicate the chat route's pre-flight, not the loop: `resolveWorkspaceActor(..., { requireOnboarded: true })` as the owner; **the `MAX_CONCURRENT_TASKS=3` per-workspace guard**; insert `agent_conversations` (`started_by: owner`) + `agent_tasks` (`triggered_by: owner`, `trigger_type: 'automation'`, `status: 'processing'`); build a no-op writer; call `runAgentLoop`. Enforce caps: iteration ceiling (≤ 15), a wall-clock bound well under 300s, a per-run credit ceiling. **Dynamic paid-tool budget:** track remaining wall-clock and refuse to start a paid tool whose deadline would exceed it (a static `withDeadline` sum is not enough — the agent picks its sequence at runtime and `withDeadline` is not wrapped around every paid path), and bias the agent toward async submit-then-cron render formats so synchronous in-request renders are avoided where possible. **Honest terminal state:** after `runAgentLoop` returns `void`, re-read `agent_tasks` and rewrite a non-success status for both the iteration-exhausted (`output.completed=false` yet self-marked `completed`) and paused-for-input (`status='paused'`, no draft) cases. `publish_content` stays OFF. `userId` passed to the loop MUST be the owner, not the cron's service identity.
- **Execution note:** Implement the runner test-first — the onboarding gate, owner attribution, honest terminal state (both branches), and the concurrency guard are the load-bearing behaviors and are cheap to pin with a stubbed loop.
- **Test scenarios:** Covers AE4. Un-onboarded workspace → run is skipped (no conversation/task). Onboarded → `agent_tasks.triggered_by` = the owner; a draft lands in the feed unpublished. Iteration exhaustion → honest non-`completed` status. **Paused-for-input (agent asks a question) → non-success status, no stranded `paused` row.** `publish_content` not offered and refused if called. A paid sub-tool whose deadline would exceed the remaining budget is not started. A second concurrent run for the same workspace is blocked by the concurrency guard.
- **Verification:** the runner produces a draft on a happy path; all guard scenarios above hold; no SSE/request dependency remains.

### U10. Rewire the cron to the runner (claim-time stamp); retire the legacy engine

- **Goal:** Point the cron at `runWorkspaceAgentTurn` with re-fire protection; retire the automation-specific legacy path.
- **Requirements:** R12 (execution), R14.
- **Dependencies:** U9.
- **Files:** `src/app/api/cron/automation/route.ts` (for each due automation: **stamp `automations.last_run_at = now()` and `run_count` at claim time, before invoking the runner**; skip rows whose `selection_criteria` has no instruction; then call `runWorkspaceAgentTurn` as the owner), keep `src/lib/automation/scheduler.ts` (`getDueAutomations`), retire the automation branch of `src/lib/automation/pipeline.ts` (`executeAutomation`) and `src/lib/automation/article-selector.ts` (verify-first — automation-only).
- **Approach:** `getDueAutomations` dedupes only on `last_run_at`, which the retired `executeAutomation` stamped; the runner signature has no automation id, so the **cron** must stamp it — at claim time so an in-flight run isn't re-selected the next minute. Keep the shared `prepareRun` / `routeByFormat` (the chat agent uses them). `provisionPersonalWorkspace` is NOT touched here (kept per R7/KTD8).
- **Execution note:** Verify-first for every deleted module (no `vercel.json`/cron, webhook, or dynamic caller beyond the automation cron); manual cron smoke; confirm two cron ticks 60s apart against one due long-running automation produce exactly one run.
- **Test scenarios:** Covers AE4. The cron claims (stamps `last_run_at`) then invokes the runner (not the legacy pipeline); a due automation is NOT re-selected on the following tick; an instruction-less legacy row is skipped. No surviving import of `executeAutomation`. The chat agent's `generate_full_pipeline` still works.
- **Verification:** cron run produces one draft via the runner and does not re-fire; grep clean of `executeAutomation`; agent chat pipeline unaffected; build + vitest green.

### U11. In-workspace automation create/manage UI + API; retire the dashboard automations surface

- **Goal:** Create and manage automations inside the workspace Automations tab with an instruction + schedule (no lens/format pick); retire the legacy dashboard pages.
- **Requirements:** R12, R13, R19.
- **Dependencies:** U9; deploys AFTER U12's migration is hand-run.
- **Files:** `src/app/w/[workspaceId]/automations/page.tsx` (replace the two links to `/dashboard/automations/wizard` with an in-workspace create flow), `src/app/api/automations/route.ts` (rework `POST` to store the instruction in `selection_criteria` + the schedule, dropping the required lens/format; keep `resolveWorkspaceActor` gating), `src/app/api/automations/[id]/run/route.ts` ("Run now" → `runWorkspaceAgentTurn`, executed as the automation owner), `src/components/automations/AutomationCard.tsx` (show the instruction). Retire `src/app/dashboard/automations/**` (list + wizard + create) in this unit.
- **Approach:** The create form is an instruction textarea + a schedule picker (frequency + time/timezone). The instruction field carries all user intent now that lens/format are gone, so it needs **a placeholder/example, an empty/min-length guard with an inline error, and a max cap consistent with the agent's 10k message limit**. The workspace brand identity is used automatically at run time. Keep the per-workspace cap, toggle, delete. **"Run now" is a background job:** it kicks off the run and surfaces a running→done state with a link to the produced draft (a synchronous call would freeze the UI for minutes and risk proxy timeouts on a multi-minute turn).
- **Test scenarios:** Create an automation with instruction + schedule (no lens/format required); an empty instruction is rejected inline; it appears in the workspace tab; "Run now" kicks off a background run (non-blocking, running→done) that produces a draft in the feed via the runner attributed to the owner; the per-workspace cap is enforced; the tab no longer links to `/dashboard/automations/wizard`. Covers R12, R13, R19.
- **Verification:** in-workspace create + run-now work end to end; `rg "dashboard/automations"` returns only intended redirects; build + vitest green.

### U12. Prepared schema migration (hand-run BEFORE U11 deploys)

- **Goal:** Relax the now-unused NOT NULL column and admit the new task trigger value, without auto-applying DDL, and without a window where the new create path fails.
- **Requirements:** R13, R17 (enabling).
- **Dependencies:** none — it is backward-compatible with the current code and is hand-run first.
- **Files:** a new `supabase/prepared/<date>_workspace_automations.sql` — `ALTER TABLE automations ALTER COLUMN format_spec_id DROP NOT NULL` (`lens_id` is already nullable in baseline); if `agent_tasks.trigger_type`/`task_type` carry a CHECK, a widening to admit `'automation'`. Header records `hand-run by Ken BEFORE deploying U11 (backward-compatible with current code)`, then graduate into `supabase/migrations/` with an `APPLIED TO PROD <date>` header.
- **Approach:** The instruction rides in `selection_criteria` (no column DDL). The relaxation is backward-compatible (old code still supplies `format_spec_id`), so running it first leaves no 23502 window. Verify the `agent_tasks` CHECK empirically with a control insert before assuming a widening is needed.
- **Test scenarios:** Test expectation: none — hand-run DDL. Post-apply control inserts: an `automations` row with null `format_spec_id` succeeds; an `agent_tasks` row with `trigger_type='automation'` succeeds.
- **Verification:** the prepared file exists and is excluded from auto-replay; the runbook says hand-run-before-U11-deploy; post-apply control inserts pass against prod (checked via `information_schema`, not a grep).

### U13. Phase 2 green-gate + operational cutover

- **Goal:** Prove the rebuilt engine end to end and cut over without a re-fire or a garbage-run window.
- **Requirements:** R15, R16, R18, R19.
- **Dependencies:** U9–U12.
- **Files:** none (gates + operational steps).
- **Approach:** `next build` + `vitest` + grep sweeps (no legacy automation symbols); an **end-to-end cron smoke**: an onboarded test workspace with an active instruction-based automation produces exactly one unpublished draft attributed to the owner and does not re-fire next tick. **Ordered operational cutover (owner-run):** (1) confirm U12's migration is applied; (2) **set every pre-cutover `automations` row to `status='paused'`** so the retained `getDueAutomations` cannot feed legacy article-selection rows to the runner as empty instructions; (3) recreate berita ks's live automations in the new in-workspace model. Update any vitest canary counts the retirement shifts.
- **Test scenarios:** end-to-end: due automation → runner → one unpublished draft, owner-attributed, no re-fire; regulated workspace → compliance gate; a legacy paused row is not run; no legacy automation route resolves.
- **Verification:** build + suite green; sweeps clean; end-to-end smoke passes with no re-fire; legacy rows paused; berita ks automations recreated and producing drafts.

### U14. Feed triage: surface automation-produced drafts

- **Goal:** Let a reviewer spot each morning's automation drafts among their own chat/manual drafts.
- **Requirements:** R21.
- **Dependencies:** U10, U11 (drafts must already carry the automation trigger).
- **Files:** the workspace content-feed component(s) and `src/components/automations/AutomationCard.tsx` (a link from an automation to the drafts it produced).
- **Approach:** The draft's task already carries `agent_tasks.trigger_type='automation'` (stamped by U9). Surface it in the feed as a "from automation" marker plus a source filter/toggle (and optionally a new/unread cue), reusing the existing feed query with a source facet rather than building a separate review surface — a dedicated needs-review queue was deliberately not chosen.
- **Test scenarios:** an automation-produced draft shows the "from automation" marker; the feed filter narrows to automation-sourced drafts; a chat/manual draft is not marked; an automation card links to its produced drafts. Covers R21.
- **Verification:** the marker + filter render correctly against a workspace with mixed-source drafts; build + vitest green.

---

## Verification Contract

| Gate | Command / check | Applies to |
|---|---|---|
| Build | `NODE_OPTIONS='--max-old-space-size=8192' npm run build` (`--webpack`) — zero errors, no dangling imports | U1–U11, U8, U13 |
| Tests | `npm run test:run` (vitest) — full suite green; obsolete templates/automation/wizard tests removed; canary counts updated | all feature units, U8, U13 |
| Types | `npx tsc --noEmit` clean on touched files (note: `tsc` misses non-handler `route.ts` exports — the build gate catches those) | U1–U11 |
| Guard | `node scripts/lint/check-rpc-trycatch.mjs` clean | U9–U11 |
| Dead-ref sweep | `rg` for `dashboard/create`, `dashboard/templates`, `dashboard/automations`, `AdHocCreate`, `resolveAgenticCreateHref`, `executeAutomation`, `VoicesHub` → only intended redirects/results | U8, U13 |
| Staff-nav regression | render/smoke: a staff account with `full_platform_access=false` sees Mission Control | U1, U8 |
| Handbook gate | a non-staff request to `/dashboard/handbook` is redirected server-side (no `.aep` catalog exposure) | U6, U8 |
| Runtime smoke (Phase 1) | manual: gated + staff nav sets, AI-Videos landing, Settings Integrations by persona, `/dashboard` redirect | U8 |
| Re-fire guard | two cron ticks 60s apart against one due long-running automation → exactly one run | U10, U13 |
| Route caller check | per-route external/cron/webhook confirmation before deleting any automation/templates/create route | U6, U10, U11 |
| Runtime smoke (Phase 2) | end-to-end: due automation → one unpublished draft, owner-attributed, honest terminal state, no re-fire; regulated → compliance gate | U9, U13 |
| Migration | prepared file hand-run by Ken BEFORE U11 deploys; post-apply control inserts pass; graduated with `APPLIED` header | U12 |
| Cutover order | migration applied → legacy rows paused → berita ks recreated (in that order) | U13 |
| Feed triage | an automation-produced draft shows the "from automation" marker; the feed filter narrows to automation-sourced drafts | U14 |

## Definition of Done

- **Phase 1:** Non-staff see the five-tool creator sidebar; staff (including with a false `full_platform_access`) see it plus Mission Control; `/dashboard`, `/dashboard/create`, `/dashboard/templates` redirect (templates → handbook); the Clients nav entry is gone (stub redirects to Mission Control); Integrations is staff-gated; cloned-voice management lives in the workspace Brand Setup; `/dashboard/handbook` is server-side `is_staff`-gated and hosts the catalog; the personal-workspace provisioner is retained (brand-kit routes intact) with no user-facing agentic entry; `/help` documents the five tools with no stale links. Build + vitest + Phase 1 smoke (incl. the dormant-flag staff and handbook-gate checks) green.
- **Phase 2:** Automations are created and managed in the workspace Automations tab as instruction + schedule; each scheduled run drives the workspace agent headless, bounded, as the owner, producing one unpublished draft in the feed (surfaced with a "from automation" marker + filter, R21) with an honest terminal state and no re-fire; regulated workspaces route through the compliance gate; the legacy automation engine, `/dashboard/automations` pages + wizard are retired; the prepared migration is hand-run before U11 deploys and graduated; legacy rows are paused and berita ks's automations recreated. Build + vitest + Phase 2 end-to-end smoke green.
- **Cleanup:** no dead-end or abandoned-attempt code in the diff; no dangling imports to any retired surface; the durable-runtime swap seam (`runWorkspaceAgentTurn`) is intact and documented as the deferred follow-up.
