import { describe, expect, it, vi } from 'vitest'
import {
  contentDispositionValue,
  legacyCarouselUrls,
  parseGeneratedStorageUrl,
  resolveOutputImageReferences,
  safeImageFilename,
  validateGeneratedStoragePath,
  verifyRasterBytes,
} from './output-image-download'
import type { OutputImageDownloadRow } from './output-image-download'

const SUPABASE_URL = 'https://project.supabase.co'

function pngBytes(): Buffer {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
}

function jpegBytes(): Buffer {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
}

describe('generated image storage references', () => {
  it('accepts only same-project public URLs from generated-image buckets', () => {
    expect(parseGeneratedStorageUrl(
      `${SUPABASE_URL}/storage/v1/object/public/A47/Graphic/run-1/slide-1.png`,
      SUPABASE_URL,
    )).toEqual({ bucket: 'A47', path: 'Graphic/run-1/slide-1.png' })

    expect(parseGeneratedStorageUrl(
      `${SUPABASE_URL}/storage/v1/object/public/hero-images/run-1/hero-v1.png`,
      SUPABASE_URL,
    )).toEqual({ bucket: 'hero-images', path: 'run-1/hero-v1.png' })

    expect(() => parseGeneratedStorageUrl(
      'https://attacker.example/storage/v1/object/public/A47/Graphic/run-1/slide.png',
      SUPABASE_URL,
    )).toThrow(/storage URL/i)
    expect(() => parseGeneratedStorageUrl(
      `${SUPABASE_URL}/storage/v1/object/sign/A47/Graphic/run-1/slide.png?token=secret`,
      SUPABASE_URL,
    )).toThrow(/storage URL/i)
    expect(() => parseGeneratedStorageUrl(
      `${SUPABASE_URL}/storage/v1/object/public/unknown/run-1/slide.png`,
      SUPABASE_URL,
    )).toThrow(/bucket/i)
  })

  it('rejects encoded traversal and path separators', () => {
    expect(() => parseGeneratedStorageUrl(
      `${SUPABASE_URL}/storage/v1/object/public/A47/Graphic/run-1/%2e%2e/private.png`,
      SUPABASE_URL,
    )).toThrow(/path/i)
    expect(() => parseGeneratedStorageUrl(
      `${SUPABASE_URL}/storage/v1/object/public/A47/Graphic/run-1/%2Fprivate.png`,
      SUPABASE_URL,
    )).toThrow(/path/i)
    expect(() => validateGeneratedStoragePath('Graphic/run-1/../private.png')).toThrow(/path/i)
    expect(() => validateGeneratedStoragePath('Graphic\\run-1\\slide.png')).toThrow(/path/i)
  })
})

describe('downloaded raster verification', () => {
  it('uses magic bytes as the MIME and extension source of truth', () => {
    expect(verifyRasterBytes(pngBytes())).toMatchObject({ ext: 'png', mime: 'image/png' })
    expect(verifyRasterBytes(jpegBytes())).toMatchObject({ ext: 'jpg', mime: 'image/jpeg' })
    expect(() => verifyRasterBytes(Buffer.from('<svg></svg>'))).toThrow(/supported raster/i)
  })
})

describe('carousel alignment and filenames', () => {
  it('keeps blank aligned positions and uses legacy URLs only for the same index', () => {
    expect(legacyCarouselUrls({
      carousel_copy: {
        slides: [
          { content: { image_url: '' } },
          { content: { image_url: 'https://example.com/aligned-2.png' } },
          { content: {} },
        ],
      },
      generated_image_urls: [
        '',
        'https://example.com/fallback-2.png',
        'https://example.com/fallback-3.png',
      ],
    })).toEqual([
      '',
      'https://example.com/aligned-2.png',
      'https://example.com/fallback-3.png',
    ])
  })

  it('falls back to the compact legacy list only when no aligned slides exist', () => {
    expect(legacyCarouselUrls({
      carousel_copy: null,
      generated_image_urls: ['https://example.com/one.png', 'https://example.com/two.png'],
    })).toEqual(['https://example.com/one.png', 'https://example.com/two.png'])
  })

  it('creates bounded attachment-safe filenames', () => {
    expect(safeImageFilename('A story: with “quotes”', 'slide-01', 'png'))
      .toBe('a-story-with-quotes-slide-01.png')
    expect(contentDispositionValue('a-story-slide-01.png')).toBe(
      'attachment; filename="a-story-slide-01.png"; filename*=UTF-8\'\'a-story-slide-01.png',
    )
  })
})

describe('carousel variant ownership', () => {
  const output: OutputImageDownloadRow = {
    id: 'output-1',
    clientWorkspaceId: 'workspace-1',
    publisherId: 'publisher-1',
    title: 'Launch story',
    carouselCopy: null,
    generatedImageUrls: [],
    infographicImage: null,
    heroImage: null,
  }

  function serviceWithVariant(data: Record<string, unknown>) {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(async () => ({ data, error: null })),
    }
    query.select.mockReturnValue(query)
    query.eq.mockReturnValue(query)
    return {
      service: { from: vi.fn(() => query) },
      query,
    }
  }

  it('binds a requested variant to its output and workspace while allowing one available slide', async () => {
    const { service, query } = serviceWithVariant({
      id: 'variant-2',
      image_urls: [
        '',
        `${SUPABASE_URL}/storage/v1/object/public/A47/Graphic/run-1/slide-2.png`,
      ],
      render_metadata: { expected_count: 2 },
      status: 'needs_review',
      is_selected: false,
    })

    await expect(resolveOutputImageReferences({
      service: service as never,
      output,
      kind: 'carousel',
      supabaseUrl: SUPABASE_URL,
      variantId: 'variant-2',
      position: 2,
    })).resolves.toEqual([{
      bucket: 'A47',
      path: 'Graphic/run-1/slide-2.png',
      position: 2,
    }])

    expect(query.eq).toHaveBeenCalledWith('content_output_id', 'output-1')
    expect(query.eq).toHaveBeenCalledWith('client_workspace_id', 'workspace-1')
    expect(query.eq).toHaveBeenCalledWith('id', 'variant-2')
    expect(query.eq).not.toHaveBeenCalledWith('is_selected', true)
  })

  it('requires an explicitly requested ZIP variant to be selected and rejects positional gaps', async () => {
    const { service, query } = serviceWithVariant({
      id: 'variant-selected',
      image_urls: [
        `${SUPABASE_URL}/storage/v1/object/public/A47/Graphic/run-1/slide-1.png`,
        '',
        `${SUPABASE_URL}/storage/v1/object/public/A47/Graphic/run-1/slide-3.png`,
      ],
      render_metadata: { expected_count: 3 },
      status: 'needs_review',
      is_selected: true,
    })

    await expect(resolveOutputImageReferences({
      service: service as never,
      output,
      kind: 'carousel',
      supabaseUrl: SUPABASE_URL,
      variantId: 'variant-selected',
      selectedOnly: true,
    })).rejects.toMatchObject({ status: 409, code: 'carousel_slide_missing' })

    expect(query.eq).toHaveBeenCalledWith('content_output_id', 'output-1')
    expect(query.eq).toHaveBeenCalledWith('client_workspace_id', 'workspace-1')
    expect(query.eq).toHaveBeenCalledWith('id', 'variant-selected')
    expect(query.eq).toHaveBeenCalledWith('is_selected', true)
  })
})
