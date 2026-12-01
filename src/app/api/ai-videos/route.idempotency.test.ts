/**
 * ENG-1781 (#4) — a video submit is charged once. A retry with the same key replays before the
 * per-person caps would count the first try against it; a retry racing the first claim answers
 * 409 already_starting; the binding cap is the database claim (claim_media_generation_request);
 * and a refused charge frees the claim.
 */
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

const OWN_UPLOAD = 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/frame.png'
const KEY = 'video-submit-key-1'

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

type Setup = {
  existingRequest?: { id: string } | null
  generations?: Array<{ id: string; status: string }>
  activeCount?: number
  claim?: Record<string, unknown>
  deductError?: { message: string } | null
  throwOnInsert?: boolean
}

function clientFor(setup: Setup) {
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = []
  const updates: Array<{ table: string; patch: Record<string, unknown> }> = []
  const client = {
    from: (table: string) => {
      let counted = false
      let inserted = false
      const builder: unknown = new Proxy({}, {
        get(_target, prop) {
          if (prop === 'then') {
            return (onFulfilled: (value: unknown) => unknown) => Promise.resolve(
              counted
                ? { data: null, error: null, count: setup.activeCount ?? 0 }
                : inserted
                  ? { data: [{ id: 'video-1' }], error: null }
                  : table === 'ai_video_generations'
                    ? { data: setup.generations ?? [], error: null, count: 0 }
                    : { data: [], error: null, count: 0 },
            ).then(onFulfilled)
          }
          if (prop === 'select') {
            return (_columns?: string, options?: { head?: boolean }) => {
              if (options?.head) counted = true
              return builder
            }
          }
          if (prop === 'insert') return () => {
            inserted = true
            if (table === 'ai_video_generations' && setup.throwOnInsert) {
              throw new Error('forced before video rows')
            }
            return builder
          }
          if (prop === 'update') {
            return (patch: Record<string, unknown>) => { updates.push({ table, patch }); return builder }
          }
          if (prop === 'maybeSingle' || prop === 'single') {
            return async () => ({
              data: table === 'media_generation_requests' ? setup.existingRequest ?? null : { id: 'row-1' },
              error: null,
            })
          }
          return () => builder
        },
      })
      return builder
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args })
      if (fn === 'claim_seedance_face_slot') return { data: [{ vendor: 'byteplus', claim_id: 'claim-1' }], error: null }
      if (fn === 'claim_media_generation_request') {
        return { data: setup.claim ?? { outcome: 'claimed', request_id: 'request-1' }, error: null }
      }
      if (fn === 'deduct_credits') return setup.deductError ? { data: null, error: setup.deductError } : { data: 80, error: null }
      return { data: null, error: null }
    },
  }
  const called = (fn: string) => rpcs.some(call => call.fn === fn)
  return { client, rpcs, updates, called }
}

describe('POST /api/ai-videos idempotency and caps (ENG-1781)', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockCreateServiceClient.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => __resetRateLimitForTests())

  it('replays a retried key even while the first try fills the concurrent cap, and charges nothing', async () => {
    const setup = clientFor({
      existingRequest: { id: 'request-1' },
      generations: [{ id: 'video-1', status: 'processing' }],
      activeCount: 2,
    })
    mockCreateServiceClient.mockResolvedValue(setup.client)

    const response = await POST(request({ idempotencyKey: KEY }))
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ ids: ['video-1'], status: 'pending' })
    expect(setup.called('deduct_credits')).toBe(false)
    expect(setup.called('claim_media_generation_request')).toBe(false)
    expect(setup.called('claim_seedance_face_slot')).toBe(false)
  })

  it('answers 409 already_starting when the key is claimed but no video row exists yet', async () => {
    const setup = clientFor({ existingRequest: { id: 'request-1' }, generations: [], claim: { outcome: 'duplicate', request_id: 'request-1' } })
    mockCreateServiceClient.mockResolvedValue(setup.client)

    const response = await POST(request({ idempotencyKey: KEY }))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'already_starting' })
    expect(setup.called('deduct_credits')).toBe(false)
  })

  it('refuses with 429 when the database claim says the cap is reached, before any charge', async () => {
    const setup = clientFor({ claim: { outcome: 'active_cap', active: 2 } })
    mockCreateServiceClient.mockResolvedValue(setup.client)

    const response = await POST(request({}))
    expect(response.status).toBe(429)
    const body = await response.json()
    expect(body.error).toMatch(/already have 2 videos generating/)
    // ENG-2243: an ad automation reads this code and waits for a free slot.
    expect(body.code).toBe('VIDEO_ACTIVE_CAP')
    expect(setup.called('deduct_credits')).toBe(false)
    expect(setup.rpcs.find(call => call.fn === 'claim_media_generation_request')?.args).toMatchObject({
      p_kind: 'video',
      p_slots: 1,
      p_max_active: 2,
      p_max_hourly: 50,
    })
  })

  it('refuses with 429 at the hourly cap from the database claim', async () => {
    const setup = clientFor({ claim: { outcome: 'hourly_cap', recent: 50 } })
    mockCreateServiceClient.mockResolvedValue(setup.client)

    const response = await POST(request({}))
    expect(response.status).toBe(429)
    const body = await response.json()
    expect(body.error).toMatch(/hourly limit/)
    expect(body.code).toBeUndefined()
    expect(setup.called('deduct_credits')).toBe(false)
  })

  it('releases the claim when the submit throws after the charge and before any video row', async () => {
    const setup = clientFor({ throwOnInsert: true })
    mockCreateServiceClient.mockResolvedValue(setup.client)

    const failed = await POST(request({ idempotencyKey: KEY }))
    expect(failed.status).toBe(500)
    // ENG-2502: the thrown error's own text stays in the server log, never in the reply.
    expect(await failed.json()).toEqual({ error: 'This video could not start. Please try again.' })
    expect(setup.rpcs.filter(call => call.fn === 'deduct_credits')).toHaveLength(1)
    expect(setup.rpcs.filter(call => call.fn === 'refund_credits')).toHaveLength(1)
    expect(setup.updates).toContainEqual({
      table: 'media_generation_requests',
      patch: { idempotency_key: null, claimed_slots: 0 },
    })

    const retry = clientFor({})
    mockCreateServiceClient.mockResolvedValue(retry.client)
    const again = await POST(request({ idempotencyKey: KEY }))
    expect(again.status).toBe(202)
    expect(retry.called('deduct_credits')).toBe(true)
  })

  it('frees the claim when the charge is refused, with or without a key', async () => {
    const setup = clientFor({ deductError: { message: 'Insufficient credits' } })
    mockCreateServiceClient.mockResolvedValue(setup.client)

    const response = await POST(request({}))
    expect(response.status).toBe(402)
    expect(setup.updates).toContainEqual({
      table: 'media_generation_requests',
      patch: { idempotency_key: null, claimed_slots: 0 },
    })
  })
})
