import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import vercelConfig from '../../../../../vercel.json'

const dreamMock = vi.fn(async () => ({
  eligible: 2,
  skipped: 0,
  started: 2,
  errors: 0,
  skippedWindows: 0,
  startedWindows: 2,
  workspaces: [
    { workspaceId: '11111111-1111-4111-8111-111111111111', started: true, runId: 'run-a' },
    { workspaceId: '22222222-2222-4222-8222-222222222222', started: true, runId: 'run-b' },
  ],
}))

vi.mock('@/lib/chat-preferences/dream', () => ({
  dispatchOvernightDreams: () => dreamMock(),
}))

import { GET } from './route'

const SECRET = 'cron-secret'

function req(authHeader: string | null) {
  return { headers: { get: (name: string) => (name === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/preference-dream', () => {
  it('fails closed when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req(`Bearer ${SECRET}`))).status).toBe(401)
    expect(dreamMock).not.toHaveBeenCalled()
  })

  it('rejects missing or wrong bearer tokens', async () => {
    expect((await GET(req(null))).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    expect(dreamMock).not.toHaveBeenCalled()
  })

  it('dispatches one dream pipeline per live desk', async () => {
    const response = await GET(req(`Bearer ${SECRET}`))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(dreamMock).toHaveBeenCalledTimes(1)
    expect(body.eligible).toBe(2)
    expect(body.started).toBe(2)
    expect(body.workspaces).toHaveLength(2)
  })

  it('is registered as a daily Vercel cron', () => {
    expect(vercelConfig.crons).toContainEqual({
      path: '/api/cron/preference-dream',
      schedule: '0 5 * * *',
    })
  })
})
