import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createCarouselRenderVariant: vi.fn(),
  completeCarouselRenderVariant: vi.fn(),
  safeFetch: vi.fn(),
}))

const slideProbe = vi.hoisted(() => ({ download: vi.fn(async (): Promise<{ base64: string; mime: string } | null> => null) }))

vi.mock('@/lib/storage/stored-picture-fetch', async (original) => {
  const actual = await original<typeof import('@/lib/storage/stored-picture-fetch')>()
  return { ...actual, downloadStoredImageAsBase64: () => slideProbe.download() }
})

vi.mock('@/lib/content/carousel-render-variants', async (original) => {
  const actual = await original<typeof import('@/lib/content/carousel-render-variants')>()
  return {
    ...actual,
    createCarouselRenderVariant: mocks.createCarouselRenderVariant,
    completeCarouselRenderVariant: mocks.completeCarouselRenderVariant,
  }
})
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: mocks.safeFetch }))

import { persistSeedreamCarouselEditResult } from './edit-seedream-carousel-variant'
import { AI_PICTURE_CAPTION_LINE, aiPictureCaptionLines, webPhotoCreditLines } from './photo-credits'
import type { CarouselRenderVariant } from './carousel-render-variants'

const source: CarouselRenderVariant = {
  id: 'source-variant',
  contentOutputId: 'content-1',
  runId: 'run-1',
  clientWorkspaceId: 'workspace-1',
  method: 'ai_reference',
  status: 'needs_review',
  attemptNumber: 1,
  isSelected: false,
  imageUrls: ['https://source.bytepluses.com/slide.png'],
  qaSnapshot: null,
  renderMetadata: {},
  model: 'gpt-image-2',
  promptVersion: 'source-v1',
  createdAt: '2026-09-09T00:00:00Z',
  updatedAt: '2026-09-09T00:00:00Z',
}

beforeEach(() => vi.clearAllMocks())

describe('persistSeedreamCarouselEditResult', () => {
  it('reuses the edit-id variant after a completed persistence replay', async () => {
    const existing: CarouselRenderVariant = {
      ...source,
      id: '91000000-0000-4000-8000-000000000011',
      attemptNumber: 2,
      model: 'seedream-pro',
      renderMetadata: { seedream_edit_id: '91000000-0000-4000-8000-000000000011' },
    }
    mocks.createCarouselRenderVariant.mockResolvedValue(existing)

    const result = await persistSeedreamCarouselEditResult({
      client: {} as never,
      resultVariantId: existing.id,
      workspaceId: 'workspace-1',
      contentOutputId: 'content-1',
      sourceVariantId: source.id,
      slideIndex: 0,
      instruction: 'Replace the selected object with a red notebook.',
      selection: { type: 'point', x: 500, y: 500 },
      resultUrl: 'https://result.bytepluses.com/edit.png',
      source: { ...source, renderMetadata: { width: 1080, height: 1350 } },
    })

    expect(result).toBe(existing)
    expect(mocks.createCarouselRenderVariant).toHaveBeenCalledWith(expect.objectContaining({
      id: existing.id,
    }))
    expect(mocks.safeFetch).not.toHaveBeenCalled()
    expect(mocks.completeCarouselRenderVariant).not.toHaveBeenCalled()
  })

  it('refuses an edit when the source saved no size and its first slide is 3:4', async () => {
    const tall = await sharp({ create: { width: 1080, height: 1440, channels: 3, background: '#112233' } }).png().toBuffer()
    slideProbe.download.mockResolvedValueOnce({ base64: tall.toString('base64'), mime: 'image/png' })
    await expect(persistSeedreamCarouselEditResult({
      client: {} as never,
      workspaceId: 'workspace-1',
      contentOutputId: 'content-1',
      sourceVariantId: source.id,
      slideIndex: 0,
      instruction: 'Replace the selected object with a red notebook.',
      selection: { type: 'point', x: 500, y: 500 },
      resultUrl: 'https://result.bytepluses.com/edit.png',
      source,
    })).rejects.toThrow(/different shape/)
    expect(mocks.createCarouselRenderVariant).not.toHaveBeenCalled()
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  it('refuses an edit when the source saved no size and its first slide cannot be read', async () => {
    await expect(persistSeedreamCarouselEditResult({
      client: {} as never,
      workspaceId: 'workspace-1',
      contentOutputId: 'content-1',
      sourceVariantId: source.id,
      slideIndex: 0,
      instruction: 'Replace the selected object with a red notebook.',
      selection: { type: 'point', x: 500, y: 500 },
      resultUrl: 'https://result.bytepluses.com/edit.png',
      source,
    })).rejects.toThrow(/different shape/)
    expect(mocks.createCarouselRenderVariant).not.toHaveBeenCalled()
    expect(mocks.safeFetch).not.toHaveBeenCalled()
  })

  describe('visible-change check (ENG-2133)', () => {
    const canvasSource: CarouselRenderVariant = { ...source, renderMetadata: { width: 200, height: 200 } }
    const plain = () => sharp({ create: { width: 200, height: 200, channels: 3, background: '#808080' } }).png().toBuffer()
    const withSquare = async () => sharp(await plain())
      .composite([{ input: await sharp({ create: { width: 30, height: 30, channels: 3, background: '#000000' } }).png().toBuffer(), left: 85, top: 85 }])
      .png().toBuffer()
    const image = (bytes: Buffer) => new Response(new Uint8Array(bytes), { status: 200 })
    const client = {
      storage: { from: () => ({
        upload: vi.fn(async () => ({ error: null })),
        getPublicUrl: () => ({ data: { publicUrl: 'https://storage.example/edited.png' } }),
      }) },
    }

    async function persist(result: Buffer, sourceResponse: () => Promise<Response>) {
      mocks.createCarouselRenderVariant.mockResolvedValue({ ...canvasSource, id: 'edit-1', status: 'rendering', renderMetadata: {} })
      mocks.completeCarouselRenderVariant.mockImplementation(async (params: { renderMetadata: Record<string, unknown> }) => ({ ...canvasSource, renderMetadata: params.renderMetadata }))
      mocks.safeFetch.mockImplementation(async (url: string) => (url === source.imageUrls[0] ? sourceResponse() : image(result)))
      return persistSeedreamCarouselEditResult({
        client: client as never,
        workspaceId: 'workspace-1',
        contentOutputId: 'content-1',
        sourceVariantId: source.id,
        slideIndex: 0,
        instruction: 'Increase the headline 35%',
        selection: { type: 'point', x: 500, y: 500 },
        resultUrl: 'https://result.bytepluses.com/edit.png',
        source: canvasSource,
      })
    }

    it('flags an edit that looks the same where it was asked', async () => {
      const original = await plain()
      const variant = await persist(original, async () => image(original))
      expect(variant.renderMetadata.edit_visible_change).toEqual({ changed_ratio: 0, unchanged: true })
    })

    it('does not flag an edit that changed the marked region', async () => {
      const variant = await persist(await withSquare(), async () => image(await plain()))
      expect(variant.renderMetadata.edit_visible_change).toMatchObject({ unchanged: false })
      expect((variant.renderMetadata.edit_visible_change as { changed_ratio: number }).changed_ratio).toBeGreaterThan(0.1)
    })

    it('skips the check, and still saves the edit, when the source cannot be read', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const variant = await persist(await plain(), async () => { throw new Error('network down') })
      expect(variant.renderMetadata.edit_visible_change).toBeNull()
      expect(mocks.completeCarouselRenderVariant).toHaveBeenCalledWith(expect.objectContaining({ status: 'needs_review' }))
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
    })
  })
})

describe('ENG-2231 — a box edit is checked for people', () => {
  const png = () => sharp({ create: { width: 1080, height: 1350, channels: 3, background: { r: 30, g: 30, b: 30 } } }).png().toBuffer()

  it('flags and holds an edited artwork slide that now shows one specific person, keeping the source\'s hold reasons', async () => {
    mocks.createCarouselRenderVariant.mockResolvedValue({ ...source, id: 'edit-variant', status: 'rendering', renderMetadata: {} })
    mocks.completeCarouselRenderVariant.mockImplementation(async (input: Record<string, unknown>) => input)
    const bytes = await png()
    mocks.safeFetch.mockImplementation(async () => new Response(new Uint8Array(bytes)))
    const client = { storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: 'https://stored.example/slide-2.png' } }) }) } }
    const checkFigure = vi.fn(async () => ({ status: 'figure' as const, what: 'cricketer batting', confidence: 0.9 }))

    const saved = await persistSeedreamCarouselEditResult({
      client: client as never,
      workspaceId: 'workspace-1',
      contentOutputId: 'content-1',
      sourceVariantId: source.id,
      slideIndex: 1,
      instruction: 'Replace the compass with a verified archival photo of young MS Dhoni.',
      selection: { type: 'point', x: 500, y: 500 },
      resultUrl: 'https://result.bytepluses.com/edit.png',
      source: {
        ...source,
        imageUrls: ['https://source.bytepluses.com/1.png', 'https://source.bytepluses.com/2.png'],
        // Slide 1 is a template slide (still is); slide 2 overflowed before this edit.
        qaSnapshot: { reasonCodes: ['html_fallback', 'headline_overflow'] },
        renderMetadata: {
          width: 1080,
          height: 1350,
          slides: [
            { position: 1, reason_codes: ['ai_generated_whole_slide', 'html_fallback'] },
            { position: 2, reason_codes: ['photo_desk_no_photo_artwork', 'headline_overflow'], content_asset: { asset_type: 'typographic_fallback' }, logo_stamp: { box: {} }, text_geometry: {} },
          ],
        },
      },
      peopleDeps: { checkFigure },
    }) as unknown as { qaSnapshot: { reasonCodes: string[] }; renderMetadata: { slides: Array<Record<string, unknown>> } }

    expect(checkFigure).toHaveBeenCalledTimes(1)
    expect(saved.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['html_fallback', 'seedream_targeted_edit', 'human_review_required', 'edited_person_drawn']))
    // The edited slide's own blocker goes with its old pixels.
    expect(saved.qaSnapshot.reasonCodes).not.toContain('headline_overflow')
    expect(saved.renderMetadata.slides[1]).toMatchObject({
      reason_codes: ['photo_desk_no_photo_artwork', 'edited_person_drawn'],
      edit_people_check: { mode: 'person_check', status: 'figure', what: 'cricketer batting' },
    })
    // The edited slide's stale logo and word records go; the other slides' records are untouched.
    expect(saved.renderMetadata.slides[1]).not.toHaveProperty('logo_stamp')
    expect(saved.renderMetadata.slides[1]).not.toHaveProperty('text_geometry')
    expect(saved.renderMetadata.slides[0]).toEqual({ position: 1, reason_codes: ['ai_generated_whole_slide', 'html_fallback'] })
    // The edit's own codes, kept for stacking onto a newer version.
    expect((saved.renderMetadata as Record<string, unknown>).edit_reason_codes).toEqual(['seedream_targeted_edit', 'human_review_required', 'edited_person_drawn'])
  })
})

describe('ENG-2273 — a box edit keeps every slide\'s checks', () => {
  it('carries the per-slide checks into the edit\'s QA snapshot, so the caption keeps its photo credit and AI line', async () => {
    mocks.createCarouselRenderVariant.mockResolvedValue({ ...source, id: 'edit-variant-3', status: 'rendering', renderMetadata: {} })
    mocks.completeCarouselRenderVariant.mockImplementation(async (input: Record<string, unknown>) => input)
    const bytes = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: { r: 30, g: 30, b: 30 } } }).png().toBuffer()
    mocks.safeFetch.mockImplementation(async () => new Response(new Uint8Array(bytes)))
    const client = { storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: 'https://stored.example/slide-2.png' } }) }) } }
    // As production 63600abd: slide 1 a web photo, slide 2 an AI likeness of a named official.
    const slides = [
      { position: 1, reason_codes: ['ai_generated_whole_slide'], content_asset: { asset_type: 'real_photo', web_photo: true, credit: 'Photo: gulfnews.com', source_url: 'https://gulfnews.com/a' } },
      { position: 2, reason_codes: ['ai_generated_whole_slide', 'ai_person_likeness', 'artwork_off_copy'], picture_register: 'photographic', person_likeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' }, content_asset: { asset_type: 'typographic_fallback' } },
    ]
    const saved = await persistSeedreamCarouselEditResult({
      client: client as never,
      workspaceId: 'workspace-1',
      contentOutputId: 'content-1',
      sourceVariantId: source.id,
      slideIndex: 1,
      instruction: 'change only the background to the Dubai skyline at dusk; keep the man exactly as he is',
      selection: { type: 'whole' },
      resultUrl: 'https://result.bytepluses.com/edit.png',
      source: {
        ...source,
        imageUrls: ['https://source.bytepluses.com/1.png', 'https://source.bytepluses.com/2.png'],
        qaSnapshot: { reasonCodes: ['ai_generated_whole_slide', 'ai_person_likeness', 'artwork_off_copy'], slides },
        renderMetadata: { width: 1080, height: 1350, slides },
      },
      peopleDeps: { checkFigure: async () => ({ status: 'figure' as const, what: 'man in Emirati dress', confidence: 0.9 }) },
    }) as unknown as { qaSnapshot: { reasonCodes: string[]; slides: Array<Record<string, unknown>> }; renderMetadata: { slides: unknown[] } }

    expect(saved.qaSnapshot.slides).toEqual(saved.renderMetadata.slides)
    expect(saved.qaSnapshot.slides[0]).toEqual(slides[0])
    // The deck's codes leave the edited slide's record as before; the likeness code stays.
    expect(saved.qaSnapshot.slides[1]!.reason_codes).toEqual(['ai_person_likeness', 'edited_person_drawn'])
    expect(saved.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['ai_person_likeness', 'edited_person_drawn', 'human_review_required']))
    // What the caption reads once this version is selected (`select_content_render_variant` copies qa_snapshot).
    const carouselCopy = { render_metadata: { qa_snapshot: saved.qaSnapshot } }
    expect(webPhotoCreditLines(carouselCopy)).toEqual(['Photo: gulfnews.com'])
    expect(aiPictureCaptionLines(carouselCopy)).toEqual([AI_PICTURE_CAPTION_LINE])
  })
})

describe('ENG-2231 — an edited slide with no record gets one', () => {
  it('adds the record, so a later edit can clear its flag', async () => {
    mocks.createCarouselRenderVariant.mockResolvedValue({ ...source, id: 'edit-variant-2', status: 'rendering', renderMetadata: {} })
    mocks.completeCarouselRenderVariant.mockImplementation(async (input: Record<string, unknown>) => input)
    const bytes = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: { r: 30, g: 30, b: 30 } } }).png().toBuffer()
    mocks.safeFetch.mockImplementation(async () => new Response(new Uint8Array(bytes)))
    const client = { storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: 'https://stored.example/slide-2.png' } }) }) } }
    const saved = await persistSeedreamCarouselEditResult({
      client: client as never,
      workspaceId: 'workspace-1',
      contentOutputId: 'content-1',
      sourceVariantId: source.id,
      slideIndex: 1,
      instruction: 'Add a photo of MS Dhoni.',
      selection: { type: 'point', x: 500, y: 500 },
      resultUrl: 'https://result.bytepluses.com/edit.png',
      source: { ...source, imageUrls: ['https://source.bytepluses.com/1.png', 'https://source.bytepluses.com/2.png'], renderMetadata: { width: 1080, height: 1350, slides: [{ position: 1, content_asset: { asset_type: 'ai_fallback' } }] } },
      peopleDeps: { detectFaces: async () => [] },
    }) as unknown as { renderMetadata: { slides: Array<Record<string, unknown>> } }
    expect(saved.renderMetadata.slides).toHaveLength(2)
    expect(saved.renderMetadata.slides[1]).toMatchObject({ position: 2, edit_people_check: { mode: 'face_restore', faces: 0, restored: 0, new_faces: 0 } })
  })
})
