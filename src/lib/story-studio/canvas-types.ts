import type { Node, Edge } from '@xyflow/react'
import type {
  Beat, KeyframeStatus, ShotVideoStatus,
  StoryProject, StoryReferenceAsset, StoryScene, StoryShot,
} from '@/types/story-studio'

// ============================================================
// Story Studio canvas — shared type contracts.
// Ported patterns from feat/ai-flow-node-editor (runtime map, NodeShell), but
// typed for Story Studio's richer state. See
// docs/plans/2026-06-13-feat-story-studio-node-canvas-plan.md (Type Contracts).
// ============================================================

// ── 1. Shot reducer — one exhaustive action union (replaces ad-hoc setters) ──
export type ShotAction =
  | { type: 'enqueue'; shotId: string }                 // clears uiError, optimistic queued
  | { type: 'terminal'; shotId: string; error: string } // 402/500 → pins video_status:'none'+uiError
  | { type: 'mergePoll'; shots: StoryShot[] }           // monotonic merge from the status poll

// Client-writable shot fields only — never server-owned status/storage columns.
export type LocalShotPatch =
  | { uiError: string | undefined }
  | { video_status: Extract<ShotVideoStatus, 'none' | 'queued'>; uiError?: string | undefined }

// ── 2. Status-map value (richer than ai-flow's 4-state NodeRuntime) ──
// Carries the client-editable shot fields (prompts, duration) too, so the node
// face + inspector update live on edit without a structural graph rebuild.
export interface ShotRuntime {
  keyframeStatus: KeyframeStatus
  videoStatus: ShotVideoStatus
  stale: boolean
  keyframeUrl: string | null
  videoUrl: string | null
  imagePrompt: string | null
  videoPrompt: string | null
  durationSec: number
  motionBoardUrl: string | null
  uiError?: string
}
/** Delivered via StoryCanvasContext, keyed by shotId — deep ShotNode reads. */
export type StoryStatusMap = Map<string, ShotRuntime>

// Compact reference info attached to a shot (for the node-face thumbnail strip
// and the inspector's attached-references list). Keyed by shotId.
export interface RefThumb {
  id: string
  name: string
  kind: StoryReferenceAsset['kind']
  imageUrl: string | null
}
export type ShotReferenceMap = Map<string, RefThumb[]>

// Monotonic merge order: a shot never moves backward from a poll. completed and
// failed are DISTINCT ranks so a completed→failed flip is permitted (terminal
// is not sticky), while none/queued/rendering can't regress.
export const STATUS_RANK: Record<ShotVideoStatus, number> = {
  none: 0,
  queued: 1,
  rendering: 2,
  completed: 3,
  failed: 4,
}

// ── 3. Node data — ShotNode.data carries only structural identity ──
export type StoryNodeData =
  | { nodeType: 'project'; project: StoryProject }
  | { nodeType: 'beat'; beat: Beat }
  | { nodeType: 'scene'; scene: StoryScene }
  | { nodeType: 'reference'; reference: StoryReferenceAsset }
  | { nodeType: 'shot'; shotId: string; sceneId: string; shotNumber: number; vinRole: StoryShot['vin_role']; durationSec: number }
  | { nodeType: 'episode-output' }

export type StoryNodeType = StoryNodeData['nodeType']
export type StoryNode = Node<StoryNodeData>

// Edge kinds: only 'reference' is user-writable; the rest are derived/structural.
export type StoryEdgeKind = 'beat-scene' | 'scene-shot' | 'reference' | 'shot-output'
export type StoryEdge = Edge<{ kind: StoryEdgeKind; refKind?: StoryReferenceAsset['kind'] }>

// ── 4. Reference→shot edge lifecycle (grace counter lives in the state) ──
export type EdgeState =
  | { kind: 'confirmed' }
  | { kind: 'pending_add'; since: number }
  | { kind: 'pending_remove'; since: number }
  | { kind: 'reverting' }

// Stable node-key helpers (also the position-jsonb keys).
export const nodeKey = {
  project: (id: string) => `project:${id}`,
  beat: (beatId: string) => `beat:${beatId}`,
  scene: (id: string) => `scene:${id}`,
  reference: (id: string) => `reference:${id}`,
  shot: (id: string) => `shot:${id}`,
  episodeOutput: () => 'episode-output',
} as const

/** reference→shot edge id: source=reference node, target=shot node. Reconcile off these, never by string-split. */
export const refEdgeId = (refId: string, shotId: string) => `${nodeKey.reference(refId)}->${nodeKey.shot(shotId)}`

export type CanvasPositions = Record<string, { x: number; y: number }>
