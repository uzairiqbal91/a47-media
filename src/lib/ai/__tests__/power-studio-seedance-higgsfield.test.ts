import { beforeEach, describe, expect, it, vi } from 'vitest'

const higgsfield = vi.hoisted(() => ({
  getGenerationStatus: vi.fn(),
  submitGeneration: vi.fn(),
}))

vi.mock('@/lib/studio/higgsfield-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/studio/higgsfield-client')>()
  return {
    ...actual,
    getGenerationStatus: higgsfield.getGenerationStatus,
    submitGeneration: higgsfield.submitGeneration,
  }
})

vi.mock('@/lib/storage/upload-video', () => ({
  uploadVideoToStorage: vi.fn(async () => ({
    storagePath: 'pub/row-1.mp4',
    videoUrl: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/pub/row-1.mp4',
    storageProvider: 'supabase',
  })),
}))

vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 })),
}))

import { HiggsfieldError } from '@/lib/studio/higgsfield-client'
import {
  advanceHiggsfieldPublisherJob,
  higgsfieldSubmissionFromPublisherOptions,
  powerStudioUsesHiggsfieldSeedance,
  submitPowerStudioHiggsfieldJobs,
} from '@/lib/ai/power-studio-seedance-higgsfield'

function clientRecording() {
  const updates: Array<Record<string, unknown>> = []
  const from = () => ({
    update: (payload: Record<string, unknown>) => {
      updates.push(payload)
      const api = {
        eq: () => api,
        in: () => api,
        select: () => api,
        maybeSingle: async () => ({ data: { id: 'row-1' }, error: null }),
      }
      return api
    },
  })
  return {
    updates,
    client: {
      from,
      rpc: async () => ({ data: 10, error: null }),
    },
  }
}

const row = {
  id: 'row-1',
  publisher_id: 'pub',
  credit_cost: 12,
  external_task_id: 'req-1',
  status: 'processing',
  updated_at: new Date().toISOString(),
}

const BEFORE_CUTOFF = Date.parse('2026-09-30T23:59:59.999Z')
const AFTER_CUTOFF = Date.parse('2026-10-01T00:00:00.000Z')

describe('powerStudioUsesHiggsfieldSeedance', () => {
  it('is on for Power Studio Seedance 2.5 through 30 September 2026 UTC', () => {
    expect(powerStudioUsesHiggsfieldSeedance('power-studio', 'seedance-2-5', {}, BEFORE_CUTOFF)).toBe(true)
    expect(powerStudioUsesHiggsfieldSeedance('power-studio', 'seedance-2-0', {}, BEFORE_CUTOFF)).toBe(false)
    expect(powerStudioUsesHiggsfieldSeedance(undefined, 'seedance-2-5', {}, BEFORE_CUTOFF)).toBe(false)
    expect(powerStudioUsesHiggsfieldSeedance('power-studio', 'seedance-2-5', { POWER_STUDIO_SEEDANCE_ROUTE: 'byteplus' }, BEFORE_CUTOFF)).toBe(false)
  })

  it('sends new Power Studio Seedance 2.5 runs back to BytePlus from 1 October 2026 UTC', () => {
    expect(powerStudioUsesHiggsfieldSeedance('power-studio', 'seedance-2-5', {}, AFTER_CUTOFF)).toBe(false)
  })
})

describe('higgsfieldSubmissionFromPublisherOptions', () => {
  it('sends a text run to Higgsfield text-to-video and maps adaptive to 16:9', () => {
    const built = higgsfieldSubmissionFromPublisherOptions('a walking cat', {
      ratio: 'adaptive',
      duration: 5,
      resolution: '720p',
      generateAudio: true,
    })
    expect(built.submission?.endpoint).toBe('bytedance/seedance-2.5/text-to-video')
    expect(built.submission?.body).toMatchObject({
      prompt: 'a walking cat',
      aspect_ratio: '16:9',
      duration: 5,
      resolution: '720p',
      generate_audio: true,
    })
  })

  it('sends a 480p draft as a real 480p Higgsfield render with reference pictures', () => {
    const built = higgsfieldSubmissionFromPublisherOptions('hold the product', {
      ratio: '9:16',
      duration: 8,
      resolution: '480p',
      generateAudio: false,
      references: [{ url: 'https://cdn.example/a.jpg', role: 'reference_image', type: 'image' }],
    })
    expect(built.submission?.endpoint).toBe('bytedance/seedance-2.5/reference-to-video')
    expect(built.submission?.body).toMatchObject({
      aspect_ratio: '9:16',
      resolution: '480p',
      generate_audio: false,
      image_urls: ['https://cdn.example/a.jpg'],
    })
  })

  it('refuses 1080p because Higgsfield only accepts 480p and 720p', () => {
    const built = higgsfieldSubmissionFromPublisherOptions('a walking cat', {
      duration: 5,
      resolution: '1080p',
    })
    expect(built.submission).toBeNull()
    expect(built.error).toMatch(/1080p/)
  })

  it('refuses a prompt Higgsfield will not accept', () => {
    const built = higgsfieldSubmissionFromPublisherOptions('x'.repeat(2001), { duration: 5, resolution: '720p' })
    expect(built.submission).toBeNull()
    expect(built.error).toMatch(/2000/)
  })
})

describe('submitPowerStudioHiggsfieldJobs', () => {
  beforeEach(() => {
    higgsfield.submitGeneration.mockReset()
  })

  it('stores the Higgsfield request id and does not refund a clean submit', async () => {
    higgsfield.submitGeneration.mockResolvedValue({ requestId: 'req-9', statusUrl: '', cancelUrl: '' })
    const { client, updates } = clientRecording()
    await submitPowerStudioHiggsfieldJobs(client as never, {
      rowIds: ['row-1'],
      publisherId: 'pub',
      perVideoCost: 12,
      submission: { endpoint: 'bytedance/seedance-2.5/text-to-video', body: { prompt: 'a cat' } },
    })
    expect(updates[0]).toMatchObject({ status: 'processing', external_task_id: 'req-9' })
    expect(client.rpc).toBeDefined()
    expect(updates.some(update => update.status === 'failed')).toBe(false)
  })

  it('refunds a validation refusal and holds the credit when the submit may have landed', async () => {
    const { client, updates } = clientRecording()
    const rpc = vi.fn(async () => ({ data: 10, error: null }))
    client.rpc = rpc
    higgsfield.submitGeneration.mockRejectedValueOnce(new HiggsfieldError('bad duration', 422, 'validation'))
    await submitPowerStudioHiggsfieldJobs(client as never, {
      rowIds: ['row-1'],
      publisherId: 'pub',
      perVideoCost: 12,
      submission: { endpoint: 'bytedance/seedance-2.5/text-to-video', body: { prompt: 'a cat' } },
    })
    expect(updates.at(-1)?.status).toBe('failed')
    expect(rpc).toHaveBeenCalled()

    updates.length = 0
    rpc.mockClear()
    higgsfield.submitGeneration.mockRejectedValueOnce(new HiggsfieldError('timed out', 0, 'network'))
    await submitPowerStudioHiggsfieldJobs(client as never, {
      rowIds: ['row-1'],
      publisherId: 'pub',
      perVideoCost: 12,
      submission: { endpoint: 'bytedance/seedance-2.5/text-to-video', body: { prompt: 'a cat' } },
    })
    expect(updates.at(-1)).toMatchObject({
      status: 'processing',
      error_message: 'Higgsfield submission outcome is uncertain; automatic resubmission disabled',
    })
    expect(updates.at(-1)?.external_task_id).toBeUndefined()
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('advanceHiggsfieldPublisherJob', () => {
  beforeEach(() => {
    higgsfield.getGenerationStatus.mockReset()
  })

  it('leaves an in-flight render processing', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({ status: 'in_progress', outputUrls: [], error: null, raw: {} })
    const { client, updates } = clientRecording()
    const outcome = await advanceHiggsfieldPublisherJob(client as never, row)
    expect(outcome).toBe('pending')
    expect(updates.some(update => update.status === 'failed' || update.status === 'completed')).toBe(false)
  })

  it('copies a finished video into storage and keeps the reserved credits', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({
      status: 'completed',
      outputUrls: ['https://cdn.example/out.mp4'],
      error: null,
      raw: {},
    })
    const { client, updates } = clientRecording()
    const outcome = await advanceHiggsfieldPublisherJob(client as never, row)
    expect(outcome).toBe('completed')
    expect(updates.at(-1)).toMatchObject({
      status: 'completed',
      video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/pub/row-1.mp4',
      reupload_status: 'completed',
      usage_reconciliation_status: 'no-adjustment',
    })
  })

  it('refunds a failed render', async () => {
    higgsfield.getGenerationStatus.mockResolvedValue({ status: 'failed', outputUrls: [], error: 'nope', raw: {} })
    const { client, updates } = clientRecording()
    const rpc = vi.fn(async () => ({ data: 10, error: null }))
    client.rpc = rpc
    const outcome = await advanceHiggsfieldPublisherJob(client as never, row)
    expect(outcome).toBe('failed')
    expect(updates.some(update => update.status === 'failed')).toBe(true)
    expect(rpc).toHaveBeenCalled()
  })
})
