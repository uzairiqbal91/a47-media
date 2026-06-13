---
title: "feat: Story Studio node-based canvas mode (Wizard ⇄ Canvas)"
type: feat
status: implemented (Phases 0-5) 2026-06-14 — canvas verified read-only; interactive paths committed
date: 2026-06-13
brainstorm: docs/brainstorms/2026-06-13-story-studio-node-canvas-brainstorm.md
---

# ✨ Story Studio — Node-Based Canvas Mode

## Enhancement Summary (deepened 2026-06-13)

Reviewed by architecture, frontend-races, performance, simplicity, and
xyflow-docs agents. Net changes folded in:

1. **`build-graph` is a *structure* derivation, not a per-poll rebuild.** Node
   objects have stable identity; status flows through a `StoryCanvasContext`
   status-map (the ai-flow `runtimeMap` pattern). A poll patches one node's
   `data`/status by id — it never rebuilds the `nodes`/`edges` array and never
   touches `position`. (perf P1 + architecture I4 + xyflow §4.)
2. **Edges have a per-id lifecycle state machine** (`confirmed / pending_add /
   pending_remove / reverting`). The poll reconciles `reference→shot` edges
   **by id** and never touches a non-`confirmed` edge; confirmed-but-unseen
   edges get a grace window against read-your-writes lag. Structural edges
   (beat→scene, scene→shot) are read-only derived. (julik 5/2.)
3. **`useEpisodeStatus` owns the optimistic reducer**, not just the poll —
   including `uiError`/`'none'`-survives-poll preservation (StoryWizard:511,528).
   Mounted **above** the toggle in `StoryStudioWorkspace` so it survives surface
   switches; surface-seed goes through the same monotonic merge (never a raw
   replace) and **forces one immediate poll on mount**. (architecture C1 + julik 1.)
4. **Flush-before-switch drains FOUR queues**: scene autosaves (`saveStates`),
   field debounces (`fieldSaveTimers` — ref descriptions + shot prompts), a
   dirty `beatSheet` persist, and the positions debounce. Lift these into shared
   helpers in Phase 0/1 so the toggle calls one `flushAll()`. (architecture C2 + julik 4.)
5. **Reference→keyframe staleness is NEW behavior, not a reuse.** Both POST
   (attach) and DELETE (detach) on the join set `story_shots.stale=true` (via
   service client) when `keyframe_status ∈ {ready,approved}` — because the
   keyframe is *conditioned on* the reference set. (architecture I1.)
6. **Beats get a stable `id` (uuid)** in `beatSheetSchema` + the beats route, so
   beat node identity and saved positions don't flicker on edit/reorder.
   **Schema-compat (Kieran review):** existing `story_episodes.beat_sheet` rows
   lack `id`, so it must be `id: z.string().uuid().optional()` with read-time
   backfill (or a data migration) — not a bare required add, or every existing
   episode fails `beatSheetSchema.parse`. (architecture I3.)
7. **Edge endpoint guards**: re-read `keyframe_status` *inside* the lease (409
   if `generating` — the keyframe route holds no shared lock); compute lowest
   free position from committed rows inside the lease spanning INSERT+COMMIT
   (deferrable UNIQUE fails at COMMIT otherwise); re-attach of an existing pair
   is idempotent (PK collision → 204/409, distinct from 422-cap). (architecture I2/N1.)
8. **BroadcastChannel leader-election CUT for v1** — document "one tab per
   episode"; the submit half is visibility-gated and the server (advisory lock +
   CAS + idempotent charge) already prevents double-charge. Convex realtime
   (deferred) would replace it anyway. (simplicity.)
9. **Video nodes**: `preload="none"` + `poster={keyframe_url}`, mount `<video>`
   only on play-intent, `onlyRenderVisibleElements` on, `<video key={shotId}>`
   with URL pinning that survives reupload swaps. (perf P2.)
10. **Positions** save on `onNodeDragStop` (not `onNodesChange`), ~600ms
    coalesce, single-flight serializing the *current complete* map from a ref
    (not a stale closure), 64KB guard, lazy orphan prune. (perf P2 + julik 4.)
11. **xyflow verified**: `@xyflow/react@12.11.0`, React ≥17 peer (React 19 OK,
    no `--legacy-peer-deps`); controlled flow with id-keyed merge (server owns
    `data`, client owns `position`/`selected`), pause merge during drag,
    module-scope `nodeTypes` + `React.memo` nodes, `isValidConnection` gates
    `onConnect`, `EdgeLabelRenderer` for edge labels.
12. **Wizard re-entry**: seed `maxStepReached` from furthest-progressed *data*
    (shots exist → step reached), so canvas-driven progress doesn't lock wizard
    steps. (architecture N2.)

## Overview

A second, fully-interactive view of a Story Studio project, toggled **Wizard ⇄
Canvas** on the same project page. The canvas renders the pipeline as an
`@xyflow/react` graph — `project → beats → scenes → shots` plus
`reference → shot` fan-out — and lets users act on every node (generate,
approve, render, edit) and **drag reference→shot edges to assign references**.
It is a *view over the existing M1 data*, not a parallel model: nodes derive
from `story_*` rows, node actions call the **same M1 API routes**, and live
status reuses the M1 status poll. Backend stays Supabase; Convex realtime is
explicitly deferred (see Future).

## Problem / Motivation

The 6-step wizard is great for *doing* but hides the *shape* — users can't see
how beats map to scenes to shots, or which character/world each shot draws on.
A node graph makes the structure legible (and editable), matching the
node-canvas direction from the unmerged `feat/ai-flow-node-editor` branch and
openaihack2's DAG studio. Story Studio's data is already a DAG; we render it.

## Proposed Solution

### The one architectural decision that collapses most risk

M1's status-poll + queued-shot-submit loop currently lives **inside**
`StoryWizard.tsx` (≈ lines 470–574). The spec-flow analysis is unambiguous: the
canvas must **not** spin up a second poll/submit loop. So the foundational
refactor is:

- **Extract `useEpisodeStatus(episodeId)`** — one shared hook owning the
  abort-controlled poll (15s queued / 30s rendering, visibility-gated),
  monotonic merge (`STATUS_RANK`), request-sequence drop of stale responses,
  and the **single** "submit next queued shot when active < 2" loop. Both
  `StoryWizard` and the canvas consume it. `StoryWizard` keeps its current
  behavior by switching to this hook (no behavior change, just relocation).
- **One surface mounted at a time.** The toggle is client state in a single
  `'use client'` shell (`StoryStudioWorkspace`) that renders *either* the wizard
  *or* the canvas — never both. Switching **flushes pending autosaves** (the
  Step-3 debounce queue + `pagehide` path already exist) and seeds the incoming
  surface from the last known rows, so no in-flight edit is dropped and the poll
  has a monotonic baseline.

This resolves B1/B2 (double-poll/double-submit, toggle-mid-generation) in one
move and means the canvas inherits every server-side guard already proven in
M1 (advisory lock, CAS, idempotent charge, 409-on-rendering, trigger-protected
columns, RLS).

### Data → graph mapping

| Node type | Source | Stage (x) |
|---|---|---|
| `project` | `story_projects` (1) | 0 — Idea |
| `beat` | `story_episodes.beat_sheet.beats[]` (jsonb sub-items) | 1 — Beats |
| `scene` | `story_scenes` rows | 2 — Script |
| `reference` | `story_reference_assets` rows | 3 — References |
| `shot` | `story_shots` rows (carries keyframe + video status) | 4 — Shots |
| `episode-output` | derived (1) | 5 — Episode |

**Edges:** `beat→scene` (1:1, structural/derived), `scene→shot` (1:many,
derived), `reference→shot` (many-to-many, **editable**, from
`story_shot_references`, labeled by `kind`), `shot→episode-output` (derived).
Only `reference→shot` is user-writable; all structural handles are
`isConnectable={false}` and invalid `onConnect` attempts are dropped client-side
(no DB call).

**Layout:** deterministic stage layout ported from openaihack2
(`x = MARGIN + stage·X_STEP`, `y = ROW·Y_STEP + offset`), computed for any node
lacking a saved position. Saved positions (drag) live in a new
`story_episodes.positions` jsonb (`{ nodeKey: {x,y} }`); reads tolerate missing
keys (auto-layout fills), regenerating a stage re-lays-out its new-id nodes.

### Node actions → existing M1 routes (no new generation code)

| Node action | Existing route |
|---|---|
| generate/regenerate reference image | `POST /api/story-studio/references/[id]` |
| edit reference description | `PATCH /api/story-studio/references/[id]` |
| generate/regenerate keyframe | `POST /api/story-studio/shots/[id]/keyframe` |
| approve keyframe (credit gate) | `PATCH /api/story-studio/shots/[id]` `{approveKeyframe:true}` |
| edit image/video prompt, duration | `PATCH /api/story-studio/shots/[id]` |
| render shot | `POST /api/story-studio/shots/[id]/render` (advisory-locked, idempotent) |
| edit scene script/description | `PATCH /api/story-studio/scenes/[id]` (optimistic `expectedUpdatedAt`) |
| edit beats | `PATCH /api/story-studio/episodes/[id]` `{beatSheet}` (full-jsonb; cascades stale) |
| live status | `GET /api/story-studio/episodes/[id]/status` (via shared hook) |

Node-action error contract (uniform, from M1 semantics):
**402** → terminal "insufficient credits" badge (no auto-retry);
**409** → "this changed — refreshing" + force a status poll;
**5xx** → `failed` badge. The `NodeShell` 4-state ring (idle/running/done/error)
is extended to map M1's richer states (none/queued/rendering/completed/failed +
keyframe none/generating/ready/approved/failed) + a **stale** affordance.

### The one new write path: single reference↔shot edge

New endpoint **`/api/story-studio/shots/[id]/references`**:
- `POST { referenceAssetId }` — assigns a reference. Server **computes the
  lowest free position (1–4)** under the shot's advisory lock (no
  client-supplied position → no `UNIQUE(shot_id,position)` race). Inserts via
  the **RLS client** so the existing `WITH CHECK` (owned + same-project)
  enforces itself. Returns **409 if shot `video_status ∈ {queued,rendering}` or
  `keyframe_status='generating'`** (mirrors keyframe-regen guard — B4), **422
  if already 4 references** (cap), **403/4xx on RLS rejection** (cross-project).
- `DELETE { referenceAssetId }` — detaches the join row only (never deletes the
  asset).
- **NEW staleness rule (both POST and DELETE):** because a keyframe is generated
  *conditioned on* its reference set, **any** change to that set (attach or
  detach) sets `story_shots.stale=true` via the service client when the shot's
  `keyframe_status ∈ {ready, approved}`. This is new behavior — M1 only stales on
  beat/script edits today; the `stale` column + service-client write exist, the
  trigger condition is new.
- **Guards (re-read inside the lease):** 409 if `video_status ∈ {queued,
  rendering}` **or** `keyframe_status='generating'` (re-read inside the lease —
  the keyframe route holds no shared lock, so the lease alone won't exclude it);
  422 if already 4 references; lowest-free position computed from committed rows
  inside the lease spanning INSERT+COMMIT (deferrable UNIQUE would otherwise fail
  at COMMIT); re-attaching an existing `(shot_id, reference_asset_id)` pair is
  idempotent (PK collision → 204, distinct from the 422 cap path).

UI: edge drag is **optimistic** → on any 4xx the edge **animates back** with a
toast (cross-project / cap / rendering reasons). This is the signature
interaction; the revert contract is mandatory, not polish.

### Persistence

- Migration `2026XXXX_add_story_episode_canvas_positions.sql`: add nullable
  `positions jsonb` to `story_episodes`. No RLS change (episode row already
  owner-scoped). Saved via `PATCH /api/story-studio/episodes/[id]`
  `{ positions }` (extend the existing route; debounced on drag-end).
- No new graph table; no `serialise.ts`-style snapshot (the graph *is* the rows
  + positions). `checkGraphSize`-style guard applied to the positions jsonb.

## Type Contracts (technical review — specify these so implementers can't reach for `any`)

Four discriminated unions + a typed hook result are the artifacts to define up
front (`src/lib/story-studio/canvas-types.ts`):

```ts
// 1. Shot reducer — one exhaustive action union, replaces 3 ad-hoc setters
type ShotAction =
  | { type: 'enqueue'; shotId: string }
  | { type: 'terminal'; shotId: string; error: string }   // 402/500 → pins video_status:'none'+uiError until forcePoll/enqueue
  | { type: 'mergePoll'; shots: StoryShot[] }              // monotonic merge

// 2. Status-map value — richer than ai-flow's NodeRuntime (4-state)
interface ShotRuntime {
  keyframeStatus: KeyframeStatus; videoStatus: ShotVideoStatus
  stale: boolean; keyframeUrl: string | null; videoUrl: string | null; uiError?: string
}
type StoryStatusMap = Map<string, ShotRuntime>   // delivered via StoryCanvasContext, keyed by shotId

// 3. Node data — ShotNode.data carries ONLY structural identity; status comes from the map
type StoryNodeData =
  | { nodeType: 'project'; project: StoryProject }
  | { nodeType: 'beat'; beat: Beat }
  | { nodeType: 'scene'; scene: StoryScene }
  | { nodeType: 'reference'; reference: StoryReferenceAsset }
  | { nodeType: 'shot'; shotId: string; sceneId: string; shotNumber: number }
  | { nodeType: 'episode-output' }

// 4. Edge lifecycle — grace-window counter lives IN the state, not a side Map
type EdgeState =
  | { kind: 'confirmed' }
  | { kind: 'pending_add'; since: number }
  | { kind: 'pending_remove'; since: number }
  | { kind: 'reverting' }
```

Hard rules from the review:
- **No `as` cast on the poll response.** Define `interface EpisodeStatusResponse { shots: StoryShot[] }` and **zod-parse** it (the file already uses zod). The wire shape is `StoryShot`, not the client-only `ShotWithMeta`.
- **`applyLocalShotPatch` patch type is client-writable fields only** (`uiError`, `video_status ∈ {'none','queued'}`) — never `Partial<ShotWithMeta>`, which would type-bless writing server-owned columns the plan forbids.
- **`STATUS_RANK: Record<ShotVideoStatus, number>`** (exhaustive; delete the `?? 0` guards). Give `completed` and `failed` **distinct ranks** — they both rank 3 today, so the monotonic guard does NOT block a `completed→failed` flip, and the canvas edge-state machine keys off these transitions. (Or document terminality as non-sticky and make the edge machine not assume it.)
- **`'none'`-survives-poll must be an explicit reducer rule** (terminal-`uiError` shots pinned until `forcePoll`/`enqueue`), not a reliance on the server never advancing the row — else the Phase 5 test passes for the wrong reason.
- **Edge reconcile off typed `source`/`target`** (reference-node id / shot-node id), never `.split('->')` the id string; reconciler exhaustive over `EdgeState['kind']`.
- **`nodeTypes` keeps the source's single ESLint-disabled `any`** (`Record<string, ComponentType<any>>`) — xyflow has no clean heterogeneous-component-map type; don't "fix" it into something worse.
- **Hook returns a named `UseEpisodeStatusResult`** (not inferred — 6+ members). `StoryStudioWorkspace` passes it as a **prop** to the mounted surface; the canvas re-publishes the `StoryStatusMap` slice via `StoryCanvasContext` for deep `ShotNode` reads; the wizard consumes the prop directly keeping its local-state-shaped read (preserves Phase 0 zero-behavior-change).

## Technical Approach — Phases

### Phase 0 — Dependency + migration + shared-hook extraction (the refactor)
- [ ] Add `@xyflow/react ^12.10.x` to `package.json` (verify React 19 / Next 16 ok); `npm install`.
- [ ] Write migration `2026XXXX_add_story_episode_canvas_positions.sql` (add `positions jsonb`); **hand to Ken to run manually**; verify column live.
- [ ] **Extract `src/lib/story-studio/useEpisodeStatus.ts`** from `StoryWizard`'s poll+submit loop. It owns: the abort loop, monotonic merge, **single submitter (visibility-gated)**, 15s/30s cadence, `requestSeq`/`latestApplied` stale-drop, AND the **optimistic shot reducer** — `applyLocalShotPatch(id,patch)`, `enqueueRender(id)`, `markTerminal(id,error)` — preserving client-only fields (`uiError`, and `'none'`-survives-poll for 402/500 terminals). Mounted **above** the toggle (survives surface switch); exposes `forcePoll()` and a `flushAll()` that drains scene autosaves + field debounces + dirty beatSheet + positions.
- [ ] Lift shared autosave helpers out of `StoryWizard`. **Correction (Kieran review):** `fieldSaveTimers` is currently **declared but dead** — the ref-description/shot-prompt field-debounce path must be **built**, not lifted. `flushAll()` drains three real queues today (`saveStates` scenes, dirty `beatSheet`, positions) **plus** the new field queue once built.
- [ ] Refactor `StoryWizard` to consume the hook + shared helpers — **zero behavior change**.
- [ ] **Decide multi-tab now (not Phase 5):** document "one tab per episode" for v1; the submitter is visibility-gated and the server prevents double-charge. No BroadcastChannel.
- Verify: `tsc` clean; wizard E2E identical — explicitly assert `uiError`-survives-poll, `'none'`-survives-poll (no resurrection of a 402'd shot), no double-submit, and **flush-before-unmount loses no beat/scene/field edit**.

### Phase 1 — Workspace shell + toggle + read-only canvas
- [ ] `src/components/story-studio/StoryStudioWorkspace.tsx` (`'use client'`) — owns Wizard⇄Canvas toggle (shadcn `Tabs` or segmented control), renders one surface at a time, flush-pending-saves-before-switch. The project page renders this instead of `StoryWizard` directly.
- [ ] Lift from `feat/ai-flow-node-editor` **selectively** (Kieran review): lift `nodes/NodeShell.tsx`, `nodes/HandleLabel.tsx`, and the `AiFlowContext` *pattern* → `StoryCanvasContext`. **Do NOT lift `FlowCanvas.tsx` wholesale** — it imports four ai-flow node types + the `@/lib/ai-flow/*` type tree you don't use. Write a fresh thin `StoryCanvas.tsx` (controlled `ReactFlow`, module-scope `nodeTypes`, `Background`/`Controls`, `onlyRenderVisibleElements`); port only the needed types into `src/lib/story-studio/canvas-types.ts`. `next/dynamic({ssr:false})` import inside the client shell (never the server page).
- [ ] `src/lib/story-studio/build-graph.ts` — **structure** derivation only: (project, episode, scenes, references, shot_references, positions) → `{nodes, edges}` with stage auto-layout + saved-position overlay (`position = saved[nodeKey] ?? autoLayout(stage,row)`; orphan keys ignored). Memoized on a structural signature (`shotIds + refIds + shotRefs.length + positionsVersion`) so it recomputes only on structural change, **never per poll**. Stable node `id` per element (beats use their new uuid). Per-stage **empty states** (idea→project+CTA; beats→beats; etc.).
- [ ] Status flows separately: a `StoryCanvasContext` status-map (the ai-flow `runtimeMap` pattern) updated by the poll; node bodies read it by id. A poll patches node `data`/status only — never `position`, never the array. Positions frozen while `isDragging` (`onNodeDragStart/Stop`).
- [ ] Node components (read-only first): `ProjectNode`, `BeatNode`, `SceneNode`, `ReferenceNode`, `ShotNode`, `EpisodeOutputNode` — each via `NodeShell` (`React.memo`), status from context map. `ShotNode` video: `preload="none"` + `poster={keyframe_url}`, mount `<video key={shotId}>` only on play-intent, URL pinned per shot id (survives reupload swap). `onlyRenderVisibleElements` on `<ReactFlow>`. Module-scope `nodeTypes`.
- [ ] Controlled flow with id-keyed server merge (server owns `data`; client owns `position`/`selected`; pause merge during active drag) — the xyflow-docs canonical anti-clobber pattern.
- Verify: canvas renders the Cat-food episode correctly at each `current_step`; first paint seeds status from row snapshot (no idle flash); reference fan-out edges visible.

### Phase 2 — Node actions (reuse M1 routes)
- [ ] Wire each node's actions to the existing routes (table above) through `StoryCanvasContext` callbacks; share `useEpisodeStatus` for shot status. Edits route through the SAME debounced `editShotPrompt`/`editReferenceDescription`/scene autosave helpers (no divergent save logic).
- [ ] Uniform node-action error contract (402/409/5xx) + stale affordance on nodes. Image-prompt edit reflects server `keyframe_status→none`; beat edit triggers the M1 stale-cascade + confirm dialog, reflected across all downstream nodes instantly.
- [ ] Per-node guards reuse M1 409s (generate/approve/render blocked while rendering); no canvas-level "render all" in v1.
- Verify: generate ref → keyframe → approve → render a shot entirely from canvas; clip appears; credits charged once (reuse M1 path); 402/409/5xx each render the right node state.

### Phase 3 — Edge editing (the new write path)
- [ ] `src/app/api/story-studio/shots/[id]/references/route.ts` (POST/DELETE) — inside `withAdvisoryLock('story-edge:{shotId}')`: re-read `keyframe_status`/`video_status` → 409 if generating/queued/rendering; compute lowest-free position from committed rows; INSERT (idempotent on PK) via RLS client (WITH CHECK = owned + same-project); 422 on cap; attach **and** detach set `stale=true` when `keyframe_status ∈ {ready,approved}` (service client). `export const maxDuration = 30`.
- [ ] **Edge lifecycle state machine** (client): each `reference→shot` edge has an id (`ref:{refId}->shot:{shotId}`) and state `confirmed | pending_add | pending_remove | reverting`. The poll reconciles by id and **never touches** a non-`confirmed` edge; a `confirmed`-but-unseen edge survives a grace window (N polls) against read-your-writes lag before the reconciler may retire it. Revert is a state transition with a guaranteed `.finally()` cleanup; a poll never fights a mid-`reverting` animation.
- [ ] Canvas `onConnect` gated by `isValidConnection` (only `reference→shot`; structural handles `isConnectable={false}`; invalid drops never hit the DB). Optimistic add/remove with minimal-frame animate-revert + toast on 4xx (cross-project / cap / rendering).
- Verify: drag reference→shot → link persists + keyframe stales; 5th ref → revert+toast; drag while rendering → 409 revert; detach → keyframe stales; rapid double-drag → no UNIQUE-at-COMMIT collision (lease serializes); a poll landing mid-`pending_add` does NOT drop the edge.

### Phase 4 — Positions + polish
- [ ] Persist `positions` on `onNodeDragStop` (not `onNodesChange`), ~600ms coalesce, **single-flight serializing the current complete map from a ref** (not a stale closure → two drags don't clobber one jsonb), via the episode PATCH; 64KB guard; orphan keys tolerated (lazy prune, no reconciliation pass). Positions debounce joins the `flushAll()` set so a toggle right after a drag doesn't lose it. New shots auto-lay-out (new uuids); accept stage re-layout on regenerate.
- [ ] Seed wizard `maxStepReached` from furthest-progressed data (shots exist → step reached) so canvas-driven progress doesn't lock wizard steps.
- [ ] Stale-node visual state; reference-fan-out hover-highlight (dim non-incident edges) if cheap; `current_step` non-advance documented (canvas doesn't auto-advance the wizard pointer — N2).
- Verify: drag a node, reload → position restored; regenerate storyboard → new shots auto-lay-out without scrambling kept nodes; large (20-shot) episode readable.

### Phase 5 — Hardening & tests
- [ ] Vitest: `build-graph` (mapping + stage layout + empty states + saved-position overlay + orphan-key tolerance + memo signature), edge-endpoint (position computation under lease, cap-422, 409-on-rendering/generating, cross-project RLS reject, idempotent re-attach), `useEpisodeStatus` (monotonic merge, single-submit, abort, `uiError`/`'none'` survive poll).
- [ ] Race regression tests (the ones a future refactor reintroduces): a poll mid-`pending_add` doesn't drop the edge; `setNodes` suppressed during `isDragging` (no position clobber); surface-seed never regresses `STATUS_RANK`; two queued position-saves don't clobber one jsonb; confirmed-but-unseen edge survives the grace window.
- [ ] One-tab documented; submitter visibility-gated (no BroadcastChannel in v1).
- [ ] `tsc` clean; lazy-video + `onlyRenderVisibleElements` verified with a 20-shot episode; mobile fallback = read-only pan/zoom.

## Acceptance Criteria

### Functional
- [ ] Project page shows a Wizard⇄Canvas toggle; one surface mounted at a time; switching never drops an in-flight edit.
- [ ] Canvas renders project→beats→scenes→shots + reference fan-out from existing rows, correct at every `current_step` with intentional empty states.
- [ ] Every M1 action works from a node (generate/regenerate ref + keyframe, approve, render, edit prompts/script/beats) by calling the existing routes.
- [ ] Dragging a reference→shot edge assigns it (server-computed position ≤4); detaching removes only the join row and marks the keyframe stale.
- [ ] Live render status updates on nodes via the shared poll; no second poll/submit loop exists; clips charge exactly once.
- [ ] Node drag-positions persist; auto-layout fills the rest; regeneration doesn't scramble kept nodes.

### Non-functional
- [ ] No double-poll / double-submit per episode (single shared `useEpisodeStatus` submitter).
- [ ] Edge endpoint enforces 409-on-rendering, cap-4 (422), same-project (RLS), server-computed position (no UNIQUE race); optimistic edges revert on 4xx.
- [ ] `next/dynamic ssr:false` only inside the client shell; no SSR/OOM regression.
- [ ] No model-ID string branching; node status columns never written by the client; `tsc` + tests pass.

## Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Hidden double-submit across two tabs (no realtime in v1) | Single shared submitter per document; decide BroadcastChannel leader-election vs documented "one tab" in Phase 0/5 |
| Beat edits (full jsonb) mass-stale the graph confusingly | Reuse M1 stale-cascade + confirm dialog; reflect mass-staleness across nodes instantly |
| Saved positions orphan when IDs change on regeneration | Position read tolerates missing keys; accept stage re-layout on regenerate; lazy prune |
| Edge endpoint = new write path bypassing a guard | Inherit M1's 409-on-rendering + RLS WITH CHECK + advisory-locked position compute; dedicated tests |
| @xyflow/react × React 19/Next 16 incompat | Verify in Phase 0 before building (v12 supports React 19) |

## Out of Scope (v1)

Convex / realtime multi-client sync (see Future); creating new nodes
(add shot/scene/reference) or deleting from the canvas — stays in the wizard;
canvas "render all" batch (wizard Step 6 covers it); node types beyond the 6
derived from schema; M2 assembly nodes.

## Future Considerations

- **Convex for realtime (user-noted, near-future):** live multi-client canvas
  (two people on one board, live render progress) would replace the poll with
  subscriptions. Keep the node-status layer behind `useEpisodeStatus` so the
  data source is swappable without touching the graph view. (Why it's deferred:
  same Convex-vs-Supabase tradeoff rejected for M1; revisit when multi-client is
  a real requirement.)
- Canvas-driven node creation / deletion; bulk canvas actions; M2 assembly
  nodes (audio/captions/stitched episode) once M2 lands.

## References

### Internal — reuse targets
- M1 wizard + poll loop: `src/components/story-studio/StoryWizard.tsx` (poll/submit ≈470–574; autosave ≈180–272)
- M1 routes: `src/app/api/story-studio/**` (references/[id], shots/[id] + /keyframe + /render, scenes/[id], episodes/[id] + /status + /render + /beats + /script + /storyboard)
- Join table + RLS: `supabase/migrations/20260612_create_story_studio_tables.sql:119-129, 301-321`
- Types: `src/types/story-studio.ts` (StoryShot, StoryReferenceAsset, StoryScene, BeatSheet, GENERATION_TO_SHOT_STATUS, SHOT/EPISODE caps)
- Project page (toggle host): `src/app/dashboard/story-studio/[projectId]/page.tsx`
- Tabs: `src/components/ui/tabs.tsx`; dynamic-ssr-false precedent: `CarouselEditor.tsx`, `FigmaSlideDisplay.tsx`
- Lift from `feat/ai-flow-node-editor` (via `git show`): `src/components/ai-flow/FlowCanvas.tsx`, `AiFlowContext.tsx`, `nodes/NodeShell.tsx`, `nodes/HandleLabel.tsx`, `nodes/T2VNode.tsx` (pattern); `package.json` `@xyflow/react ^12.10.2`. **Skip** the `ai_workflows` table + executable runtime/orchestrator/topology (nodes call M1 APIs, not an in-graph executor).
- openaihack2 layout idea: `/Users/kenooimh/Documents/AI tests/openaihack2/realtime-creative-studio/convex/graph.ts` (timelineStage/projectKey stage layout)

### Institutional learnings (must respect)
- `docs/solutions/integration-issues/ai-flow-i2v-model-mapping-param-mismatch-url-validation.md` — provider field-name translation at adapter boundary only (M1 already does this; canvas must not leak provider params into node state)
- `docs/solutions/integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md` — use `withAdvisoryLock` row-lease (the render route + new edge position-compute), never `pg_advisory_lock`
- `docs/solutions/database-issues/deduct-credits-dedupe-fk-violation-masked-as-402.md` — 402 only on insufficient-credits; 5xx ≠ requeue (node error contract)
- `docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md` — CAS to a *different* status; typed status unions; abort/monotonic poll
- `docs/solutions/logic-errors/frame-picker-silent-drop-memory-leak-race-condition.md` — exact callback arity; AbortController cleanup on unmount/terminal
- `docs/solutions/integration-issues/supabase-realtime-credit-balance-sync-shared-context.md` — read credits via shared context, not direct queries
- VideoLightbox URL-pinning (CLAUDE.md) — pin video url per shot id, key `<video>` by id
- SSRF+CSP dual allowlist (CLAUDE.md AI-VIDEOS) — shot video previews load from Supabase/known CDNs only
