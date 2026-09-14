// @vitest-environment node
// (node, not jsdom: the overlay now typesets via next/og→satori→sharp, and sharp only accepts a
// Node Buffer/Uint8Array — under jsdom the SVG is handed over as a foreign Uint8Array and rejected.)
/**
 * generateInfographicImage — the shared #346 native infographic renderer (Arm B: Seedream
 * text-free field + sharp-typeset text).
 *
 * Pins the behaviors all three call sites rely on: reference-tier provenance (R6/R10),
 * brand-palette precedence over the storyboard palette (R7), the typed moderation result vs
 * throw-through error contract (R8 — callers refund on throw), the probe-proven pixel-size
 * Seedream contract, and the no-model-text prompt rule.
 */
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import sharp from 'sharp'
import { renderAbsoluteTextLayer } from '@/lib/content/overlay-text-layer'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GraphicStructure } from '@/types/database'

// ENG-176 C1: the pipeline now goes through the graphics LADDER (GPT Image 2 -> Nano Banana Pro ->
// Seedream) rather than calling Seedream directly, and the ladder returns BYTES rather than a temp
// URL — so there is no download step left to stub here.
const generateGraphicImage = vi.fn()
const loadBrandIdentity = vi.fn()

vi.mock('@/lib/ai/generate-graphic-image', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/generate-graphic-image')>()
  return { ...actual, generateGraphicImage: (...args: unknown[]) => generateGraphicImage(...args) }
})
vi.mock('@/lib/ai/seedream', () => ({
  generateSingleImage: vi.fn(),
}))
vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: (...args: unknown[]) => loadBrandIdentity(...args),
}))

import {
  generateInfographicImage,
  overlayInfographicText,
  computeInfographicLayout,
  buildInfographicImageMetadata,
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

// Warm the next/og (satori/resvg) WASM with the REAL fetch, before beforeEach stubs global fetch to
// a PNG. @vercel/og loads its WASM via global fetch; a stubbed fetch would feed the loader PNG bytes
// (CompileError). Once initialized the module caches the WASM, so the stubbed renders below reuse it.
beforeAll(async () => {
  await renderAbsoluteTextLayer(16, 16, [{ text: 'x', x: 1, baseline: 12, fontSize: 12, color: '#fff' }])
})

beforeEach(async () => {
  vi.clearAllMocks()
  generateGraphicImage.mockResolvedValue({
    bytes: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ),
    contentType: 'image/png',
    model: 'gpt-image-2',
    fellBackFrom: [],
  })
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

/** The options object the ladder was called with — named fields, not argument positions. */
function graphicOpts(): {
  prompt: string
  seedreamSize?: string
  aspectRatio?: string
  referenceImageUrls?: string[]
} {
  return generateGraphicImage.mock.calls[0][0]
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
    expect(graphicOpts().referenceImageUrls).toEqual([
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
    expect(graphicOpts().referenceImageUrls).toBeUndefined()
    expect(res.imageUrl).toContain('run-1/v1.png')
  })

  it('brand palette directive replaces the storyboard palette in the prompt (R7)', async () => {
    loadBrandIdentity.mockResolvedValue(
      brand({ paletteDirective: 'BRAND LOOK (match this client): #112233 warm editorial.' }),
    )
    await generateInfographicImage(callParams())
    const prompt = graphicOpts().prompt
    expect(prompt).toContain('BRAND LOOK (match this client)')
    expect(prompt).not.toContain('#0E2A47') // storyboard palette suppressed
  })

  it('falls back to the storyboard palette when there is no brand directive', async () => {
    await generateInfographicImage(callParams())
    const prompt = graphicOpts().prompt
    expect(prompt).toContain('#0E2A47')
  })

  it('hand-set colours beat a style-ref paletteDirective in the image prompt', async () => {
    loadBrandIdentity.mockResolvedValue(
      brand({
        paletteDirective: 'BRAND LOOK (match this client): #768050 olive, #ede6dd cream.',
        palette: ['#768050', '#ede6dd'],
        colorOverrides: { accent: '#e85d04', background: '#fff3e0' },
      }),
    )
    await generateInfographicImage(callParams())
    const prompt = graphicOpts().prompt
    expect(prompt).toContain('#e85d04')
    expect(prompt).toContain('#fff3e0')
    expect(prompt).not.toContain('#768050')
    expect(prompt).not.toContain('#0E2A47')
    expect(prompt).not.toContain('#1a1a2e')
  })

  it('does not send the storyboard-invented palette when only hand-set colours exist', async () => {
    loadBrandIdentity.mockResolvedValue(
      brand({
        paletteDirective: '',
        palette: [],
        colorOverrides: { accent: '#c45c26', background: '#111111' },
      }),
    )
    await generateInfographicImage(callParams())
    const prompt = graphicOpts().prompt
    expect(prompt).toContain('#c45c26')
    expect(prompt).toContain('#111111')
    expect(prompt).not.toContain('#0E2A47')
    expect(prompt).not.toContain('#1a1a2e')
  })

  it('passes the probe-proven exact pixel size for the ratio', async () => {
    await generateInfographicImage(callParams({ ratio: '16:9' }))
    expect(graphicOpts().seedreamSize).toBe('3840x2160')
  })

  it('falls back to 9:16 dimensions on an unknown ratio', async () => {
    await generateInfographicImage(callParams({ ratio: 'bogus' }))
    expect(graphicOpts().seedreamSize).toBe('2160x3840')
  })

  it('the prompt now REQUIRES model-drawn text, verbatim (2026-07-26)', async () => {
    await generateInfographicImage(callParams())
    // The inverse of the old Arm B assertion, and deliberately kept as a test rather than deleted:
    // this is the exact instruction that flipped, and a silent flip back would restore the corporate
    // card look an operator rejected three times.
    const prompt = graphicOpts().prompt
    expect(prompt).toMatch(/reproduce every word EXACTLY as written/)
    expect(prompt).toMatch(/The typography IS the design/)
    expect(prompt).not.toMatch(/NO text of any kind/)
  })

  it('maps a provider moderation refusal to a typed result instead of throwing (R8)', async () => {
    // Since ENG-176 C1 the ladder itself stops on a moderation refusal rather than shopping the
    // prompt to the next vendor, so what arrives here is that decision — not a Seedream-shaped error.
    generateGraphicImage.mockRejectedValue(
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
    generateGraphicImage.mockRejectedValue(new Error('Image generation failed on every provider: gpt-image-2 (500 upstream exploded)'))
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

describe('computeInfographicLayout', () => {
  // A realistic dense storyboard: 1 title + 6 sections with stat headlines and body text.
  const dense = {
    ...structure,
    slides_or_sections: [
      { section_name: 'Header', headline: 'Pakistan Remittances: The 2025 Breakdown', body_text: 'Workers abroad sent home a record $38.2 billion in fiscal 2025, up 11.4% year on year.' },
      { section_name: 'Row1', headline: 'Saudi Arabia — $9.1B (23.8%)', body_text: 'Largest corridor; construction wages rose 6%.' },
      { section_name: 'Row2', headline: 'UAE — $7.4B (19.4%)', body_text: 'Fintech apps now carry 31% of transfers.' },
      { section_name: 'Row3', headline: 'United Kingdom — $4.9B (12.8%)', body_text: 'Sterling strength added roughly $310 million.' },
      { section_name: 'Row4', headline: 'United States — $3.7B (9.7%)', body_text: 'Growth slowed to 2.1%.' },
      { section_name: 'Row5', headline: 'Gulf others — $6.2B (16.2%)', body_text: 'Qatar grew fastest at 14%.' },
      { section_name: 'Footnote', headline: 'Remaining corridors: $6.9B', body_text: 'Source: State Bank of Pakistan.' },
    ],
  } as GraphicStructure

  const RATIOS: Array<[string, number, number]> = [
    ['9:16', 2160, 3840],
    ['1:1', 2160, 2160],
    ['3:4', 2160, 2880],
    ['4:3', 2880, 2160],
    ['16:9', 3840, 2160],
  ]

  it.each(RATIOS)('fits every section within the canvas at %s (no drops, no overflow)', (_label, width, height) => {
    const layout = computeInfographicLayout({ graphicStructure: dense, width, height, credit: 'Berita KS' })
    expect(layout.droppedSections).toEqual([])
    expect(layout.cards).toHaveLength(dense.slides_or_sections.length - 1)
    for (const card of layout.cards) {
      expect(card.y).toBeGreaterThan(0)
      expect(card.y + card.h).toBeLessThanOrEqual(height)
      for (const t of card.texts) {
        expect(t.y).toBeLessThanOrEqual(height)
        expect(t.y).toBeGreaterThanOrEqual(card.y)
      }
    }
    // Cards start below the title block, and the credit sits below the last card.
    const lastTitleY = Math.max(...layout.titleTexts.map((t) => t.y))
    expect(layout.cards[0].y).toBeGreaterThan(lastTitleY)
    if (layout.creditText) {
      const lastCard = layout.cards[layout.cards.length - 1]
      expect(layout.creditText.y).toBeGreaterThan(lastCard.y + lastCard.h)
    }
  })

  it('scales type off the SHORT edge (with adaptive shrink) so landscape keeps every section', () => {
    const portrait = computeInfographicLayout({ graphicStructure: dense, width: 2160, height: 3840 })
    const landscape = computeInfographicLayout({ graphicStructure: dense, width: 3840, height: 2160 })
    expect(portrait.droppedSections).toEqual([])
    expect(landscape.droppedSections).toEqual([])
    // Base ramp rides min(w,h)/1080 = 2 for both; landscape may shrink adaptively but never
    // below the 0.65 floor, and must never scale off the 3840 width (which would be 3.56).
    expect(landscape.scale).toBeLessThanOrEqual(portrait.scale)
    expect(landscape.scale).toBeGreaterThanOrEqual(2 * 0.65)
  })

  it('reports (never silently paints past the edge) when the canvas is genuinely over budget', () => {
    const tiny = computeInfographicLayout({ graphicStructure: dense, width: 540, height: 300 })
    // Whatever fits, fits inside; the rest is reported.
    for (const card of tiny.cards) expect(card.y + card.h).toBeLessThanOrEqual(300)
    expect(tiny.cards.length + tiny.droppedSections.length).toBe(dense.slides_or_sections.length - 1)
  })
})

describe('buildInfographicImageMetadata', () => {
  it('produces the stable jsonb shape with provenance fields', () => {
    const meta = buildInfographicImageMetadata(
      {
        ok: true,
        imageUrl: 'https://sb.example/i.png',
        storagePath: 'run-1/v2.png',
        model: 'seedream-5-0-260128',
        refTier: 'uploaded',
        promptUsed: 'p',
        mimeType: 'image/png',
      },
      { newsId: 'n-1', artifactId: 'a-1', styleGuidance: 'dark navy\nmore contrast' },
    )
    expect(meta).toMatchObject({
      image_url: 'https://sb.example/i.png',
      storage_path: 'run-1/v2.png',
      model: 'seedream-5-0-260128',
      ref_tier: 'uploaded',
      style_guidance: 'dark navy\nmore contrast',
      news_id: 'n-1',
      artifact_id: 'a-1',
      text_response: null,
    })
    expect(typeof meta.generated_at).toBe('string')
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
