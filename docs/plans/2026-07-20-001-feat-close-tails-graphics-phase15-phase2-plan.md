# Master Plan — Close-out Tails → Graphics → Phase 1.5 → Phase 2 (brand-model unification)

*Created 2026-07-20. Single sequenced execution plan. Companion tracker: `docs/plans/2026-07-18-001-priority-backlog-v2.md`. Builds on the recon done this session (three deep-dives: Phase 2 brand/voice model, Phase 1.5 ad-hoc home, graphics #345 + tails).*

## Context

The 2026-07-19 dogfood batch (PRs #394–#397) fixed the last blockers, so **agent video is now reachable via chat** and carousels render clean text. This plan does the next stretch of the Transformation: **close out the small tails, build the graphics-quality lever, and complete Transformation Phase 1.5 + Phase 2** — leaving only Phase 3 (durable runtime) and Phase 4 (retire the wizard) as the remaining roadmap.

**Why now:** Phase 1 is operator-usable but the brand model still leaks publisher-level state into client work (voice keyed on the triggerer, per-user `brand_kits`), and publisher-scoped ad-hoc creation has no home in the workspace model. Unifying the brand model and giving ad-hoc creation a workspace home are the prerequisites for eventually retiring the wizard (Phase 4).

## Scope decisions (locked with operator, 2026-07-20)

- **Phase 1.5 — FULL build**, but non-staff self-serve scope = **"migrate data, staff get the agentic home."** Retire legacy per-user `brand_kits` and migrate ALL brand data (incl. ~74 self-serve users) to the workspace model; auto-provision a **personal workspace per user via service-role** and repoint their brand-kit reads through it (owner-arm authorization — **no #357 re-open**). STAFF get the full `/w/` agentic ad-hoc home now; non-staff keep their existing self-serve dashboard.
- **#344 — migrate everyone** to the workspace brand model (clean single end-state), executed **staged / read-compat** (readers rewritten first, then data migration, then RLS cutover).
- **#345 — build outright** (skip the validation gate; the dogfood already proved the ghost-text problem).
- **Deliverable — one master sequenced plan** (this doc).

## Out of scope — the remaining roadmap (do NOT start here)

- **Phase 3 — #316** durable Trigger.dev v4 runtime (own plan, isolated Trigger project `proj_wmimxjbhngdsmpegozmx`).
- **Phase 4 — #370** retire the `/dashboard/create` wizard (gates on 1/1.5/2 landing + its own dogfood). **HARD operator directive stands: do NOT touch or delete the wizard — especially `src/lib/content/generate-video.ts` — in this plan.** Phase 1.5 *repoints* entry points; it does not delete the wizard.
- **CI #315 — already DONE** (shipped in #388, 2026-07-19). No CI work remains.

## Dependency & sequencing overview

```
A. Tails & loose-ends ─────────┐  (independent, do first — cleans the board)
B. Graphics #345 / #347 / #399 ┐│  (independent parallel track)
C1. #343 voice re-key ─────────┼┼──► precedes ──► C2. #344 brand_kits retirement
D1. Personal-workspace provisioner ──► prerequisite for ──► C2 (self-serve migration) + D2
D2. Phase 1.5 UI (repoint entries, staff quick-create)
```

**Critical path:** `D1 (provisioner) → C2 (#344 migrate)`. `C1 (#343)` must land before `C2`. `A` and `B` are parallel side-tracks with no dependencies.

---

## Workstream A — Close-out tails & pre-existing loose-ends *(quick, do first)*

**A1 — Close #392 (agent video reachable).** Curl the Railway stitch worker `/health` (`stitch-worker/src/server.ts:35`, no auth) and confirm `VIDEO_STITCH_WORKER_URL` / `VIDEO_STITCH_WORKER_SECRET` are set in Vercel prod (read by `src/lib/agent/video/stitch.ts:178-180,224-226`). Run one in-chat "make a video" end-to-end to `completed`. Then close #392.

**A2 — Close #393 (staff Mission Control).** Broader staff-non-owner live QA: seed a throwaway workspace owned by *another* staffer, verify sender labels, the read-only composer for a non-owner, and cross-owner approve. Then close #393.

**A3 — Loose-end: wire `reportRefundFailure` into the content + refine refund sites.** The helper (`src/lib/ops/report-refund-failure.ts:37`, writes dedup'd `ops_alerts`) is missing at:
- `src/app/api/runs/[id]/content/route.ts` — `refundCredits` helper (L202-217) and the handler-wide catch refund (L282-297); both only `console.error`.
- `src/app/api/runs/[id]/content/refine/route.ts` — `refundDeducted` helper (L62-80); the L60 comment already says "staff-visible via the ops-alerts path once wired."
- Pattern: mirror `src/lib/credits/refund-video-credits.ts:41,55`. Use `createServiceClient()` for the alert write (these routes use a user-scoped client for the run).

**A4 — Loose-end: add `resolveWorkspaceActor` to the assembly route.** `src/app/api/w/[workspaceId]/video/[id]/assembly/route.ts` authorizes via user-JWT RLS only (L19,26-30) — the one route in that folder skipping the canonical gate. Add `resolveWorkspaceActor` + `workspaceActorErrorResponse` (`src/lib/workspace/resolve-workspace-actor.ts`), matching the sibling `status/route.ts`. Closes the false-404-for-staff and the looser-than-siblings gap.

**A5 — #400 product decision (Figma text-layer opacity).** `renderTextBox` (`src/lib/content/overlay-text-layer.tsx:160`) applies `opacity` to the root box that also carries `backgroundColor`, so a Figma text layer with a fill pill + `opacity<1` fades the pill too (caller `src/lib/figma/compose-slide-server.ts:288-298`). **Recommend: keep** (whole-layer opacity is more Figma-faithful) and close #400; only split opacity onto a text-only wrapper if design objects. Visual-only, agent/Figma slides.

---

## Workstream B — Graphics: #345 (build) + #347 remaining + #399 *(parallel track)*

### B1 — #345: vision-score / filter brand reference images at ingest (kills Seedream "ghost text")

Root cause: Seedream imitates text it sees in text-bearing reference images. `#340` is only a read-time heuristic (`src/lib/content/client-image-branding.ts:59-95` — YouTube-last, 4 refs) and busy IG posts slip past it. Build a real per-asset score.

1. **Schema migration (hand-run):** add `text_density numeric` + `is_usable boolean` (optionally backfill `width`/`height`) to `brand_kit_assets` (schema: `supabase/migrations/20260715_brand_kit_ingest.sql:83`). New file in `supabase/migrations/`; add to `POST_BASELINE_MIGRATIONS` in `__tests__/integration/global-setup.ts`. (ADD COLUMN needs no new grants — table grants already set; the TRUNCATE footgun applies only to NEW tables.)
2. **Per-asset ingest scorer (new lib):** model on `src/lib/ingest/store-visual-identity.ts` (best-effort, never throws, already wired into webhook + reconcile). Use `callOpenRouterVision` (`src/lib/ai/openrouter.ts:529`) with `GEMINI_FLASH_MODEL` (cheap, structured JSON) → `{text_density, usable}` parsed via `parseAIResponse` + zod → UPDATE the row by id. Wire into **all three** ingest sites for parity: `src/app/api/webhook/apify/route.ts` (after `mirrorAll`, ~L120), `src/app/api/w/[workspaceId]/brand-kit/assets/route.ts` (after `persistAsset`, ~L236), `src/app/api/cron/ingest-reconcile/route.ts`.
3. **Read-time gate (the payoff):** in `loadClientImageBranding` (`client-image-branding.ts:59-95`) add the score column to the SELECT and filter/rank out text-heavy refs before they reach Seedream. This is the single chokepoint feeding **both** native renderers (`render-native-graphic.ts:123`, `infographic-image.ts:152` via `loadBrandIdentity`).
4. **(Optional) surface** the score/flag in the gallery `GET` + `src/components/workspace/BrandSources.tsx` so operators see down-ranked refs.

### B2 — #347 remaining: transient-failure telemetry + stronger per-slide retry

Tofu (#394) shipped. `renderNativeSlide` (`render-native-graphic.ts:168`, `SLIDE_RETRIES=2`) has a **blanket** catch (L217) — a moderation refusal is retried 3× pointlessly and telemetry is console-only; on final failure a slide **silently vanishes** from `generated_image_urls`.
- **Classify** transient (CDN/5xx/network) vs moderation (reuse `isSeedreamModerationError`, `infographic-image.ts:84`) vs permanent; retry **only transients** (stronger/longer backoff). `generateSingleImage` already retries 429/5xx internally, so this is classification + telemetry, not more raw retries.
- **Telemetry:** on final failure record structured detail (reuse `ops_alerts` with `kind='slide_render_failure'`, or stamp `runs.metadata` via the `patchAgentVideoMeta` pattern) — run id, slide index, attempt count, error class. Mirror into `infographic-image.ts` and the `renderNativeGraphicForRun` all-fail/partial paths. Both callers matter: automation (`orchestrator.ts:307`) and per-slide regenerate (`regenerate-slide/route.ts:62`).

### B3 — #399: hide the regulated review button

Server already (correctly) 403s approve/reject on regulated workspaces (`content-feed/[id]/review/route.ts:69-77`), but the UI doesn't hide it (`src/components/workspace/ContentFeedItem.tsx` `ItemActions` L94-142 — no regulated awareness) → operators click a dead 403. Plumb a `regulated` boolean from the feed API (`src/app/api/content-feed/route.ts`) → `FeedItem` type → `ItemActions`; hide/disable Approve/Reject when regulated. Reuse `isRegulatedWorkspace` (`src/lib/compliance/regulated.ts`). Close #399.
*(#398 poll-time moderation-fallback gap is P3 — slot in opportunistically: call `attemptModerationFallback` in the `poll-dashscope` terminal-failure branch for `fallback_stage ≥ 1` before fail+refund.)*

---

## Workstream C — Phase 2: unify the brand/voice model (#343 → #344)

### C1 — #343 voice re-key *(execute the ready plan; land BEFORE #344)*

Execute `docs/plans/2026-07-19-002-feat-workspace-voice-rekey-plan.md`. What it covers (confirmed by recon):
- **The headline leak:** `resolveAutomationVoice` (`src/lib/automation/pipeline.ts:981-1013`) reads `brand_kits.cloned_voice_id` by `.eq('publisher_id', publisherId)` — `publisher_id` is the *triggerer* (`agent_tasks.triggered_by`), so a client podcast uses the staffer's personal DashScope clone. Re-key onto the **workspace's** kit. Thread `clientWorkspaceId` through `synthesizeAudioForRun` (pipeline.ts:1049) ← `orchestrator.ts`.
- **Fold voice into `loadBrandIdentity`** (`src/lib/brand/brand-identity.ts:109`) — it already reads only the workspace kit; add a resolved `voice` field (mirror the null-safe `resolveVideoConfig` shape in `src/lib/brand/video-config.ts`). Header comment L13-14 marks the seam.
- **The 5-way secondary leak:** `video_voices` custom voices filter on `created_by = actor` at `render-scenes.ts:542`, `avatar-submit.ts:219`, `agent-tools.ts:1261`, `workspace-context.ts:166`, `submit-reel.ts:246`. `video_voices` has **no `client_workspace_id`** — a coordinated change to make a *custom* voice workspace-visible (system voices already resolve). Handle per the #343 plan.

### C2 — #344 retire legacy per-user `brand_kits`, migrate everyone *(staged; depends on D1 + C1)*

Target model: the workspace kit (`brand_kits.client_workspace_id` + the reverse `client_workspaces.brand_kit_id` — keep BOTH directions consistent). `loadBrandIdentity` already reads it. **Prerequisite: every user has a personal workspace (D1) to receive their migrated kit.**

**Landmine (drives the staging):** nulling `publisher_id` breaks all 13 legacy readers *by filter alone*, independent of RLS (CLAUDE.md:37 — the `.eq('publisher_id', user.id)` + PGRST116 contract). Readers and data must land together or behind a flag.

- **Stage 1 — rewrite the 13 legacy readers** to resolve the workspace kit via `createServiceClient()` + `resolveWorkspaceActor(personalWorkspaceId, user.id)` (**owner arm authorizes non-staff owners — no #357 re-open**), with fallback to the legacy publisher kit while both exist. Fix the latent bug: reader #10 (`carousel/[runId]/render-slide/route.ts:122`) selects a non-existent `logo_url` column. Reader inventory:

  | Readers (legacy `.eq('publisher_id', user.id)`) | Files |
  |---|---|
  | UI / GET / lazy-create | `dashboard/brand-kit/page.tsx`, `api/brand-kit/route.ts` (GET+PUT insert), `api/brand-kit/avatar/route.ts`, `api/brand-kit/auto-populate/route.ts` |
  | social-post + figma reads | `api/social-post/{generate,generate-template,generate-script,brand-suggestions}/route.ts`, `api/figma/generate-templates/route.ts` |
  | service-role + publisher filter | `api/social-post/generate/route.ts:458`, `api/carousel/[runId]/render-slide/route.ts:122` (logo_url bug) |
  | voice link (#343) | `api/voices/[id]/link/route.ts`, `automation/pipeline.ts:986` |
  | hybrid validators (keep) | `api/workspaces/route.ts:100`, `api/workspaces/[id]/route.ts:117` |

- **Stage 2 — data migration (hand-run):** for each user with a personal kit, attach it to their personal workspace (`client_workspace_id = ws.id`, link `client_workspaces.brand_kit_id`, null `publisher_id`), keeping both link directions consistent. Park irreversible cutover DDL in `supabase/prepared/` (convention: `PREPARED_*.sql`, outside `migrations/` so nothing auto-applies).
- **Stage 3 — RLS rewrite:** replace the 4 per-user policies (`brand_kits_{select,insert,update,delete}_own` on `publisher_id`, baseline L7729-7759) with workspace-ownership policies keyed through `client_workspace_id → client_workspaces` (mirror `created_by = auth.uid() OR is_staff(auth.uid())`). Assert grants (REVOKE from anon/authenticated; GRANT SELECT to authenticated). Probe prod (hand-run DDL never lands in `schema_migrations`).
- **Stage 4 — cleanup:** repoint the self-serve lazy-create inserts (brand-kit route PUT / avatar / auto-populate) to the workspace kit; drop/guard `UNIQUE(publisher_id)`. Voice is now workspace-scoped via C1.

---

## Workstream D — Phase 1.5: ad-hoc creation gets a workspace home

**D1 — Personal-workspace provisioner (service-role) — the foundation.** No scratch/default workspace exists today; signup provisions none; `POST /api/workspaces` is staff-gated. Build a **service-role** provisioner that creates one `client_workspaces` row per user: `created_by = user`, name e.g. "<user> — Personal", unique slug, `lens_id =` the user's definitive lens (required — `resolveRunAnchors` fails without a current lens version), **`onboarding_status = 'onboarded'`** (reuse the `workspace-migration.ts:120` onboarded-by-default pattern — the gate checks only the status column), `agent_config = {}` (default tool set). Provision lazily on first ad-hoc create, and batch for the ~74 self-serve + staff during the C2 migration.
- **Why no #357 re-open:** access runs through **service-role routes + `resolveWorkspaceActor` owner arm** (authorizes a non-staff user for their *own* workspace). Non-staff users do **not** visit the `/w/` UI (its `layout.tsx` user-JWT owner fast-path is is_staff-gated); they keep the self-serve dashboard, whose brand-kit reads are repointed in C2-Stage-1. Staff **do** visit `/w/` (they pass `is_staff`).

**D2 — Staff agentic ad-hoc home + repoint entry points.**
- Staff ad-hoc = **their personal workspace's `/w/` chat** — `research_topic` + `generate_full_pipeline` + `generate_video` are already workspace-scoped. No new agent surface.
- **Repoint the 11 `/dashboard/create` entry points** to the agentic home (personal-workspace chat or a quick-create). This is **repointing only — the wizard stays live** (Phase 4 hard directive). Inventory:

  | Entry point | File | Note |
  |---|---|---|
  | Main nav "Create" | `NavSheetContent.tsx:27` | |
  | 404 CTA | `not-found.tsx:168` | |
  | Onboarding checklist | `OnboardingChecklist.tsx:31` | |
  | Content pipeline | `ContentPipeline.tsx:86` | `?run=` is vestigial (ignored today) |
  | Trending sources | `TrendingSources.tsx:63,127` | |
  | Article card | `DashboardArticleCard.tsx:42` | |
  | Article / history / lens detail | `dashboard/articles/[id]/page.tsx:305`, `dashboard/history/[id]/page.tsx:622`, `LensDetailView.tsx:296` | |
  | Background job poller | `useBackgroundJobPoller.ts:79` | `?run=` vestigial |
  | (not a link) | `DashboardHeader.tsx:40` | title-map only — leave |

- **Fidelity call:** `generate_full_pipeline` compresses the wizard's structured knobs (explicit `format_spec`, `video_types`, presenter/voice, angle picker, storyboard review, Figma templates) into `modality + format_description + target_*`. Decide per-knob whether to surface as a tool param / quick-create form or accept the loss. (Figma custom templates are already slated for retirement — do not port.)

---

## Verification

- **A:** `/health` 200 + one in-chat video → `completed` (A1); staff-non-owner QA passes (A2); force a `refund_credits` failure on content + refine → `ops_alerts` row appears in Mission Control (A3); non-owner staff GET assembly → 200 not 404 (A4); `npm run test:run` + `npm run build` green.
- **B:** ingest a text-heavy IG post → scored `is_usable=false` and excluded from `referenceImageUrls`; generate a carousel with clean refs → no background ghost-text (B1). Force a transient vs a moderation slide failure → transient retries, moderation does not, both emit telemetry; no slide silently vanishes (B2). Regulated workspace → Approve/Reject hidden (B3).
- **C:** a client podcast/audio run uses the **client's** voice, not the triggerer's (C1); after migration, brand-kit / social-post / carousel-logo all resolve the workspace kit for both staff and a self-serve user; a self-serve user's existing dashboard brand-kit page still works; RLS probed on prod (C2).
- **D:** a freshly provisioned personal workspace is `onboarded`, has a lens, and a staff member can chat → generate in it; every repointed entry point lands on the agentic home, none 404; the wizard still works as fallback.

## Risks & landmines (from recon + CLAUDE.md)

- **Brand-kit contract is law** (CLAUDE.md:37) — rewrite every reader before nulling `publisher_id`, or each becomes a silent PGRST116 → renders with defaults, no error. Staged C2 is mandatory.
- **`publisher_id` is operator identity, never brand identity** (CLAUDE.md:44, WORKSPACE-MODEL.md) — the root of #343; the workspace arm must fully fence off the publisher path.
- **`createServiceClient` bypasses RLS — authorize first** via `resolveWorkspaceActor` (owner arm works for non-staff owners: this is what makes D1 possible without re-opening #357).
- **Hand-run DDL** — all `brand_kits` / `brand_kit_assets` migrations land in prod BEFORE the code merges; add each to `POST_BASELINE_MIGRATIONS`; **probe prod** (`information_schema`/`pg_proc` is authoritative, not `schema_migrations`).
- **Bidirectional link drift** — `client_workspaces.brand_kit_id` ↔ `brand_kits.client_workspace_id` are both live; set/verify both in the migration.
- **Two voice backends** (DashScope `cloned_voices` + ElevenLabs `video_voices`) — the `loadBrandIdentity.voice` fold must span both or route per-format; ids are server-only (pickers send slugs).
- **Do NOT touch the wizard's video path** (`generate-video.ts`) — Phase 4 directive; D2 only repoints entry links.
