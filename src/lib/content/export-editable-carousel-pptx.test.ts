import JSZip from 'jszip'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import {
  CarouselAssetResolutionError,
  CarouselAssetValidationError,
  createSafeCarouselAssetResolver,
  createWorkspaceCarouselAssetResolver,
  exportEditableCarouselPptx,
  parseBase64DataImage,
  validateEditableCarouselAssets,
} from './export-editable-carousel-pptx'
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
  it('exports a hidden reference image with full transparency', async () => {
    const hiddenReference = parseEditableCarouselDocument({
      ...document,
      slides: [{
        ...document.slides[0],
        elements: [{
          id: 'reference', name: 'Original stylized headline', type: 'image', src: 'reference',
          box: { x: 0.1, y: 0.1, width: 0.8, height: 0.2 }, zIndex: 4, locked: false,
          visibility: 'hidden', origin: 'detected', warnings: [], fit: 'fill',
          objectPosition: '50% 50%', alt: 'Original headline',
        }],
      }],
    })
    const buffer = await exportEditableCarouselPptx({ document: hiddenReference, resolveAsset: async () => image })
    const zip = await JSZip.loadAsync(buffer)
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
    expect(xml).toContain('Original stylized headline')
    expect(xml).toContain('<a:alphaModFix amt="0"/>')
  })

  it('writes an outlined native shape for Canva imports', async () => {
    const outlined = parseEditableCarouselDocument({
      ...document,
      slides: [{
        ...document.slides[0],
        elements: [{
          id: 'pill', name: 'Date pill', type: 'rectangle',
          box: { x: 0.08, y: 0.08, width: 0.28, height: 0.055 }, zIndex: 1,
          locked: false, origin: 'detected', warnings: [], strokeColor: '#e6bd32',
          strokeWidthPx: 3, borderRadiusPx: 28,
        }],
      }],
    })
    const buffer = await exportEditableCarouselPptx({ document: outlined, resolveAsset: async () => image })
    const zip = await JSZip.loadAsync(buffer)
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
    expect(xml).toContain('E6BD32')
    expect(xml).toContain('Date pill')
    expect(xml).toMatch(/<a:gd name="adj" fmla="val \d+"\/>/)
  })

  it('preserves an alpha-matted Primary media layer in the embedded PPTX asset', async () => {
    const alphaPng = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40" fill="#1769d2"/></svg>') }])
      .png()
      .toBuffer()
    const alphaDocument = parseEditableCarouselDocument({
      ...document,
      slides: [{
        ...document.slides[0],
        elements: [{
          id: 'primary-media', name: 'Primary media', type: 'image', src: 'alpha-media',
          box: { x: 0.2, y: 0.2, width: 0.6, height: 0.48 }, zIndex: 10, locked: false,
          origin: 'detected', warnings: [], fit: 'contain', objectPosition: '50% 50%', alt: 'Cutout',
        }],
      }],
    })
    const buffer = await exportEditableCarouselPptx({
      document: alphaDocument,
      resolveAsset: async () => `data:image/png;base64,${alphaPng.toString('base64')}`,
    })
    const zip = await JSZip.loadAsync(buffer)
    const mediaPath = Object.keys(zip.files).find((path) => path.startsWith('ppt/media/') && !path.endsWith('/'))
    expect(mediaPath).toBeTruthy()
    const embedded = await zip.file(mediaPath!)!.async('nodebuffer')
    const metadata = await sharp(embedded).metadata()
    expect(metadata.hasAlpha).toBe(true)
    const stats = await sharp(embedded).ensureAlpha().stats()
    expect(stats.channels[3].min).toBe(0)
    expect(stats.channels[3].max).toBe(255)
  })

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
    // ENG-416: written one notch under the measured fit, so an import-time face substitution
    // cannot push the headline out of its box.
    expect(xml).toContain('sz="3160"')
    expect((xml.match(/<p:pic>/g) ?? []).length).toBe(2)
    expect((xml.match(/<p:sp>/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('keeps a hidden editable fallback in the file with transparent glyphs', async () => {
    const hiddenFallback = parseEditableCarouselDocument({
      ...document,
      slides: [{
        ...document.slides[0],
        elements: document.slides[0].elements.map((element) => element.id === 'headline'
          ? { ...element, name: 'Editable headline fallback', visibility: 'hidden' as const }
          : element),
      }],
    })
    const buffer = await exportEditableCarouselPptx({ document: hiddenFallback, resolveAsset: async () => image })
    const zip = await JSZip.loadAsync(buffer)
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
    const shapes = xml.match(/<p:sp>[\s\S]*?<\/p:sp>/g) ?? []
    const fallbackXml = shapes.find((shape) => shape.includes('name="Editable headline fallback"'))
    const visibleDateXml = shapes.find((shape) => shape.includes('name="Date badge"'))

    expect(fallbackXml).toContain('Loke ')
    expect(fallbackXml).toContain('Steps Down')
    expect(fallbackXml?.match(/<a:rPr[\s\S]*?<\/a:rPr>/g))
      .toEqual(expect.arrayContaining([expect.stringContaining('<a:alpha val="0"/>')]))
    expect(visibleDateXml).toContain('5 Ogos 2026')
    expect(visibleDateXml?.match(/<a:rPr[\s\S]*?<\/a:rPr>/g)?.join('')).not.toContain('<a:alpha val="0"/>')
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

  it('retries transient asset validation failures before marking export unavailable', async () => {
    const resolveAsset = vi.fn()
      .mockRejectedValueOnce(new CarouselAssetResolutionError(
        'external_asset_fetch_failed',
        'Carousel export asset could not be fetched safely',
        true,
      ))
      .mockResolvedValue(image)

    await expect(validateEditableCarouselAssets(document, resolveAsset, {
      concurrency: 1,
      retries: 1,
      retryDelayMs: 0,
    })).resolves.toBeUndefined()
    expect(resolveAsset).toHaveBeenCalledTimes(3)
  })

  it('does not retry permanent asset validation failures', async () => {
    const resolveAsset = vi.fn(async () => {
      throw new CarouselAssetResolutionError('malformed_data_image', 'Carousel export asset data is malformed')
    })

    await expect(validateEditableCarouselAssets(document, resolveAsset, {
      concurrency: 1,
      retries: 2,
      retryDelayMs: 0,
    })).rejects.toMatchObject({
      sourceIndex: 0,
      attempts: 1,
      retryable: false,
    } satisfies Partial<CarouselAssetValidationError>)
    expect(resolveAsset).toHaveBeenCalledTimes(1)
  })

  it('validates assets with bounded concurrency', async () => {
    const imageElement = document.slides[0].elements.find((element) => element.type === 'image')!
    const manyImages = {
      ...document,
      slides: [{
        ...document.slides[0],
        elements: Array.from({ length: 7 }, (_value, index) => ({
          ...imageElement,
          id: `image-${index}`,
          name: `Image ${index}`,
          src: `image-${index}`,
        })),
      }],
    }
    let active = 0
    let maxActive = 0
    const resolveAsset = vi.fn(async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, 5))
      active -= 1
      return image
    })

    await validateEditableCarouselAssets(manyImages, resolveAsset, { concurrency: 3, retries: 0 })
    expect(maxActive).toBeLessThanOrEqual(3)
    expect(resolveAsset).toHaveBeenCalledTimes(7)
  })

  it('refreshes legacy signed logos from the authorized workspace private bucket', async () => {
    const png = Buffer.from(image.split(',')[1], 'base64')
    const download = vi.fn(async () => ({ data: new Blob([png], { type: 'image/png' }), error: null }))
    const serviceClient = { storage: { from: vi.fn(() => ({ download })) } }
    const resolveAsset = createWorkspaceCarouselAssetResolver({
      serviceClient: serviceClient as never,
      workspaceId: 'workspace-1',
      supabaseUrl: 'https://project.supabase.co',
    })
    await expect(resolveAsset(
      'https://project.supabase.co/storage/v1/object/sign/brand-kit-assets/workspace-1/kit/logo.png?token=expired',
    )).resolves.toMatch(/^data:image\/png;base64,/)
    expect(download).toHaveBeenCalledWith('workspace-1/kit/logo.png')
  })

  it('rejects private logo references outside the authorized workspace', async () => {
    const serviceClient = { storage: { from: vi.fn() } }
    const resolveAsset = createWorkspaceCarouselAssetResolver({
      serviceClient: serviceClient as never,
      workspaceId: 'workspace-1',
      supabaseUrl: 'https://project.supabase.co',
    })
    await expect(resolveAsset('a47-brand-asset:workspace-2%2Fkit%2Flogo.png'))
      .rejects.toThrow('private asset is not available')
    await expect(resolveAsset(
      'https://project.supabase.co/storage/v1/object/sign/brand-kit-assets/workspace-2/kit/logo.png?token=valid',
    )).rejects.toThrow('private asset is not available')
    expect(serviceClient.storage.from).not.toHaveBeenCalled()
  })

  it('ENG-979 — a logo the operator attached in chat is read from the chat-upload bucket, this workspace only', async () => {
    const png = Buffer.from(image.split(',')[1], 'base64')
    const download = vi.fn(async () => ({ data: new Blob([png], { type: 'image/png' }), error: null }))
    const from = vi.fn(() => ({ download }))
    const resolveAsset = createWorkspaceCarouselAssetResolver({
      serviceClient: { storage: { from } } as never,
      workspaceId: 'workspace-1',
      supabaseUrl: 'https://project.supabase.co',
    })
    await expect(resolveAsset(
      'https://project.supabase.co/storage/v1/object/sign/agent-chat-attachments/workspace-1/logo.png?token=valid',
    )).resolves.toMatch(/^data:image\/png;base64,/)
    expect(from).toHaveBeenCalledWith('agent-chat-attachments')
    expect(download).toHaveBeenCalledWith('workspace-1/logo.png')
    await expect(resolveAsset(
      'https://project.supabase.co/storage/v1/object/sign/agent-chat-attachments/workspace-2/logo.png?token=valid',
    )).rejects.toThrow('private asset is not available')
    await expect(resolveAsset(
      'https://project.supabase.co/storage/v1/object/sign/agent-chat-video/workspace-1/clip.mp4?token=valid',
    )).rejects.toThrow('private asset is not available')
    expect(from).toHaveBeenCalledTimes(1)
  })

  describe('ENG-588 — pictures stored in A47 / hero-images', () => {
    const png = Buffer.from(image.split(',')[1], 'base64')
    const SLIDE_BG = 'https://project.supabase.co/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/editable-v1/slide-1/clean-background.png'
    const HERO = 'https://project.supabase.co/storage/v1/object/public/hero-images/run-1/hero.png'
    const resolverWith = (download: ReturnType<typeof vi.fn>) => {
      const from = vi.fn(() => ({ download }))
      return {
        from,
        resolveAsset: createWorkspaceCarouselAssetResolver({
          serviceClient: { storage: { from } } as never,
          workspaceId: 'workspace-1',
          supabaseUrl: 'https://project.supabase.co',
        }),
      }
    }

    it('are read with the service client, never fetched by their public link', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co')
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      try {
        const download = vi.fn(async () => ({ data: new Blob([png], { type: 'image/png' }), error: null }))
        const { from, resolveAsset } = resolverWith(download)
        await expect(resolveAsset(SLIDE_BG)).resolves.toMatch(/^data:image\/png;base64,/)
        await expect(resolveAsset(HERO)).resolves.toMatch(/^data:image\/png;base64,/)
        expect(from).toHaveBeenNthCalledWith(1, 'A47')
        expect(from).toHaveBeenNthCalledWith(2, 'hero-images')
        expect(download).toHaveBeenCalledWith('CarouselVariants/run-1/v-1/editable-v1/slide-1/clean-background.png', undefined, { signal: expect.any(AbortSignal) })
        expect(fetchSpy).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
      }
    })

    it('a picture that cannot be read fails the asset as retryable, without trying the public link', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co')
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      try {
        const { resolveAsset } = resolverWith(vi.fn(async () => ({ data: null, error: { message: 'Object not found' } })))
        await expect(resolveAsset(SLIDE_BG)).rejects.toMatchObject({ code: 'private_asset_download_failed', retryable: true })
        expect(fetchSpy).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
      }
    })
  })
})

describe('exportEditableCarouselPptx — Seedream layer size (ENG-698)', () => {
  const noisy = async (width: number, height: number) => {
    const raw = Buffer.alloc(width * height * 4)
    for (let index = 0; index < raw.length; index += 1) raw[index] = Math.floor(Math.random() * 256)
    return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer()
  }
  const layerDocument = (fit: 'fill' | 'contain') => parseEditableCarouselDocument({
    ...document,
    slides: [{
      ...document.slides[0],
      elements: [{
        id: 'layer', name: 'Layer', type: 'image', src: 'layer',
        box: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 }, zIndex: 1, locked: false,
        origin: 'detected', warnings: [], fit, objectPosition: '50% 50%', alt: 'Layer',
      }],
    }],
  })
  const embeddedSize = async (buffer: Buffer) => {
    const zip = await JSZip.loadAsync(buffer)
    const mediaPath = Object.keys(zip.files).find((path) => path.startsWith('ppt/media/') && !path.endsWith('/'))
    return sharp(await zip.file(mediaPath!)!.async('nodebuffer')).metadata()
  }

  it('shrinks an oversized stretched layer to the pixels it covers on the canvas', async () => {
    const png = await noisy(600, 400)
    const buffer = await exportEditableCarouselPptx({
      document: layerDocument('fill'),
      resolveAsset: async () => `data:image/png;base64,${png.toString('base64')}`,
      fitImagesToCanvasPixels: true,
    })
    expect(await embeddedSize(buffer)).toMatchObject({ width: 216, height: 135 })
  })

  it('leaves images untouched unless asked', async () => {
    const png = await noisy(600, 400)
    const buffer = await exportEditableCarouselPptx({
      document: layerDocument('fill'),
      resolveAsset: async () => `data:image/png;base64,${png.toString('base64')}`,
    })
    expect(await embeddedSize(buffer)).toMatchObject({ width: 600, height: 400 })
  })
})

describe('exportEditableCarouselPptx — pixel-measured Seedream text (ENG-698)', () => {
  it('keeps the measured size, writes exact line spacing, and breaks lines where the slide did', async () => {
    const measured = parseEditableCarouselDocument({
      ...document,
      slides: [{
        ...document.slides[0],
        elements: [{
          id: 'slide-1-seedream-z3-text', name: 'Headline text', type: 'text',
          box: { x: 0.1, y: 0.1, width: 0.8, height: 0.2 }, zIndex: 3, locked: false, origin: 'detected',
          warnings: [], text: 'Loke\nSteps Down',
          spans: [{ text: 'Loke\n', color: '#ffffff' }, { text: 'Steps Down', color: '#c33436' }],
          color: '#ffffff', fontFamily: 'Inter', fontSizePx: 60, fontWeight: 700, lineHeight: 1.2,
          lineSpacingPx: 72, align: 'left', paddingPx: 0, borderRadiusPx: 0, maxLines: 2,
        }],
      }],
    })
    const buffer = await exportEditableCarouselPptx({ document: measured, resolveAsset: async () => image })
    const zip = await JSZip.loadAsync(buffer)
    const xml = await zip.file('ppt/slides/slide1.xml')!.async('string')
    expect(xml).toContain('sz="3200"')
    expect(xml).toContain('<a:spcPts val="3840"/>')
    expect(xml).not.toContain('Loke\n')
    expect((xml.match(/<a:p>/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })
})

describe('parseBase64DataImage', () => {
  it('splits a data URL without a whole-string regex, so large Seedream layers do not overflow the stack', () => {
    const payload = 'iVBORw0KGgo+/='.repeat(4_000_000)
    expect(parseBase64DataImage(`data:image/png;base64,${payload}`)).toEqual({ mime: 'image/png', base64: payload })
    expect(parseBase64DataImage('data:image/JPEG;base64,abc=')).toEqual({ mime: 'image/JPEG', base64: 'abc=' })
  })

  it('rejects malformed data URLs', () => {
    expect(parseBase64DataImage('data:image/png;base64,')).toBeNull()
    expect(parseBase64DataImage('data:image/png;base64,ab<c')).toBeNull()
    expect(parseBase64DataImage('data:text/html;base64,abc')).toBeNull()
    expect(parseBase64DataImage('https://example.com/a.png')).toBeNull()
  })
})
