import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createCarouselRenderVariant: vi.fn(),
  completeCarouselRenderVariant: vi.fn(),
  safeFetch: vi.fn(),
}))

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
      source,
    })

    expect(result).toBe(existing)
    expect(mocks.createCarouselRenderVariant).toHaveBeenCalledWith(expect.objectContaining({
      id: existing.id,
    }))
    expect(mocks.safeFetch).not.toHaveBeenCalled()
    expect(mocks.completeCarouselRenderVariant).not.toHaveBeenCalled()
  })
})
