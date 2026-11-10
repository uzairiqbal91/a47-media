import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  submitSeedreamTargetedEdit: vi.fn(),
  persistSeedreamCarouselEditResult: vi.fn(),
  persistSeedreamAiImageEditResult: vi.fn(),
  applySeedreamCarouselEdit: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('./seedream-targeted-edit', async (original) => {
  const actual = await original<typeof import('./seedream-targeted-edit')>()
  return { ...actual, submitSeedreamTargetedEdit: mocks.submitSeedreamTargetedEdit }
})
vi.mock('@/lib/content/edit-seedream-carousel-variant', () => ({
  persistSeedreamCarouselEditResult: mocks.persistSeedreamCarouselEditResult,
}))
vi.mock('@/lib/content/apply-seedream-carousel-edit', () => ({
  applySeedreamCarouselEdit: mocks.applySeedreamCarouselEdit,
}))
vi.mock('./persist-seedream-ai-image-edit', () => ({
  persistSeedreamAiImageEditResult: mocks.persistSeedreamAiImageEditResult,
}))
vi.mock('./seedream-layer-runtime', () => ({
  assertSeedreamLayerRuntimeSafe: () => ({ originEnv: 'development' }),
  seedreamLayerProviderConcurrency: () => 2,
}))

import { processSeedreamImageEditStep } from './seedream-image-edit-workflow-step'
import { SeedreamTargetedEditError } from './seedream-targeted-edit'

const job = {
  id: 'edit-1',
  publisher_id: 'user-1',
  workspace_id: 'workspace-1',
  source_kind: 'carousel_slide',
  source_image_generation_id: null,
  source_variant_id: 'variant-1',
  source_slide_number: 1,
  source_image_url: 'https://source.bytepluses.com/slide.png',
  instruction: 'Replace the selected object with a red notebook.',
  selection: { type: 'point', x: 500, y: 500 },
  protected_areas: [],
  size: '1080x1350',
  status: 'processing',
  claim_token: 'claim-1',
  provider_response: null as { url: string } | null,
}

function clientFor(currentJob = job, resumePersistence = false) {
  const updates: Array<Record<string, unknown>> = []
  const rpc = vi.fn(async (name: string) => {
    if (name === 'claim_seedream_image_edit_by_id') {
      return { data: [{ claim_token: 'claim-1', resume_persistence: resumePersistence }], error: null }
    }
    return { data: null, error: null }
  })
  const from = vi.fn((table: string) => {
    const query: Record<string, unknown> = {}
    query.select = vi.fn(() => query)
    query.eq = vi.fn(() => query)
    query.is = vi.fn(() => query)
    query.update = vi.fn((payload: Record<string, unknown>) => {
      updates.push(payload)
      return query
    })
    query.single = vi.fn(async () => ({
      data: table === 'seedream_image_edits'
        ? currentJob
        : table === 'content_render_variants'
          ? { content_output_id: 'content-1' }
          : null,
      error: null,
    }))
    query.maybeSingle = vi.fn(async () => ({ data: { id: currentJob.id }, error: null }))
    return query
  })
  return { client: { rpc, from }, rpc, updates }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.submitSeedreamTargetedEdit.mockResolvedValue({ url: 'https://result.bytepluses.com/edit.png' })
  mocks.persistSeedreamCarouselEditResult.mockResolvedValue({ id: 'result-variant' })
})

describe('processSeedreamImageEditStep', () => {
  it('checkpoints the provider result, saves a deterministic variant, and settles one credit', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)

    const result = await processSeedreamImageEditStep({ editId: job.id, workflowRunId: 'workflow-1' })

    expect(result).toEqual({
      editId: job.id,
      status: 'ready',
      resultVariantId: 'result-variant',
      resultImageGenerationId: null,
    })
    expect(mocks.submitSeedreamTargetedEdit).toHaveBeenCalledTimes(1)
    expect(mocks.persistSeedreamCarouselEditResult).toHaveBeenCalledWith(expect.objectContaining({
      resultVariantId: job.id,
      sourceVariantId: 'variant-1',
    }))
    expect(state.rpc).toHaveBeenCalledWith('settle_seedream_image_edit', {
      p_edit_id: job.id,
      p_claim_token: 'claim-1',
    })
  })

  it('ENG-2010 — puts the edited slide in use before the edit reads ready', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    const order: string[] = []
    mocks.applySeedreamCarouselEdit.mockImplementation(async () => { order.push('apply'); return { status: 'applied', variant_id: 'result-variant', at: '' } })
    const rpc = state.rpc.getMockImplementation()!
    state.rpc.mockImplementation(async (name: string) => { order.push(name); return rpc(name) })

    await processSeedreamImageEditStep({ editId: job.id, workflowRunId: 'workflow-1' })

    expect(mocks.applySeedreamCarouselEdit).toHaveBeenCalledWith(state.client, { editId: job.id, resultVariantId: 'result-variant', actorUserId: job.publisher_id })
    expect(order.indexOf('apply')).toBeLessThan(order.indexOf('settle_seedream_image_edit'))
  })

  it('releases the reservation only for a definitive provider rejection', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.submitSeedreamTargetedEdit.mockRejectedValue(
      new SeedreamTargetedEditError('Seedream policy rejected the image', 'rejected'),
    )

    const result = await processSeedreamImageEditStep({ editId: job.id, workflowRunId: 'workflow-1' })

    expect(result).toEqual({ editId: job.id, status: 'failed' })
    expect(state.rpc).toHaveBeenCalledWith('release_seedream_image_edit', expect.objectContaining({
      p_edit_id: job.id,
      p_claim_token: 'claim-1',
    }))
    expect(state.rpc).not.toHaveBeenCalledWith('mark_seedream_image_edit_unknown', expect.anything())
  })

  it('ENG-588 — a slide whose link cannot be signed is signed BEFORE the "sent" mark: never marked sent, nothing submitted, reservation released', async () => {
    const supabase = 'https://proj.supabase.co'
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabase)
    try {
      const state = clientFor({ ...job, source_image_url: `${supabase}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png` })
      const createSignedUrls = vi.fn(async () => ({ data: null, error: { message: 'storage down' } }))
      mocks.createServiceClient.mockResolvedValue({ ...state.client, storage: { from: () => ({ createSignedUrls }) } })

      const result = await processSeedreamImageEditStep({ editId: job.id, workflowRunId: 'workflow-1' })

      expect(createSignedUrls).toHaveBeenCalled()
      expect(result).toEqual({ editId: job.id, status: 'failed' })
      expect(state.updates.some((payload) => 'provider_submitted_at' in payload)).toBe(false)
      expect(mocks.submitSeedreamTargetedEdit).not.toHaveBeenCalled()
      expect(state.rpc).toHaveBeenCalledWith('release_seedream_image_edit', expect.objectContaining({ p_edit_id: job.id, p_claim_token: 'claim-1' }))
      expect(state.rpc).not.toHaveBeenCalledWith('mark_seedream_image_edit_unknown', expect.anything())
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('sends the signed source it prepared, and marks the edit sent only after signing', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    await processSeedreamImageEditStep({ editId: job.id, workflowRunId: 'workflow-1' })
    expect(mocks.submitSeedreamTargetedEdit).toHaveBeenCalledWith(expect.objectContaining({ vendorSourceUrl: job.source_image_url }))
    expect(state.updates.some((payload) => 'provider_submitted_at' in payload)).toBe(true)
  })

  it('holds credits for reconciliation when the provider outcome is unknown', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.submitSeedreamTargetedEdit.mockRejectedValue(
      new SeedreamTargetedEditError('Seedream request timed out', 'unknown'),
    )

    const result = await processSeedreamImageEditStep({ editId: job.id, workflowRunId: 'workflow-1' })

    expect(result).toEqual({ editId: job.id, status: 'provider_unknown' })
    expect(state.rpc).toHaveBeenCalledWith('mark_seedream_image_edit_unknown', {
      p_edit_id: job.id,
      p_claim_token: 'claim-1',
    })
    expect(state.rpc).not.toHaveBeenCalledWith('release_seedream_image_edit', expect.anything())
  })

  it('resumes a checkpointed provider result without submitting to BytePlus again', async () => {
    const resumedJob = {
      ...job,
      status: 'persisting',
      provider_response: { url: 'https://result.bytepluses.com/edit.png' },
    }
    const state = clientFor(resumedJob, true)
    mocks.createServiceClient.mockResolvedValue(state.client)

    const result = await processSeedreamImageEditStep({ editId: job.id, workflowRunId: 'workflow-2' })

    expect(result.status).toBe('ready')
    expect(mocks.submitSeedreamTargetedEdit).not.toHaveBeenCalled()
    expect(mocks.persistSeedreamCarouselEditResult).toHaveBeenCalledTimes(1)
  })
})
