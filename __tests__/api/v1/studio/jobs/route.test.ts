import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET as getStatus } from '@/app/api/v1/studio/jobs/[id]/route'
import { GET as getEstimate } from '@/app/api/v1/studio/jobs/[id]/estimate/route'
import * as higgsfield from '@/lib/studio/higgsfield-client'
import {
  JOB_ID,
  VALID_TOKEN,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const STAFF_ID = '55555555-5555-4555-8555-555555555555'
const NON_STAFF_ID = '44444444-4444-4444-8444-444444444444'
const ASSET_ID = '66666666-6666-4666-8666-666666666666'
const STAFF_DENIED = { error: 'Studio is for the A47 team only.' }

const PARAMS = (id: string) => ({ params: Promise.resolve({ id }) })

function staffHeaders(actorId = STAFF_ID): Record<string, string> {
  return { ...bearerHeaders(), 'X-Actor-Id': actorId }
}

function mockDb(opts: {
  isStaff?: boolean
  staffError?: unknown
  tables?: Record<string, Resolved>
}) {
  const tables = opts.tables ?? {}
  const chains = new Map<string, ReturnType<typeof makeChain>>()
  const from = vi.fn((table: string) => {
    const resolved = tables[table]
    if (!resolved) throw new Error(`unexpected table ${table}`)
    const chain = makeChain(resolved)
    chains.set(table, chain)
    return chain
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    rpc: vi.fn(async (fn: string) => {
      if (fn !== 'is_staff') throw new Error(`unexpected rpc ${fn}`)
      return { data: opts.isStaff ?? false, error: opts.staffError ?? null }
    }),
    from,
  }) as never)
  return { from, chains }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
  vi.spyOn(higgsfield, 'estimateGeneration').mockRejectedValue(new Error('vendor estimate'))
  vi.spyOn(higgsfield, 'submitGeneration').mockRejectedValue(new Error('vendor submit'))
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})


// The Kling prices asserted here are Higgsfield's until 1 October 2026 (klingPerSecond).
beforeAll(() => vi.setSystemTime(new Date('2026-09-26T12:00:00Z')))
afterAll(() => vi.useRealTimers())

describe('GET /api/v1/studio/jobs/:id', () => {
  it('returns 401 when Bearer is missing, wrong, or only a cookie is sent', async () => {
    for (const headers of [
      {},
      bearerHeaders('wrong-token'),
      bearerHeaders('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'),
      { Cookie: 'sb-access-token=staff-session' },
    ]) {
      const res = await getStatus(makeRequest(headers), PARAMS(JOB_ID))
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Unauthorized' })
    }
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns the cookie staff denial for a non-staff actor', async () => {
    const { from } = mockDb({ isStaff: false })
    const res = await getStatus(
      makeRequest({ ...staffHeaders(NON_STAFF_ID), Cookie: 'sb-access-token=staff-session' }),
      PARAMS(JOB_ID),
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(STAFF_DENIED)
    expect(from).not.toHaveBeenCalled()
  })

  it('returns the cookie staff denial when the actor header is missing', async () => {
    const res = await getStatus(makeRequest(bearerHeaders()), PARAMS(JOB_ID))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual(STAFF_DENIED)
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns one 404 body for an unknown job', async () => {
    mockDb({
      isStaff: true,
      tables: { studio_generations: { data: null, error: null } },
    })
    const res = await getStatus(makeRequest(staffHeaders()), PARAMS(JOB_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('returns staff job status without a browser session', async () => {
    const { chains } = mockDb({
      isStaff: true,
      tables: {
        studio_generations: {
          data: {
            id: JOB_ID,
            status: 'rendering',
            kind: 'video',
            model_id: 'kling-3.0',
            endpoint: 'kling-video/v3.0/std/text-to-video',
            created_by: STAFF_ID,
            created_at: '2026-09-22T01:00:00Z',
            submitted_at: '2026-09-22T01:01:00Z',
            completed_at: null,
            error_message: null,
            cost_estimate_usd: 0.32,
          },
          error: null,
        },
        studio_assets: {
          data: [{ id: ASSET_ID, kind: 'video', storage_path: 'jobs/clip.mp4' }],
          error: null,
        },
      },
    })

    const res = await getStatus(makeRequest(staffHeaders()), PARAMS(JOB_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: JOB_ID,
      status: 'rendering',
      kind: 'video',
      model_id: 'kling-3.0',
      endpoint: 'kling-video/v3.0/std/text-to-video',
      created_by: STAFF_ID,
      created_at: '2026-09-22T01:00:00Z',
      submitted_at: '2026-09-22T01:01:00Z',
      completed_at: null,
      error_message: null,
      cost_estimate_usd: 0.32,
      assets: [{ id: ASSET_ID, kind: 'video', storage_path: 'jobs/clip.mp4' }],
    })
    const jobChain = chains.get('studio_generations')
    expect(jobChain?.insert).not.toHaveBeenCalled()
    expect(jobChain?.update).not.toHaveBeenCalled()
    expect(higgsfield.estimateGeneration).not.toHaveBeenCalled()
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/studio/jobs/:id/estimate', () => {
  it('prices with previewUsd and never calls a vendor', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    mockDb({
      isStaff: true,
      tables: {
        studio_generations: {
          data: {
            id: JOB_ID,
            model_id: 'kling-3.0',
            endpoint: 'kling-video/v3.0/std/text-to-video',
            kind: 'video',
            options: { duration: 5, pro: false, aspect_ratio: '16:9', sound: 'on' },
            inputs: [],
            cost_estimate_usd: 99,
          },
          error: null,
        },
      },
    })

    const res = await getEstimate(makeRequest(staffHeaders()), PARAMS(JOB_ID))
    expect(res.status).toBe(200)
    // Kling 3.0 std, 5 s, sound on: Higgsfield's $0.347 (ENG-833).
    expect(await res.json()).toEqual({ id: JOB_ID, usd: 0.35 })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(higgsfield.estimateGeneration).not.toHaveBeenCalled()
    expect(higgsfield.submitGeneration).not.toHaveBeenCalled()
  })

  it('returns the same 404 body when the job is missing', async () => {
    mockDb({
      isStaff: true,
      tables: { studio_generations: { data: null, error: null } },
    })
    const res = await getEstimate(makeRequest(staffHeaders()), PARAMS(JOB_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })
})

describe('studio v1 routes do not submit', () => {
  it('exports GET only and does not reference the Higgsfield client', () => {
    const files = [
      'src/app/api/v1/studio/jobs/[id]/route.ts',
      'src/app/api/v1/studio/jobs/[id]/estimate/route.ts',
      'src/lib/api/v1/studio-reads.ts',
      'src/lib/api/v1/handle-studio-get.ts',
    ]
    for (const file of files) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source).not.toMatch(/higgsfield-client/)
      expect(source).not.toMatch(/estimateGeneration/)
      expect(source).not.toMatch(/submitGeneration/)
      expect(source).not.toMatch(/\.insert\(/)
      expect(source).not.toMatch(/\.update\(/)
      expect(source).not.toMatch(/\.delete\(/)
      expect(source).not.toMatch(/\bPOST\b/)
    }
  })
})
