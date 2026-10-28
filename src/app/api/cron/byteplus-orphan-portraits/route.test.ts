import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import vercelConfig from '../../../../../vercel.json'

const mocks = vi.hoisted(() => ({
  findOrphanPortraits: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => ({}) }))
vi.mock('@/lib/ai/byteplus-orphan-portraits', () => ({ findOrphanPortraits: mocks.findOrphanPortraits }))

import { GET } from './route'

const SECRET = 'cron-secret'

function request(authHeader: string | null) {
  return { headers: { get: (name: string) => (name === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CRON_SECRET', SECRET)
  vi.stubEnv('VERCEL_ENV', 'production')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('GET /api/cron/byteplus-orphan-portraits (ENG-1693)', () => {
  it('fails closed when CRON_SECRET is unset or the bearer is wrong', async () => {
    expect((await GET(request(null))).status).toBe(401)
    expect((await GET(request('Bearer wrong'))).status).toBe(401)
    vi.stubEnv('CRON_SECRET', '')
    expect((await GET(request('Bearer '))).status).toBe(401)
    expect(mocks.findOrphanPortraits).not.toHaveBeenCalled()
  })

  it('refuses to look anywhere but production, where production pictures would read as orphans', async () => {
    for (const env of ['preview', 'development', undefined]) {
      if (env) vi.stubEnv('VERCEL_ENV', env)
      else vi.stubEnv('VERCEL_ENV', undefined as never)
      const response = await GET(request(`Bearer ${SECRET}`))
      expect(response.status).toBe(200)
      expect((await response.json()).skipped).toMatch(/^not production/)
    }
    expect(mocks.findOrphanPortraits).not.toHaveBeenCalled()
  })

  it('logs one dry-run line per account and returns the reports', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.findOrphanPortraits.mockResolvedValue([
      { account: 0, groups: 1, listed: 10, tracked: 0, tooNew: 1, noTime: 0, complete: true, orphans: [{ id: 'asset-a', ageHours: 541 }] },
      { account: 1, groups: 0, listed: 0, tracked: 0, tooNew: 0, noTime: 0, complete: false, orphans: [], error: 'ListAssetGroups 500' },
    ])

    const response = await GET(request(`Bearer ${SECRET}`))
    const body = await response.json()

    expect(body.dryRun).toBe(true)
    expect(body.reports).toHaveLength(2)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('dry-run account=0 groups=1 listed=10 tracked=0 too_new=1 no_time=0 orphans=1'))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('would_delete=asset-a(541h)'))
    expect(error).toHaveBeenCalledWith('[byteplus-orphan-portraits] account=1 stopped: ListAssetGroups 500')
    log.mockRestore()
    error.mockRestore()
  })

  it('is scheduled hourly on Vercel', () => {
    expect(vercelConfig.crons).toContainEqual({ path: '/api/cron/byteplus-orphan-portraits', schedule: '23 * * * *' })
  })
})
