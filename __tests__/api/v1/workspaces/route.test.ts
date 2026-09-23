import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/workspaces/[id]/route'
import {
  VALID_TOKEN,
  SAME_LENGTH_WRONG_TOKEN,
  WORKSPACE_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

function setWorkspace(resolved: Resolved) {
  const chain = makeChain(resolved)
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: vi.fn((table: string) => {
      if (table === 'client_workspaces') return chain
      throw new Error(`unexpected table ${table}`)
    }),
  }) as never)
  return chain
}

const PARAMS = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/workspaces/:id — auth', () => {
  it('returns 401 when Authorization is missing, even with a cookie session', async () => {
    const res = await GET(
      makeRequest({ Cookie: 'sb-access-token=session' }),
      PARAMS(WORKSPACE_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 for a bad token of the same length', async () => {
    const res = await GET(
      makeRequest(bearerHeaders(SAME_LENGTH_WRONG_TOKEN)),
      PARAMS(WORKSPACE_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 for lowercase bearer prefix', async () => {
    const res = await GET(
      makeRequest({ Authorization: `bearer ${VALID_TOKEN}` }),
      PARAMS(WORKSPACE_ID),
    )
    expect(res.status).toBe(401)
    expect(createServiceClient).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/workspaces/:id — reads', () => {
  it('returns summary and unlock state for an onboarded workspace', async () => {
    setWorkspace({
      data: {
        id: WORKSPACE_ID,
        name: 'Acme',
        slug: 'acme',
        onboarding_status: 'onboarded',
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      id: WORKSPACE_ID,
      name: 'Acme',
      slug: 'acme',
      onboarding_status: 'onboarded',
      unlocked: true,
    })
  })

  it('fails closed: onboarding is locked', async () => {
    setWorkspace({
      data: {
        id: WORKSPACE_ID,
        name: 'Acme',
        slug: 'acme',
        onboarding_status: 'onboarding',
      },
      error: null,
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ unlocked: false })
  })

  it('returns the same 404 body for a missing workspace and an invalid id', async () => {
    setWorkspace({ data: null, error: null })

    const missing = await GET(makeRequest(bearerHeaders()), PARAMS(WORKSPACE_ID))
    const invalid = await GET(makeRequest(bearerHeaders()), PARAMS('not-a-uuid'))

    expect(missing.status).toBe(404)
    expect(invalid.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'not_found' })
    expect(await invalid.json()).toEqual({ error: 'not_found' })
  })

  it('collapses archived workspaces to the same 404 body', async () => {
    const chain = setWorkspace({ data: null, error: null })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(chain.is).toHaveBeenCalledWith('archived_at', null)
  })
})
