import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-2027 — a Seedream CONTENT refusal goes to the fallback editors; anything else does not.
const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  submitSeedreamTargetedEdit: vi.fn(),
  persistSeedreamCarouselEditResult: vi.fn(),
  persistSeedreamAiImageEditResult: vi.fn(),
  applySeedreamCarouselEdit: vi.fn(),
  runImageEditFallback: vi.fn(),
  safeFetch: vi.fn(),
}))

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('./seedream-targeted-edit', async (original) => {
  const actual = await original<typeof import('./seedream-targeted-edit')>()
  return { ...actual, submitSeedreamTargetedEdit: mocks.submitSeedreamTargetedEdit, seedreamEditSourceForVendor: async (url: string) => url }
})
vi.mock('@/lib/content/edit-seedream-carousel-variant', () => ({ persistSeedreamCarouselEditResult: mocks.persistSeedreamCarouselEditResult }))
vi.mock('@/lib/content/apply-seedream-carousel-edit', () => ({ applySeedreamCarouselEdit: mocks.applySeedreamCarouselEdit }))
vi.mock('./persist-seedream-ai-image-edit', () => ({ persistSeedreamAiImageEditResult: mocks.persistSeedreamAiImageEditResult }))
vi.mock('./seedream-layer-runtime', () => ({
  assertSeedreamLayerRuntimeSafe: () => ({ originEnv: 'development' }),
  seedreamLayerProviderConcurrency: () => 1,
}))
vi.mock('./image-edit-fallback', async (original) => {
  const actual = await original<typeof import('./image-edit-fallback')>()
  return { ...actual, runImageEditFallback: mocks.runImageEditFallback }
})
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: mocks.safeFetch }))

import { processImageEditFallbackStep, processSeedreamImageEditStep } from './seedream-image-edit-workflow-step'
import { ImageEditFallbackExhaustedError, IMAGE_EDIT_FALLBACK_MODELS } from './image-edit-fallback'
import { SeedreamTargetedEditError } from './seedream-targeted-edit'
import { ALL_EDITORS_REFUSED_PREFIX } from '@/lib/content/slide-edit-card'

const baseJob = {
  id: 'edit-1',
  publisher_id: 'user-1',
  workspace_id: 'workspace-1',
  source_kind: 'carousel_slide',
  source_image_generation_id: null,
  source_variant_id: 'variant-1',
  source_slide_number: 2,
  source_image_url: 'https://project.supabase.co/storage/v1/object/public/A47/slide-2.png',
  instruction: '1. Make the headlight amber.\n2. Make the sky orange.',
  selection: { type: 'areas', areas: [
    { target: { type: 'bbox', x1: 100, y1: 100, x2: 300, y2: 300 }, note: 'Make the headlight amber.' },
    { target: { type: 'point', x: 500, y: 100 }, note: 'Make the sky orange.' },
  ] },
  protected_areas: [],
  size: '1080x1440',
  status: 'processing',
  claim_token: 'claim-1',
  provider_response: null as Record<string, unknown> | null,
}

function clientFor(job: Record<string, unknown> = baseJob, options: { renewed?: boolean; uploadError?: string } = {}) {
  const updates: Array<Record<string, unknown>> = []
  const uploads: Array<{ path: string }> = []
  const rpc = vi.fn(async (name: string) => {
    if (name === 'claim_seedream_image_edit_by_id') return { data: [{ claim_token: 'claim-1', resume_persistence: false }], error: null }
    return { data: null, error: null }
  })
  const from = vi.fn((table: string) => {
    const query: Record<string, unknown> = {}
    let isUpdate = false
    query.select = vi.fn(() => query)
    query.eq = vi.fn(() => query)
    query.is = vi.fn(() => query)
    query.update = vi.fn((payload: Record<string, unknown>) => { updates.push(payload); isUpdate = true; return query })
    query.single = vi.fn(async () => ({
      data: table === 'seedream_image_edits' ? job : table === 'content_render_variants' ? { content_output_id: 'content-1' } : null,
      error: null,
    }))
    query.maybeSingle = vi.fn(async () => {
      if (!isUpdate && table === 'seedream_image_edits') return { data: job, error: null }
      if (isUpdate && 'claimed_at' in (updates[updates.length - 1] ?? {}) && options.renewed === false) return { data: null, error: null }
      return { data: { id: job.id }, error: null }
    })
    return query
  })
  const storage = {
    from: vi.fn(() => ({
      upload: vi.fn(async (path: string) => { uploads.push({ path }); return { error: options.uploadError ? { message: options.uploadError } : null } }),
      createSignedUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://project.supabase.co/sign/${path}?token=t` }, error: null })),
    })),
  }
  return { client: { rpc, from, storage }, rpc, updates, uploads }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.persistSeedreamCarouselEditResult.mockResolvedValue({ id: 'result-variant' })
  mocks.safeFetch.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
})

describe('ENG-2027 — Seedream content refusal', () => {
  it('hands a content refusal to the fallback step without releasing the hold', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.submitSeedreamTargetedEdit.mockRejectedValue(
      new SeedreamTargetedEditError('Seedream targeted edit error 400: OutputImageSensitiveContentDetected', 'rejected', true),
    )

    const result = await processSeedreamImageEditStep({ editId: baseJob.id, workflowRunId: 'wf-1' })

    expect(result).toMatchObject({ editId: baseJob.id, status: 'content_refused', claimToken: 'claim-1' })
    expect(state.rpc).not.toHaveBeenCalledWith('release_seedream_image_edit', expect.anything())
    expect(state.rpc).not.toHaveBeenCalledWith('mark_seedream_image_edit_unknown', expect.anything())
  })

  it('still releases a refusal that is not about content', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.submitSeedreamTargetedEdit.mockRejectedValue(new SeedreamTargetedEditError('Seedream targeted edit error 400: bad size', 'rejected', false))

    const result = await processSeedreamImageEditStep({ editId: baseJob.id, workflowRunId: 'wf-1' })

    expect(result).toEqual({ editId: baseJob.id, status: 'failed' })
    expect(state.rpc).toHaveBeenCalledWith('release_seedream_image_edit', expect.objectContaining({ p_edit_id: baseJob.id }))
  })
})

describe('processImageEditFallbackStep', () => {
  it('saves the fallback picture, checkpoints which model made it, then persists and settles once', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.runImageEditFallback.mockResolvedValue({ bytes: Buffer.from([9, 9]), mimeType: 'image/png', model: IMAGE_EDIT_FALLBACK_MODELS[0] })

    const result = await processImageEditFallbackStep({ editId: baseJob.id, claimToken: 'claim-1', refusal: 'copyright filter' })

    expect(result).toMatchObject({ editId: baseJob.id, status: 'ready', resultVariantId: 'result-variant' })
    expect(state.uploads).toEqual([{ path: 'edit-fallbacks/edit-1.png' }])
    expect(state.updates.some((update) => 'claimed_at' in update)).toBe(true)
    const checkpoint = state.updates.find((update) => update.status === 'persisting')
    expect(checkpoint).toMatchObject({
      model: 'gpt-image-2.5-flare',
      provider_response: expect.objectContaining({ model: 'gpt-image-2.5-flare', fell_back_from: 'seedream-pro' }),
    })
    expect(mocks.persistSeedreamCarouselEditResult).toHaveBeenCalledWith(expect.objectContaining({
      editor: { id: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare' },
      resultUrl: expect.stringContaining('edit-fallbacks/edit-1.png'),
    }))
    expect(state.rpc.mock.calls.filter(([name]) => name === 'settle_seedream_image_edit')).toHaveLength(1)
    expect(state.rpc).not.toHaveBeenCalledWith('release_seedream_image_edit', expect.anything())
  })

  it('releases the hold with the plain prefix when every fallback editor declines', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.runImageEditFallback.mockRejectedValue(new ImageEditFallbackExhaustedError([
      { model: 'GPT Image 2.5 Flare', reason: 'moderation_blocked' },
      { model: 'Nano Banana Pro', reason: 'Gemini blocked the prompt: OTHER' },
    ]))

    const result = await processImageEditFallbackStep({ editId: baseJob.id, claimToken: 'claim-1', refusal: 'copyright filter' })

    expect(result).toEqual({ editId: baseJob.id, status: 'failed' })
    const release = state.rpc.mock.calls.find(([name]) => name === 'release_seedream_image_edit') as unknown as [string, { p_reason: string }]
    expect(release[1].p_reason.startsWith(ALL_EDITORS_REFUSED_PREFIX)).toBe(true)
    expect(release[1].p_reason).toContain('Nano Banana Pro')
    expect(state.rpc).not.toHaveBeenCalledWith('settle_seedream_image_edit', expect.anything())
  })

  it('says it plainly (no "refused") when the backup editors only failed', async () => {
    const state = clientFor()
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.runImageEditFallback.mockRejectedValue(new ImageEditFallbackExhaustedError([
      { model: 'GPT Image 2.5 Flare', reason: 'OpenRouter 502' },
      { model: 'Nano Banana Pro', reason: 'not tried: out of time' },
    ]))

    await processImageEditFallbackStep({ editId: baseJob.id, claimToken: 'claim-1', refusal: 'copyright filter' })

    const release = state.rpc.mock.calls.find(([name]) => name === 'release_seedream_image_edit') as unknown as [string, { p_reason: string }]
    expect(release[1].p_reason.startsWith(ALL_EDITORS_REFUSED_PREFIX)).toBe(false)
    expect(release[1].p_reason).toContain('could not make it')
  })

  it('releases (never charges) when the fallback picture cannot be saved', async () => {
    const state = clientFor(baseJob, { uploadError: 'bucket full' })
    mocks.createServiceClient.mockResolvedValue(state.client)
    mocks.runImageEditFallback.mockResolvedValue({ bytes: Buffer.from([9]), mimeType: 'image/png', model: IMAGE_EDIT_FALLBACK_MODELS[1] })

    const result = await processImageEditFallbackStep({ editId: baseJob.id, claimToken: 'claim-1', refusal: 'x' })

    expect(result).toEqual({ editId: baseJob.id, status: 'failed' })
    expect(state.rpc).toHaveBeenCalledWith('release_seedream_image_edit', expect.anything())
    expect(state.rpc).not.toHaveBeenCalledWith('settle_seedream_image_edit', expect.anything())
  })

  it('does nothing when the claim was taken back before it started', async () => {
    const state = clientFor(baseJob, { renewed: false })
    mocks.createServiceClient.mockResolvedValue(state.client)

    const result = await processImageEditFallbackStep({ editId: baseJob.id, claimToken: 'claim-1', refusal: 'x' })

    expect(result).toEqual({ editId: baseJob.id, status: 'lost' })
    expect(mocks.runImageEditFallback).not.toHaveBeenCalled()
    expect(state.rpc).not.toHaveBeenCalled()
  })

  it('leaves an edit that is no longer processing alone', async () => {
    const state = clientFor({ ...baseJob, status: 'failed' })
    mocks.createServiceClient.mockResolvedValue(state.client)

    const result = await processImageEditFallbackStep({ editId: baseJob.id, claimToken: 'claim-1', refusal: 'x' })

    expect(result).toEqual({ editId: baseJob.id, status: 'failed' })
    expect(mocks.runImageEditFallback).not.toHaveBeenCalled()
  })

  it('persists a resumed fallback edit with the model that made it', async () => {
    const job = { ...baseJob, status: 'persisting', provider_response: { url: 'https://expired.example/old-link', storage_path: 'edit-fallbacks/edit-1.png', model: 'nano-banana-pro' } }
    const state = clientFor(job)
    state.rpc.mockImplementation(async (name: string) => name === 'claim_seedream_image_edit_by_id'
      ? { data: [{ claim_token: 'claim-1', resume_persistence: true }], error: null }
      : { data: null, error: null })
    mocks.createServiceClient.mockResolvedValue(state.client)

    const result = await processSeedreamImageEditStep({ editId: baseJob.id, workflowRunId: 'wf-1' })

    expect(result).toMatchObject({ status: 'ready' })
    expect(mocks.submitSeedreamTargetedEdit).not.toHaveBeenCalled()
    expect(mocks.persistSeedreamCarouselEditResult).toHaveBeenCalledWith(expect.objectContaining({
      editor: { id: 'nano-banana-pro', label: 'Nano Banana Pro' },
      // Re-signed from our own bucket, not the checkpointed (possibly expired) link.
      resultUrl: 'https://project.supabase.co/sign/edit-fallbacks/edit-1.png?token=t',
    }))
  })
})
