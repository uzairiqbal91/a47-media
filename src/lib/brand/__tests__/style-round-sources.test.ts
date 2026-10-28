// @vitest-environment node
/**
 * ENG-1760 — what the full spread reads: the example's own colours, and whether the brand has a
 * usual layout of its own.
 */
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

const { analyseReferenceSlide } = vi.hoisted(() => ({ analyseReferenceSlide: vi.fn() }))
vi.mock('@/lib/content/eval/carousel-reference-analysis', async (orig) => ({ ...(await orig<typeof import('@/lib/content/eval/carousel-reference-analysis')>()), analyseReferenceSlide }))

import { headlineBoxOf } from '../style-generation-plan'
import { brandLayoutOf, exampleAccentOf, exampleColoursOf } from '../style-round-sources'

/** A 1080 × 1440 cover: a page colour, dark headline bars at the bottom, and an optional coloured block. */
async function cover(page: string, words: string, block?: string): Promise<Buffer> {
  const bars = Array.from({ length: 8 }, (_, i) => `<rect x="${90 + i * 110}" y="1020" width="80" height="120" fill="${words}"/>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440"><rect width="1080" height="1440" fill="${page}"/>${block ? `<rect x="80" y="200" width="300" height="160" fill="${block}"/>` : ''}${bars}</svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}
const layout = {
  position: 1,
  slideClass: 'cover' as const,
  parts: [
    { role: 'body', box: { x: 0.18, y: 0.07, width: 0.48, height: 0.05 } },
    { role: 'headline', box: { x: 0.07, y: 0.69, width: 0.86, height: 0.12 } },
  ],
}

describe('headlineBoxOf', () => {
  it('takes the headline, else the biggest block of text', () => {
    expect(headlineBoxOf(layout)?.y).toBe(0.69)
    expect(headlineBoxOf({ ...layout, parts: layout.parts.map((part) => ({ ...part, role: 'body' })) })?.y).toBe(0.69)
    expect(headlineBoxOf(undefined)).toBeNull()
  })

  it('takes the biggest headline when the byline above it is read as a headline too', () => {
    const both = { ...layout, parts: [{ role: 'headline', box: { x: 0.178, y: 0.071, width: 0.49, height: 0.054 } }, { role: 'headline', box: { x: 0.081, y: 0.708, width: 0.826, height: 0.21 } }] }
    expect(headlineBoxOf(both)?.y).toBe(0.708)
  })
})

describe('the example\'s own colours', () => {
  it('reads the words\' colour on the page and a highlight colour', async () => {
    const colours = await exampleColoursOf(await cover('#e8e8e8', '#151515', '#ff5a1f'), layout)
    expect(colours.text).toMatch(/^#1[0-9a-f]1[0-9a-f]1[0-9a-f]$/)
    expect(colours.accent).not.toBeNull()
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(colours.accent!.slice(i, i + 2), 16))
    expect(r).toBeGreaterThan(200)
    expect(b).toBeLessThan(80)
    expect(g).toBeLessThan(140)
  })

  it('never takes a colour inside the cover\'s photo as its highlight', async () => {
    const png = await cover('#e8e8e8', '#151515', '#2f8fff')
    const photo = { x: 80 / 1080, y: 200 / 1440, width: 300 / 1080, height: 160 / 1440 }
    expect(await exampleAccentOf(png, '#e8e8e8', '#151515')).not.toBeNull()
    expect(await exampleAccentOf(png, '#e8e8e8', '#151515', [photo])).toBeNull()
  })

  it('finds no highlight on a cover in greys', async () => {
    expect(await exampleAccentOf(await cover('#e8e8e8', '#151515'), '#e8e8e8', '#151515')).toBeNull()
  })
})

describe('brandLayoutOf', () => {
  const service = (identity: unknown) => ({
    from: () => {
      const chain: Record<string, unknown> = {}
      for (const op of ['select', 'eq', 'in']) chain[op] = () => chain
      chain.maybeSingle = async () => ({ data: { visual_identity: identity }, error: null })
      return chain
    },
  })
  const input = { workspaceId: 'ws', brandKitId: 'kit', roundId: 'round', exampleAssetIds: ['example-1', 'example-2'], brandColours: ['#ffffff'] }

  it('leaves out a slide whose reading failed, so its old words never reach the painter', async () => {
    const png = await cover('#ffffff', '#111111')
    const uploads: string[] = []
    const full = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        for (const op of ['select', 'eq', 'in']) chain[op] = () => chain
        chain.maybeSingle = async () => ({ data: { visual_identity: { style_reference_asset_ids: ['brand-1', 'brand-2'] } }, error: null })
        chain.then = (resolve: (value: unknown) => void) => resolve({ data: table === 'brand_kit_assets' ? [{ id: 'brand-1', storage_path: 'p/1.png' }, { id: 'brand-2', storage_path: 'p/2.png' }] : [], error: null })
        return chain
      },
      storage: { from: () => ({
        download: async () => ({ data: new Blob([new Uint8Array(png)]) }),
        upload: async (path: string) => { uploads.push(path); return { error: null } },
      }) },
    }
    analyseReferenceSlide
      .mockResolvedValueOnce({ status: 'analysis_failed', components: [] })
      .mockResolvedValueOnce({ status: 'analysed', components: [{ role: 'headline', box: { x: 0.1, y: 0.7, width: 0.8, height: 0.1 } }, { role: 'media', box: { x: 0, y: 0, width: 1, height: 0.5 } }] })
    const brand = await brandLayoutOf(full as never, input)
    expect(brand?.layout).toHaveLength(1)
    expect(brand?.layout[0]).toMatchObject({ slideClass: 'cover', parts: [{ role: 'headline' }, { role: 'media' }] })
    expect(uploads).toEqual(['ws/kit/style-sets/round/brand-grey/1.png'])
    expect(brand?.keep[0]).toBe('Cover: headline at the bottom, a photo filling most of the slide.')
  })

  it('has nothing to offer without a chosen style, or when the chosen style is the example itself', async () => {
    expect(await brandLayoutOf(service({}) as never, input)).toBeNull()
    expect(await brandLayoutOf(service({ style_reference_asset_ids: [] }) as never, input)).toBeNull()
    expect(await brandLayoutOf(service({ style_reference_asset_ids: ['example-1'] }) as never, input)).toBeNull()
  })
})
