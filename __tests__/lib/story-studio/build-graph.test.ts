/**
 * Tests for `buildGraph` + `graphStructureSignature`
 * (`src/lib/story-studio/build-graph.ts`).
 *
 * Pins the rows→graph mapping the canvas depends on: node set per pipeline
 * stage, structural edges (beat→scene 1:1, scene→shot, shot→output), the
 * reference→shot fan-out (many-to-many, editable+styled), saved-position
 * overlay vs auto-layout, and the structural signature that gates memoization
 * (must NOT change on a status-only update).
 */
import { describe, it, expect } from 'vitest'
import { buildGraph, graphStructureSignature, type BuildGraphInput } from '@/lib/story-studio/build-graph'
import type { ShotWithMeta, StoryReferenceAsset, StoryScene } from '@/types/story-studio'

const project = { id: 'p1', name: 'Cat food', genre: 'ugc_ad' as const, idea_text: 'a cat reviews food' }

const beatSheet = {
  digest: 'd',
  beats: [
    { id: 'b1', beatNumber: 1, title: 'Hook', summary: 's', vinRole: 'open_loop' as const, emotionalIntensity: 6, durationSec: 4 },
    { id: 'b2', beatNumber: 2, title: 'Payoff', summary: 's', vinRole: 'payoff' as const, emotionalIntensity: 9, durationSec: 5 },
  ],
}

const scenes: StoryScene[] = [
  { id: 'sc1', episode_id: 'e1', scene_number: 1, description: 'kitchen', script_text: 'hi', stale: false, narration_audio_url: null, narration_status: 'none' },
  { id: 'sc2', episode_id: 'e1', scene_number: 2, description: 'bowl', script_text: 'yum', stale: false, narration_audio_url: null, narration_status: 'none' },
]

const references: StoryReferenceAsset[] = [
  { id: 'r1', project_id: 'p1', kind: 'character', name: 'WHISKERS', description: 'cat', image_url: 'u', status: 'ready' },
  { id: 'r2', project_id: 'p1', kind: 'environment', name: 'KITCHEN', description: 'room', image_url: 'u', status: 'ready' },
]

function shot(id: string, sceneId: string, n: number): ShotWithMeta {
  return {
    id, scene_id: sceneId, episode_id: 'e1', shot_number: n, vin_role: 'open_loop',
    duration_sec: 5, image_prompt: 'p', video_prompt: 'v', keyframe_url: null,
    keyframe_status: 'none', video_generation_id: null, video_status: 'none',
    video_url: null, stale: false, error_message: null, copyright_refined: false, continuity_anchor: true, motion_board_url: null, motion_board_status: 'none', transition: 'cut', end_image_prompt: null, end_keyframe_url: null, end_keyframe_status: 'none', updated_at: '2026-06-14',
  }
}

const base: BuildGraphInput = {
  project, beatSheet, scenes, references,
  shots: [shot('sh1', 'sc1', 1), shot('sh2', 'sc2', 1)],
  shotRefs: [
    { shot_id: 'sh1', reference_asset_id: 'r1', position: 1 },
    { shot_id: 'sh1', reference_asset_id: 'r2', position: 2 },
    { shot_id: 'sh2', reference_asset_id: 'r1', position: 1 },
  ],
  positions: null,
}

describe('buildGraph — node set', () => {
  it('emits one node per pipeline element + an episode-output node when shots exist', () => {
    const { nodes } = buildGraph(base)
    const types = nodes.map(n => n.data.nodeType).sort()
    // 1 project + 2 beats + 2 scenes + 2 references + 2 shots + 1 output = 10
    expect(nodes.length).toBe(10)
    expect(types.filter(t => t === 'beat').length).toBe(2)
    expect(types.filter(t => t === 'shot').length).toBe(2)
    expect(types).toContain('episode-output')
  })

  it('uses stable beat uuid in the node id (not positional index)', () => {
    const { nodes } = buildGraph(base)
    expect(nodes.find(n => n.id === 'beat:b1')).toBeTruthy()
    expect(nodes.find(n => n.id === 'beat:b2')).toBeTruthy()
  })

  it('omits the episode-output node when there are no shots', () => {
    const { nodes } = buildGraph({ ...base, shots: [], shotRefs: [] })
    expect(nodes.some(n => n.data.nodeType === 'episode-output')).toBe(false)
  })
})

describe('buildGraph — edges', () => {
  it('links beat→scene 1:1 by scene_number, scene→shot, and shot→output', () => {
    const { edges } = buildGraph(base)
    expect(edges.some(e => e.source === 'beat:b1' && e.target === 'scene:sc1')).toBe(true)
    expect(edges.some(e => e.source === 'scene:sc1' && e.target === 'shot:sh1')).toBe(true)
    expect(edges.some(e => e.source === 'shot:sh1' && e.target === 'episode-output')).toBe(true)
  })

  it('draws reference→shot fan-out edges (editable + styled), structural edges locked', () => {
    const { edges } = buildGraph(base)
    const refEdges = edges.filter(e => e.data?.kind === 'reference')
    expect(refEdges.length).toBe(3) // r1→sh1, r2→sh1, r1→sh2
    expect(refEdges.every(e => e.deletable === true && e.animated === true)).toBe(true)
    // r1 fans out to BOTH shots
    expect(refEdges.filter(e => e.source === 'reference:r1').length).toBe(2)
    // structural edges are not deletable
    expect(edges.filter(e => e.data?.kind !== 'reference').every(e => e.deletable === false)).toBe(true)
  })

  it('skips a reference→shot link whose reference asset is missing', () => {
    const { edges } = buildGraph({ ...base, shotRefs: [...base.shotRefs, { shot_id: 'sh1', reference_asset_id: 'ghost', position: 3 }] })
    expect(edges.some(e => e.target === 'shot:sh1' && e.source === 'reference:ghost')).toBe(false)
  })
})

describe('buildGraph — positions', () => {
  it('uses a saved position when present, auto-layout otherwise', () => {
    const { nodes } = buildGraph({ ...base, positions: { 'shot:sh1': { x: 999, y: 888 } } })
    expect(nodes.find(n => n.id === 'shot:sh1')!.position).toEqual({ x: 999, y: 888 })
    // a node without a saved key still gets a finite auto-layout position
    const sh2 = nodes.find(n => n.id === 'shot:sh2')!
    expect(Number.isFinite(sh2.position.x) && Number.isFinite(sh2.position.y)).toBe(true)
  })

  it('ignores an orphan saved key (no matching node) without crashing', () => {
    const { nodes } = buildGraph({ ...base, positions: { 'shot:deleted-long-ago': { x: 1, y: 2 } } })
    expect(nodes.length).toBe(10)
  })
})

describe('graphStructureSignature', () => {
  it('is identical across a status-only change (shot ids unchanged)', () => {
    const before = graphStructureSignature(base)
    const renderedShots = base.shots.map(s => ({ ...s, video_status: 'completed' as const, video_url: 'x' }))
    const after = graphStructureSignature({ ...base, shots: renderedShots })
    expect(after).toBe(before) // poll must NOT trigger a structural rebuild
  })

  it('changes when a reference→shot link is added (structural)', () => {
    const before = graphStructureSignature(base)
    const after = graphStructureSignature({ ...base, shotRefs: [...base.shotRefs, { shot_id: 'sh2', reference_asset_id: 'r2', position: 2 }] })
    expect(after).not.toBe(before)
  })

  it('changes when a shot is added', () => {
    const before = graphStructureSignature(base)
    const after = graphStructureSignature({ ...base, shots: [...base.shots, shot('sh3', 'sc2', 2)] })
    expect(after).not.toBe(before)
  })
})
