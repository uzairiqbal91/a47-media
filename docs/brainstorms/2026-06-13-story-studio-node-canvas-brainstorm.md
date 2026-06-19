# Story Studio — Node-Based Canvas Mode (Brainstorm)

**Date:** 2026-06-13
**Status:** Draft
**References:** unmerged `feat/ai-flow-node-editor` (@xyflow/react), openaihack2
`realtime-creative-studio` (Convex DAG + stage auto-layout), Story Studio M1
(`docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md`)

## What We're Building

A second view for a Story Studio project — a **node-based canvas** that renders the
whole pipeline as a left-to-right graph and lets users *act* on it, as an
alternative to the 6-step wizard. Same project, same Supabase rows; a toggle at
the top switches **Wizard ⇄ Canvas**.

The graph is the data the user already has, made spatial:

```
Idea ──► Beats ──► Scenes/Script ──► Shots (keyframe → clip)
                                        ▲
              References (character/world/style) ──┘  (fan-out: one ref → many shots)
```

**Node types** (derived from existing tables, no new content model):
- `project` (idea + genre) — 1
- `beat` — one per `beat_sheet.beats[]`
- `scene` — one per `story_scenes` (1:1 with beat)
- `shot` — one per `story_shots` (carries keyframe + video status)
- `reference` — one per `story_reference_assets` (shared, fans out to many shots)

**Edges:** beat→scene (1:1), scene→shot (1:many), reference→shot (many-to-many,
labeled by kind), shot→episode-output. Reference fan-out is the signature
visual — you *see* which character/world each shot draws on.

**Fully interactive (v1):** from the nodes the user can generate/regenerate
(references + keyframes), approve keyframes (the credit gate), render shots with
live status, edit prompts/script/beat text inline, and **drag reference→shot
edges to assign references** (writes `story_shot_references`, max 4/shot). Every
wizard action is re-expressed on a node; both surfaces hit the same APIs.

## Why This Approach

- **The data is already a graph.** project→beats→scenes→shots + the reference
  join table *is* a DAG. We render existing rows; we don't build a parallel model.
- **Reuse, not rebuild.** The `feat/ai-flow-node-editor` branch already has the
  @xyflow/react v12 setup (dynamic import `ssr:false`, dark canvas), `NodeShell`
  status UI, `HandleLabel`, the stable-`nodeTypes` + context pattern that avoids
  remounts, and `serialise.ts`. openaihack2 contributes the **deterministic
  stage auto-layout** (`x = margin + stage·step`, `y = row·step + offset`) and
  **labeled-edge semantics**. We lift these; we don't reinvent.
- **Same backend (Supabase).** Nodes are derived from `story_*` rows; live node
  statuses reuse the existing `episodes/[id]/status` poll endpoint and the
  shot/keyframe/render APIs from M1. No second datastore, consistent with the
  M1 decision to keep Convex out.
- **Toggle, not replacement.** Wizard stays the guided "doing" path; canvas is
  the "seeing + power-editing" path. Both read/write the same rows, so they're
  always consistent — no migration, no fork.

## Key Decisions

| Decision | Choice |
|---|---|
| Interactivity | **Fully interactive** — generate, approve, render, edit, all from nodes |
| Placement | **Toggle Wizard ⇄ Canvas** on the same project |
| Layout | **Auto-layout (stage-based) + persisted drag positions** |
| Edge editing | **Yes** — dragging reference→shot edges writes `story_shot_references` (≤4/shot) |
| Backend | **Supabase** (derive graph from existing rows; reuse status poll + M1 APIs) |
| Canvas lib | `@xyflow/react` v12 (lift the ai-flow branch setup) |
| Node UI | Reuse `NodeShell` status rings, `HandleLabel`, stable-`nodeTypes` + context |
| Live status | Reuse the M1 `episodes/[id]/status` poll + monotonic-merge discipline |

## Reusable inventory (from research)

- **Lift wholesale:** @xyflow/react setup (`FlowCanvas`/`AiFlowStudio` dynamic
  import + dark theme), `NodeShell`, `HandleLabel`, context-without-remount
  pattern, `serialise.ts` size-guard.
- **Lift the idea:** openaihack2 `timelineStage` + `projectKey` left-to-right
  auto-layout; labeled edges (`ref-character`, `ref-environment`, `scene`,
  `shots`, `clip`).
- **Don't lift:** the executable-pipeline runtime reducer / `onRunNode` model —
  Story Studio nodes call the real M1 APIs (generate/approve/render), not an
  in-graph executor.

## Out of Scope (v1)

- Convex / realtime multi-client sync (see Open Questions — likely near-future).
- Creating *new* nodes from scratch on the canvas (add a shot/scene exists in the
  wizard; canvas v1 edits/acts on existing nodes + edge reassignment).
- Freeform node types beyond the 5 derived from the schema.
- M2 assembly nodes (audio/captions/stitched episode) — arrive with M2.

## Resolved Questions

1. **Interactivity** → fully interactive (all four actions + edge editing).
2. **Placement** → Wizard⇄Canvas toggle on the same project.
3. **Layout** → auto-layout + persisted positions.
4. **Backend** → Supabase, derive from existing rows.
5. **Edge editing** → yes, reference→shot drag writes `story_shot_references`.
6. **Position persistence** → a nullable `positions jsonb` column on
   `story_episodes` (`{ nodeKey: {x,y} }`); node keys are stable
   (`beat-N`, scene/shot/ref ids); auto-layout fills any node without a saved
   position. No new table.
7. **Bulk actions / concurrency** → per-node actions reuse the **existing M1
   APIs and their guards** (CAS claims, approval gate, advisory-locked render,
   idempotent charge) — already proven safe. **No "render all" on the canvas in
   v1**; the wizard's Step 6 batch covers that. No extra concurrency surface.
8. **Edge-delete semantics** → removing a reference→shot edge only deletes the
   `story_shot_references` join row (detach). It **never** deletes the
   reference asset itself.

## Open Questions

1. **Convex for realtime — near-future, not v1.** *Noted per user:* we may want
   Convex for live multi-client canvas updates (two people on one board, or
   watching renders progress live) soon. v1 uses Supabase + the existing poll;
   the plan should keep the node-status layer thin/swappable so a realtime
   backend can slot in later without reworking the graph view. (No v1 work — a
   forward-design constraint only.)
