/** ENG-1783 (round 2) — the Suite → showcase copy runs only for Vercel's cron, and refreshes the page when it adds. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ syncSuitePieces: vi.fn(), revalidatePath: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/portfolio/suite-sync', () => ({ syncSuitePieces: mocks.syncSuitePieces }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => ({}) }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))

import { GET } from './route'

const call = (auth?: string) =>
  GET(new NextRequest('https://a47media.com/api/cron/portfolio-suite-sync', { headers: auth ? { authorization: auth } : {} }))

describe('GET /api/cron/portfolio-suite-sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('CRON_SECRET', 'secret')
    mocks.syncSuitePieces.mockResolvedValue({ added: ['a'], replaced: [], removed: [], failed: [], waiting: 0 })
  })

  it('refuses a caller without the cron secret', async () => {
    expect((await call()).status).toBe(401)
    expect((await call('Bearer nope')).status).toBe(401)
    expect(mocks.syncSuitePieces).not.toHaveBeenCalled()
  })

  it('copies a few videos per run and refreshes /showcase when it added one', async () => {
    const res = await call('Bearer secret')
    expect(res.status).toBe(200)
    expect(mocks.syncSuitePieces).toHaveBeenCalledWith(expect.anything(), { limit: 3 })
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/showcase')
  })

  it('refreshes the page when it took an un-approved copy down', async () => {
    mocks.syncSuitePieces.mockResolvedValue({ added: [], replaced: [], removed: ['x'], failed: [], waiting: 0 })
    await call('Bearer secret')
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/showcase')
  })

  it('leaves the page alone when nothing changed', async () => {
    mocks.syncSuitePieces.mockResolvedValue({ added: [], replaced: [], removed: [], failed: [], waiting: 0 })
    await call('Bearer secret')
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })
})
