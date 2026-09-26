import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/publishers/[publisherId]/credits/route'
import {
  VALID_TOKEN,
  PUBLISHER_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

function setCredits(resolved: Resolved) {
  const chain = makeChain(resolved)
  const from = vi.fn((table: string) => {
    if (table === 'credits') return chain
    throw new Error(`unexpected table ${table}`)
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({ from }) as never)
  return { chain, from }
}

const PARAMS = (publisherId: string) => ({ params: Promise.resolve({ publisherId }) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/publishers/:publisherId/credits', () => {
  it('returns 401 when Bearer is missing', async () => {
    const res = await GET(makeRequest(), PARAMS(PUBLISHER_ID))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns { balance } only', async () => {
    const { chain } = setCredits({ data: { balance: 42 }, error: null })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(PUBLISHER_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ balance: 42 })
    expect(chain.insert).not.toHaveBeenCalled()
    expect(chain.upsert).not.toHaveBeenCalled()
    expect(chain.update).not.toHaveBeenCalled()
  })

  it('returns the same 404 body when the credits row is missing and does not create one', async () => {
    const { chain } = setCredits({ data: null, error: null })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(PUBLISHER_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(chain.insert).not.toHaveBeenCalled()
    expect(chain.upsert).not.toHaveBeenCalled()
  })
})
