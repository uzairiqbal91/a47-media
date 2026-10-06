// @vitest-environment node
/** ENG-1036 — the brand's reel style: read safely at make time, and previewed by the real compositor. */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { loadReelTemplate } from '../reel-brand'
import { brandingFingerprint, renderReelStylePreviews } from '../reel-style-preview'

function kitService(row: unknown, error: unknown = null) {
  return {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error }) }) }) }),
  } as never
}

describe('loadReelTemplate', () => {
  it('reads the brand’s choice', async () => {
    expect(await loadReelTemplate(kitService({ reel_template: 'headline_strip' }), 'kit-1')).toBe('headline_strip')
  })
  it.each([
    ['no kit', null, null],
    ['never chosen', 'kit-1', { reel_template: null }],
    ['an unknown value', 'kit-1', { reel_template: 'cinematic' }],
  ])('falls back to template 1 for %s', async (_why, kitId, row) => {
    expect(await loadReelTemplate(kitService(row), kitId as string | null)).toBe('headline_top')
  })
  it('a failed read is template 1, never a lost video', async () => {
    expect(await loadReelTemplate(kitService(null, { message: 'timeout' }), 'kit-1')).toBe('headline_top')
  })
})

describe('renderReelStylePreviews', () => {
  it('draws all three templates, upright and wide, as 270×480 images in the brand’s colours', async () => {
    const previews = await renderReelStylePreviews({ colors: { groundHex: '#14213d', accentHex: '#fca311', inkHex: '#ffffff' }, fontSource: 'template_default', logo: null, logoSource: 'none' })
    expect(previews.map((p) => p.template)).toEqual(['headline_top', 'headline_strip', 'brand_frame'])
    for (const p of previews) {
      for (const url of [p.portrait, p.landscape]) {
        const meta = await sharp(Buffer.from(url.split(',')[1], 'base64')).metadata()
        expect([meta.width, meta.height]).toEqual([270, 480])
      }
    }
    // The wide preview of template 3 shows the brand's ground colour around the framed clip.
    const { data } = await sharp(Buffer.from(previews[2].landscape.split(',')[1], 'base64')).raw().toBuffer({ resolveWithObject: true })
    expect([data[0], data[1], data[2]]).toEqual([0x14, 0x21, 0x3d])
  }, 60_000)
})

describe('the preview cache', () => {
  it('the same look is drawn once; a different look is drawn again', async () => {
    const look = { colors: { groundHex: '#101010', accentHex: '#ff0000', inkHex: '#ffffff' }, fontSource: 'template_default' as const, logo: null, logoSource: 'none' as const }
    const first = renderReelStylePreviews(look)
    expect(renderReelStylePreviews({ ...look })).toBe(first)
    expect(brandingFingerprint({ ...look, colors: { ...look.colors, accentHex: '#00ff00' } })).not.toBe(brandingFingerprint(look))
    await first
  }, 60_000)
})
