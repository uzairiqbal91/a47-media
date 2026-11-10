/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deterministicAutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
import { imageRequest } from '@/lib/mcp/start-media'

// The Seedream key is read once at import, so the configured check is stubbed rather than the env.
vi.mock('@/lib/ai/seedream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: () => true,
}))

const PUBLISHER = '11111111-1111-4111-8111-111111111111'

function references(count: number): { id: string }[] {
  return Array.from({ length: count }, (_, index) => ({ id: `ref-${index}` }))
}

function bodyOf(result: ReturnType<typeof imageRequest>): Record<string, unknown> {
  if ('error' in result) throw new Error(result.error)
  return result.body
}

describe('MCP start_image model choice (ENG-2021)', () => {
  beforeEach(() => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter')
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('paints a plain request with Flare, though the Studio Auto order starts with Sunburst', () => {
    const studio = deterministicAutoImagePlan(
      { prompt: 'a red bicycle', referenceImages: [], imageCount: 1 },
      { 'gpt-image-2.5-flare': true, 'gpt-image-2.5-sunburst': true },
    )
    expect(studio.model).toBe('gpt-image-2.5-sunburst')

    expect(bodyOf(imageRequest({ prompt: 'a red bicycle' })).model).toBe('gpt-image-2.5-flare')
    expect(bodyOf(imageRequest({ prompt: 'a red bicycle', model: 'Auto' })).model).toBe('gpt-image-2.5-flare')
  })

  it('paints a plain request with references with Flare', () => {
    const body = bodyOf(imageRequest({ prompt: 'same shoe, new street', references: references(2) }, PUBLISHER))
    expect(body.model).toBe('gpt-image-2.5-flare')
  })

  it('keeps a named model', () => {
    expect(bodyOf(imageRequest({ prompt: 'a red bicycle', model: 'gpt-image-2.5-sunburst' })).model)
      .toBe('gpt-image-2.5-sunburst')
    expect(bodyOf(imageRequest({ prompt: 'a red bicycle', model: 'nano-banana-pro' })).model).toBe('nano-banana-pro')
  })

  it('still sends a batch to Seedream and many references to Nano Banana Pro', () => {
    expect(bodyOf(imageRequest({ prompt: 'a red bicycle', count: 3 })).model).toBe('seedream')
    const many = bodyOf(imageRequest({ prompt: 'a red bicycle', references: references(11) }, PUBLISHER))
    expect(many.model).toBe('nano-banana-pro')
  })
})
