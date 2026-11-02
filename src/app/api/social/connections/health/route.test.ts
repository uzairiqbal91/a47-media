import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: { id: 'creator-1' } as { id: string } | null,
  rows: [] as Array<{ platform: string; connected: boolean; postforme_account_id: string | null }>,
  filters: [] as unknown[][],
  listAccounts: vi.fn(),
  getAccount: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } }),
  createServiceClient: async () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: (...args: unknown[]) => { mocks.filters.push(args); return query },
        is: (...args: unknown[]) => { mocks.filters.push(args); return query },
        update: () => { throw new Error('health must not write connections') },
        then: (resolve: (value: unknown) => unknown) => resolve({ data: mocks.rows, error: null }),
      }
      return query
    },
  }),
}))
vi.mock('@/lib/social/postforme-client', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/social/postforme-client')>()),
  listAccounts: mocks.listAccounts,
  getAccount: mocks.getAccount,
}))

import { GET } from './route'

beforeEach(() => {
  mocks.user = { id: 'creator-1' }
  mocks.rows = [{ platform: 'youtube', connected: true, postforme_account_id: 'spc_missing' }]
  mocks.filters = []
  mocks.listAccounts.mockReset().mockResolvedValue([{ id: 'spc_other', status: 'connected', platform: 'youtube' }])
  mocks.getAccount.mockReset()
  vi.stubEnv('POSTFORME_API_KEY', 'test-key')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('GET /api/social/connections/health', () => {
  it('offers reconnect when the stored account id is absent from the provider list', async () => {
    const response = await GET()
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body).toEqual({ reconnect: ['youtube'] })
    expect(mocks.listAccounts).toHaveBeenCalledWith(undefined, { timeoutMs: 4_000, retry: false })
    expect(mocks.filters).toEqual(expect.arrayContaining([['publisher_id', 'creator-1'], ['client_workspace_id', null], ['connected', true]]))
    expect(JSON.stringify(body)).not.toContain('spc_')
    expect(mocks.getAccount).not.toHaveBeenCalled()
  })

  it('uses a not-found status when the account id is past the first provider page', async () => {
    mocks.listAccounts.mockResolvedValue(Array.from({ length: 100 }, (_, index) => ({ id: `spc_${index}`, status: 'connected', platform: 'youtube' })))
    mocks.getAccount.mockRejectedValue(Object.assign(new Error('Post for Me API error: Social account not found'), {
      pfmError: { status: 404, message: 'Social account not found', isAuthError: false },
    }))
    const body = await (await GET()).json()
    expect(body).toEqual({ reconnect: ['youtube'] })
    expect(mocks.listAccounts).toHaveBeenCalledWith(undefined, { timeoutMs: 4_000, retry: false })
    expect(mocks.getAccount).toHaveBeenCalledWith('spc_missing', { timeoutMs: 4_000, retry: false })
    expect(JSON.stringify(body)).not.toContain('spc_missing')
  })

  it('does not treat an invalid request as a missing account', async () => {
    mocks.listAccounts.mockResolvedValue(Array.from({ length: 100 }, (_, index) => ({ id: `spc_${index}`, status: 'connected', platform: 'youtube' })))
    mocks.getAccount.mockRejectedValue(Object.assign(new Error('Post for Me API error: Invalid Request: caption is too long'), {
      pfmError: { status: 400, message: 'Invalid Request: caption is too long', isAuthError: false },
    }))
    expect(await (await GET()).json()).toEqual({ reconnect: [] })
  })

  it('keeps a connected status and offers reconnect when status is not connected', async () => {
    mocks.listAccounts.mockResolvedValue([{ id: 'spc_missing', status: 'connected', platform: 'youtube' }])
    expect(await (await GET()).json()).toEqual({ reconnect: [] })
    mocks.listAccounts.mockResolvedValue([{ id: 'spc_missing', status: 'disconnected', platform: 'youtube' }])
    expect(await (await GET()).json()).toEqual({ reconnect: ['youtube'] })
  })

  it('does not call the provider or mark reconnect when the key is missing', async () => {
    vi.stubEnv('POSTFORME_API_KEY', '')
    expect(await (await GET()).json()).toEqual({ reconnect: [] })
    expect(mocks.listAccounts).not.toHaveBeenCalled()
  })

  it('refuses a signed-out reader', async () => {
    mocks.user = null
    expect((await GET()).status).toBe(401)
    expect(mocks.listAccounts).not.toHaveBeenCalled()
  })
})
