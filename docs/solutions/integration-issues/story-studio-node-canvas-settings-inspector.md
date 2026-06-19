---
title: "Story Studio node-canvas — settings surfacing, inspector panel, and in-canvas editing"
date: 2026-06-15
category: integration-issues
module: story-studio
problem_type: integration_issue
component: ui
symptoms:
  - "Canvas nodes showed status + buttons but hid the settings that matter (prompts, which reference photos feed a shot, the auto-routed video model)"
  - "9:16 portrait reference/keyframe images rendered ~410px tall because the node had no explicit size — nodes were huge"
  - "@xyflow NodeResizer renders 8 corner/edge handles — visually noisy"
  - "Editing a prompt/beat/scene required leaving the canvas for the Wizard"
root_cause: missing_feature
resolution_type: feature_build
severity: low
tags: [story-studio, xyflow, react-flow, node-canvas, inspector-panel, figma-weave, noderesizer, noderesizecontrol, structure-vs-status, content-version]
related_components:
  - "src/components/story-studio/canvas/StoryNodes.tsx"
  - "src/components/story-studio/canvas/StoryInspector.tsx"
  - "src/components/story-studio/canvas/StoryCanvasContainer.tsx"
  - "src/components/story-studio/canvas/StoryCanvas.tsx"
  - "src/lib/story-studio/canvas-types.ts"
  - "src/lib/story-studio/useStoryActions.ts"
  - "src/lib/story-studio/build-graph.ts"
related_features:
  - story-studio-canvas
  - story-studio-m1
---

# Story Studio node-canvas — settings surfacing, inspector panel, in-canvas editing

Session work (2026-06-14/15) on branch `feat/story-studio-canvas`, building on the
already-shipped read-only canvas (Phases 0–5). All committed locally (commit-only,
no push, per project rule). **No DB migration and no new API routes** — every field,
the `PATCH /shots/[id]` route, the references add/remove endpoint, the `scenes/[id]`,
`episodes/[id]`, and `projects/[id]` routes already existed.

## What was built

Referenced **Figma Weave**'s node-settings UX: node faces stay *glanceable* (output
thumbnail + status), and a *right-side property panel* opens on node-select for the
dense knobs. Adopted that split as a **hybrid**:

1. **Drag-resize nodes** — reference + shot nodes resize via a single bottom-right
   grip; images use `object-contain` so the whole frame scales with the box.
2. **Node-face previews** — shot nodes show an `R2V`/`I2V` model chip, a thumbnail
   strip of the attached reference photos (the r2v inputs), and a clamped motion-
   prompt preview.
3. **Inspector panel** (`StoryInspector.tsx`) — select a node → docked right panel
   with full settings + editing. Shot + Reference fully editable; Beat/Scene/Project
   editable in-place too (Project = name only).

## Key decisions & gotchas (reusable)

### 1. NodeResizer vs NodeResizeControl
`<NodeResizer/>` renders 8 handles (noisy). For a single bottom-right grip use
`<NodeResizeControl position="bottom-right">` with a custom child handle. Style the
control transparent and draw the grip yourself.

### 2. Resizable image nodes need an explicit default size
A 9:16 image with no node size grows to full node width → ~410px tall. Set explicit
`width`/`height` on the node in `build-graph.ts` (reference 192×288, shot 192×320),
make `NodeShell` a `fill` flex column (`h-full w-full flex-col`, body `flex-1 min-h-0`),
and `object-contain` the image so it fits the box. Drop any `w-*` class on the node
shell — it fights the `w-full` that `fill` adds. **Resized dimensions are NOT yet
persisted** (only x/y positions are); resize resets on reload.

### 3. Structure-vs-status split — and the `contentVersion` trick
The graph is rebuilt by `buildGraph` only when the **structural signature** changes
(node SET added/removed), never per status poll. Live shot status (and now the
editable `imagePrompt`/`videoPrompt`/`durationSec` + the attached-reference map) flows
through `StoryCanvasContext` keyed by shotId, so node bodies update **without** a
rebuild.

For editable upstream text (beat title/summary/role/intensity/duration, scene
description/script, project name) that is *not* in the structural signature, the node
**face** would otherwise never refresh. Solution: keep those entities in container
**state**, and bump a `contentVersion` counter that's added to the `buildGraph` useMemo
deps (`[signature, contentVersion]`). Bump it on the *debounced commit* (not per
keystroke) so faces refresh ~800ms after typing stops without a per-keystroke rebuild.
The **inspector** reads live state directly, so it's always current; only the node face
lags by the debounce.

### 4. Video model is auto-routed, not user-picked
There is no `video_model` column. `model-routing.ts routeShot()` decides at render:
≥1 attached reference → `happyhorse-1.0-r2v` (keyframe rides as the first
`reference_image` + up to 4 asset refs, ≤5 total); no references → `seedance-2-0` I2V
(keyframe as `first_frame`). The `R2V`/`I2V` chip is derived purely from
`shotReferences.get(shotId).length > 0`. So the r2v "settings" that matter = the video
prompt + the attached reference photos + the keyframe — surface those, not a model
dropdown.

### 5. Reuse existing routes + their cascade semantics
- **Shot prompts/duration** → `PATCH /shots/[id]` (`editShotPrompt`/`editShotDuration`
  in `useStoryActions`, optimistic + debounced). Editing the **image prompt** resets
  `keyframe_status` to `none` server-side — merge the route's returned shot so the UI
  reflects the reset.
- **Scene** description/script → `PATCH /scenes/[id]` requires `expectedUpdatedAt`
  optimistic concurrency. Re-implemented the wizard's single-flight saver (dirty map +
  in-flight chaining + trailing edge; 409 → adopt server copy + toast). Editing a scene
  coarsely restales the episode's shots.
- **Beat** → there is no per-beat route; beats live in `story_episodes.beat_sheet`
  (jsonb). Edit = optimistic patch into the sheet + debounced **full-sheet** `PATCH
  /episodes/[id]` (validates the whole sheet + 240s cap). Restales scenes + shots.
- **Project** → `projects/[id]` `renameProjectSchema` accepts **name only**. `idea_text`
  + genre are intentionally Wizard-only: editing the idea after beats exist would
  restructure the entire pipeline and there's no API/cascade for it. Don't add inline
  idea editing without a "regenerate beats" cascade.

### 6. Selection wiring
`StoryCanvas` reports selection via `onNodeClick`/`onPaneClick` → `selectedNodeId` in
the container. `NodeBtn` calls `e.stopPropagation()`, so clicking an in-node action
button does not also select the node. The inspector resolves the **live** entity from
container state by id (the `node.data` copy is a build snapshot and goes stale after an
edit/regeneration) — same pattern used for the reference node.

## Verification
`npx tsc --noEmit` clean; `vitest run __tests__/lib/story-studio/` 27/27 pass. Dev route
health checked (`/api/notifications` → 401, i.e. compiling + responding, not 500). The
transient `500 / "Unexpected end of JSON input" / "NodeResizer is not defined"` events
during the work were HMR recompiles mid-edit, not real bugs — they clear once edits are
consistent.

## Related
- Plan: `docs/plans/2026-06-13-feat-story-studio-node-canvas-plan.md`
- Brainstorm: `docs/brainstorms/2026-06-13-story-studio-node-canvas-brainstorm.md`
- M1 wizard: `docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md`
