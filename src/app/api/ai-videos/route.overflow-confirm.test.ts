import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockCreateServiceClient, mockGetUser } = vi.hoisted(() => ({
  mockCreateServiceClient: vi.fn(),
  mockGetUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: mockCreateServiceClient,
}))

vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(),
  uploadVideoToStorage: vi.fn(),
}))

vi.mock('@/lib/ai/seedance-face-portrait', async () => ({
  waitForAssetPool: (await vi.importActual<typeof import('@/lib/ai/seedance-face-portrait')>('@/lib/ai/seedance-face-portrait')).waitForAssetPool,
  registerDetectedFacePortraits: vi.fn(async () => ({
    rejected: null,
    scans: [{ url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/frame.png', verdict: 'portrait' }],
  })),
  retrySeedanceReferencesAsPortraits: vi.fn(),
  uploadScannedPortraits: vi.fn(async () => ({ rejected: null })),
}))

vi.mock('@/lib/ai/ai-video-providers', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/ai-video-providers')>()
  return {
    ...real,
    submitSeedanceJob: vi.fn(async () => 'bp-task'),
    submitSeedance2Job: vi.fn(async () => 'bp-task'),
  }
})

vi.mock('@/lib/ai/byteplus-accounts', () => ({
  getAccountCounts: vi.fn(async () => new Map([[0, 0]])),
  getAccountCount: vi.fn(() => 1),
  portraitAccountCandidates: vi.fn(() => [0]),
  accountForSeedanceJob: vi.fn(() => 0),
  pickFillFirstAccount: vi.fn(() => 0),
  getKeyForAccount: vi.fn(() => 'bp-key'),
  getMaxGlobalConcurrent: vi.fn(() => 200),
}))

vi.mock('@/lib/ai/byteplus-library', () => ({
  prepareStaffSeedanceReferences: vi.fn(async (_client: unknown, _publisher: unknown, references: unknown) => ({
    references,
    pending: false,
    rejected: null,
  })),
  existingPortraitAccount: vi.fn(async () => null),
}))

vi.mock('server-only', () => ({}))

import { POST } from './route'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'
import { retrySeedanceReferencesAsPortraits, uploadScannedPortraits } from '@/lib/ai/seedance-face-portrait'
import { submitSeedance2Job } from '@/lib/ai/ai-video-providers'

const OWN_UPLOAD = 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/frame.png'

function request(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/ai-videos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: 'A presenter looks into the camera',
      model: 'seedance-2-0',
      options: {
        duration: 5,
        resolution: '720p',
        references: [{ type: 'image', role: 'reference_image', url: OWN_UPLOAD }],
      },
      ...body,
    }),
  })
}

function clientFor(vendor: 'byteplus' | 'higgsfield' | 'fal' | 'error') {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = []
  const inserts: unknown[] = []
  const updates: Record<string, unknown>[] = []
  const client = {
    from: () => {
      let inserted = false
      const builder: unknown = new Proxy({}, {
        get(_target, prop) {
          if (prop === 'then') {
            return (onFulfilled: (value: unknown) => unknown) => Promise.resolve(
              inserted
                ? { data: [{ id: 'video-1' }], error: null, count: 0 }
                : { data: [], error: null, count: 0 },
            ).then(onFulfilled)
          }
          if (prop === 'insert') {
            return (payload: unknown) => {
              inserted = true
              inserts.push(payload)
              return builder
            }
          }
          if (prop === 'update') {
            return (payload: Record<string, unknown>) => {
              updates.push(payload)
              return builder
            }
          }
          if (prop === 'single' || prop === 'maybeSingle') {
            return async () => ({ data: { id: 'request-1' }, error: null })
          }
          return () => builder
        },
      })
      return builder
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args })
      if (fn === 'claim_seedance_face_slot') {
        if (vendor === 'error') return { data: null, error: { message: 'claim failed' } }
        return {
          data: [{ vendor, claim_id: vendor === 'byteplus' ? 'claim-1' : null }],
          error: null,
        }
      }
      if (fn === 'deduct_credits') return { data: 80, error: null }
      if (fn === 'claim_media_generation_request') {
        return { data: { outcome: 'claimed', request_id: 'request-1' }, error: null }
      }
      return { data: null, error: null }
    },
  }
  return { client, rpcs, inserts, updates }
}

describe('POST /api/ai-videos Seedance overflow confirm', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockCreateServiceClient.mockReset()
  })

  afterEach(() => __resetRateLimitForTests())

  it('quotes 368 cents and charges nothing until the higher price is confirmed (ENG-1142)', async () => {
    const { client, rpcs, inserts } = clientFor('higgsfield')
    mockCreateServiceClient.mockResolvedValue(client)

    const response = await POST(request({}))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      needsOverflowConfirm: true,
      credits: 368,
      vendor: 'higgsfield',
    })
    expect(rpcs.map(call => call.fn).filter(fn => fn !== 'is_staff')).toEqual(['claim_seedance_face_slot'])
    expect(inserts).toEqual([])
  })

  it('never quotes the overflow below the BytePlus price (1080p, ENG-1140)', async () => {
    const { client, inserts } = clientFor('higgsfield')
    mockCreateServiceClient.mockResolvedValue(client)

    const response = await POST(request({
      options: { duration: 5, resolution: '1080p', references: [{ type: 'image', role: 'reference_image', url: OWN_UPLOAD }] },
    }))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ needsOverflowConfirm: true, credits: 455 })
    expect(inserts).toEqual([])
  })

  it('charges 368 and records Higgsfield only after that price is confirmed', async () => {
    const { client, rpcs, inserts } = clientFor('higgsfield')
    mockCreateServiceClient.mockResolvedValue(client)

    const response = await POST(request({ confirmOverflowCredits: 368 }))
    expect(response.status).toBe(202)
    const deduct = rpcs.find(call => call.fn === 'deduct_credits')
    expect(deduct?.args.p_amount).toBe(368)
    expect(rpcs.map(call => call.fn)).not.toContain('release_seedance_face_claim')
    const videos = inserts.flat().find(row => row && typeof row === 'object' && 'provider' in row) as { provider?: string; credit_cost?: number; options?: { byteplusCreditCost?: number } } | undefined
    expect(videos).toMatchObject({ provider: 'higgsfield', credit_cost: 368, options: { byteplusCreditCost: 184 } })
    // A full video line may return to BytePlus later; only a full asset pool is marked.
    expect(videos?.options).not.toHaveProperty('overflowReason')
  })

  it('keeps the BytePlus price when the locked claim says this press got the slot', async () => {
    const { client, rpcs, inserts } = clientFor('byteplus')
    mockCreateServiceClient.mockResolvedValue(client)

    const response = await POST(request({}))
    expect(response.status).toBe(202)
    const deduct = rpcs.find(call => call.fn === 'deduct_credits')
    expect(deduct?.args.p_amount).toBe(184)
    expect(rpcs.map(call => call.fn).filter(fn => fn !== 'is_staff')).toEqual([
      'claim_seedance_face_slot',
      'claim_media_generation_request',
      'deduct_credits',
      'release_seedance_face_claim',
    ])
    const videos = inserts.flat().find(row => row && typeof row === 'object' && 'provider' in row) as { provider?: string; credit_cost?: number } | undefined
    expect(videos).toMatchObject({ provider: 'byteplus', credit_cost: 184 })
  })

  // ENG-1688: production CreateAsset answered QuotaSharedPoolExceeded and every face video got
  // a 500 "Could not check the face library". No asset room is "BytePlus is full" too.
  it('offers the overflow price, charges nothing and frees the slot when BytePlus has no asset room', async () => {
    vi.mocked(uploadScannedPortraits).mockResolvedValueOnce({ rejected: null, quotaFull: true, rateLimited: false })
    const { client, rpcs, inserts } = clientFor('byteplus')
    mockCreateServiceClient.mockResolvedValue(client)

    const response = await POST(request({}))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      needsOverflowConfirm: true,
      credits: 368,
      vendor: 'higgsfield',
    })
    expect(rpcs.map(call => call.fn).filter(fn => fn !== 'is_staff')).toEqual([
      'claim_seedance_face_slot',
      'release_seedance_face_claim',
    ])
    expect(inserts).toEqual([])
  })

  it('sends the confirmed press to the overflow vendor when BytePlus still has no asset room', async () => {
    vi.mocked(uploadScannedPortraits).mockResolvedValueOnce({ rejected: null, quotaFull: true, rateLimited: false })
    const { client, rpcs, inserts } = clientFor('byteplus')
    mockCreateServiceClient.mockResolvedValue(client)

    const response = await POST(request({ confirmOverflowCredits: 368 }))
    expect(response.status).toBe(202)
    const fns = rpcs.map(call => call.fn)
    // The BytePlus slot is handed back before the charge, once.
    expect(fns.indexOf('release_seedance_face_claim')).toBeLessThan(fns.indexOf('deduct_credits'))
    expect(fns.filter(fn => fn === 'release_seedance_face_claim')).toHaveLength(1)
    expect(rpcs.find(call => call.fn === 'deduct_credits')?.args.p_amount).toBe(368)
    const videos = inserts.flat().find(row => row && typeof row === 'object' && 'provider' in row) as Record<string, unknown> | undefined
    expect(videos).toMatchObject({
      provider: 'higgsfield',
      credit_cost: 368,
      options: { byteplusCreditCost: 184, seedanceFaceVendor: 'higgsfield', facePortraitChecked: true, overflowReason: 'asset_pool_full' },
    })
    expect(videos).not.toHaveProperty('account_index')
  })

  it('queues a face-blocked video with its charge held when the portrait retry finds BytePlus full', async () => {
    vi.mocked(submitSeedance2Job).mockRejectedValueOnce(new Error('InputImageSensitiveContentDetected.PrivacyInformation'))
    vi.mocked(retrySeedanceReferencesAsPortraits).mockResolvedValueOnce({ ok: false, giveUp: false, quotaFull: true })
    const { client, rpcs, updates } = clientFor('byteplus')
    mockCreateServiceClient.mockResolvedValue(client)

    const response = await POST(request({}))
    expect(response.status).toBe(202)
    expect(rpcs.map(call => call.fn)).not.toContain('refund_credits')
    expect(updates.some(update => update.status === 'failed')).toBe(false)
    const requeue = updates.find(update => update.status === 'pending')
    expect(requeue).toMatchObject({
      account_index: 0,
      options: { facePortraitChecked: false },
    })
    const retryAt = Date.parse(String((requeue?.options as Record<string, unknown>).portraitPoolRetryAt))
    expect(retryAt).toBeGreaterThan(Date.now() + 9 * 60 * 1000)
  })

  it('does not charge when the slot check fails', async () => {
    const { client, rpcs } = clientFor('error')
    mockCreateServiceClient.mockResolvedValue(client)
    const response = await POST(request({}))
    expect(response.status).toBe(503)
    expect(rpcs.map(call => call.fn)).not.toContain('deduct_credits')
  })
})
