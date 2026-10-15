import { describe, expect, it, vi } from 'vitest'

import { brandStylesSummary, carouselStyleName, loadVideoStyleNames } from '@/lib/clients/brand-setup-summary'

describe('ENG-1332 — the Styles card summary', () => {
  it('names a chosen set, says "Picked pictures" for a hand-picked selection, and null for the house style', () => {
    expect(carouselStyleName({ style_reference_kind: 'reference_set', style_reference_set_name: 'Aurum Story', style_reference_asset_ids: ['a'] } as never)).toBe('Aurum Story')
    expect(carouselStyleName({ style_reference_kind: 'reference_set', style_reference_asset_ids: ['a'] } as never)).toBe('Picked pictures')
    expect(carouselStyleName({ style_reference_kind: 'complete_carousel', style_reference_asset_ids: ['a', 'b'] } as never)).toBe('Picked pictures')
    expect(carouselStyleName({ style_reference_asset_ids: [] } as never)).toBeNull()
    expect(carouselStyleName(null)).toBeNull()
  })

  it('reads both video styles the way the makers do, and is null (never a guess) when a read fails', async () => {
    const resolve = vi.fn(async (_s: unknown, _w: string, format: string) => ({ name: format === 'reel' ? 'Evolving AI reel' : 'Cream editorial' }))
    expect(await loadVideoStyleNames({} as never, 'ws-1', { resolve: resolve as never })).toEqual({ reel: 'Evolving AI reel', videoCarousel: 'Cream editorial' })
    expect(resolve.mock.calls.map((c) => c[3])).toEqual([null, null])
    const failing = vi.fn(async () => { throw new Error('down') })
    expect(await loadVideoStyleNames({} as never, 'ws-1', { resolve: failing as never })).toBeNull()
  })

  it('a failed video read makes the whole summary null, so the card says it could not check', () => {
    expect(brandStylesSummary(null, null)).toBeNull()
    expect(brandStylesSummary({ reel: 'R', videoCarousel: 'V' }, null)).toEqual({ carousel: null, reel: 'R', videoCarousel: 'V' })
  })
})
