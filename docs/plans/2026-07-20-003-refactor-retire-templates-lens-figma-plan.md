---
title: Retire Templates (Figma), House Lens UI & the Figma Engine - Plan
type: refactor
date: 2026-07-20
topic: retire-templates-lens-figma
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Retire Templates (Figma), House Lens UI & the Figma Engine - Plan

## Goal Capsule

- **Objective:** One clean removal of legacy interfaces, building on PR #408 (the create-wizard retirement, its completed first phase): remove the standalone House Lens UI, the Figma "Design Templates" tab, the entire Figma template engine (carousel editor + orphaned `/dashboard/brand-kit` route), and a set of adjacent dead surfaces — while keeping the productive parts of `/dashboard/templates` and the lens *data* layer the client-onboarding flow and the agent depend on.
- **Product authority:** andreteow (operator).
- **Base branch:** stacks on `feat/retire-create-wizard` (PR #408); ships as one PR; the Figma table drop is a hand-run migration executed right after merge.
- **Open blockers:** none. Confirmed: `/dashboard/templates` stays as a slimmed page; `templates` + `user_templates` are Figma-owned (in the drop list); all four scope decisions locked. Deferred to planning: per-route caller verification for the wizard-orphaned API routes before they are deleted.

---

## Product Contract

### Summary

Building on the create-wizard retirement (PR #408), remove the rest of the legacy content-creation stack in one clean cut: the old publisher-lens management UI and the whole Figma template subsystem — both dead now that lenses come from client onboarding and graphics render natively on Seedream — plus a handful of adjacent dead surfaces the wizard removal orphaned. Keep the lens tables and every live consumer, the productive template tabs (Video Templates + Handbook, Voices, the figma-free Brand Kit), and the automation/agent graphics path — all untouched.

### Problem Frame

Two surfaces have outlived their purpose. The standalone House Lens UI (`/dashboard/lens`) was how publishers hand-authored a lens; lenses are now created only through the client-onboarding flow, so the old creation/QA/samples/edit screens are redundant — while the `lenses`/`lens_versions` tables beneath them are *not* redundant, because onboarding, the agent's brand voice, automations, and the personal-workspace provisioner all still read them. The Figma template engine (design-template tab, visual editor, carousel editor, 11 API routes, `src/lib/figma` + `src/components/figma`, and the `figma_*`/`system_*` tables) powered the now-retired create wizard's carousel path (removed in PR #408); the surviving automation/agent graphics render natively on Seedream via `render-native-graphic`, which does not touch any Figma code. What remains under `/dashboard/templates` is a four-tab hub where only one tab (Design Templates) belongs to that dead Figma path; the other three serve the video team and AI Videos.

### Key Decisions

- **Retire the screens, preserve the lens data layer.** Only the standalone publisher-lens *management UI* and its dedicated `/api/lens/*` routes are removed. The `lenses`/`lens_versions` tables and every live consumer stay untouched. New lenses come only from client onboarding.
- **Slim `/dashboard/templates`, do not delete it (confirmed).** Two of its four tabs are productive (video team + AI Videos), so the page survives minus the Figma "Design Templates" tab, rather than relocating the kept tabs and deleting the page.
- **Delete the Figma engine wholesale, including its tables.** Confirmed unused by the surviving Seedream-native graphics path; the carousel editor and the orphaned `/dashboard/brand-kit` route go with it. DB tables drop via a hand-run migration (repo convention), sequenced after the code deploys.
- **Automations untouched; legacy lens-data archival is operator-driven.** Existing automations keep running on their current publisher lenses; archiving the 83 legacy lenses is a manual operator call, not part of this code change.
- **One clean removal on top of PR #408.** This work stacks on the `feat/retire-create-wizard` branch and ships as a single PR, so the wizard + Figma + lens-UI + templates-tab removals land as one coherent legacy cut. The Figma DB drop is a hand-run migration executed right after merge (repo convention).
- **Fold in adjacent dead surfaces the wizard removal orphaned.** Beyond the three primary surfaces, remove clearly-dead adjacent code: the brand-RAG redirect stub, the unsurfaced download modal + its route, the video-templates redirect stub, and (verify-first) the wizard-orphaned `search`/`social-post` API routes plus two infra leftovers.

### Surface inventory

| Surface | Verdict |
|---|---|
| `/dashboard/lens/**` (list, detail, edit, create-QA, create-samples) + `src/components/lens/**` | RETIRE |
| `/api/lens/*` (list, generate-from-qa, generate-from-samples, archive, restore, generate-card-summary, test-transform) | RETIRE |
| `/dashboard/templates` "Design Templates" tab + `/dashboard/templates/[id]`, `/render`, `/upload`, `/plugin` | RETIRE |
| Figma engine: `src/lib/figma/**`, `src/components/figma/**`, 11 `/api/figma/*` routes | RETIRE |
| Carousel editor: `/dashboard/carousel/[runId]/edit` + `src/components/carousel-editor/**` | RETIRE |
| `/dashboard/brand-kit` route (Figma-using `BrandKitForm`) | RETIRE (orphan, not nav-linked) |
| `figma_templates`, `figma_template_layers`, `system_templates`, `system_template_layers` | DROP (hand-run) — CONDITIONAL: only if U8 deletes every `/api/social-post/*` route that reads them |
| `templates` table | DROP — Figma/carousel-owned; read only by the deleted `getTemplatesForCarousel` |
| `user_templates` table | **KEEP (review correction)** — also read by the KEPT `workspace-migration.ts:234` / `/api/workspaces/migrate` / `cutover-verification.ts`; drop only after that cutover infra is retired |
| `src/types/index.ts` Figma type re-export | EDIT (U1) — remove the `../lib/figma/types` re-export block, else `next build` fails |
| `src/components/history/FinalContentDisplay.tsx` | EDIT (U6) — it *renders* the deleted `FigmaSlideDisplay`; drop the Figma render/PNG-export path, show saved image / "format retired" placeholder |
| `src/lib/templates/*` carousel barrel (`index.ts`, `getTemplatesForCarousel`, `formatTemplatesForPrompt`, `enforceTextLimits`) | DELETE (U2) — dead-with-Figma; KEEP `manifest-data.ts` + `types.ts` (video manifest) |
| `/api/carousel/render-slide` + `/api/carousel/upload-image` | VERIFY-FIRST (U2) — called by kept history components + n8n; keep unless confirmed dead |
| `/dashboard/brand-rag` redirect stub | RETIRE (adjacent dead, 0 inbound — Brand RAG feature already deleted) |
| `DownloadPasswordModal` + `POST /api/internal-templates/download` | RETIRE (adjacent dead — 0 importers; route's only caller is the dead modal) |
| `/dashboard/video-templates` redirect stub | RETIRE (adjacent dead, 0 inbound — orphan redirect to the kept templates tab) |
| `/api/search/keyword`, `/api/search/process`, `/api/social-post/*` routes | RETIRE (wizard-orphaned, 0 in-repo callers — VERIFY no external/cron caller first) |
| `/api/workspaces/cutover-status`, `/api/stress-test-status` | RETIRE (infra leftovers, 0 callers — VERIFY first) |
| `lenses`, `lens_versions` tables + client-onboarding lens system + `brand-identity` + provisioner | KEEP (live backbone) |
| `/dashboard/templates` Voices tab + `/api/video-voices/*` + `video_templates`/`video_overlay_templates` | KEEP (AI Videos / video team) |
| Video Templates tab + `/dashboard/handbook` + internal downloadable templates | KEEP (video team) |
| `/dashboard/templates` figma-free Brand Kit tab (colors/guidelines/avatar) | KEEP |
| `render-native-graphic` / `infographic-image` (automation + agent graphics) | KEEP (Seedream-native, Figma-independent) |

### Requirements

**House Lens**

- R1. The standalone House Lens management UI is removed: the `/dashboard/lens` list, detail, edit, and both create flows (QA and samples), plus `src/components/lens/**`.
- R2. The publisher-scoped lens API routes that served only that UI are removed (list, generate-from-qa, generate-from-samples, archive, restore, generate-card-summary, test-transform).
- R3. The lens data model survives untouched: `lenses` and `lens_versions`, and every live consumer — the client-onboarding lens system (`/api/clients/**`), the agent brand identity, automations, and the personal-workspace provisioner — continue to read them unchanged.
- R4. After this change, the only path that creates a lens is the client-onboarding flow; no publisher-lens creation path remains in the product.

**Templates page**

- R5. The Figma "Design Templates" tab and its detail, render, upload, and plugin pages are removed from `/dashboard/templates`.
- R6. `/dashboard/templates` survives as a slimmed hub retaining exactly three tabs: Voices, Video Templates + Handbook, and the figma-free Brand Kit tab.
- R7. The Video Template Handbook (`/dashboard/handbook`), the internal downloadable video templates, and the video-voice picker remain fully functional.

**Figma engine**

- R8. The entire Figma template engine is deleted: the visual editor, the 11 `/api/figma/*` routes, `src/lib/figma/**`, `src/components/figma/**`, and the carousel editor (`/dashboard/carousel/[runId]/edit` + `src/components/carousel-editor/**`).
- R9. The orphaned `/dashboard/brand-kit` route (the Figma-using brand-kit form) is removed; the figma-free Brand Kit tab on `/dashboard/templates` becomes the sole brand-kit surface.
- R10. A hand-run migration (run right after merge) drops the Figma template tables: `figma_templates`, `figma_template_layers`, `system_templates`, `system_template_layers`, and `templates`. **`user_templates` is NOT dropped** — the kept `workspace-migration.ts` / `/api/workspaces/migrate` / `cutover-verification.ts` read it (review correction). The four `figma_*`/`system_*` drops are **conditional** on U8 removing every `/api/social-post/*` route that reads them. The kept video tables (`video_templates`, `video_overlay_templates`) are not dropped. The migration verifies no kept table has an FK or VIEW into a dropped table before running.
- R11. The surviving Seedream-native graphics path (`render-native-graphic`, `infographic-image`) is not modified and retains no dependency on any deleted Figma code.

**Entry points & verification**

- R12. Every link into a removed surface is repointed or removed: the "House Lens" nav entry, the "Templates" nav entry (reworked to the slimmed page), onboarding/settings/dashboard lens links, the automations lens link, the content-history → carousel-editor link, and the Figma card/editor links.
- R13. After removal there are no dead links, no dangling imports, and the production build plus the full test suite pass.

**Adjacent legacy cleanup**

- R14. The adjacent dead UI surfaces are removed: the `/dashboard/brand-rag` redirect stub (Brand RAG already deleted), the `/dashboard/video-templates` redirect stub, and the unsurfaced `DownloadPasswordModal` component together with its only-caller route `POST /api/internal-templates/download`.
- R15. The wizard-orphaned API routes are removed after a per-route caller check confirms no external, cron, or webhook caller: `/api/search/keyword`, `/api/search/process`, the `/api/social-post/*` cluster, `/api/workspaces/cutover-status`, and `/api/stress-test-status`. Any route found to have a live caller is kept and noted.
- R16. Removing the adjacent surfaces does not touch live siblings — `/api/search/news` (dashboard search), the `credits/transactions`, `w/[workspaceId]/video/[id]/assembly`, and compliance routes all remain, and the internal downloadable-video system is unaffected.

### Scope Boundaries

- Automations are not retired or migrated; they keep running on their current publisher lenses. Moving automations to workspace-scoped lenses is a separate later track.
- Archiving or migrating the 83 legacy publisher lenses is an operator-manual decision, out of scope for this code change.
- Consolidating the lens data model into the workspace model (the deeper data migration) is out of scope.
- The kept surfaces — Voices, Video Templates, Handbook, the figma-free Brand Kit tab, the client-onboarding lens system, and the agent brand identity — are not modified beyond what R12 requires for link cleanup.

### Dependencies / Assumptions

- This work stacks on the `feat/retire-create-wizard` branch (PR #408) and assumes its deletions are present. **#408 is open and may change in review or fail to merge first** — at implementation, re-run the U1 consumer grep against the actually-merged base rather than the assumed one, and treat that grep (not KTD2's enumerated count) as authoritative for the final file set.
- The DB table drops (R10) are hand-run by the operator in the Supabase SQL Editor (repo convention: DDL never via MCP or auto-migration), sequenced to run immediately after the code merges and deploys, with the FK/VIEW pre-check in U9.
- Table ownership (review-corrected): `templates` is Figma/carousel-owned (read only by the deleted `getTemplatesForCarousel`). **`user_templates` is NOT Figma-exclusive** — the kept `workspace-migration.ts`, `/api/workspaces/migrate`, and `cutover-verification.ts` read it, so it is not dropped unless that cutover cluster is retired in U8. The internal downloadable-video system uses only `video_templates`/`video_overlay_templates` and is untouched.

### Outstanding Questions

**Resolved (this review)**

- Historical Figma carousels: retire gracefully — saved image, else a "format retired" placeholder (KTD6, U6). No live re-render survives.
- `user_templates`: kept out of the drop (shared with the workspace-cutover cluster).

**Deferred to execution (verify-first, KTD3)**

- Does n8n still POST to `/api/carousel/render-slide` (it self-documents as "kept for the n8n pipeline")? Confirm against the n8n workflow definitions — which live OUTSIDE this repo, so this check is operator-assisted. Keep `render-slide` (+ `upload-image` if n8n uses it) if live; delete only if dead.
- Is the workspace-cutover cluster (`/api/workspaces/migrate`, `workspace-migration.ts`, `cutover-verification.ts`, `cutover-status`) dead now that the C2/#344 migration is complete? If dead, retire it here and drop `user_templates`; if not, keep both.
- Per-route external-caller check for the R15 routes (`search/keyword`, `search/process`, `social-post/*`, `stress-test-status`), and the social-post→`figma_*` table coupling that gates the U9 drop.

---

## Planning Contract

**Product Contract preservation:** unchanged — R1–R16 and all scope decisions carried forward verbatim. Planning added the units, sequencing, table-drop migration, and verification below; no product scope was rewritten.

**Base branch / repo:** branch `feat/retire-figma-lens-templates` off `feat/retire-create-wizard` (PR #408). One PR, stacked on #408 (it merges first). All paths repo-relative.

### Key Technical Decisions

- KTD1. **Mirror the PR #408 wizard-removal method.** `git rm -r` the wizard-only trees, repoint the entry-point fallbacks, delete obsolete tests, and let `next build` (Next 16 fails on any dangling import) plus the full `vitest` suite be the safety net. Same shape that landed #408 cleanly.
- KTD2. **Delete `src/lib/figma/**` only after ALL of its consumers are gone — and the count is six, not four (review correction).** The Figma libraries are reached by: the `/api/figma/*` routes, `src/components/figma/**` + editor hooks, the carousel editor, `BrandKitForm`, **the global type barrel `src/types/index.ts`** (a `../lib/figma/types` re-export), and **`FinalContentDisplay.tsx`** (renders `FigmaSlideDisplay`). The social-post routes additionally read the Figma *tables*. All are handled in this PR, so the libs become deletable; `next build` catches static-import stragglers. **But two breaks escape `build`+`vitest`:** the carousel-route 404s are runtime `fetch` strings — so a manual runtime check of the history carousel path is a required gate (see U10), not just build+test.
- KTD3. **Verify-first for orphaned routes covers BOTH U8 and the U2 carousel routes (review correction).** "No in-repo caller" is not "no caller" — Vercel cron, an external webhook (n8n, BytePlus), or a constructed URL can hit a route. `/api/carousel/render-slide` self-documents as "kept for the n8n initial generation pipeline," and it + `upload-image` are also called by the kept history components (`SlideEditModal`, `SeedreamImageField`). Before deleting any route in U8 **or** the U2 carousel routes, confirm no `vercel.json`/cron entry, no external integration, and no dynamic caller. Any route with a live caller stays and is noted.
- KTD4. **Table drop is a prepared, hand-run migration executed after merge (R10).** Per repo convention, DDL never runs via MCP or auto-migration. The drop file lands in `supabase/prepared/` (or the repo's hand-run location); the operator runs it in the Supabase SQL Editor once the code has merged and deployed, so no live reader hits a dropped table.
- KTD5. **Do not touch the surviving graphics + brand + lens-data paths.** `render-native-graphic`, `infographic-image`, the workspace `regenerate-slide` route, the client-onboarding lens system (`/api/clients/**`, `src/lib/clients/**`), `brand-identity`, the personal-workspace provisioner, and the figma-free `BrandKitColors`/`BrandKitGuidelines`/`BrandKitAvatar` are all out of the deletion set. The build + suite prove they still resolve. (Verified by review: the Seedream path has zero Figma/carousel imports, so R11 holds.)
- KTD6. **Historical Figma carousels retire gracefully (operator decision, 2026-07-20).** Old Figma-based carousels in content history render via the deleted `FigmaSlideDisplay`. `FinalContentDisplay.tsx` is edited to drop that render/edit path and instead show the carousel's saved final image when one exists, else a small "this format was retired" placeholder — no live Figma re-render survives. This is a code change in U6, not a link repoint, and it resolves the display/build break, not only the re-edit loss.

### High-Level Technical Design — deletion dependency

The non-obvious shape is that one shared library cluster (`src/lib/figma/**`) sits under four separate surfaces; it can only be deleted once all four are removed in the same PR. Lens is fully independent; entry-point repointing and the table drop are the tail.

```mermaid
flowchart TB
  subgraph FIGMA["Figma removal (one PR)"]
    ROUTES["/api/figma/* — U1"] --> LIBS["src/lib/figma/** shared libs"]
    COMPS["components/figma/** + editor hooks — U1"] --> LIBS
    CAROUSEL["carousel editor + /api/carousel/* — U2"] --> LIBS
    BKFORM["BrandKitForm + FigmaLinks + /dashboard/brand-kit — U4"] --> LIBS
    LIBS -. "deletable once all 4 consumers gone" .-> DROP["drop figma_*/system_*/templates/user_templates — U9 (hand-run, post-merge)"]
  end
  TEMPL["slim /dashboard/templates to 3 tabs — U3"]
  LENS["House Lens UI + /api/lens/* — U5 (independent)"]
  ENTRY["repoint nav + links — U6"] --> TEMPL
  ENTRY --> LENS
  ADJ["adjacent dead surfaces — U7"]
  VERIFY["verify-first orphan routes — U8"]
  GATE["build + full vitest green — U10"]
  FIGMA --> GATE
  TEMPL --> GATE
  LENS --> GATE
  ENTRY --> GATE
  ADJ --> GATE
  VERIFY --> GATE
```

### Sequencing

U1–U8 land in one PR on `feat/retire-figma-lens-templates`. Natural order: delete the surfaces (U1 Figma engine, U2 carousel editor, U3 templates slim, U4 brand-kit Figma, U5 House Lens) → repoint entry points (U6) → adjacent cleanup (U7) → verify-first route removal (U8) → run the U10 gate iteratively until green. U9 (the drop migration file) is authored in the PR but executed by the operator after merge.

---

## Implementation Units

### U1. Delete the Figma engine — libs, components, API routes, editor hooks

- **Goal:** Remove the whole Figma template subsystem's code and endpoints.
- **Requirements:** R8, R11.
- **Dependencies:** none (the `BrandKitForm` Figma import is severed in U4; run U1 and U4 in the same PR so the libs have no importer at build time).
- **Files (delete):** `src/lib/figma/**` (25 files incl. `template-generation/**`), `src/components/figma/**` (18 files, incl. `FigmaSlideDisplay`), `src/app/api/figma/**` (10 routes: `convert`, `convert-svg`, `customize-template`, `generate-templates`, `image-proxy`, `render`, `save-generated-template`, `system-templates`, `templates`, `templates/[id]`), `src/hooks/useEditorHistory.ts`, `src/hooks/useEditorKeyboard.ts`.
- **Files (edit):** `src/types/index.ts` — remove the `FigmaCanvasTemplate`/`DraftFigmaTemplate`/`Layer`/`LayerType` re-export block (from `../lib/figma/types`), else the kept type barrel dangles and `next build` fails (review finding, conf 100).
- **Approach:** `git rm -r` the trees. Pre-flight grep for BOTH `@/lib/figma` and the relative `../lib/figma` (the type-barrel case the `@/`-only grep missed) confirms no importer remains outside the U1/U2/U4/U6 edit+deletion sets before relying on the build gate.
- **Patterns to follow:** PR #408's wizard tree deletion.
- **Test scenarios:** Test expectation: none — pure deletion; coverage is the U10 build + suite. Delete or update any Figma-only test files surfaced by the suite.
- **Verification:** `rg "@/lib/figma|@/components/figma" src` returns nothing; `next build` compiles.

### U2. Delete the carousel editor + its Figma-only routes and orphaned libs

- **Goal:** Remove the Figma-based carousel editor and the carousel routes/libs it alone used.
- **Requirements:** R8.
- **Dependencies:** U1 (shares Figma libs).
- **Dependencies:** U1 (shares Figma libs); U6 (removes the history components that call `render-slide`/`upload-image`, so run U6 first or together).
- **Files (delete — editor + dead barrel):** `src/app/dashboard/carousel/[runId]/edit/page.tsx`, `src/components/carousel-editor/**` (5 files), `src/lib/carousel/carousel-layer-bridge.ts`, and the **dead carousel-template barrel** `src/lib/templates/index.ts` + `getTemplatesForCarousel.ts` + `formatTemplatesForPrompt.ts` + `enforceTextLimits.ts` (all dead-with-Figma; **KEEP** `src/lib/templates/manifest-data.ts` + `types.ts` — the video manifest). Editor-only routes `src/app/api/carousel/[runId]/save-overrides` + `template-limits` (0 non-editor callers).
- **Files (verify-first, KTD3):** `src/app/api/carousel/[runId]/render-slide` + `src/app/api/carousel/upload-image` — called by the kept `SlideEditModal`/`SeedreamImageField` (removed via U6) AND n8n (`render-slide` self-documents "kept for the n8n initial generation pipeline"). After U6 removes the in-app callers, delete each ONLY if the n8n/external check clears; keep + note otherwise.
- **Files (orphan-after-U6):** `src/components/carousel/SlideEditModal.tsx`, `src/components/carousel/SeedreamImageField.tsx` — once `FinalContentDisplay` (U6) no longer mounts them, delete if grep shows no other caller. `src/lib/carousel/end-slide.ts` + any other `src/lib/carousel/*` — remove each only after grep confirms zero importers.
- **Approach:** Delete the editor + dead barrel; sever the history render path in U6 first; then reduce the carousel routes and their now-orphaned kept components under the verify-first gate. The build gate catches static-import stragglers; the U10 runtime check catches the `fetch`-string 404s that build+vitest miss.
- **Test scenarios:** Integration — after U6, no kept surface fetches a deleted `api/carousel/*` route (the runtime-404 gap); the surviving Seedream `regenerate-slide` + `render-native-graphic` path is untouched. Covers R11.
- **Verification:** `rg "/dashboard/carousel|carousel-editor|getTemplatesForCarousel"` clean; each retained/deleted carousel route has a recorded caller check; build green + history-carousel runtime smoke passes.

### U3. Slim `/dashboard/templates` to three tabs

- **Goal:** Remove the Figma "Design Templates" tab and its sub-pages; keep Voices, Video Templates + Handbook, and the figma-free Brand Kit tab.
- **Requirements:** R5, R6, R7.
- **Dependencies:** U1 (the tab renders Figma template cards).
- **Files:** edit `src/app/dashboard/templates/page.tsx` (drop the `design-templates` tab + its `TabsTrigger`/`TabsContent` and the Figma-template state/handlers, leaving three tabs; the Brand Kit tab already renders only `BrandKitColors`/`BrandKitGuidelines`/`BrandKitAvatar`); delete `src/app/dashboard/templates/[id]/page.tsx`, `src/app/dashboard/templates/[id]/render/page.tsx`, `src/app/dashboard/templates/upload/page.tsx`, `src/app/dashboard/templates/plugin/page.tsx`.
- **Approach:** The `VALID_TABS` list drops `design-templates`; `TabsList` becomes `grid-cols-3`. The Handbook link stays scoped to the Video Templates tab.
- **Test scenarios:** Happy path — `/dashboard/templates` renders with the three kept tabs and no Design Templates tab; the Video Templates tab still lists downloadable templates and links to `/dashboard/handbook`. Covers R6, R7.
- **Verification:** the page compiles, shows three tabs, and `/dashboard/handbook` + the downloadable video templates still load.

### U4. Retire the orphan `/dashboard/brand-kit` route + Figma brand-kit links

- **Goal:** Remove the Figma-using brand-kit form and its unreferenced route; keep the figma-free brand-kit components.
- **Requirements:** R9.
- **Dependencies:** none (enables U1's lib deletion).
- **Files (delete):** `src/app/dashboard/brand-kit/page.tsx`, `src/components/brand-kit/BrandKitForm.tsx`, `src/components/brand-kit/BrandKitFigmaLinks.tsx`. **Keep:** `BrandKitColors.tsx`, `BrandKitGuidelines.tsx`, `BrandKitAvatar.tsx`.
- **Approach:** The `/dashboard/brand-kit` route is a 0-inbound orphan; delete it whole. Confirm no surviving importer of `BrandKitForm`/`BrandKitFigmaLinks` (the `/templates` Brand Kit tab uses the three kept components directly, not the form).
- **Test scenarios:** Test expectation: none — deletion; U10 gate covers it.
- **Verification:** `rg "BrandKitForm|BrandKitFigmaLinks|dashboard/brand-kit" src` returns nothing; build green.

### U5. Retire the standalone House Lens UI + old `/api/lens/*` routes

- **Goal:** Remove the publisher-lens management UI and its dedicated routes; leave lens data + client-onboarding lens system intact.
- **Requirements:** R1, R2, R3, R4.
- **Dependencies:** none (independent of the Figma removal).
- **Files (delete):** `src/app/dashboard/lens/**` (5 pages: list, `[id]`, `[id]/edit`, `create/qa`, `create/samples`), `src/components/lens/**` (11 files), `src/app/api/lens/**` (7 routes: `list`, `generate-from-qa`, `generate-from-samples`, `generate-card-summary`, `test-transform`, `[id]/archive`, `[id]/restore`).
- **Approach:** `git rm -r` the trees. Do NOT touch `lenses`/`lens_versions` tables, `/api/clients/**`, `src/lib/clients/**`, `brand-identity.ts`, `lens-parser.ts`, the automation lens reads, or the provisioner anchor-lens logic — verify each still imports cleanly.
- **Test scenarios:** Integration — an automation run and the agent's brand-identity load still resolve a lens after the UI/routes are gone (covered by the existing suite; U10). Covers R3.
- **Verification:** `rg "dashboard/lens|components/lens|api/lens" src` shows only the U6 entry-point repoints; build + suite green; a client-onboarding lens generation path still compiles.

### U6. Repoint navigation and entry-point links

- **Goal:** Remove or repoint every link into a deleted surface.
- **Requirements:** R12.
- **Dependencies:** U2, U3, U5.
- **Files (links):** `src/components/dashboard/NavSheetContent.tsx` (drop the "House Lens" nav item; "Templates" stays → slimmed page), `src/components/dashboard/OnboardingChecklist.tsx`, `src/components/dashboard/DashboardHeader.tsx` (lens link + lens/templates `PAGE_TITLES`), `src/components/settings/PreferencesTab.tsx`, `src/app/dashboard/page.tsx`, `src/components/automations/ScheduleAutomationWizard.tsx`, plus any residual lens links from grep.
- **Files (substantive edit — KTD6):** `src/components/history/FinalContentDisplay.tsx` — this file *renders* `FigmaSlideDisplay` (deleted in U1) in 4 places behind an `isFigmaMode` path and mounts `SlideEditModal`. Remove the `FigmaSlideDisplay` import + the `isFigmaMode` render/PNG-export branch + the `SlideEditModal` mount; for a historical Figma carousel, show its saved final image when present, else a "this format was retired" placeholder. This is why U6 (not just U2) must precede/accompany the carousel-route reduction.
- **Approach:** Remove the House Lens nav entry (new lenses come from onboarding); drop or repoint lens deep-links per context. For `FinalContentDisplay`, the edit resolves both the build break (dangling `FigmaSlideDisplay` import) and the product behavior (graceful historical display), and it releases `SlideEditModal`/`SeedreamImageField`/the carousel routes for U2's reduction.
- **Test scenarios:** Happy path — the dashboard nav no longer shows House Lens; a history page for an old Figma carousel renders the saved image or the retired-format placeholder with no console error and no `FigmaSlideDisplay`; no surviving page links to `/dashboard/lens/*` or `/dashboard/carousel/*`. Covers R12, R13, KTD6.
- **Verification:** `rg "dashboard/(lens|carousel)|FigmaSlideDisplay" src` returns nothing except intentional redirects; the history page renders for a known old-Figma-carousel run.

### U7. Remove adjacent dead UI surfaces

- **Goal:** Delete the clearly-dead adjacent surfaces the sweep confirmed.
- **Requirements:** R14.
- **Dependencies:** none.
- **Files (delete):** `src/app/dashboard/brand-rag/page.tsx`, `src/app/dashboard/video-templates/page.tsx`, `src/components/video-templates/DownloadPasswordModal.tsx`, `src/app/api/internal-templates/download/route.ts`.
- **Approach:** All four are verified 0-inbound / dead-caller. Delete whole. The kept internal downloadable-video system (manifest-driven `VideoTemplateCatalog`) is untouched.
- **Test scenarios:** Test expectation: none — deletion; U10 gate covers it.
- **Verification:** `rg "brand-rag|DownloadPasswordModal|internal-templates/download|dashboard/video-templates" src` returns nothing; build green.

### U8. Remove wizard-orphaned API routes (verify-first)

- **Goal:** Delete the orphaned search/social-post/infra routes after a per-route external-caller check.
- **Requirements:** R15, R16.
- **Dependencies:** none.
- **Files (candidate delete, each gated by KTD3):** `src/app/api/search/keyword/route.ts`, `src/app/api/search/process/route.ts`, `src/app/api/social-post/**` (`generate`, `generate-script`, `generate-template`, `brand-suggestions`, `video-status`), `src/app/api/workspaces/cutover-status/route.ts`, `src/app/api/stress-test-status/route.ts`.
- **Workspace-cutover cluster (review-surfaced, verify-first):** `/api/workspaces/cutover-status` is one of a cluster of C2/#344-migration leftovers — also `/api/workspaces/migrate` + `src/lib/workspace/workspace-migration.ts` + `src/lib/workspace/cutover-verification.ts`, all of which read `user_templates`. If the workspace cutover is confirmed complete/dead, retire the cluster here; then `user_templates` becomes droppable in U9. If not confirmed dead, keep the cluster AND `user_templates`.
- **Figma-table coupling (reconcile with U9):** `/api/social-post/generate` and `/api/social-post/generate-template` READ (and `generate-template` WRITES) `figma_templates`/`figma_template_layers`/`system_templates`. If any social-post route is KEPT (live external caller), U9 must NOT drop those tables. Record, per social-post route, whether it is deleted — U9 reads this.
- **Approach:** For each route, confirm no `vercel.json`/cron entry, no external-integration reference, no dynamically-constructed caller. Delete confirmed-dead routes; keep and note any with a live caller. `/api/search/news` (dashboard search), `credits/transactions`, `w/[workspaceId]/video/[id]/assembly`, and the compliance routes are explicitly out of scope and must remain.
- **Test scenarios:** Integration — `/api/search/news` and the dashboard search still work after the sibling search routes are removed; billing (`credits/transactions`) unaffected; if the cutover cluster is retired, `/api/workspaces/migrate` has no remaining caller. Covers R16.
- **Verification:** each deleted route has a recorded "no external caller" check; the social-post/figma-table and cutover/`user_templates` decisions are recorded for U9; build + suite green; kept siblings resolve.

### U9. Prepared Figma table-drop migration (hand-run, post-merge)

- **Goal:** Author the DDL to drop the Figma/carousel template tables, for the operator to run after merge.
- **Requirements:** R10.
- **Dependencies:** U1–U8 merged and deployed (no live reader may hit a dropped table).
- **Files:** a new prepared migration file in the repo's hand-run location (e.g. `supabase/prepared/`) dropping `figma_templates`, `figma_template_layers`, `system_templates`, `system_template_layers`, `templates`. **`user_templates` is included ONLY if U8 retired the workspace-cutover cluster** (else it stays — kept readers). The `figma_*`/`system_*` drops are included ONLY if U8 deleted every social-post route that reads them. Header: hand-run in the Supabase SQL Editor AFTER the code deploys; `video_templates`/`video_overlay_templates` intentionally preserved.
- **Approach:** DDL only; not applied by CI or MCP. Before the drops, the migration verifies (against the live DB) that no kept table has an FK into, and no VIEW selects from, any table being dropped (review residual-risk: FK direction was only code-checked, not DB-checked). Idempotent `DROP TABLE IF EXISTS ... CASCADE`, one comment per table on why it is Figma-owned and which U8 decision gated it.
- **Execution note:** ordering is load-bearing — a drop run before deploy 500s the still-live readers. State the after-deploy requirement in the migration header AND the PR runbook; do not rely on memory.
- **Test scenarios:** Test expectation: none — hand-run DDL, not a code path.
- **Verification:** the file exists in the prepared location, is excluded from auto-migration/replay, records the per-table gating decision, and carries the FK/VIEW pre-check; operator runbook line in the PR description.

### U10. Green-gate verification

- **Goal:** Prove the removal is clean and the surviving app is intact.
- **Requirements:** R13, R16.
- **Dependencies:** U1–U8.
- **Files:** none (runs the gates; fixes any straggler).
- **Approach:** Iterate build → suite → grep sweeps until clean, mirroring the #408 close-out.
- **Test scenarios:** `next build` compiles with zero dangling imports; `vitest run` passes (delete/update any Figma/lens/carousel-only tests, and adjust any canary-count guard the way PR #408 adjusted the `content_outputs` insert-site count); grep sweeps for `@/lib/figma`, `dashboard/lens`, `dashboard/carousel`, `brand-rag` return only intended results; a manual smoke of an automation run and an agent graphic confirms the Seedream path is unaffected.
- **Verification:** build green, full suite green, sweeps clean, smoke passes.

---

## Verification Contract

| Gate | Command / check | Applies to |
|---|---|---|
| Build | `NODE_OPTIONS='--max-old-space-size=8192' npm run build` — zero errors, no dangling imports | U1–U8, U10 |
| Tests | `npm run test:run` (vitest) — full suite green; obsolete Figma/lens/carousel tests removed | U1–U8, U10 |
| Types | `npx tsc --noEmit` clean on touched files (stale `.next` validator noise ignored) | U1–U8 |
| Guard | `node scripts/lint/check-rpc-trycatch.mjs` clean | U8 |
| Dead-ref sweep | `rg` for `@/lib/figma`, `@/components/figma`, `dashboard/lens`, `dashboard/carousel`, `BrandKitForm`, `brand-rag` returns only intended results | U6, U10 |
| Route caller check | per-route external/cron/webhook confirmation recorded for each U8 route AND the U2 carousel routes | U2, U8 |
| Runtime-404 check | manually load `/dashboard/history/[id]` for an old Figma carousel — it renders the saved image/placeholder with no `fetch` 404 to a deleted `api/carousel/*` route (this gap escapes build + vitest) | U2, U6 |
| DB pre-drop | before running U9, confirm no kept-table FK into, and no VIEW selecting from, any dropped table | U9 |
| Smoke | one automation run + one agent graphic render succeed (Seedream path intact); a client-onboarding lens still resolves | U5, U8, U10 |

## Definition of Done

- The Figma engine, carousel editor, House Lens UI, the Design Templates tab, the orphan `/dashboard/brand-kit` route, and the approved adjacent dead surfaces are removed; `/dashboard/templates` renders three tabs.
- The lens data layer, client-onboarding lens system, agent brand identity, automations, Seedream graphics path, and the figma-free Brand Kit components are untouched and verified intact.
- Every verify-first route in U8 was either deleted with a recorded no-external-caller check, or kept and noted.
- Build + full test suite green; dead-ref sweeps clean; automation + agent smoke pass.
- The prepared table-drop migration exists for post-merge hand-run; the PR description carries the operator runbook line and notes it stacks on PR #408.
- No DDL applied by this PR; nothing in the surviving app references a removed surface.
