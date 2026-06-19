import type {
  Beat, BeatSheet, StoryProject, StoryReferenceAsset, StoryScene, ShotWithMeta,
} from '@/types/story-studio'
import {
  type StoryNode, type StoryEdge, type CanvasPositions,
  nodeKey, refEdgeId,
} from './canvas-types'

// Pure STRUCTURE derivation: rows → nodes/edges with deterministic left-to-right
// stage auto-layout (openaihack2 pattern) + saved-position overlay. This runs on
// STRUCTURAL change only (node set added/removed), never per status poll — live
// status flows separately through StoryCanvasContext. Stable node ids (beats use
// their uuid) keep React Flow from remounting and keep saved positions aligned.

const MARGIN_X = 80
const STAGE_STEP = 360
const MARGIN_Y = 60
const ROW_STEP = 200

// Default size for the resizable image nodes (9:16 portrait media). Compact by
// default; users drag the NodeResizer handles to grow them. Without an explicit
// size these nodes grow to fit the image at full width (~410px tall).
const REFERENCE_SIZE = { width: 192, height: 288 }
const SHOT_SIZE = { width: 192, height: 320 } // taller: room for action buttons

// Stage index per node type (column, left→right).
const STAGE = { project: 0, beat: 1, scene: 2, reference: 3, shot: 4, output: 5 } as const

export interface ShotRefLink { shot_id: string; reference_asset_id: string; position: number }

export interface BuildGraphInput {
  project: Pick<StoryProject, 'id' | 'name' | 'genre' | 'idea_text'>
  beatSheet: BeatSheet | null
  scenes: StoryScene[]
  references: StoryReferenceAsset[]
  shots: ShotWithMeta[]
  shotRefs: ShotRefLink[]
  positions: CanvasPositions | null
}

export interface BuildGraphResult {
  nodes: StoryNode[]
  edges: StoryEdge[]
}

/** Place a node: saved position wins; otherwise deterministic stage/row auto-layout. */
function place(positions: CanvasPositions | null, key: string, stage: number, row: number): { x: number; y: number } {
  const saved = positions?.[key]
  if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return saved
  return { x: MARGIN_X + stage * STAGE_STEP, y: MARGIN_Y + row * ROW_STEP }
}

export function buildGraph(input: BuildGraphInput): BuildGraphResult {
  const { project, beatSheet, scenes, references, shots, shotRefs, positions } = input
  const nodes: StoryNode[] = []
  const edges: StoryEdge[] = []

  // Stage 0 — project (the idea)
  const projectKey = nodeKey.project(project.id)
  nodes.push({
    id: projectKey,
    type: 'project',
    position: place(positions, projectKey, STAGE.project, 0),
    data: { nodeType: 'project', project: project as StoryProject },
  })

  // Stage 1 — beats (ordered by beatNumber); beat→scene edges are 1:1 by scene_number
  const beats: Beat[] = beatSheet?.beats ?? []
  const beatById = new Map<number, Beat>() // by beatNumber, for scene linkage
  beats.forEach((beat, i) => {
    const key = nodeKey.beat(beat.id ?? `n${beat.beatNumber}`)
    beatById.set(beat.beatNumber, beat)
    nodes.push({ id: key, type: 'beat', position: place(positions, key, STAGE.beat, i), data: { nodeType: 'beat', beat } })
    edges.push({ id: `${projectKey}->${key}`, source: projectKey, target: key, data: { kind: 'beat-scene' } })
  })

  // Stage 2 — scenes; scene_number maps 1:1 to a beat
  const sceneByNumber = new Map<number, StoryScene>()
  scenes.forEach((scene, i) => {
    const key = nodeKey.scene(scene.id)
    sceneByNumber.set(scene.scene_number, scene)
    nodes.push({ id: key, type: 'scene', position: place(positions, key, STAGE.scene, i), data: { nodeType: 'scene', scene } })
    const beat = beatById.get(scene.scene_number)
    if (beat) {
      const beatKey = nodeKey.beat(beat.id ?? `n${beat.beatNumber}`)
      edges.push({ id: `${beatKey}->${key}`, source: beatKey, target: key, data: { kind: 'beat-scene' } })
    }
  })

  // Stage 3 — reference assets (shared; fan out to shots)
  references.forEach((reference, i) => {
    const key = nodeKey.reference(reference.id)
    nodes.push({ id: key, type: 'reference', position: place(positions, key, STAGE.reference, i), ...REFERENCE_SIZE, data: { nodeType: 'reference', reference } })
  })

  // Stage 4 — shots; scene→shot edges; reference→shot fan-out edges
  const refById = new Map(references.map(r => [r.id, r]))
  shots.forEach((shot, i) => {
    const key = nodeKey.shot(shot.id)
    nodes.push({
      id: key,
      type: 'shot',
      position: place(positions, key, STAGE.shot, i),
      ...SHOT_SIZE,
      data: { nodeType: 'shot', shotId: shot.id, sceneId: shot.scene_id, shotNumber: shot.shot_number, vinRole: shot.vin_role, durationSec: shot.duration_sec },
    })
    const sceneKey = nodeKey.scene(shot.scene_id)
    edges.push({ id: `${sceneKey}->${key}`, source: sceneKey, target: key, data: { kind: 'scene-shot' } })
  })

  // reference→shot edges (editable: deletable + a distinct dashed/animated style)
  for (const link of shotRefs) {
    const ref = refById.get(link.reference_asset_id)
    if (!ref) continue
    edges.push({
      id: refEdgeId(link.reference_asset_id, link.shot_id),
      source: nodeKey.reference(link.reference_asset_id),
      target: nodeKey.shot(link.shot_id),
      data: { kind: 'reference', refKind: ref.kind },
      deletable: true,
      animated: true,
      style: { stroke: 'var(--primary)', strokeDasharray: '4 3' },
    })
  }

  // Stage 5 — episode output (only once shots exist); shot→output edges
  if (shots.length > 0) {
    const outKey = nodeKey.episodeOutput()
    nodes.push({ id: outKey, type: 'episode-output', position: place(positions, outKey, STAGE.output, 0), data: { nodeType: 'episode-output' } })
    shots.forEach(shot => {
      edges.push({ id: `${nodeKey.shot(shot.id)}->${outKey}`, source: nodeKey.shot(shot.id), target: outKey, data: { kind: 'shot-output' } })
    })
  }

  // structural edges are derived, not user-editable: lock them from deletion
  for (const e of edges) {
    if (e.data?.kind !== 'reference') e.deletable = false
  }

  return { nodes, edges }
}

/** Structural signature: changes only when the node SET changes (not on status polls). */
export function graphStructureSignature(input: BuildGraphInput): string {
  const beats = (input.beatSheet?.beats ?? []).map(b => b.id ?? b.beatNumber).join(',')
  return [
    input.project.id,
    beats,
    input.scenes.map(s => s.id).join(','),
    input.references.map(r => r.id).join(','),
    input.shots.map(s => s.id).join(','),
    input.shotRefs.map(l => `${l.shot_id}:${l.reference_asset_id}`).join(','),
  ].join('|')
}
