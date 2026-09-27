---
title: "feat: Power Studio thin canvas (B) then UGC template (A)"
type: feat
status: active
date: 2026-09-26
updated: 2026-09-27
linear: ENG-826
parent: ENG-823
---

# Power Studio — thin canvas (B) then UGC template (A)

## Where this plan lives

**Authoritative file:** this doc (`docs/plans/2026-09-26-feat-power-studio-thin-canvas-ugc-template-plan.md`).  
**Ticket:** [ENG-826](https://linear.app/a47-media/issue/ENG-826).  
Chat notes are not the plan — update this file when product shape changes.

### Changelog — 2026-09-27

- **Product positioning:** Power Studio = **canvas mode** under Create — richer wiring, ports, models, and options than standard Create (Images / Videos forms). Same credits and APIs.
- **Catalog (B1 complete shape):** Tools / Image / Video sidebar + right-click + empty-port picker from live registries. Cubes are **named models** (e.g. GPT Image 2, Seedance 2.5), not anonymous “Image gen.” Box kinds stay `prompt` | `uploadImage` | `uploadVideo` | `imageGen` | `videoGen` with `modelId` / `options` / `mode` / `catalogId` on node data.
- **B2 `graph_state`:** Must persist the richer node fields + `generationId` (durable media), not only label/text/`previewUrl`. Draft PR #1176 serializer needs a version bump when landing.
- **Phase A UGC:** “Open UGC template” creates a **Power Studio project** whose graph is **pre-seeded** from ENG-823 constants (person upload, product upload, locked prompt shape, Seedance 2.5 cube). User swaps in their own photos/videos; they do not rebuild the board from scratch. Standard Create UGC (ENG-823 panel) remains the simple path; Power Studio is the canvas path into the same UGC project idea.

## Linear

- **Ticket:** [ENG-826](https://linear.app/a47-media/issue/ENG-826/power-studio-optional-canvas-to-adjust-a-ugc-ad-before-the-final-video) — Power Studio canvas (thin B → UGC template A)
- **Parent:** [ENG-823](https://linear.app/a47-media/issue/ENG-823/power-studio-product-link-to-ugc-ad-script-character-480p-draft) — product link → UGC ad (script, character, 480p draft)
- **Related:** [ENG-727](https://linear.app/a47-media/issue/ENG-727) (Power Studio parent under video), [ENG-824](https://linear.app/a47-media/issue/ENG-824) (product hero board — separate)

## Target (git + DB)

1. **Git:** Branch off `staging`. Open the PR with **base** `staging`. Shared demo is `stg.a47media.com`. Do **not** open a PR to `main`.
2. **DB:** Preview already uses staging Supabase (`tizwxetsanhgrwuzldim`). Confirm `/api/internal/env-health` before generating. **Before any migration or schema write:** complete [Staging DB scope-out](#staging-db-scope-out-before-any-migration) below. New project tables (Phase B2) are applied on **staging first**, then promoted with `staging` → `main` by Haris — not applied only on a disposable preview branch.
3. **Review / promote:** Haris reviews every PR into `staging`. After Ken confirms the shared demo is OK, **Haris** promotes `staging` → `main`. Agents must not merge `staging` themselves.
4. **Localhost video confirmation:** If a PR ships user-visible behavior, post a short localhost video on the PR before Haris reviews. Record `http://localhost:3000` against staging Supabase. Screenshots alone are not enough. Do **not** use a Vercel preview URL as the proof.

| Target | Value |
|---|---|
| Git base / merge | `staging` |
| Shared demo | https://stg.a47media.com |
| Staging Supabase ref | `tizwxetsanhgrwuzldim` |
| Env check | `GET /api/internal/env-health` → staging URL, `refsAgree: true` |
| Suggested feature branch | `ken/eng-826-power-studio-thin-canvas-ugc-template` (or Linear’s `ken/eng-826-…` name) |

## Staging DB scope-out (before any migration)

**Gate:** Do not write or apply `power_studio_*` (or any new) DDL until this checklist is done and pasted on ENG-826 / the PR.

1. **Confirm target.** `/api/internal/env-health` (or equivalent) shows staging Supabase ref `tizwxetsanhgrwuzldim`, not production. `npm run staging:drift` if available — note drift before changing schema.
2. **Inventory reuse, do not invent blind.** On staging, list whether anything already covers graph save:
   - Tables matching `power_studio%`, `story_projects` / `story_episodes` (retired Story Studio — **do not write new Power Studio rows into `story_*`**), canvas/workflow JSON columns, or similar.
   - Existing RLS patterns for `publisher_id` / `created_by` on user-owned creative tables.
3. **Write a short schema proposal** (columns, RLS, indexes) against that inventory: prefer one `power_studio_projects` row with `graph_state jsonb` unless staging evidence says otherwise.
4. **Name collisions / orphans.** Confirm no half-applied migrations or leftover agent tables with the same names.
5. **Apply only on staging.** Migration lands via the staging-bound PR path. No production apply until Haris promotes `staging` → `main`.
6. **Record the scope-out** on ENG-826 (comment or checklist tick) so reviewers see what was checked.

**Why:** Staging is the shared demo DB. Scoping first avoids colliding with retired Story Studio tables, drifting from production, or inventing a second persistence model when something reusable already exists.

## What this is

Power Studio is **canvas mode** under Create (`/dashboard/power-studio`): a node-based workspace where users see **connections, ports, named models, and options** that the standard Create forms (AI Images / AI Videos / ENG-823 UGC panel) keep simpler.

Users place **catalog cubes** (prompt, upload image/video, named image/video models), **wire** them, **run** a node using the same Image/Video APIs and credits, see **previews on the canvas**, and **save projects** so each canvas stays its own project (leave and return with media still on the cubes).

**UGC Ad** ties in as a **set canvas template**: choosing “UGC template” creates a Power Studio project whose graph is **pre-defined from ENG-823 constants** (upload slots for person/product, locked prompt / Seedance mapping, Seedance 2.5 cube). The user uploads their own photos/videos into those slots and runs on the board — not a second UGC product and not only “paste prompt into Video.”

This is **not** Figma Weave (no GPU compositor), **not** ComfyUI (no external graph executor), and **not** a revival of full Story Studio wizard+episode orchestration. It is the thinnest real canvas that matches how Weave/Higgsfield *feel* for wiring and running steps, built on our existing stack.

**Stack:** Next.js + React + `@xyflow/react`, Vercel-hosted. No Rust, WASM, or WebGPU in this plan.

```mermaid
flowchart LR
  Create["Create"]
  Forms["Standard mode\nImages / Videos / UGC panel"]
  Power["Power Studio\ncanvas mode"]
  Proj["power_studio_projects"]
  UgcTpl["New from template:\nUGC Ad"]
  Eng823["ENG-823 constants\nprompt + asset map"]

  Create --> Forms
  Create --> Power
  Power --> Proj
  UgcTpl --> Proj
  Eng823 --> UgcTpl
  Forms -.->|"same APIs + credits"| Power
```

---

## Why (decisions)

### Why thin canvas B before guided UGC A

| Decision | Why |
|---|---|
| **B first, then A** | Today’s Power Studio looks like a canvas but only builds a text prompt and hands off to Video. A guided UGC form on that fake canvas would lock in the wrong abstraction. Runnable nodes + saved graphs come first; UGC then becomes one template on a real system. |
| **A as a template on the same graph (not a separate UI)** | Story Studio proved wizard + canvas can share one project model. UGC as a template reuses B’s run/save paths instead of maintaining two products. |
| **Opposite of Story Studio’s ship order** | Story Studio shipped guided wizard first, canvas later. That left the canvas as a second view of episode data. We deliberately invert: canvas is the product; guided UGC is a starter graph. |
| **Catalog named models (2026-09-27)** | “Image gen” blanks do not match Create’s model pickers. Power Studio must surface the same registries so canvas mode is a real power tool, not a toy graph. |
| **Standard Create vs canvas mode** | Forms = fast linear path. Power Studio = see wires, swap models, inspect options, run with credit cost on the cube. Same wallet. |

### Why this tech path

| Decision | Why |
|---|---|
| **React + React Flow** | Already in the repo; Story Studio canvas used the same family; whole dashboard is React. Switching to Vue/LiteGraph or a custom engine would not unlock Seedance or credits. |
| **Call existing `/api/ai-images` and `/api/ai-videos`** | Billing, refunds, polling, uploads, and model registry already work. A parallel executor would duplicate failure modes. |
| **Stay on Vercel** | Client graph + serverless API posts match current hosting. No server GPU required for this plan. |
| **No Rust / WASM / WebGPU** | Those help in-browser compositing (masks, grade, heavy preview). They do not speed API generation or UGC prompt quality. Revisit only if live pixel editing becomes a requirement. |
| **No ComfyUI / April mega-plan** | That plan assumes a second execution runtime, job tables, and ops. Overkill for “wire our models on a board.” |
| **No cloud compositing** | Product choice: generation and wiring, not server-side VFX. |
| **Inspector + glanceable nodes (Weave/Story Studio pattern)** | Dense fields on every node face do not scale. Node face = status + preview; select → right inspector for knobs. |
| **Persist projects (2a)** | Without save, templates and “come back tomorrow” fail. Session-only was rejected. |
| **Run on node (1a), not wire-only** | Wire-only keeps the fake-canvas problem. Run on canvas is the definition of thin B. |
| **`source: 'power-studio'` on generations** | Same pattern as Story Studio: keep canvas jobs filterable in library/history without polluting general Create feeds. |
| **Desktop-first** | Story Studio did not mount wizard/canvas on phone. Same constraint avoids a broken mobile React Flow MVP. |

### Why not other options

| Rejected | Why |
|---|---|
| Keep “Use in video” as the only exit | Leaves Power Studio as a prompt helper; users never finish on the page. |
| Full Story Studio revive | Heavy episode/beat/shot schema and retired UI; wrong scope for UGC + multi-model wiring. |
| Sidebar row for Power Studio | Create → mode pills is the nav model; add discovery via Video link + templates instead. |
| Separate UGC canvas product | Duplicates Power Studio; template seed graph is enough. |

---

## Out of scope

### Explicitly out (this initiative)

- Rust, WASM, WebGPU, or any custom GPU compositor  
- Cloud compositing / server-side VFX / FFmpeg assembly on the canvas  
- ComfyUI (or any external DAG executor) as the runtime  
- Full April “node-based video editor” plan (agent graph planner, `node_jobs` mega-system, Yjs multiplayer)  
- Real-time collaboration  
- Phone-optimized canvas (desktop-first; phone may show a “open on desktop” handoff)  
- Product-URL scraping / auto-fill from the Product link field (may stay as optional text later; not required for B)  
- Audio / TTS / lipsync nodes in B1–B3  
- Branching multi-output comparison grids (Higgsfield-style campaign boards) beyond a single linear/branched graph of our four node types  
- Replacing AI Images / AI Videos studios  
- Reviving Story Studio routes, wizard, or `story_*` episode APIs as the Power Studio backend  

### Deferred (possible later, not acceptance for v1)

- More node types (upscale, edit, audio, enhance-prompt-as-node)  
- Run whole graph topological “Run all”  
- Public / shareable templates marketplace  
- Mobile canvas  
- WASM preview helpers for local image ops  
- Hard FK `project_id` on every generation row (v1 soft-links via `generationId` in `graph_state`)

---

## Phases

### Phase B1 — Real canvas shell (+ catalog)

Replace prompt-form cards with a real React Flow graph: add/connect/delete nodes, typed handles, inspector.

**Box kinds (UI):** `prompt`, `uploadImage`, `uploadVideo`, `imageGen`, `videoGen`.

**Catalog (required for B1 complete):** Tools / Image / Video rail from `AI_IMAGE_MODELS` + `getVisibleProviderGroups()`; right-click add; empty-port picker filtered to valid outputs; named model faces; inspector options; Run Model credit estimate on gen cubes. Copy/paste of selected cubes is in-scope polish.

### Phase B2 — Save projects

**Prerequisite:** [Staging DB scope-out](#staging-db-scope-out-before-any-migration) complete and recorded on ENG-826.

Then: `power_studio_projects` with RLS; list/create/get/patch; URL `/dashboard/power-studio/[projectId]`; debounced graph autosave. Apply migration on **staging only** via the staging-bound PR.

**`graph_state` (versioned)** must round-trip catalog fields:

- nodes: id, type, position, `label`, `text`, `status`, `modelId`, `options`, `mode`, `catalogId`, `previewUrl` (cache), **`generationId`** (durable)
- edges: id, source, target, handles

One project = one locked canvas. New project = new blank (or template) graph. Reopen restores cubes + re-signs media from `generationId`.

### Phase B3 — Run nodes

Run from cube / inspector using existing Image/Video APIs; status + preview on node; credits unchanged; tag `source: 'power-studio'`. Persist `generationId` on success so B2 reopen works.

### Phase A — UGC Ad template (ties into ENG-823)

**Entry points**

1. Power Studio landing: **New from template → UGC Ad**
2. Create → Video / ENG-823 panel: **Open in Power Studio** (optional discovery)

**What opens**

- Creates a `power_studio_projects` row with `template_id = 'ugc_ad'`
- Seeds `graph_state` from a **constant template graph** (code module), aligned to ENG-823:

| Cube (catalog) | Role (ENG-823) |
|---|---|
| Upload image — person / character | `@Image 1` slot (user can replace with their photo or character still) |
| Upload image — product | `@Image 2` slot (user’s product photo) |
| Prompt (locked / editable per product rules) | Seedance prompt shape from ENG-823 locked constants |
| Video gen — Seedance 2.5 | Pre-set duration / ratio / 480p draft options from ENG-823 |

User flow: open template → drop their photos/videos into the pre-wired uploads → edit beats/prompt if allowed → **Run Model** on Seedance → preview on cube → promote / new take still via existing video APIs.

Does **not** invent a second prompt or credit path. Reuses ENG-823 brief/constants when those land on staging.

---

## Acceptance criteria

### Product / journey

- [ ] From Create, **Power** opens Power Studio (list or project), not a dead end.  
- [ ] User can create a project, edit the graph, leave the site, return, and see the same nodes/edges/field values **including model + options**.  
- [ ] Catalog: Tools / Image / Video adds **named** model cubes; empty input picker only offers valid sources.  
- [ ] User can run an **image** node and see a preview on that node without opening AI Images.  
- [ ] User can run a **video** node (with required refs wired) and see status → preview on that node without pasting a prompt into AI Videos.  
- [ ] Run Model shows credit cost from AI Images / AI Videos pricing.  
- [ ] Illegal wires are blocked (e.g. video output into a prompt-only text input if types do not match).  
- [ ] Credits deducted/refunded through existing image/video paths; no second wallet.  
- [ ] **UGC template:** “New from template: UGC Ad” opens a pre-wired project; user uploads own person/product media into predefined slots; run Seedance; draft appears on-canvas.  
- [ ] AI Videos / ENG-823 has a clear link into Power Studio UGC canvas (discovery).  
- [ ] Phone: no broken half-canvas; either usable subset or explicit desktop handoff.

### Technical

- [ ] **Staging DB scope-out completed before any DDL** (env-health, inventory, schema proposal posted on ENG-826).  
- [ ] Migration applied on staging Supabase (`tizwxetsanhgrwuzldim`); not production-first.  
- [ ] Graph model is structured (nodes, edges, typed ports, catalog fields)—not a single prompt textarea driving the UI.  
- [ ] Projects scoped by `publisher_id` with RLS (user A cannot read user B’s project).  
- [ ] Generations created from the canvas carry `source: 'power-studio'` (or agreed equivalent).  
- [ ] Reopen project rehydrates previews from stored `generationId` (not expired signed URLs alone).  
- [ ] No new compositor runtime, ComfyUI dependency, or Rust/WASM toolchain required to pass the above.  
- [ ] Gated-user allowlist continues to include `/dashboard/power-studio` via Create route prefixes.  
- [ ] Dead code from the prompt-only board (`UgcAdPromptReview` mounted nowhere / obsolete handoff) removed or redirected so Video and Power do not diverge.
- [ ] Power Studio does **not** reuse `story_*` tables for new writes.
- [ ] UGC template graph is defined from shared constants with ENG-823 (no forked prompt shape).

### Explicit non-criteria (do not block ship)

- Matching Weave’s compositing quality  
- Multiplayer cursors  
- Run-all DAG scheduler with caching  
- Product page scrape on the canvas itself (ENG-823 brief stays on Video unless we later deep-link results into a project)

---

## Architecture (target)

```mermaid
flowchart LR
  subgraph ui [Power Studio UI]
    Catalog["Catalog rail"]
    Canvas["React Flow canvas"]
    Inspector["Right inspector"]
  end
  subgraph data [Persistence]
    Projects["power_studio_projects"]
    GraphJSON["graph_state JSONB"]
  end
  subgraph run [Execution]
    NodeRun["Run node"]
    ImgAPI["/api/ai-images"]
    VidAPI["/api/ai-videos"]
  end
  Catalog --> Canvas
  Canvas --> Inspector
  Canvas --> Projects
  Projects --> GraphJSON
  Inspector --> NodeRun
  NodeRun --> ImgAPI
  NodeRun --> VidAPI
  ImgAPI --> Canvas
  VidAPI --> Canvas
```

**Reuse:** `@xyflow/react`, existing image/video POST + poll + upload + credits, ENG-823 UGC constants for Phase A.  
**New:** project persistence, versioned graph schema (catalog-aware), canvas node components, run orchestration, UGC template seed graph.

---

## Build order

1. B1 — canvas + inspector + typed nodes + **catalog** (**no DB migration**)  
2. **Staging DB scope-out** — inventory + schema proposal on ENG-826 (hard gate)  
3. B2 — migration on staging + routes + autosave (**rich `graph_state`**)  
4. B3 — run image + video on nodes + persist `generationId`  
5. A — UGC **set template** + Video discovery link + cleanup  

---

## PR strategy (when to open a PR)

Every PR: **base `staging`**, localhost video proof, Fish signs UI look when user-visible. Do not PR to `main`.

| PR | Ships | Open when | Depends on | Notes |
|---|---|---|---|---|
| **PR-0 (optional)** | Plan doc only (`docs/plans/2026-09-26-…`) | Anytime | None | Keeps ENG-826 link from 404 on staging; no product behavior |
| **PR-1** | **B1** — React Flow canvas + catalog + inspector on `/dashboard/power-studio` | B1 demoable locally | None for shell UI | No migration. Can land while ENG-823 is still In Review |
| **PR-2** | **B2** — `power_studio_projects` + APIs + autosave (catalog-aware graph) | Staging DB scope-out posted on ENG-826 **and** Haris can review DDL | **PR-1** merged (or stacked on PR-1). Scope-out completed | First schema change. Staging apply only. Update #1176 draft serializer |
| **PR-3** | **B3** — Run image/video nodes via existing APIs + `source: 'power-studio'` | Image + video run works on a saved project | **PR-2** (need project id + persisted node state for generation ids) | Soft-depends on existing Image/Video routes on staging (already there) |
| **PR-4** | **A** — UGC Ad **set canvas template** + Video discovery link + cleanup | Template end-to-end on canvas | **PR-3**. **Hard-depends on ENG-823** on `staging` for locked prompt/constants, brief/assets, 480p draft + 1080p promote | Do not invent a second UGC prompt or credit path |

### Dependency map

```mermaid
flowchart TD
  eng823["ENG-823 UGC generator In Review"]
  eng730["ENG-730 / ENG-809 face + mixed refs"]
  pr1["PR-1 B1 canvas shell"]
  scope["Staging DB scope-out comment"]
  pr2["PR-2 B2 save projects"]
  pr3["PR-3 B3 run nodes"]
  pr4["PR-4 A UGC template"]

  eng730 -.->|"needed for ENG-823 face path"| eng823
  pr1 --> scope
  scope --> pr2
  pr2 --> pr3
  pr3 --> pr4
  eng823 -->|"must be on staging"| pr4
```

### What blocks what

| Dependency | Blocks | Status / rule |
|---|---|---|
| None | PR-1 (B1) | Can start now |
| Staging DB scope-out | PR-2 (B2) | Hard gate — no DDL before comment on ENG-826 |
| PR-1 | PR-2 (practically) | Stack or merge first so routes sit under real canvas |
| PR-2 | PR-3 | Runs need persisted node ↔ generation mapping |
| **ENG-823 on `staging`** | **PR-4 (A)** | Linear: ENG-826 is blocked by ENG-823. UGC template reuses its prompt lock, brief/page read, character/product, 480p/promote — do not rebuild |
| ENG-730 / ENG-809 | ENG-823 face path (and thus full UGC video quality) | Soft for PR-1–3; required for production-quality UGC face refs when PR-4 uses character sheets |
| Fish UI sign-off | Any user-visible PR merge | Per ticket |
| Haris review | Merge to `staging` | Agents do not merge |

### Recommended cadence

1. **Now:** Start **PR-1 (B1)** — no ENG-823 wait, no DB.  
2. **Parallel:** Run staging DB scope-out; post findings on ENG-826 (no PR required until schema is ready).  
3. **After PR-1 + scope-out:** **PR-2**, then **PR-3**.  
4. **After ENG-823 is on `staging`:** **PR-4** UGC template. If ENG-823 slips, ship B1–B3 as useful Power Studio without the UGC starter.

### Stacking vs sequential

- Prefer **sequential merges** into `staging` (PR-1 → PR-2 → PR-3 → PR-4) for Haris review size.  
- Stacking PR-2 on PR-1 is OK if review is paired; do **not** stack PR-4 on an unmerged ENG-823 branch — wait for ENG-823 on `staging`.

---

## Agent / subagent execution

How work is split across agents. **Default: one owning agent per PR.** Fan out only for read-only research or independent files with no shared merge conflict.

### Parallel vs sequence

| Window | Parallel OK? | Who / what |
|---|---|---|
| **Now (before PR-1 merge)** | **Yes — two tracks** | **Track A:** implement B1 (canvas UI). **Track B:** staging DB scope-out (read-only inventory + schema proposal comment on ENG-826). No shared files. |
| **PR-1 in flight** | Limited | Scout/read-only (React Flow patterns, Story Studio git history) can parallel. Do not have two agents edit `PowerStudioCanvas.tsx` at once. |
| **After PR-1 + scope-out** | **No for B2/B3** | B2 (schema + routes) then B3 (run) are **sequential** — B3 needs persisted node ids from B2. |
| **PR-4 (UGC)** | **No until ENG-823 on staging** | Single agent; reuses ENG-823 libs. Optional parallel: Video discovery-link copy only if it does not touch the template graph. |

### Role map (per slice)

| Slice | Owner agent | Helpers (optional) | Do not |
|---|---|---|---|
| **B1** | Implementer: rewrite canvas + inspector + nav polish | Explore: Story Studio canvas patterns from git history (`a64411dae^`); docs-researcher only if xyflow API unclear | Touch DB, migrations, ENG-823 UGC panel |
| **Scope-out** | Explore / neon-postgres style read on staging | — | Apply DDL, invent table names before inventory |
| **B2** | Implementer: migration + RLS + project APIs + autosave | Devil-review once schema proposal exists | Parallel second migration PR |
| **B3** | Implementer: run node → existing image/video APIs | — | New credit RPCs or second video pipeline |
| **A** | Implementer: UGC template seed graph | — | Start before ENG-823 is on `staging` |

### Sequencing rules for agents

1. **One writer per hot path.** Canvas components, `routes.ts` / CreationModeNav, and migration files have a single writer agent.  
2. **Scope-out never blocks B1.** B1 has no DDL. Scope-out must finish before B2 starts.  
3. **No speculative B2 branch** while scope-out is open — avoids renaming tables mid-PR.  
4. **PR-4 waits on ENG-823**, not on “mostly done.” Soft-block: ENG-730/809 only if the template sends face refs.  
5. **Deslop / devil-review** after each PR is feature-complete, before asking Haris — not as a parallel rewrite of the same files.  
6. **Tests with the same PR.** Owner agent adds/updates tests for that slice; do not leave a “tests later” sibling agent on the same branch without coordination.

### Suggested kickoff (this session)

1. Main agent (or one implementer): **B1** on branch `ken/eng-826-…` off `staging`.  
2. In parallel (explore agent): **staging DB scope-out** → comment on ENG-826.  
3. Stop before B2 until (1) PR-1 is ready for review and (2) scope-out comment exists.

---

## Test plan

- Staging env-health + scope-out recorded before first DDL  
- Catalog add + empty-port valid-only picker  
- Connect validation; autosave + reload round-trip on staging (model + options + generationId)  
- Image and video node run; credit deduct/refund unchanged  
- RLS isolation between publishers  
- UGC set template → predefined slots → user uploads → locked prompt content + Seedance options  
- Create nav Power; allowlist path  
- Regression: AI Images / AI Videos still work standalone  
- Confirm no new writes into `story_*`
---

## Open items closed

| Question | Answer |
|---|---|
| B shape | Thin React Flow + existing APIs (not ComfyUI) |
| A shape | **Set canvas template** on same Power Studio project model |
| Node capability | 1a — wire + run |
| Persistence | 2a — save projects; rich catalog-aware `graph_state` |
| Catalog | Named models from registries (B1 complete) |
| Create vs Power | Forms = standard; Power Studio = canvas mode |
| Rust/WASM/WebGPU | Not in v1 |
| Cloud compositing | Out of scope |
