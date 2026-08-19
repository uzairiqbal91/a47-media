import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import vercelConfig from '../../../../../vercel.json'

const dreamMock = vi.fn(async () => ({
  slot: 22,
  eligible: 0,
  workspaces: [],
  scannedWorkspaces: 0,
  recorded: 0,
  errors: 0,
  truncated: false,
}))

vi.mock('@/lib/chat-preferences/dream', () => ({
  runOvernightDream: () => dreamMock(),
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

  it('runs the overnight dream for the authenticated cron', async () => {
    const response = await GET(req(`Bearer ${SECRET}`))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(dreamMock).toHaveBeenCalledTimes(1)
    expect(body).toEqual({
      slot: 22,
      eligible: 0,
      workspaces: [],
      scannedWorkspaces: 0,
      recorded: 0,
      errors: 0,
      truncated: false,
    })
  })

  it('is registered as a every-15-minute Vercel cron', () => {
    expect(vercelConfig.crons).toContainEqual({
      path: '/api/cron/preference-dream',
      schedule: '*/15 * * * *',
    })
  })
})
