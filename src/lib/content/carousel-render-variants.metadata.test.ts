import { describe, expect, it } from 'vitest'
import { updateCarouselRenderVariantMetadataIf } from './carousel-render-variants'

function row() {
  return {
    id: 'variant-1', content_output_id: 'output-1', run_id: 'run-1', client_workspace_id: 'workspace-1',
    method: 'ai_reference', status: 'needs_review', attempt_number: 1, is_selected: true,
    image_urls: ['https://assets.example/slide.png'], qa_snapshot: {},
    render_metadata: { model_route: 'gpt-image-2', preserved: true },
    model: 'gpt-image-2', prompt_version: 'v4', created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  }
}

function client(options: { conflicts?: number } = {}) {
  let current = row()
  let conflicts = options.conflicts ?? 0
  return {
    get current() { return current },
    from() {
      let updatePayload: Record<string, unknown> | null = null
      const builder = {
        select() { return builder },
        eq() { return builder },
        update(payload: Record<string, unknown>) { updatePayload = payload; return builder },
        async maybeSingle() {
          if (!updatePayload) return { data: current, error: null }
          if (conflicts > 0) {
            conflicts -= 1
            current = { ...current, updated_at: `2026-01-01T00:00:0${conflicts + 1}.000Z` }
            return { data: null, error: null }
          }
          current = { ...current, ...updatePayload } as typeof current
          return { data: current, error: null }
        },
      }
      return builder
    },
  }
}

describe('carousel variant metadata patches', () => {
  it('merges reconstruction progress without replacing renderer metadata', async () => {
    const service = client()
    const result = await updateCarouselRenderVariantMetadataIf({
      client: service as never,
      variantId: 'variant-1',
      buildPatch: () => ({ editable_reconstruction: { version: 1, status: 'queued' } }),
    })
    expect(result.applied).toBe(true)
    expect(service.current.render_metadata).toEqual({
      model_route: 'gpt-image-2', preserved: true,
      editable_reconstruction: { version: 1, status: 'queued' },
    })
  })

  it('re-reads and retries after an optimistic updated_at conflict', async () => {
    const service = client({ conflicts: 1 })
    const result = await updateCarouselRenderVariantMetadataIf({
      client: service as never,
      variantId: 'variant-1',
      buildPatch: () => ({ editable_reconstruction: { version: 1, status: 'analysing' } }),
    })
    expect(result.applied).toBe(true)
    expect(service.current.render_metadata).toMatchObject({
      model_route: 'gpt-image-2', editable_reconstruction: { status: 'analysing' },
    })
  })
})
