/**
 * U11 — the shared scene-status serializer: assemblyState derivation (the ONE place `partial_held`
 * lives), verbatim error passthrough, non-terminal transient states, and the partialAccept marker.
 */
import { describe, it, expect } from 'vitest'

import { serializeVideoStatus, deriveAssemblyState } from '@/lib/agent/video/scene-status'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

function sections(): StoryboardSection[] {
  return [
    { title: 'S1', duration: 6, narration: 'one', image_prompt: 'p1', render_status: 'completed', clip_url: 'https://perm/1.mp4', narration_url: 'https://perm/1.wav' },
    { title: 'S2', duration: 5, narration: '', image_prompt: 'p2', render_status: 'failed', clip_url: null, error: 'insufficient credits' },
    { title: 'S3', duration: 4, narration: 'three', image_prompt: 'p3', render_status: 'submitted', clip_url: null },
  ]
}

describe('deriveAssemblyState', () => {
  it.each([
    ['storyboarding', 0, 'draft'],
    [null, 0, 'draft'],
    ['rendering', 0, 'rendering'],
    ['rendered', 0, 'rendered'],
    ['rendered', 2, 'partial_held'],
    ['stitching', 1, 'stitching'],
    ['completed', 0, 'completed'],
    ['failed', 3, 'failed'],
  ] as const)('videoStatus=%s failed=%d → %s', (videoStatus, failedCount, expected) => {
    expect(deriveAssemblyState({ videoStatus, failedCount })).toBe(expected)
  })
})

describe('serializeVideoStatus', () => {
  it('a rendered item with failures is EXPLICITLY partial_held — the model never infers it', () => {
    const view = serializeVideoStatus({
      sections: sections(),
      reviewStatus: 'approved',
      videoStatus: 'rendered',
      videoStage: 'awaiting retry or stitch',
      partialAccept: null,
    })
    expect(view.assemblyState).toBe('partial_held')
    expect(view.counts).toEqual({ completed: 1, failed: 1, pending: 1 })
  })

  it('passes the reconciler error strings through VERBATIM (decision-grade)', () => {
    const view = serializeVideoStatus({ sections: sections(), reviewStatus: 'approved', videoStatus: 'rendered', videoStage: null })
    expect(view.scenes[1].error).toBe('insufficient credits')
    expect(view.scenes[0].error).toBeNull()
  })

  it('a `submitted` scene (transient heal window) stays non-terminal — renderStatus passthrough, counted pending', () => {
    const view = serializeVideoStatus({ sections: sections(), reviewStatus: 'approved', videoStatus: 'rendering', videoStage: null })
    expect(view.scenes[2].renderStatus).toBe('submitted')
    expect(view.scenes[2].clipReady).toBe(false)
    expect(view.counts.pending).toBe(1)
    expect(view.assemblyState).toBe('rendering')
  })

  it('clipReady requires BOTH completed status and a clip URL', () => {
    const secs = sections()
    secs[0] = { ...secs[0], clip_url: null } // completed but URL missing
    const view = serializeVideoStatus({ sections: secs, reviewStatus: 'approved', videoStatus: 'rendered', videoStage: null })
    expect(view.scenes[0].renderStatus).toBe('completed')
    expect(view.scenes[0].clipReady).toBe(false)
    // review F10 — counts mirror the accept-partial partition: a clipless-completed scene is NOT
    // counted completed (it cannot be stitched); it reads as pending while its URL re-syncs.
    expect(view.counts).toEqual({ completed: 0, failed: 1, pending: 2 })
  })

  it('carries the partialAccept marker when present', () => {
    const stamp = { droppedIndexes: [1], acceptedBy: 'human-1', acceptedAt: '2026-07-19T00:00:00Z', via: 'route' as const }
    const view = serializeVideoStatus({
      sections: sections(),
      reviewStatus: 'approved',
      videoStatus: 'stitching',
      videoStage: 'stitching',
      partialAccept: stamp,
    })
    expect(view.partialAccept).toEqual(stamp)
    expect(view.assemblyState).toBe('stitching')
  })

  it('has a stable key set — the parity contract both surfaces emit', () => {
    const view = serializeVideoStatus({ sections: sections(), reviewStatus: 'approved', videoStatus: 'rendered', videoStage: null })
    expect(Object.keys(view).sort()).toEqual(
      ['assemblyState', 'counts', 'partialAccept', 'reviewStatus', 'scenes', 'videoStage', 'videoStatus'].sort(),
    )
    expect(Object.keys(view.scenes[0]).sort()).toEqual(
      ['index', 'title', 'duration', 'renderStatus', 'error', 'clipReady', 'narrationReady', 'clipUrl', 'narrationUrl'].sort(),
    )
  })
})
