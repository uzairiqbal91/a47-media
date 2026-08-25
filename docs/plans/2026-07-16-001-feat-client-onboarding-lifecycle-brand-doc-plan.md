---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
date: 2026-07-16
tier: deep-product
output_format: md
origin: docs/plans/2026-07-14-003-feat-mission-control-agent-runtime-brand-kit-plan.md
supersedes_portion_of: docs/plans/2026-07-14-003-feat-mission-control-agent-runtime-brand-kit-plan.md (Phase 1 brand kit + IA)
runnable_as: /goal
---

# Client Onboarding Lifecycle & the Canonical Brand Doc

**What this is.** A decided, autonomously-executable plan for the brand-kit / client-lifecycle half of the
Mission Control master plan, with scope locked with Andre 2026-07-16. It **does not** build the durable agent
runtime (Slice 6 / Phase 2 of the origin plan) — that stays deferred. Where the origin plan's U23 assumed the
durable runtime, this plan implements the same capability on Vercel's existing async/poll patterns.

> **How to run this as a `/goal`.** Scan headings first; do not read top-to-bottom. Read the **Goal Capsule**,
> the **Locked scope** table, and **Load-bearing conventions** (repo rules the plan depends on — getting one
> wrong corrupts live client data or locks the live operation). Then work the **Implementation Units (O1–O8)**
> in dependency order, reading each unit's cited **Architecture** section (§A–§G) as you reach it. The one
> ordering rule that must never break: **O1's grandfather backfill lands before O6's gate enforcement.**

---

## Goal Capsule

**Objective.** A client's life begins in **Mission Control → "Add Client"** (name only). That opens a guided
**onboarding flow** whose single deliverable is a **verifiable editorial guideline** — the comprehensive brand
document the agent uses. Under the hood the flow builds the voice **House Lens**, ingests the client's real
channels (Instagram / YouTube / site), and — on a **staff-triggered button** — runs a **full multi-source
deep-research pass** that seeds competitors / audience / positioning with cited sources, every AI-guessed field
marked for validation. Staff **verify, correct, and approve** the guideline section by section. **Approval is a
hard gate**: only then does the workspace's full surface (Chat, Content, Automations, Agent Config) unlock and
the **Brand tab** become the enriched, canonical "everything the agent knows" view. `/dashboard/clients` is
**retired** into Mission Control. Existing clients (incl. the live **berita ks**) are **grandfathered** as
already-onboarded so nothing in flight breaks.

**One-line architecture.** The **editorial guideline is the client profile and the onboarding gate**; Mission
Control is the client roster + entry point; the Brand tab is the post-onboarding canonical render of the same
guideline + `loadBrandIdentity`; the deep-research engine is a bounded, staff-triggered, poll-based Vercel job —
not a durable agent.

---

## Definition of Done

1. A staff user clicks **Add Client** in Mission Control, enters a **name only**, and lands in an onboarding
   flow. A row is created with `onboarding_status='onboarding'`.
2. The flow collects **basics** (content language, regulated flag), **sources** (IG/YouTube/site ingest →
   `visual_identity`), **optional samples** (→ House Lens under the hood), a **staff-triggered deep-research**
   pass (seeds guideline §17/§18/§19 with cited sources, `INFERRED_NEEDS_VALIDATION`), and a **verify/approve**
   step over the 23-section guideline (editing a field flips its `StatusMarker` to confirmed).
3. **Approving the guideline** (CAS) writes a non-null `rendered_markdown`, flips
   `onboarding_status='onboarded'` (+ `onboarded_at/by`), and **unlocks the workspace**; the **Brand tab** now
   renders the enriched canonical view.
4. The **agent reads the approved guideline** (`loadBrandIdentity` returns non-null `editorialGuideline`).
5. `/dashboard/clients` (list + detail) **redirects** to Mission Control; the guideline/lens **engine**
   (`api/clients/**`) is intact — no generation regression.
6. **Existing clients — incl. berita ks — remain `onboarded` and fully usable**; nothing is interrupted.
7. `npm run build`, `npm run test:run`, `npm run lint` are green; migrations are **committed, not applied via
   MCP**; nothing pushed/PR'd until asked.

---

## Locked scope (decisions, 2026-07-16)

| # | Decision |
|---|---|
| 1 | **Audience:** staff verify now (`created_by OR is_staff`); design RLS + approve path so a **client-reviewer tier drops in later** without a rewrite. Do not build client login now. |
| 2 | **Verify mode:** editable + approve. Per-field `StatusMarker`; correcting a field flips it to confirmed; approving the guideline is a CAS. |
| 3 | **One canonical surface.** `/dashboard/clients` (list **and** detail) retired into Mission Control. |
| 4 | **Hard gate.** Guideline approval flips the client to `onboarded` and unlocks the workspace; before that only onboarding is usable. |
| 5 | **Flow contents:** the **lens is collapsed under the hood**; the editorial guideline is the single visible deliverable. |
| 6 | **Deep research:** the **full multi-source** pass (origin U23), **staff-triggered** (a button), cost-capped, re-runnable — implemented on Vercel async/poll, NOT the deferred durable runtime. |
| 7 | **Delivery:** **one coherent release.** |
| 8 | **Existing clients:** **grandfathered** as `onboarded`; the hard gate applies only to NEW clients. berita ks keeps running. |
| 9 | **Add Client input:** **name only**; every other input gathered step-by-step inside the flow. |
| 10 | **Onboarding also captures:** the **regulated flag** (→ `compliance_workspace_config`) **and content language** (new column). |

---

## Current-state grounding (verified against code + prod DB, 2026-07-16)

**Two brand surfaces exist, both keyed to `workspaceId`:**
- **Staff Clients pipeline** — `src/app/dashboard/clients/[workspaceId]/page.tsx` → `ClientDetailLayout` →
  `PipelineStepper` (Sample Lens → Interview → Master Lens → **Editorial Guideline**). Editable, with
  save/approve/generate routes under `src/app/api/clients/[workspaceId]/editorial-guideline/*`.
- **Workspace "Brand Setup" tab** — `src/app/w/[workspaceId]/brand/page.tsx`. Thin: 5 colors + a freeform
  guidelines textarea + avatar + `BrandSources` (scrape/upload + read-only "what we learned" visual identity).

**Data model:**
- **House Lens** = voice. `lenses` + `lens_versions` (`json_payload`: `brand_voice`, `tone_style`, …). Built from
  `client_workspaces.sample_inputs`. Rendered by `lensDataToMarkdown` (`src/lib/lens/lens-parser.ts`).
- **Editorial Guideline** = comprehensive superset. `editorial_guidelines` + `editorial_guideline_versions`
  (`json_payload.sections` = **23 sections**: `section_1..19` + `appendix_a..d`; `rendered_markdown`;
  `is_current`, `is_approved`, `version` (CAS), `version_number`). Schema spec:
  `src/lib/clients/editorial-guideline-schema.ts` (**adding sections needs no migration** — jsonb). Provenance:
  `StatusMarker` + `transitionMarkerOnEdit()` in `src/lib/clients/editorial-guideline-types.ts`. §16 visual
  identity, §17 competitors/differentiation, §18 audience, §19 provenance. Seeder:
  `src/lib/clients/editorial-guideline-seeder.ts`; research seed helper `src/lib/clients/guideline-research.ts`.
- **Unified read layer** — `src/lib/brand/brand-identity.ts` `loadBrandIdentity(workspaceId, client,
  { withImageBranding? })` → `{ name, lens*, hasBrandKit, visualIdentity, colors, guidelines, editorialGuideline
  (current+**APPROVED** rendered_markdown), paletteDirective, referenceImageUrls, palette }`. Read by the agent
  prompt (`src/lib/agent/workspace-context.ts:61`, `buildAgentSystemPrompt`) and native graphics
  (`render-native-graphic.ts:122`).
- **Ingestion** — `brand_kit_ingest_runs` + `brand_kit_assets`; Apify IG/YouTube (`src/lib/ingest/apify.ts`),
  vision → `brand_kits.visual_identity` (`src/lib/ingest/store-visual-identity.ts`); webhook
  `src/app/api/webhook/apify/route.ts`; lost-webhook cron `src/app/api/cron/ingest-reconcile/route.ts`.
  **`extractWebsiteBrand` (`src/lib/ingest/website.ts`) exists but has NO production caller** — revive it for research.
- **`research_topic`** — `src/lib/ai/research-topic.ts` (Tavily + `GROK_SEARCH_MODEL`) exists; writes to `news`
  for content today. Reuse the search capability for brand research.

**Live DB reality (the gap this closes):**
- **Every** client's guideline is **drafted-but-never-approved** (berita ks v2, Myco v1, South Era v2), and the
  current versions have **`rendered_markdown = NULL`** → because `loadBrandIdentity` reads only the approved
  version, **the agent consumes none of it today.** Approval (+ O2's render) is the missing step.
- berita ks (`e8a45826-9d91-4d3d-94c7-674cbe9f5e62`): lens ✓, brand kit ✓, `visual_identity` ✓ (palette
  `#000/#ff0000/#fff/#ffa500`, subjects people/politicians/crowds), **17 assets** ✓, guideline
  (`2bc5481e-bdb2-4a7c-bed3-a5b28342bc87`) v2 with §17 competitors (Bernama/Utusan/Berita Harian,
  `INFERRED_NEEDS_VALIDATION`) and §18 audience populated — but that enrichment is **LLM inference from the
  lens/samples, not live web research** (that's what O5 upgrades).
- `client_workspaces` has **no** `onboarding_status` and **no** language column (columns confirmed: id, name,
  slug, lens_id, brand_kit_id, agent_config, created_by/at, updated_at/by, archived_at, am_user_id,
  editorial_owner_name, interview_date, primary_beats, next_refresh_due, version, sample_inputs).
  `compliance_workspace_config` = `{client_workspace_id, jurisdiction, regulator, data_residency_region,
  brand_pack_ready, settings, timestamps}` (regulated = presence of jurisdiction/regulator).

---

## Architecture

### §A. Data model & migrations (commit-only — see Load-bearing conventions)

1. **`supabase/migrations/20260716_client_onboarding_status.sql`** — `client_workspaces`:
   - `onboarding_status text NOT NULL DEFAULT 'onboarding' CHECK (onboarding_status IN ('onboarding','onboarded'))`
   - `onboarded_at timestamptz`, `onboarded_by uuid`
   - `content_language text` (nullable; e.g. `'ms'`, `'en'`)
   - **Backfill (grandfather):** `UPDATE client_workspaces SET onboarding_status='onboarded',
     onboarded_at=COALESCE(created_at, now())` for all existing rows. (New rows via Add Client explicitly set
     `'onboarding'`.)
2. **`supabase/migrations/20260716_brand_research_runs.sql`** (O5) — `brand_research_runs`
   (`id, client_workspace_id, actor_user_id, status ('running'|'completed'|'failed'), sources jsonb,
   cost_usd, created_at, completed_at`) with RLS (`is_staff(auth.uid())`).
3. **No guideline schema migration** — new/enriched §sections are jsonb (schema-spec edits only).
4. **RLS / grants:** any new or reused SECURITY DEFINER RPC (`promote_master_to_definitive`,
   `replace_current_editorial_guideline_version`, lease RPCs) MUST keep the full REVOKE footer (sec-new-01).

### §B. Information architecture — Mission Control absorbs `/clients`

- **`/mission-control`** gains a **client roster** (cards w/ `onboarding_status`, AM, last activity) + an
  **"Add Client"** action (name-only → creates `client_workspaces` `onboarding_status='onboarding'` → routes to
  onboarding). Keep the existing exception-queue as a second pane.
- **New route** `src/app/mission-control/onboard/[workspaceId]/page.tsx` hosts the flow, **re-mounting existing
  `src/components/clients/*`** (`PipelineStepper`, `SampleStep`, `InterviewStep`, `MasterLensStep`,
  `EditorialGuidelineStep`, `EditorialGuidelineMergeDialog`) — a **move, not a rebuild**.
- **Retire `/dashboard/clients`:** the list + `[workspaceId]/page.tsx` → redirect to Mission Control. **Keep
  `src/app/api/clients/[workspaceId]/**`** (the engine) untouched.

### §C. The onboarding flow (name-only start → hard gate)

A guided, resumable stepper; the guideline is the visible spine (lens steps de-emphasized, Decision 5):
1. **Basics** — name (set), slug, AM, **content language**, **regulated?** → writes `client_workspaces` +
   `compliance_workspace_config`.
2. **Sources** — IG/YouTube handles + site URL → existing Apify ingest + **revived `extractWebsiteBrand`** →
   mirror assets, extract `visual_identity` (reuse `BrandSources` logic).
3. **Samples (optional)** — paste writing samples → build voice lens under the hood (`sample-lens-saver` →
   `master-lens-saver`, promote to Definitive on staff confirm). Skippable (Decision 9).
4. **Deep research (staff-triggered button)** — §D; seeds §17/§18/§19, `INFERRED_NEEDS_VALIDATION`, with sources.
5. **Verify & approve** — the structured editor renders all 23 sections with `StatusMarker` chips; edits flip
   INFERRED→confirmed (`transitionMarkerOnEdit`); **save renders `rendered_markdown`** (O2); **Approve = CAS** →
   `is_approved`, `onboarding_status='onboarded'`, `onboarded_at/by`.

### §D. The deep-research engine (full multi-source, on Vercel — not the durable runtime)

- **Trigger:** `POST /api/clients/[workspaceId]/brand-research` (staff-only, `withAdvisoryLock('brand-research:'+id)`,
  per-run cost cap). Fire-and-forget + **poll** (mirror `ingest-reconcile`), so it survives the 300s ceiling; a
  `brand_research_runs` row tracks status. Re-runnable.
- **Sources (multi-modal sweep):** web via `research_topic` (Tavily + `GROK_SEARCH_MODEL`) — competitors,
  audience, positioning, recent coverage; the already-ingested IG/YouTube signals; the revived website crawl.
  Each finding carries **source URLs**.
- **Output:** merge into guideline §17 / §18 / §19 (provenance), all `INFERRED_NEEDS_VALIDATION`; **never
  overwrite a `confirmed` field** (diff on `StatusMarker`).

### §E. The enriched canonical Brand doc surface (`src/app/w/[workspaceId]/brand/page.tsx`)

- Rewrite to consume **`loadBrandIdentity` + the guideline structured payload**, grouped: **Voice** (lens),
  **Visual Identity** (§16 + `visual_identity` + reference gallery), **Market/Competitors** (§17), **Audience**
  (§18), **Editorial Rules** (§2–§15), **Sources/Provenance** (§19). Each field shows its `StatusMarker`; inline
  **edit + re-approve** reuses the `EditorialGuidelineStep` editor components. Colors/avatar/BrandSources fold in
  (or §16 supersedes the freeform colors). New read route `GET /api/w/[workspaceId]/brand-doc` (or extend the
  existing brand-kit route), staff-gated via `resolveWorkspaceActor`.

### §F. The hard gate (enforcement — belt and suspenders)

- **UI:** `src/app/w/[workspaceId]/layout.tsx` reads `onboarding_status`; if `'onboarding'`, render only the
  onboarding entry (redirect other tabs). `WorkspaceTabs` hides locked tabs.
- **Server:** add an `onboarding_status='onboarded'` check to side-effecting workspace routes (agent chat,
  content generate, publish, automations) so a crafted request can't drive an un-onboarded workspace.
  Grandfathered rows are `'onboarded'` → unaffected.

### §G. Auth — staff now, client-reviewer-ready (Decision 1)

- Keep `resolveWorkspaceActor` (`created_by OR is_staff`). Model the **approve capability as a role/capability
  check** (not hardcoded `is_staff`) so a future `client_reviewer` role grants read + approve without touching
  routes. Do **not** build client login / invites / bearer-token approve now. (If ever added: approvals must be
  server-verified — no client-held completion token.)

---

## Implementation Units (work in dependency order)

> `Deps` is the ordering contract, not the numeric order. Track progress outside this file.

### O1 · Onboarding state + grandfather backfill
**Goal.** Client lifecycle state exists; existing clients grandfathered; content language captured. **Deps.** none.
**Files.** `supabase/migrations/20260716_client_onboarding_status.sql` (new, §A.1); `src/lib/workspace/workspace-types.ts`
(+ `onboarding_status`, `content_language`); `resolve-workspace-actor.ts` select list.
**Tests.** App reads `onboarding_status`; new-client insert defaults `'onboarding'`; a documented SQL snippet
verifies existing rows backfilled `'onboarded'`. **Commit-only — do NOT `apply_migration`.**

### O2 · Render `rendered_markdown` on guideline save
**Goal.** Approving a guideline yields non-null `rendered_markdown` so `loadBrandIdentity` feeds the agent.
**Deps.** none.
**Files.** `src/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/save/route.ts` and the insert path
`.../generate/route.ts` (the renderer referenced in `editorial-guideline-schema.ts`); one-off backfill of current
approved versions.
**Tests.** Saving writes non-null `rendered_markdown`; once approved, `loadBrandIdentity(...).editorialGuideline`
is non-null; berita ks's approved guideline (once approved) renders.

### O3 · Enriched canonical Brand doc surface
**Goal.** `/w/[id]/brand` shows everything the agent knows, grouped, markers + inline edit/approve. **Deps.** O2.
**Files.** `src/app/w/[workspaceId]/brand/page.tsx` (rewrite, §E); reuse `src/components/clients/EditorialGuidelineStep.tsx`
+ merge dialog; new `GET /api/w/[workspaceId]/brand-doc` (loadBrandIdentity + guideline payload); fold in `BrandSources`.
**Tests.** Renders berita ks visual identity + §17/§18; editing a field flips its marker (`transitionMarkerOnEdit`);
approve is a CAS (stale `version` → `'stale'`, no clobber); staff-gated.

### O4 · Mission Control roster + Add Client + onboarding flow
**Goal.** Lifecycle entry; name-only create; guided onboarding re-mounting the pipeline. **Deps.** O1.
**Files.** `src/app/mission-control/**` (roster + Add Client); new `src/app/mission-control/onboard/[workspaceId]/page.tsx`
re-mounting `src/components/clients/*`; `src/app/api/workspaces/route.ts` (name-only create → `onboarding_status='onboarding'`);
basics step writes `content_language` + `compliance_workspace_config`.
**Tests.** Add Client creates an `'onboarding'` row; approving the guideline flips to `'onboarded'` + stamps
`onboarded_at/by`; the sample-less path still reaches a guideline.

### O5 · Deep-research engine (bounded, poll-based, multi-source)
**Goal.** Staff-triggered full research seeds §17/§18/§19 with sources, never clobbering confirmed. **Deps.** O2, O4.
**Files.** new `src/app/api/clients/[workspaceId]/brand-research/route.ts` (advisory-locked, cost-capped, fire-and-forget +
poll); `supabase/migrations/20260716_brand_research_runs.sql` (§A.2, commit-only); revive a caller for
`src/lib/ingest/website.ts`; reuse `src/lib/ai/research-topic.ts`; "Run deep research" button in onboarding + Brand tab;
merge into `guideline-research.ts`/seeder with `StatusMarker` diff.
**Tests.** A run seeds competitors/audience with source URLs marked `INFERRED_NEEDS_VALIDATION`; a `confirmed` field is
not overwritten; a second concurrent run → 409; cost cap respected; poll completes a closed-tab run.

### O6 · Hard-gate enforcement + retire `/clients`
**Goal.** Un-onboarded workspaces show only onboarding; `/dashboard/clients` redirects; live clients unaffected.
**Deps.** O1, O3, O4, O5. **(Lands LAST — never before O1's backfill is verified in prod.)**
**Files.** `src/app/w/[workspaceId]/layout.tsx` + `WorkspaceTabs`; onboarding_status guard on side-effecting workspace
routes (agent chat / content generate / publish / automations); `src/app/dashboard/clients/**` → redirect.
**Tests.** An `'onboarding'` workspace redirects tabs + blocks side-effecting routes; a grandfathered `'onboarded'`
workspace (berita ks) is fully usable; `/dashboard/clients` redirects; `api/clients/**` still works.

### O7 · Content-language + regulated wiring
**Goal.** Captured settings steer the agent + generation. **Deps.** O1, O4.
**Files.** `src/lib/agent/workspace-context.ts` (inject `content_language` + regulated rules); content-generation paths
(language); optionally surface language in `src/lib/brand/brand-identity.ts`.
**Tests.** `content_language='ms'` yields a prompt instructing Malay; the regulated flag toggles the compliance section
already in `workspace-context`.

### O8 · Verification — live end-to-end + regression
**Goal.** Prove the Definition of Done; confirm berita ks untouched. **Deps.** all.
**Approach.** Onboard a throwaway client end-to-end (name → basics → sources → optional samples → research →
verify/approve → unlock → enriched Brand tab); confirm the agent reads the approved guideline; confirm berita ks is still
`onboarded`, chat + feed work. Build + tests + lint green.

---

## Verification Contract (gates)

- **Build:** `npm run build` green (webpack, 8GB heap — Turbopack OOMs).
- **Tests:** `npm run test:run` green, incl. new unit tests for O1 (defaults/backfill guard), O2 (render-on-save),
  O3 (marker flip + CAS), O5 (research merge never clobbers `confirmed`; 409 on concurrent), O6 (gate blocks
  un-onboarded, allows grandfathered).
- **Lint:** `npm run lint` clean.
- **Migrations:** committed, **never `apply_migration` via MCP** (Ken hand-runs). A short "run these in order"
  note accompanies each migration file.
- **Live e2e (O8):** the full onboard + the berita-ks regression check.

---

## Load-bearing conventions (do not get these wrong)

1. **No DDL via MCP; commit-only.** Write migration SQL; **never `apply_migration`**. Ken hand-runs in the
   Supabase SQL Editor. **Do not push or open a PR until asked.**
2. **Grandfather before gate.** O1's backfill (existing → `onboarded`) must be applied before any O6 gate
   enforcement, or every existing client — incl. the live berita ks — locks. This is the single hardest ordering
   rule.
3. **`resolveWorkspaceActor` gates every workspace surface** (`created_by OR is_staff`, `src/lib/workspace/resolve-workspace-actor.ts`).
   New onboarding / brand-doc / approve routes use it; re-verify on every side-effecting call; execute as the human.
4. **sec-new-01 REVOKE footer** on any SECURITY DEFINER guideline/lens RPC (`REVOKE EXECUTE … FROM authenticated,
   PUBLIC; GRANT … TO service_role`). `CREATE OR REPLACE` re-applies default grants — re-assert. Test it.
5. **`loadBrandIdentity` reads only the APPROVED guideline's `rendered_markdown`.** O2 is what makes approval
   actually reach the agent. Don't relax the approved/`is_current`/`archived_at` filters.
6. **Retire `/clients` at the page layer only** — keep `src/app/api/clients/**` (the lens/guideline engine).
   Re-mount `src/components/clients/*`; do not rebuild the pipeline.
7. **Grok:** never hardcode the model — use `GROK_SEARCH_MODEL` from `@/lib/ai` (research reuses `research_topic`,
   which already does). **All AI via `callOpenRouter`.**
8. **Advisory locks** = `withAdvisoryLock` (row-lease on `api_lease_locks`), NOT `pg_advisory_lock`.
9. **Research merge never clobbers `confirmed` fields** — diff on `StatusMarker`; only write INFERRED/NEEDS_VALIDATION targets.
10. **Design system:** editorial palette (cream/ink/rust), flat (hairline borders, no shadows, `--radius:6px`),
    Fraunces + Inter. Product consumes shadcn semantic tokens. See `DESIGN.md`.
11. **Ingestion truths (if touched):** IG CDN URLs expire — assets are mirrored; gate ingest success on
    `items.length>0` (not status); `APIFY_*` are server-only.

---

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Hard gate locks the live operation. | O1 grandfather backfill; O6 lands last; O8 verifies berita ks stays usable. |
| Retiring `/clients` regresses lens/guideline generation. | Move at the **page** layer only; re-mount components; keep `api/clients/**`. |
| Deep research exceeds 300s / burns spend. | Bounded, poll-based (not in-request); advisory-locked; per-run cost cap; staff-triggered. |
| Research clobbers human-confirmed fields. | Merge diffs on `StatusMarker`; never overwrite `confirmed`. |
| SECURITY DEFINER grant leak (sec-new-01). | Full REVOKE footer; assert in test. |
| Approve attribution forgeable. | Approve executes as the signed-in staff actor server-side; no client-supplied approver id. |
| "Full U23 without the durable runtime" mismatch. | Explicitly implemented on Vercel async/poll; the autonomous-durable version is the eventual Slice-6 upgrade. |

## Prerequisites (before the `/goal` session)

- **This plan file must be on the branch the `/goal` session runs against** (commit it; a docs-only commit/PR to
  `main` is the norm — otherwise step O1's read of the plan fails).
- **`APIFY_TOKEN` present** (server env) for O2/O4 source ingestion; if it was ever pasted in chat, rotate it —
  env-only, no code change.

## Assumed defaults (change here if wrong)

- Deep research runs on Vercel async/poll, not the deferred durable runtime.
- `content_language` on `client_workspaces`; grandfathered rows left null (agent unchanged); berita ks optionally
  backfilled `'ms'`.
- Regulated = presence of `compliance_workspace_config.jurisdiction/regulator`; default OFF for new clients.
- Onboarding route at `/mission-control/onboard/[workspaceId]`.
- Grandfathered clients are NOT force-approved; their Brand tab shows the (unapproved) guideline + a one-click
  approve to opt into the agent reading it.

## Out of scope (this release)

Durable agent runtime / Trigger.dev (Slice 6); client-reviewer login/invites; retiring the legacy per-user
`brand_kits` readers + voice re-key (north-star write-half); the 6-step Create wizard.
