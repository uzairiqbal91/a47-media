/**
 * @vitest-environment node
 *
 * ENG-2204 — a catalogue font burns into ad captions from its static Bold face. The variable file
 * libass was handed before is not used by it (19 Nov: Libre Franklin came out as the default sans).
 */
import { describe, expect, it } from 'vitest'
import { captionFontFor } from '@/lib/ads/ad-caption-brand'
import { catalogStaticFace } from '@/lib/brand/catalog-static-face'

const ttf = (bytes: string) => `data:font/ttf;base64,${Buffer.from(bytes).toString('base64')}`

describe('captionFontFor (ENG-2204)', () => {
  it('a catalogue font uses its static Bold face, named as the family', () => {
    const font = captionFontFor({ family: 'Overpass', dataUrl: ttf('variable bytes'), source: 'system_catalog', variable: true })
    expect(font?.family).toBe('Overpass')
    expect(font?.fileName).toBe('brand.ttf')
    expect(font?.bytes.equals(catalogStaticFace('Overpass', 700)!.bytes)).toBe(true)
  })

  it('a catalogue font with no static face keeps the default caption face', () => {
    expect(captionFontFor({ family: 'Brandon Grotesque', dataUrl: ttf('x'), source: 'system_catalog', variable: true })).toBeNull()
  })

  it('an uploaded TTF is used as before; a woff upload is not', () => {
    const upload = captionFontFor({ family: 'Brand Sans', dataUrl: ttf('static upload'), source: 'workspace_upload', variable: false })
    expect(upload?.bytes.toString()).toBe('static upload')
    expect(captionFontFor({ family: 'Brand Sans', dataUrl: 'data:font/woff2;base64,AAAA', source: 'workspace_upload', variable: false })).toBeNull()
  })
})
