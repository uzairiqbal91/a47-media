import { beforeEach, describe, expect, it, vi } from 'vitest'

const higgsfield = vi.hoisted(() => ({
  getGenerationStatus: vi.fn(),
  submitGeneration: vi.fn(),
  uploadInputFile: vi.fn(),
}))

vi.mock('@/lib/studio/higgsfield-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/studio/higgsfield-client')>()
  return {
    ...actual,
    getGenerationStatus: higgsfield.getGenerationStatus,
    submitGeneration: higgsfield.submitGeneration,
    uploadInputFile: higgsfield.uploadInputFile,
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
    select: () => {
      const read = { eq: () => read, maybeSingle: async () => ({ data: { options: { ratio: '16:9' } }, error: null }) }
      return read
    },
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
    higgsfield.uploadInputFile.mockReset()
  })

  const pictureUrl = 'https://proj.supabase.co/storage/v1/object/sign/ai_videos/pub/uploads/product.webp?token=abc'
  const clipUrl = 'https://proj.supabase.co/storage/v1/object/public/ai_videos/pub/uploads/clip.mp4'
  const higgsfieldPicture = 'https://cdn.higgsfield.ai/pic.webp'
  const higgsfieldClip = 'https://cdn.higgsfield.ai/clip.mp4'

  function clientWithDownload(
    download: (bucket: string, path: string) => Promise<{ data: Blob | null; error: { message: string } | null }>,
  ) {
    const recorded = clientRecording()
    const rpc = vi.fn(async () => ({ data: 10, error: null }))
    recorded.client.rpc = rpc
    return {
      ...recorded,
      rpc,
      client: {
        ...recorded.client,
        storage: {
          from: (bucket: string) => ({
            download: (path: string) => download(bucket, path),
          }),
        },
      },
    }
  }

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
    expect(higgsfield.uploadInputFile).not.toHaveBeenCalled()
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
      error_message: null,
      options: { ratio: '16:9', submitIndeterminate: { provider: 'higgsfield', reason: 'timed out' } },
    })
    expect(updates.at(-1)?.external_task_id).toBeUndefined()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('sends Higgsfield its own file link instead of our storage link', async () => {
    const downloads: Array<{ bucket: string; path: string }> = []
    const { client } = clientWithDownload(async (bucket, path) => {
      downloads.push({ bucket, path })
      return { data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }
    })
    higgsfield.uploadInputFile.mockImplementation(async (_bytes: Buffer, contentType: string) => {
      if (contentType === 'image/webp') return higgsfieldPicture
      if (contentType === 'video/mp4') return higgsfieldClip
      throw new Error(`unexpected ${contentType}`)
    })
    higgsfield.submitGeneration.mockResolvedValue({ requestId: 'req-pic', statusUrl: '', cancelUrl: '' })
    await submitPowerStudioHiggsfieldJobs(client as never, {
      rowIds: ['row-1', 'row-2'],
      publisherId: 'pub',
      perVideoCost: 15,
      submission: {
        endpoint: 'bytedance/seedance-2.5/reference-to-video',
        body: {
          prompt: 'a shampoo clip',
          image_urls: [pictureUrl],
          video_urls: [clipUrl],
        },
      },
    })
    expect(downloads).toEqual([
      { bucket: 'ai_videos', path: 'pub/uploads/product.webp' },
      { bucket: 'ai_videos', path: 'pub/uploads/clip.mp4' },
    ])
    expect(higgsfield.uploadInputFile).toHaveBeenCalledTimes(2)
    expect(higgsfield.submitGeneration).toHaveBeenCalledTimes(2)
    expect(higgsfield.submitGeneration).toHaveBeenCalledWith(
      'bytedance/seedance-2.5/reference-to-video',
      expect.objectContaining({
        image_urls: [higgsfieldPicture],
        video_urls: [higgsfieldClip],
      }),
    )
    const sent = JSON.stringify(higgsfield.submitGeneration.mock.calls)
    expect(sent).not.toContain('supabase.co')
    expect(sent).not.toContain('token=')
  })

  it('refunds and does not submit when our file cannot be read', async () => {
    const { client, updates, rpc } = clientWithDownload(async () => ({ data: null, error: { message: 'missing' } }))
    await submitPowerStudioHiggsfieldJobs(client as never, {
      rowIds: ['row-1'],
      publisherId: 'pub',
      perVideoCost: 15,
      submission: {
        endpoint: 'bytedance/seedance-2.5/reference-to-video',
        body: { prompt: 'a shampoo clip', image_urls: [pictureUrl] },
      },
    })
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
    expect(higgsfield.uploadInputFile).not.toHaveBeenCalled()
    expect(updates.at(-1)).toMatchObject({
      status: 'failed',
      error_message: 'The picture could not be sent.',
    })
    expect(rpc).toHaveBeenCalled()
  })

  it('refunds a Higgsfield storage failure instead of leaving the job uncertain', async () => {
    const { client, updates, rpc } = clientWithDownload(async () => ({
      data: new Blob([Uint8Array.from([1])]),
      error: null,
    }))
    higgsfield.uploadInputFile.mockRejectedValue(new HiggsfieldError('Upload to Higgsfield storage failed (500).', 500, 'server'))
    await submitPowerStudioHiggsfieldJobs(client as never, {
      rowIds: ['row-1'],
      publisherId: 'pub',
      perVideoCost: 15,
      submission: {
        endpoint: 'bytedance/seedance-2.5/reference-to-video',
        body: { prompt: 'a shampoo clip', image_urls: [pictureUrl] },
      },
    })
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
    expect(updates.at(-1)).toMatchObject({
      status: 'failed',
      error_message: 'The picture could not be sent.',
    })
    expect(updates.some(update => update.status === 'processing')).toBe(false)
    expect(rpc).toHaveBeenCalled()
  })

  it('does not download a file that belongs to someone else', async () => {
    const download = vi.fn()
    const { client, updates, rpc } = clientWithDownload(download)
    await submitPowerStudioHiggsfieldJobs(client as never, {
      rowIds: ['row-1'],
      publisherId: 'pub',
      perVideoCost: 15,
      submission: {
        endpoint: 'bytedance/seedance-2.5/image-to-video',
        body: {
          prompt: 'a shampoo clip',
          image_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/someone-else/uploads/pic.png',
        },
      },
    })
    expect(download).not.toHaveBeenCalled()
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
    expect(updates.at(-1)?.status).toBe('failed')
    expect(rpc).toHaveBeenCalled()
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
