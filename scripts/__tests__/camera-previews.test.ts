import { describe, expect, it } from 'vitest'
import { clipSettings, updateManifest } from '../studio/camera-previews.mjs'
import manifest from '../../src/lib/studio/camera-previews.json'

describe('camera-previews script', () => {
  it('trims 3 s from 0.5 s by default, and takes valid per-clip overrides', () => {
    expect(clipSettings('whip_pan')).toEqual({ start: 0.5, duration: 3, speed: 1 })
    expect(clipSettings('slow_drift', { slow_drift: { start: 1, duration: 2.5, speed: 1.5 } })).toEqual({ start: 1, duration: 2.5, speed: 1.5 })
    expect(clipSettings('slow_drift', { slow_drift: { duration: 40, speed: 'fast' } })).toEqual({ start: 0.5, duration: 3, speed: 1 })
  })

  it('points converted moves at their WebP and leaves the rest on the still', () => {
    const next = updateManifest(manifest, ['crane_up', 'not_a_move'])
    expect(next.crane_up).toEqual({ still: '/studio/camera/crane_up.jpg', animated: '/studio/camera/crane_up.webp' })
    expect(next.whip_pan).toEqual(manifest.whip_pan)
    expect(next).not.toHaveProperty('not_a_move')
  })

  it('has a tile for every CAMERA_VOCAB move except static', async () => {
    const { CAMERA_VOCAB } = await import('../../src/lib/ai/seedance-prompt-kit')
    expect(Object.keys(manifest).sort()).toEqual(CAMERA_VOCAB.filter(move => move.key !== 'static').map(move => move.key).sort())
  })
})
