/**
 * generateInfographicImage — the shared #346 native infographic renderer (Arm B: Seedream
 * text-free field + sharp-typeset text).
 *
 * Pins the behaviors all three call sites rely on: reference-tier provenance (R6/R10),
 * brand-palette precedence over the storyboard palette (R7), the typed moderation result vs
 * throw-through error contract (R8 — callers refund on throw), the probe-proven pixel-size
 * Seedream contract, and the no-model-text prompt rule.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GraphicStructure } from '@/types/database'

const generateSingleImage = vi.fn()
const loadBrandIdentity = vi.fn()

vi.mock('@/lib/ai/seedream', () => ({
  generateSingleImage: (...args: unknown[]) => generateSingleImage(...args),
}))
vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: (...args: unknown[]) => loadBrandIdentity(...args),
}))

import {
  generateInfographicImage,
  overlayInfographicText,
  isSeedreamModerationError,
} from '@/lib/content/infographic-image'

const structure: GraphicStructure = {
  visual_hierarchy: {
    entry_point: 'Bold title band',
    primary_focal_point: 'Central chart',
    flow_direction: 'top to bottom',
  },
  slides_or_sections: [
    { section_name: 'Title', headline: 'GCC Fintech Rising', body_text: 'A record year.' },
    { section_name: 'Stat', headline: '$3.5B invested', body_text: 'Across 120 deals.' },
    { section_name: 'Takeaway', headline: 'Regulation is the unlock' },
  ],
  design_specs: {
    color_palette: ['#0E2A47', '#D96C2C'],
    typography: 'Editorial',
    icon_style: 'flat line',
  },
} as GraphicStructure

function brand(overrides: Record<string, unknown> = {}) {
  return {
    workspaceId: 'ws-1',
    name: 'Berita KS',
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
    palette: [],
    ...overrides,
  }
}

function uploadClient(opts: { uploadError?: string } = {}): SupabaseClient {
  const upload = vi.fn(() =>
    Promise.resolve({ error: opts.uploadError ? { message: opts.uploadError } : null }),
  )
  const c = {
    storage: {
      from: () => ({
        upload,
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://sb.example/infographics/${path}` } }),
      }),
    },
  } as unknown as SupabaseClient
  ;(c as unknown as { _upload: typeof upload })._upload = upload
  return c
}

const serviceClient = {} as SupabaseClient

async function tinyPng(): Promise<Buffer> {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 20, g: 20, b: 40 } } })
    .png()
    .toBuffer()
}

beforeEach(async () => {
  vi.clearAllMocks()
  generateSingleImage.mockResolvedValue({ tempUrl: 'https://cdn.example/img.png' })
  loadBrandIdentity.mockResolvedValue(brand())
  const png = await tinyPng()
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        arrayBuffer: () => Promise.resolve(png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)),
      }),
    ),
  )
})

function callParams(overrides: Record<string, unknown> = {}) {
  return {
    graphicStructure: structure,
    newsTitle: 'GCC Fintech Rising',
    newsSummary: 'A record year for Gulf fintech.',
    ratio: '9:16',
    clientWorkspaceId: 'ws-1',
    serviceClient,
    uploadClient: uploadClient(),
    storagePath: 'run-1/v1.png',
    ...overrides,
  } as Parameters<typeof generateInfographicImage>[0]
}

describe('generateInfographicImage', () => {
  it('uses uploaded refs and records refTier uploaded', async () => {
    loadBrandIdentity.mockResolvedValue(
      brand({ referenceImageUrls: ['https://sb.example/a.jpg', 'https://sb.example/b.jpg'], referenceTier: 'uploaded' }),
    )
    const res = await generateInfographicImage(callParams())
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.refTier).toBe('uploaded')
    // refs threaded into the Seedream call (5th positional arg)
    expect(generateSingleImage.mock.calls[0][4]).toEqual([
      'https://sb.example/a.jpg',
      'https://sb.example/b.jpg',
    ])
  })

  it('records refTier scraped for the scraped-fallback population', async () => {
    loadBrandIdentity.mockResolvedValue(
      brand({ referenceImageUrls: ['https://sb.example/s.jpg'], referenceTier: 'scraped' }),
    )
    const res = await generateInfographicImage(callParams())
    if (!res.ok) throw new Error('expected success')
    expect(res.refTier).toBe('scraped')
  })

  it('proceeds with no refs (no workspace / no assets) and refTier none', async () => {
    const res = await generateInfographicImage(callParams({ clientWorkspaceId: null }))
    if (!res.ok) throw new Error('expected success')
    expect(res.refTier).toBe('none')
    expect(generateSingleImage.mock.calls[0][4]).toBeUndefined()
    expect(res.imageUrl).toContain('run-1/v1.png')
  })

  it('brand palette directive replaces the storyboard palette in the prompt (R7)', async () => {
    loadBrandIdentity.mockResolvedValue(
      brand({ paletteDirective: 'BRAND LOOK (match this client): #112233 warm editorial.' }),
    )
    await generateInfographicImage(callParams())
    const prompt = generateSingleImage.mock.calls[0][0] as string
    expect(prompt).toContain('BRAND LOOK (match this client)')
    expect(prompt).not.toContain('#0E2A47') // storyboard palette suppressed
  })

  it('falls back to the storyboard palette when there is no brand directive', async () => {
    await generateInfographicImage(callParams())
    const prompt = generateSingleImage.mock.calls[0][0] as string
    expect(prompt).toContain('#0E2A47')
  })

  it('passes the probe-proven exact pixel size for the ratio', async () => {
    await generateInfographicImage(callParams({ ratio: '16:9' }))
    expect(generateSingleImage.mock.calls[0][1]).toBe('3840x2160')
  })

  it('falls back to 9:16 dimensions on an unknown ratio', async () => {
    await generateInfographicImage(callParams({ ratio: 'bogus' }))
    expect(generateSingleImage.mock.calls[0][1]).toBe('2160x3840')
  })

  it('the field prompt forbids model-drawn text (Arm B)', async () => {
    await generateInfographicImage(callParams())
    const prompt = generateSingleImage.mock.calls[0][0] as string
    expect(prompt).toMatch(/NO text/i)
    expect(prompt).toMatch(/ABSOLUTE RULE/)
  })

  it('maps a Seedream moderation 400 to a typed result instead of throwing (R8)', async () => {
    generateSingleImage.mockRejectedValue(
      new Error('Seedream API error 400: {"error":{"code":"OutputImageSensitiveContentDetected"}}'),
    )
    const res = await generateInfographicImage(callParams())
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.kind).toBe('moderation')
      expect(res.message).toMatch(/content-safety/)
    }
  })

  it('throws non-moderation generation errors so callers can refund', async () => {
    generateSingleImage.mockRejectedValue(new Error('Seedream API error 500: upstream exploded'))
    await expect(generateInfographicImage(callParams())).rejects.toThrow('500')
  })

  it('throws on upload failure so callers can refund', async () => {
    const res = generateInfographicImage(
      callParams({ uploadClient: uploadClient({ uploadError: 'bucket says no' }) }),
    )
    await expect(res).rejects.toThrow('infographic upload failed')
  })
})

describe('isSeedreamModerationError', () => {
  it('matches the BytePlus sensitive-content family', () => {
    expect(
      isSeedreamModerationError('Seedream API error 400: InputTextSensitiveContentDetected'),
    ).toBe(true)
    expect(isSeedreamModerationError('Seedream API error 400: size invalid')).toBe(false)
    expect(isSeedreamModerationError('Seedream API error 429: rate limited')).toBe(false)
  })
})

describe('overlayInfographicText', () => {
  it('typesets over the field and returns a PNG at the requested dimensions', async () => {
    const field = await sharp({
      create: { width: 200, height: 356, channels: 3, background: { r: 14, g: 42, b: 71 } },
    })
      .png()
      .toBuffer()
    const out = await overlayInfographicText(field, {
      graphicStructure: structure,
      width: 540,
      height: 960,
      palette: ['#D96C2C'],
      credit: 'Berita KS',
    })
    const meta = await sharp(out).metadata()
    expect(meta.width).toBe(540)
    expect(meta.height).toBe(960)
    expect(meta.format).toBe('png')
  })

  it('returns the plain field when the structure has no sections', async () => {
    const field = await tinyPng()
    const out = await overlayInfographicText(field, {
      graphicStructure: { ...structure, slides_or_sections: [] } as GraphicStructure,
      width: 100,
      height: 100,
      palette: [],
    })
    const meta = await sharp(out).metadata()
    expect(meta.width).toBe(100)
  })
})
