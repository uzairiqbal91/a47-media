import JSZip from 'jszip'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { createSafeCarouselAssetResolver, exportEditableCarouselPptx } from './export-editable-carousel-pptx'
import { parseEditableCarouselDocument } from './editable-carousel-manifest'

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const document = parseEditableCarouselDocument({
  documentVersion: 1,
  classification: 'layered',
  reasonCodes: [],
  warnings: [],
  slides: [{
    manifestVersion: 1,
    revision: 1,
    canvas: { width: 1080, height: 1350, background: '#09080a' },
    provenance: { fixture: 'test', sourceVariantId: 'variant-1', sourceMethod: 'ai_reference' },
    elements: [
      { id: 'photo', name: 'Content photo', type: 'image', src: 'photo', box: { x: 0, y: 0, width: 1, height: .65 }, zIndex: 0, locked: false, origin: 'operator', warnings: [], fit: 'cover', objectPosition: '50% 50%', alt: 'Photo' },
      { id: 'panel', name: 'Lower panel', type: 'rectangle', box: { x: 0, y: .65, width: 1, height: .35 }, zIndex: 1, locked: false, origin: 'operator', warnings: [], fill: '#09080a', borderRadiusPx: 0 },
      { id: 'date', name: 'Date badge', type: 'text', box: { x: .08, y: .65, width: .2, height: .05 }, zIndex: 2, locked: false, origin: 'operator', warnings: [], text: '5 Ogos 2026', spans: [], color: '#ffffff', fontFamily: 'Montserrat', fontSizePx: 24, fontWeight: 700, lineHeight: 1, align: 'center', paddingPx: 4, background: '#c33436', borderRadiusPx: 0, maxLines: 1 },
      { id: 'headline', name: 'Headline', type: 'text', box: { x: .08, y: .72, width: .84, height: .2 }, zIndex: 3, locked: false, origin: 'operator', warnings: [], text: 'Loke Steps Down', spans: [{ text: 'Loke ' }, { text: 'Steps Down', color: '#c33436' }], color: '#ffffff', fontFamily: 'Montserrat', fontSizePx: 64, fontWeight: 700, lineHeight: 1.05, align: 'left', paddingPx: 0, borderRadiusPx: 0, maxLines: 3 },
      { id: 'logo', name: 'Workspace primary logo', type: 'image', src: 'logo', box: { x: .82, y: .04, width: .14, height: .12 }, zIndex: 4, locked: false, origin: 'operator', warnings: [], fit: 'contain', objectPosition: '50% 50%', alt: 'Logo' },
    ],
  }],
})

describe('exportEditableCarouselPptx', () => {
  it('writes separate named image, shape, and rich-text objects', async () => {
    const buffer = await exportEditableCarouselPptx({ document, resolveAsset: async () => image })
    expect(buffer.subarray(0, 2).toString()).toBe('PK')
    const zip = await JSZip.loadAsync(buffer)
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
    expect(xml).toContain('Content photo')
    expect(xml).toContain('Lower panel')
    expect(xml).toContain('Headline')
    expect(xml).toContain('Date badge shape')
    expect(xml).toContain('Date badge')
    expect(xml).toContain('Workspace primary logo')
    expect(xml).toContain('Loke ')
    expect(xml).toContain('Steps Down')
    expect(xml).toContain('sz="3413"')
    expect((xml.match(/<p:pic>/g) ?? []).length).toBe(2)
    expect((xml.match(/<p:sp>/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('bakes contain padding into logos instead of relying on Canva-incompatible crop metadata', async () => {
    const buffer = await exportEditableCarouselPptx({ document, resolveAsset: async () => image })
    const zip = await JSZip.loadAsync(buffer)
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
    const logoXml = xml.match(/<p:pic>[\s\S]*?<\/p:pic>/g)
      ?.find((picture) => picture.includes('name="Workspace primary logo"'))
    expect(logoXml).toBeTruthy()
    expect(logoXml).not.toContain('<a:srcRect')

    const media = Object.keys(zip.files).filter((path) => path.startsWith('ppt/media/') && !path.endsWith('/'))
    const dimensions = await Promise.all(media.map(async (path) => {
      const bytes = await zip.file(path)!.async('nodebuffer')
      return sharp(bytes).metadata()
    }))
    expect(dimensions).toContainEqual(expect.objectContaining({ width: 1120, height: 1200 }))
  })

  it('preserves three-slide order and separate editable objects per page', async () => {
    const slides = Array.from({ length: 3 }, (_, index) => ({
      ...document.slides[0],
      provenance: { ...document.slides[0].provenance, sourceVariantId: `variant-${index + 1}` },
      elements: document.slides[0].elements.map((element) => element.type === 'text' && element.id === 'headline'
        ? { ...element, id: `headline-${index + 1}`, name: `Headline ${index + 1}`, text: `Page ${index + 1}`, spans: [{ text: `Page ${index + 1}` }] }
        : { ...element, id: `${element.id}-${index + 1}` }),
    }))
    const resolveAsset = vi.fn(async () => image)
    const buffer = await exportEditableCarouselPptx({
      document: { ...document, slides },
      resolveAsset,
    })
    const zip = await JSZip.loadAsync(buffer)
    for (let page = 1; page <= 3; page += 1) {
      const xml = await zip.file(`ppt/slides/slide${page}.xml`)!.async('string')
      expect(xml).toContain(`Headline ${page}`)
      expect(xml).toContain(`Page ${page}`)
      expect(xml).toContain('Content photo')
      expect(xml).toContain('Workspace primary logo')
      expect((xml.match(/<p:pic>/g) ?? []).length).toBe(2)
    }
    expect(resolveAsset).toHaveBeenCalledTimes(2)
  })

  it('validates inline assets and safely rasterizes SVG logos', async () => {
    const resolveAsset = createSafeCarouselAssetResolver()
    await expect(resolveAsset('data:image/png;base64,bm90IGFuIGltYWdl')).rejects.toThrow('not a valid image')
    await expect(resolveAsset('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCI+PHJlY3Qgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiBmaWxsPSJyZWQiLz48L3N2Zz4='))
      .resolves.toMatch(/^data:image\/png;base64,/)
    await expect(resolveAsset('data:image/svg+xml;base64,PHN2Zz48aW1hZ2UgaHJlZj0iaHR0cHM6Ly9ldmlsLmV4YW1wbGUvYS5wbmciLz48L3N2Zz4='))
      .rejects.toThrow('not a valid image')
  })
})
