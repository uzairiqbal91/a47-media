import { describe, it, expect } from 'vitest'
import { decideCameraMove, cameraGuidance } from '../emotion'
import { CAMERA_VOCAB } from '@/lib/ai/seedance-prompt-kit'

const bandOf = (key: string) => CAMERA_VOCAB.find(m => m.key === key)?.intensity
const HIGH_BAND = ['whip_pan', 'crash_zoom_in', 'infinite_zoom']

describe('decideCameraMove — still families never go fast at high intensity', () => {
  it('grief @9 → static/slow, never a high-band move (the audited bug)', () => {
    const d = decideCameraMove('crushing devastation', 9, 'negative')!
    expect(d.key).toBe('static')
    expect(bandOf(d.key)).not.toBe('high')
    for (const k of d.alternates) expect(HIGH_BAND).not.toContain(k)
  })
  it('restrained tension @8 → held static', () => {
    const d = decideCameraMove('suffocating tension', 8, 'negative')!
    expect(d.key).toBe('static')
    expect(bandOf(d.key)).not.toBe('high')
  })
  it('tender @8 → a slow push-in (still, intimate)', () => {
    const d = decideCameraMove('tender, intimate', 8, 'positive')!
    expect(d.key).toBe('slow_push_in')
    expect(bandOf(d.key)).toBe('low')
  })
})

describe('decideCameraMove — active families DO scale up at high intensity', () => {
  it('panic @9 → an active move (not static)', () => {
    const d = decideCameraMove('frantic panic', 9, 'negative')!
    expect(d.key).not.toBe('static')
    expect(['whip_pan', 'crash_zoom_in', 'low_tracking']).toContain(d.key)
  })
  it('triumph @10 → a big reveal move, never a crash zoom', () => {
    const d = decideCameraMove('triumphant catharsis', 10, 'positive')!
    expect(['crane_up', 'orbit_cw', 'drone_push_in']).toContain(d.key)
    expect(d.key).not.toBe('crash_zoom_in')
    expect(d.alternates).not.toContain('crash_zoom_in')
  })
})

describe('decideCameraMove — restraint holds the camera even at high intensity', () => {
  it('"simmering vindication" @7 → held slow move, NOT a big crane/orbit', () => {
    const d = decideCameraMove('simmering vindication', 7, 'positive')!
    expect(bandOf(d.key)).toBe('low') // restraint pulls it to the calmest triumph move
    expect(d.key).not.toBe('crane_up')
  })
  it('"seething rage" @9 → still, not an aggressive move', () => {
    const d = decideCameraMove('seething rage', 9, 'negative')!
    expect(bandOf(d.key)).toBe('low')
    expect(HIGH_BAND).not.toContain(d.key)
  })
  it('unrestrained triumph @10 still gets the big reveal (restraint is opt-in)', () => {
    expect(bandOf(decideCameraMove('triumphant catharsis', 10, 'positive')!.key)).not.toBe('low')
  })
})

describe('decideCameraMove — valence gating + backbone fallback', () => {
  it('an ambiguous positive mood is NOT forced to grief (valence gate)', () => {
    // "devastating" is a grief keyword, but on a positive beat it must fall through
    const d = decideCameraMove('devastating satisfaction', 8, 'positive')!
    expect(d.key).not.toBe('static') // not the grief-still result
    expect(bandOf(d.key)).not.toBe('low') // an energetic positive-hi move
  })
  it('no distinct family → arousal backbone: low → static, high → active', () => {
    expect(decideCameraMove('curious', 2, 'neutral')!.key).toBe('static')
    expect(decideCameraMove('curious', 8, 'neutral')!.key).not.toBe('static')
  })
  it('returns null when there is no signal at all', () => {
    expect(decideCameraMove(null, null)).toBeNull()
  })
})

describe('cameraGuidance — prose derived from the single decision', () => {
  it('grief high-intensity prose names stillness, never "aggressive"/"fast, unstable"', () => {
    const line = cameraGuidance('crushing devastation', 9, 'negative')
    expect(line).toContain('static locked-off')
    expect(line).not.toMatch(/aggressive|fast, unstable/)
  })
  it('offers same-family alternates + a static fallback', () => {
    expect(cameraGuidance('triumphant catharsis', 10, 'positive')).toMatch(/also work; or hold static/)
  })
  it('empty string when there is no signal', () => {
    expect(cameraGuidance(null, null)).toBe('')
  })
})
