import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET as GET_LIST } from '@/app/api/v1/publishers/[publisherId]/credits/transactions/route'
import { GET as GET_DETAIL } from '@/app/api/v1/publishers/[publisherId]/credits/transactions/[id]/route'
import {
  VALID_TOKEN,
  PUBLISHER_ID,
  TRANSACTION_ID,
  REQUEST_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const TRANSACTION = {
  id: TRANSACTION_ID,
  publisher_id: PUBLISHER_ID,
  type: 'deduction',
  amount: -8,
  description: 'Video generation',
  related_run_id: null,
  stripe_payment_id: null,
  balance_after: 22,
  created_at: '2026-08-01T00:00:00Z',
  workspace_id: null,
  dedupe_id: null,
  media_request_id: REQUEST_ID,
}

function setTables(resolvedByTable: Record<string, Resolved>) {
  const chains: Record<string, ReturnType<typeof makeChain>> = {}
  for (const [table, resolved] of Object.entries(resolvedByTable)) {
    chains[table] = makeChain(resolved)
  }
  const from = vi.fn((table: string) => {
    const chain = chains[table]
    if (!chain) throw new Error(`unexpected table ${table}`)
    return chain
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({ from }) as never)
  return { from, chains }
}

const LIST_PARAMS = (publisherId: string) => ({ params: Promise.resolve({ publisherId }) })
const DETAIL_PARAMS = (publisherId: string, id: string) => ({
  params: Promise.resolve({ publisherId, id }),
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/publishers/:publisherId/credits/transactions', () => {
  it('returns 401 when Bearer is missing even with a cookie session', async () => {
    const res = await GET_LIST(
      makeRequest({ Cookie: 'sb-access-token=session' }),
      LIST_PARAMS(PUBLISHER_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 for a bad token', async () => {
    const res = await GET_LIST(
      makeRequest({ Authorization: 'Bearer not-the-token-not-the-token' }),
      LIST_PARAMS(PUBLISHER_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('lists transactions without creating a credits row', async () => {
    const { from, chains } = setTables({
      credit_transactions: { data: [TRANSACTION], error: null, count: 1 },
    })

    const res = await GET_LIST(
      makeRequest(bearerHeaders(), 'http://localhost/api/v1?type=deduction&limit=20&page=1'),
      LIST_PARAMS(PUBLISHER_ID),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      transactions: [TRANSACTION],
      total: 1,
      page: 1,
      limit: 20,
    })
    expect(from).toHaveBeenCalledWith('credit_transactions')
    expect(from).not.toHaveBeenCalledWith('credits')
    expect(chains.credit_transactions.eq).toHaveBeenCalledWith('type', 'deduction')
    expect(chains.credit_transactions.insert).not.toHaveBeenCalled()
    expect(chains.credit_transactions.upsert).not.toHaveBeenCalled()
    expect(chains.credit_transactions.update).not.toHaveBeenCalled()
  })

  it('returns an empty page when the publisher has no ledger rows', async () => {
    setTables({
      credit_transactions: { data: [], error: null, count: 0 },
    })
    const res = await GET_LIST(makeRequest(bearerHeaders()), LIST_PARAMS(PUBLISHER_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ transactions: [], total: 0, page: 1, limit: 20 })
  })
})

describe('GET /api/v1/publishers/:publisherId/credits/transactions/:id', () => {
  it('returns 401 when Bearer is missing', async () => {
    const res = await GET_DETAIL(makeRequest(), DETAIL_PARAMS(PUBLISHER_ID, TRANSACTION_ID))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns the same 404 body for a missing transaction or invalid id', async () => {
    setTables({
      credit_transactions: { data: null, error: null },
    })
    const missing = await GET_DETAIL(
      makeRequest(bearerHeaders()),
      DETAIL_PARAMS(PUBLISHER_ID, TRANSACTION_ID),
    )
    const invalid = await GET_DETAIL(makeRequest(bearerHeaders()), DETAIL_PARAMS(PUBLISHER_ID, 'not-a-uuid'))
    expect(missing.status).toBe(404)
    expect(invalid.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'not_found' })
    expect(await invalid.json()).toEqual({ error: 'not_found' })
  })

  it('returns the linked media request prompt and settings', async () => {
    const { chains } = setTables({
      credit_transactions: { data: { media_request_id: REQUEST_ID }, error: null },
      media_generation_requests: {
        data: {
          kind: 'video',
          prompt: 'A quiet cinematic interview in a sunlit studio.',
          negative_prompt: null,
          settings: { model: 'seedance-2-0', duration: 5, resolution: '720p' },
        },
        error: null,
      },
    })

    const res = await GET_DETAIL(makeRequest(bearerHeaders()), DETAIL_PARAMS(PUBLISHER_ID, TRANSACTION_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      request: {
        kind: 'video',
        prompt: 'A quiet cinematic interview in a sunlit studio.',
        negativePrompt: null,
        settings: { model: 'seedance-2-0', duration: 5, resolution: '720p' },
      },
    })
    expect(chains.credit_transactions.eq).toHaveBeenCalledWith('publisher_id', PUBLISHER_ID)
    expect(chains.media_generation_requests.eq).toHaveBeenCalledWith('publisher_id', PUBLISHER_ID)
    expect(chains.credit_transactions.insert).not.toHaveBeenCalled()
    expect(chains.credit_transactions.upsert).not.toHaveBeenCalled()
  })

  it('returns request: null when the transaction has no media request', async () => {
    setTables({
      credit_transactions: { data: { media_request_id: null }, error: null },
    })
    const res = await GET_DETAIL(makeRequest(bearerHeaders()), DETAIL_PARAMS(PUBLISHER_ID, TRANSACTION_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ request: null })
  })
})
