// @vitest-environment node
/**
 * ENG-2219 — the layered (html_css) render, end to end from the run row to the stored layout metrics: a headline drawn
 * past its box onto the body is cleared before the slide is drawn, and what the reviewer reads (size, scale, safe area)
 * is the slide that shipped, not the layout before it. Only the network, the models and the brand's fonts are faked.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ profile: { current: null as unknown }, loadBrandIdentity: vi.fn() }))

vi.mock('@/lib/ai/generate-graphic-image', async (original) => ({
  ...(await original<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: async () => { throw new Error('no pictures in this test') },
}))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouter: async () => { throw new Error('no model in this test') },
}))
vi.mock('@/lib/brand/brand-identity', async (original) => ({
  ...(await original<typeof import('@/lib/brand/brand-identity')>()),
  loadBrandIdentity: mocks.loadBrandIdentity,
}))
vi.mock('@/lib/content/carousel-style-profile', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-style-profile')>()),
  resolveCarouselStyleProfile: async () => mocks.profile.current,
  loadSelectedStyleReferenceUrls: async () => [],
  loadSelectedStyleReferences: async () => [],
}))
vi.mock('@/lib/brand/workspace-font', async (original) => ({
  ...(await original<typeof import('@/lib/brand/workspace-font')>()),
  loadWorkspaceFont: async () => null,
}))
vi.mock('@/lib/content/carousel-font-registry', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-font-registry')>()),
  loadApprovedCarouselFont: async () => { throw new Error('no fonts in this test') },
}))
vi.mock('@/lib/content/source-image', async (original) => ({
  ...(await original<typeof import('@/lib/content/source-image')>()),
  resolveSourceImageUrls: async () => [],
}))
vi.mock('@/lib/content/carousel-image-matcher', async (original) => {
  const empty = { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] }
  return {
    ...(await original<typeof import('@/lib/content/carousel-image-matcher')>()),
    matchCarouselImages: async () => empty,
    extendCarouselImageMatch: async () => empty,
  }
})
vi.mock('@/lib/content/perplexity-visual-search', async (original) => ({
  ...(await original<typeof import('@/lib/content/perplexity-visual-search')>()),
  discoverPerplexityVisualSources: async () => ({ provider: 'openrouter', model: 'test', status: 'skipped', requestedImages: 0, candidatePages: [] }),
}))
vi.mock('@/lib/content/carousel-entity-classifier', () => ({
  classifyCarouselEntities: async () => ({ status: 'unavailable', reason: 'not called in this test' }),
}))

import { renderHtmlCarouselForRun } from '@/lib/content/render-html-carousel'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const HEADLINE = 'Dubai Fitness Challenge begins its tenth edition on Saturday with free events'
const BODY = 'Organisers expect more than two million people to join the month of runs and rides.'

/** A text layout (no picture box): the box holds three headline lines at 70% of their size, the body right under it. */
function profileWith(headlineY: number, boxHeight: number, bodyY: number) {
  const slot = (box: object, extra: object) => ({ box, align: 'left', minLines: 1, minWords: 1, overflow: 'fit', verticalAlign: 'top', ...extra })
  const layout = {
    source: 'reconciled_component_analysis', confidence: 0.95, warnings: [], overlayTreatments: [],
    // A chart above the headline: no room to grow up.
    semanticElements: [{ componentId: 'above', kind: 'generic', role: 'figure', box: { x: 0, y: 0.2, width: 1, height: headlineY - 0.205 }, confidence: 0.95 }],
    headlineSlot: slot({ x: 0.08, y: headlineY, width: 0.84, height: boxHeight }, {
      maxLines: 3, targetLines: 3, maxWords: 24, presence: 'required', typography: { family: 'sans', sizePx: 64, weight: 700, lineHeight: 1.05, letterSpacingEm: 0 },
    }),
    bodySlot: slot({ x: 0.08, y: bodyY, width: 0.84, height: 0.1 }, {
      maxLines: 3, targetLines: 2, maxWords: 30, minLines: 0, minWords: 0, presence: 'optional', typography: { family: 'sans', sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 },
    }),
  }
  return {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'reference_set', referenceCount: 1,
    referenceSequence: [{ position: 1, slideClass: 'content', archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find((entry) => entry.mediaMode === 'none')!.id, layout }],
  }
}

async function render(profile: unknown, options: Parameters<typeof renderHtmlCarouselForRun>[3] = {}) {
  mocks.profile.current = profile
  const updates: Array<Record<string, unknown>> = []
  const rows: Record<string, unknown> = {
    content_outputs: { id: 'output-1', carousel_copy: { slides: [{ position: 1, content: { headline: HEADLINE, body: BODY } }] } },
    runs: { client_workspace_id: null, metadata: {}, news: { title: 'Dubai Fitness Challenge', summary: 'A fitness month.', sources: [] } },
  }
  const serviceClient = {
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'is', 'in', 'or', 'order', 'limit', 'neq', 'not']) chain[name] = self
      chain.update = (values: Record<string, unknown>) => { updates.push(values); return chain }
      chain.single = chain.maybeSingle = async () => ({ data: rows[table] ?? null, error: null })
      chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
    // ENG-2325 stores the copy through the `write_carousel_copy` function.
    rpc: async (_name: string, args: Record<string, unknown>) => {
      if (args?.p_copy) updates.push({ carousel_copy: args.p_copy })
      return { data: true, error: null }
    },
    storage: { from: () => ({ upload: async () => ({ error: null }), getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files.example/${path}` } }) }) },
  } as unknown as SupabaseClient
  const result = await renderHtmlCarouselForRun('run-1', serviceClient, undefined, options)
  const stored = updates.map((update) => (update.carousel_copy as { render_metadata?: { layout_metrics?: Array<Record<string, unknown>> } } | undefined)?.render_metadata?.layout_metrics).filter(Boolean).at(-1)
  return { result, metric: stored?.[0] as Record<string, never> | undefined }
}

beforeEach(() => {
  mocks.loadBrandIdentity.mockResolvedValue({
    name: 'Test Brand', referenceImageUrls: [], adHocReferenceCount: 0, visualIdentity: {}, palette: [], colors: null,
    paletteDirective: null, lensVoiceBrief: null, logoPlacement: null,
  })
})

describe('the layered render clears a headline drawn past its box (ENG-2219)', () => {
  it('with room: the size kept, the stored safe-area verdict is the shipped slide\'s', async () => {
    const { result, metric } = await render(profileWith(0.56, 0.11, 0.675))
    expect(result).toMatchObject({ rendered: 1, total: 1 })
    expect(metric).toMatchObject({ headlineSize: 64, headlineLines: 3, fitScale: 1, headlineClear: { outcome: 'room', fromPx: 64, toPx: 64 } })
    expect((metric!.safeAreaReasonCodes as string[])).not.toContain('text_overlaps_text')
    expect(metric!.textOverlap).toBeUndefined()
  })

  it('no room: the size, lines and scale stored are the smaller ones drawn, so the reviewer is told', async () => {
    const { metric, result } = await render(profileWith(0.81, 0.105, 0.915))
    const size = metric!.headlineSize as unknown as number
    expect(size).toBeLessThan(0.94 * 64)
    expect(metric!.fitScale as unknown as number).toBeCloseTo(size / 64, 3)
    expect(metric).toMatchObject({ headlineClear: { outcome: 'smaller', fromPx: 64, toPx: size } })
    expect(result.qaSnapshot!.slides[0].reasonCodes).toContain('copy_fit_below_threshold')
  })

  it('close to the render\'s deadline nothing is searched: drawn as before, and the overlap is reported as before', async () => {
    const { metric } = await render(profileWith(0.56, 0.11, 0.675), { deadlineAt: Date.now() + 10_000 })
    expect(metric!.headlineClear).toBeUndefined()
    expect(metric).toMatchObject({ headlineSize: 64, textOverlap: true })
  })
})
