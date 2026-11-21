import { describe, expect, it } from 'vitest'

import { photoWindowMovedUsable, type PhotoWindowCheck } from './carousel-photo-window-render'

/** ENG-2239 — which failed windows may still carry the photo where the painter left them. */
const requested = { x0: 0, y0: 0, x1: 1080, y1: 829 }
function check(overrides: { reasons?: string[]; box?: { x0: number; y0: number; x1: number; y1: number } | null; detected?: boolean; requested?: typeof requested[] }): PhotoWindowCheck {
  const box = overrides.box === undefined ? { x0: 0, y0: 756, x1: 1080, y1: 1350 } : overrides.box
  return {
    key: 'magenta',
    prekeyed: true,
    requested: overrides.requested ?? [requested],
    det: { width: 1080, height: 1350, windows: [{ detected: overrides.detected ?? true, bbox: box, matteBox: box }] },
    gate: { usable: false, reasons: overrides.reasons ?? ['window_misplaced'] },
  } as unknown as PhotoWindowCheck
}

describe('photoWindowMovedUsable', () => {
  it('takes a clean window that is only in another place (Design 5, staging: under the copy instead of over it)', () => {
    expect(photoWindowMovedUsable(check({}))).toBe(true)
  })

  it('refuses any other failure alongside the place: not solid, stray key, or not found', () => {
    expect(photoWindowMovedUsable(check({ reasons: ['window_misplaced', 'window_not_solid'] }))).toBe(false)
    expect(photoWindowMovedUsable(check({ reasons: ['window_misplaced', 'stray_key'] }))).toBe(false)
    expect(photoWindowMovedUsable(check({ reasons: ['window_not_found'], detected: false, box: null }))).toBe(false)
  })

  it('refuses a window too small to carry the photo', () => {
    expect(photoWindowMovedUsable(check({ box: { x0: 700, y0: 1100, x1: 1080, y1: 1350 } }))).toBe(false)
  })

  it('refuses when the style set asked for several windows', () => {
    expect(photoWindowMovedUsable(check({ requested: [requested, { x0: 400, y0: 400, x1: 700, y1: 800 }] }))).toBe(false)
  })
})
