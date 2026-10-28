import { createHmac } from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  getGenerationStatus: vi.fn(),
  assertUrlSafeToFetch: vi.fn(),
  downloadAndUploadVideo: vi.fn(),
  refundVideoCredits: vi.fn(async () => true),
  syncGenerationFeedRow: vi.fn(async () => ({ synced: true })),
  drainPendingJobs: vi.fn(async () => ({ submitted: 0, failed: 0, skipped: 0 })),
  afterWork: [] as Promise<void>[],
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))
vi.mock('@/lib/studio/higgsfield-client', () => ({ getGenerationStatus: mocks.getGenerationStatus }))
vi.mock('@/lib/net/safe-fetch', () => ({ assertUrlSafeToFetch: mocks.assertUrlSafeToFetch }))
vi.mock('@/lib/storage/upload-video', () => ({ downloadAndUploadVideo: mocks.downloadAndUploadVideo }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: mocks.refundVideoCredits }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow: mocks.syncGenerationFeedRow }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: mocks.drainPendingJobs }))
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return {
    ...actual,
    after: (fn: () => Promise<void>) => {
      mocks.afterWork.push(Promise.resolve().then(fn))
    },
  }
})

import { handleHiggsfieldCustomerCallback, pollHiggsfieldCustomerVideos } from '@/lib/ai/higgsfield-customer-settle'

const JOB = '11111111-1111-4111-8111-111111111111'
const KEY = 'id:secret'

interface Row {
  id: string
  publisher_id: string
  credit_cost: number
  external_task_id: string | null
  client_workspace_id: string | null
  status: string
  provider: string
  updated_at: string
  video_url?: string
  error_message?: string
  options?: unknown
}

function db(rows: Row[], readError: { message: string } | null = null) {
  const updates: Array<Record<string, unknown>> = []
  const client = {
    from: () => {
      const filters: Record<string, unknown> = {}
      let payload: Record<string, unknown> | null = null
      const matches = (row: Row) => {
        if (typeof filters.updated_at_lt === 'number' && new Date(row.updated_at).getTime() >= filters.updated_at_lt) return false
        return Object.entries(filters).every(([key, value]) => {
          if (key === 'updated_at_lt') return true
          const current = row[key as keyof Row]
          return Array.isArray(value) ? value.includes(current) : current === value
        })
      }
      const chain = {
        select: () => chain,
        update: (next: Record<string, unknown>) => {
          payload = next
          return chain
        },
        eq: (column: string, value: unknown) => {
          filters[column] = value
          return chain
        },
        in: (column: string, value: unknown[]) => {
          filters[column] = value
          return chain
        },
        not: () => chain,
        is: () => chain,
        lt: (column: string, value: string) => {
          if (column === 'updated_at') filters.updated_at_lt = new Date(value).getTime()
          return chain
        },
        order: () => chain,
        limit: async () => ({ data: readError ? null : rows.filter(matches), error: readError }),
        // Supabase runs an awaited update without `.select()`. The chain has to be thenable.
        then: (onFulfilled?: (value: { data: null; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) => {
          if (payload) {
            const hit = rows.find(matches) ?? null
            if (hit) {
              Object.assign(hit, payload)
              updates.push({ id: hit.id, ...payload })
            }
            payload = null
          }
          return Promise.resolve({ data: null, error: null }).then(onFulfilled, onRejected)
        },
        maybeSingle: async () => {
          if (readError) return { data: null, error: readError }
          const hit = rows.find(matches) ?? null
          if (payload && hit) {
            Object.assign(hit, payload)
            updates.push({ id: hit.id, ...payload })
            payload = null
          }
          return { data: hit, error: null }
        },
      }
      return chain
    },
  }
  return { client: client as unknown as SupabaseClient, updates, rows }
}

function row(over: Partial<Row> = {}): Row {
  return {
    id: JOB,
    publisher_id: 'publisher-1',
    credit_cost: 13,
    external_task_id: 'hf-task-1',
    client_workspace_id: 'workspace-1',
    status: 'processing',
    provider: 'higgsfield',
    updated_at: new Date(Date.now() - 60_000).toISOString(),
    ...over,
  }
}

function post(token: string) {
  return new NextRequest(`https://app.example/api/webhook/higgsfield?job=${JOB}&token=${token}&kind=video`, {
    method: 'POST',
    body: JSON.stringify({ status: 'completed', payload: { video: { url: 'https://evil.example/steal.mp4' } } }),
  })
}

const settled = () => Promise.all(mocks.afterWork.splice(0))

let previousKey: string | undefined

beforeEach(() => {
  previousKey = process.env.HIGGSFIELD_API_KEY
  process.env.HIGGSFIELD_API_KEY = KEY
  mocks.createServiceClient.mockReset()
  mocks.getGenerationStatus.mockReset()
  mocks.assertUrlSafeToFetch.mockReset().mockResolvedValue(undefined)
  mocks.downloadAndUploadVideo.mockReset().mockResolvedValue({
    ok: true,
    storagePath: 'publisher-1/clip.mp4',
    videoUrl: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/clip.mp4',
    storageProvider: 'supabase',
    fileSizeBytes: 10,
  })
  mocks.refundVideoCredits.mockClear()
  mocks.syncGenerationFeedRow.mockClear()
  mocks.drainPendingJobs.mockClear()
  mocks.afterWork.length = 0
})

afterEach(() => {
  if (previousKey === undefined) delete process.env.HIGGSFIELD_API_KEY
  else process.env.HIGGSFIELD_API_KEY = previousKey
})

describe('customer Higgsfield callback', () => {
  it('rejects a bad token before any lookup', async () => {
    const res = await handleHiggsfieldCustomerCallback(post('nope'))
    expect(res.status).toBe(401)
    expect(mocks.createServiceClient).not.toHaveBeenCalled()
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
  })

  it('asks Higgsfield to call again when the signing key is missing', async () => {
    delete process.env.HIGGSFIELD_API_KEY
    const res = await handleHiggsfieldCustomerCallback(post('abc'))
    expect(res.status).toBe(503)
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
  })

  it('acks progress without a refund', async () => {
    const store = db([row()])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockResolvedValue({ status: 'queued', outputUrls: [], error: null })
    const token = tokenFor(JOB)
    const res = await handleHiggsfieldCustomerCallback(post(token))
    expect(res.status).toBe(200)
    expect(store.updates).toEqual([])
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
    expect(mocks.downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it('refunds a real refusal and does not copy a file', async () => {
    const store = db([row()])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockResolvedValue({ status: 'nsfw', outputUrls: [], error: null })
    const res = await handleHiggsfieldCustomerCallback(post(tokenFor(JOB)))
    expect(res.status).toBe(200)
    expect(store.rows[0].status).toBe('failed')
    expect(mocks.refundVideoCredits).toHaveBeenCalledWith(store.client, JOB, 'publisher-1', 13, 'Higgsfield blocked this clip')
    expect(mocks.downloadAndUploadVideo).not.toHaveBeenCalled()
    expect(mocks.drainPendingJobs).toHaveBeenCalledOnce()
  })

  it('copies the status-endpoint file into our bucket and ignores the callback body', async () => {
    const store = db([row()])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockResolvedValue({
      status: 'completed',
      outputUrls: ['https://cdn.higgsfield.test/out.mp4'],
      error: null,
    })
    const res = await handleHiggsfieldCustomerCallback(post(tokenFor(JOB)))
    expect(res.status).toBe(200)
    expect(store.rows[0].status).toBe('downloading')
    await settled()
    expect(mocks.assertUrlSafeToFetch).toHaveBeenCalledWith('https://cdn.higgsfield.test/out.mp4')
    expect(mocks.downloadAndUploadVideo).toHaveBeenCalledWith(expect.objectContaining({
      videoUrl: 'https://cdn.higgsfield.test/out.mp4',
      upsert: true,
    }))
    expect(store.rows[0].status).toBe('completed')
    expect(store.rows[0].video_url).toBe('https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/clip.mp4')
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
    expect(mocks.syncGenerationFeedRow).toHaveBeenCalledOnce()
    expect(mocks.drainPendingJobs).toHaveBeenCalledOnce()
  })

  it('does not refund when the status lookup fails', async () => {
    const store = db([row()])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockRejectedValue(new Error('timed out'))
    const res = await handleHiggsfieldCustomerCallback(post(tokenFor(JOB)))
    expect(res.status).toBe(503)
    expect(store.rows[0].status).toBe('processing')
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
  })

  it('stops retries for a row that is not a customer Higgsfield job', async () => {
    const store = db([row({ provider: 'byteplus' })])
    mocks.createServiceClient.mockResolvedValue(store.client)
    const res = await handleHiggsfieldCustomerCallback(post(tokenFor(JOB)))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ignored: true })
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
  })

  it('puts a failed copy back to processing instead of refunding', async () => {
    const store = db([row()])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockResolvedValue({
      status: 'completed',
      outputUrls: ['https://cdn.higgsfield.test/out.mp4'],
      error: null,
    })
    mocks.downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'Provider returned non-video content' })
    await handleHiggsfieldCustomerCallback(post(tokenFor(JOB)))
    await settled()
    expect(store.rows[0].status).toBe('processing')
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
    expect(mocks.drainPendingJobs).not.toHaveBeenCalled()
  })
})

describe('customer Higgsfield callback for a submit that got no answer (ENG-1386)', () => {
  const REQUEST = '22222222-2222-4222-8222-222222222222'
  const marker = (provider: string) => ({ submitIndeterminate: { provider, at: new Date().toISOString(), accountIndex: null, reason: 'timeout' } })
  const postBody = (body: Record<string, unknown>) => new NextRequest(
    `https://app.example/api/webhook/higgsfield?job=${JOB}&token=${tokenFor(JOB)}&kind=video`,
    { method: 'POST', body: JSON.stringify(body) },
  )

  it('adopts the request the callback names once Higgsfield knows it, then finishes the clip', async () => {
    const store = db([row({ external_task_id: null, options: { duration: 5, ...marker('higgsfield') } })])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockResolvedValue({ status: 'completed', outputUrls: ['https://cdn.higgsfield.test/out.mp4'], error: null })
    const res = await handleHiggsfieldCustomerCallback(postBody({ request_id: REQUEST, status: 'completed' }))
    await settled()
    expect(res.status).toBe(200)
    expect(mocks.getGenerationStatus).toHaveBeenCalledWith(REQUEST, expect.any(Number))
    expect(store.updates[0]).toMatchObject({ id: JOB, external_task_id: REQUEST, options: { duration: 5 } })
    expect(store.updates[0].options).not.toHaveProperty('submitIndeterminate')
    expect(store.rows[0].status).toBe('completed')
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
  })

  it('reads a job-set callback by its own id', async () => {
    const store = db([row({ external_task_id: null, options: marker('higgsfield') })])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockResolvedValue({ status: 'in_progress', outputUrls: [], error: null })
    const res = await handleHiggsfieldCustomerCallback(postBody({ id: REQUEST, type: 'video', jobs: [] }))
    expect(res.status).toBe(200)
    expect(store.rows[0].external_task_id).toBe(REQUEST)
  })

  it('adopts nothing when Higgsfield does not know the request, and refunds nothing', async () => {
    const store = db([row({ external_task_id: null, options: marker('higgsfield') })])
    mocks.createServiceClient.mockResolvedValue(store.client)
    mocks.getGenerationStatus.mockRejectedValue(new Error('not found'))
    const res = await handleHiggsfieldCustomerCallback(postBody({ request_id: REQUEST, status: 'completed' }))
    expect(res.status).toBe(503)
    expect(store.updates).toEqual([])
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
  })

  it('still waits for the id on a row that is not flagged, or flagged for another provider', async () => {
    for (const options of [{}, marker('fal')]) {
      const store = db([row({ external_task_id: null, options })])
      mocks.createServiceClient.mockResolvedValue(store.client)
      const res = await handleHiggsfieldCustomerCallback(postBody({ request_id: REQUEST, status: 'completed' }))
      expect(res.status).toBe(503)
      expect(store.updates).toEqual([])
    }
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
  })
})

describe('customer Higgsfield minute check', () => {
  it('finishes a processing row the callback missed', async () => {
    const store = db([row({ updated_at: new Date(Date.now() - 2 * 60_000).toISOString() })])
    mocks.getGenerationStatus.mockResolvedValue({
      status: 'completed',
      outputUrls: ['https://cdn.higgsfield.test/out.mp4'],
      error: null,
    })
    const result = await pollHiggsfieldCustomerVideos(store.client)
    expect(result).toMatchObject({ checked: 1, completed: 1, failed: 0 })
    expect(store.rows[0].status).toBe('completed')
    expect(store.rows[0].video_url).toContain('/ai_videos/')
    expect(mocks.drainPendingJobs).toHaveBeenCalledOnce()
  })

  it('retries a copy that was claimed and then stopped', async () => {
    const store = db([row({
      status: 'downloading',
      updated_at: new Date(Date.now() - 4 * 60_000).toISOString(),
    })])
    mocks.getGenerationStatus.mockResolvedValue({
      status: 'completed',
      outputUrls: ['https://cdn.higgsfield.test/out.mp4'],
      error: null,
    })
    const result = await pollHiggsfieldCustomerVideos(store.client)
    expect(result).toMatchObject({ checked: 1, completed: 1, failed: 0 })
    expect(store.rows[0].video_url).toContain('/ai_videos/')
  })

  it('does not start a second copy while the first is still moving', async () => {
    const store = db([row({ status: 'downloading', updated_at: new Date().toISOString() })])
    const result = await pollHiggsfieldCustomerVideos(store.client)
    expect(result.checked).toBe(0)
    expect(mocks.downloadAndUploadVideo).not.toHaveBeenCalled()
  })

  it('leaves a just-submitted row for the callback', async () => {
    const store = db([row({ updated_at: new Date().toISOString() })])
    const result = await pollHiggsfieldCustomerVideos(store.client)
    expect(result.checked).toBe(0)
    expect(mocks.getGenerationStatus).not.toHaveBeenCalled()
  })

  it('does not refund an unknown status', async () => {
    const store = db([row({ updated_at: new Date(Date.now() - 2 * 60_000).toISOString() })])
    mocks.getGenerationStatus.mockResolvedValue({ status: 'processing', outputUrls: [], error: null })
    const result = await pollHiggsfieldCustomerVideos(store.client)
    expect(result).toMatchObject({ checked: 1, completed: 0, failed: 0 })
    expect(store.rows[0].status).toBe('processing')
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
  })
})

function tokenFor(jobId: string): string {
  return createHmac('sha256', KEY).update(jobId).digest('hex')
}
