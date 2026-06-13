/**
 * Tests for canvas-type invariants (`src/lib/story-studio/canvas-types.ts`)
 * and `ensureBeatIds` (`src/types/story-studio.ts`).
 *
 * STATUS_RANK must be monotonic for the poll merge (none<queued<rendering<
 * terminal) AND give completed/failed DISTINCT ranks (a completed→failed flip
 * is permitted; the wizard's old map ranked both 3, masking that). nodeKey /
 * refEdgeId must round-trip the ids the reconciler keys off.
 */
import { describe, it, expect } from 'vitest'
import { STATUS_RANK, nodeKey, refEdgeId } from '@/lib/story-studio/canvas-types'
import { ensureBeatIds } from '@/types/story-studio'

describe('STATUS_RANK', () => {
  it('orders none < queued < rendering < terminal', () => {
    expect(STATUS_RANK.none).toBeLessThan(STATUS_RANK.queued)
    expect(STATUS_RANK.queued).toBeLessThan(STATUS_RANK.rendering)
    expect(STATUS_RANK.rendering).toBeLessThan(STATUS_RANK.completed)
  })

  it('gives completed and failed DISTINCT ranks (terminal flip not blocked)', () => {
    expect(STATUS_RANK.completed).not.toBe(STATUS_RANK.failed)
  })
})

describe('nodeKey / refEdgeId', () => {
  it('builds stable prefixed keys', () => {
    expect(nodeKey.shot('abc')).toBe('shot:abc')
    expect(nodeKey.reference('xyz')).toBe('reference:xyz')
    expect(nodeKey.episodeOutput()).toBe('episode-output')
  })

  it('refEdgeId composes reference + shot node keys', () => {
    expect(refEdgeId('r1', 's1')).toBe('reference:r1->shot:s1')
  })
})

describe('ensureBeatIds', () => {
  it('backfills uuids only on beats that lack one, preserving existing ids', () => {
    const sheet = {
      digest: 'd',
      beats: [
        { id: 'keep-me', beatNumber: 1, title: 't', summary: 's', vinRole: 'open_loop' as const, emotionalIntensity: 5, durationSec: 5 },
        { beatNumber: 2, title: 't', summary: 's', vinRole: 'payoff' as const, emotionalIntensity: 5, durationSec: 5 },
      ],
    }
    const out = ensureBeatIds(sheet)
    expect(out.beats[0].id).toBe('keep-me')
    expect(out.beats[1].id).toMatch(/^[0-9a-f-]{36}$/i)
  })
})
