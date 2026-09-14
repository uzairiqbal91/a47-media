import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import vercelConfig from '../../../../../vercel.json'

const reconcileMock = vi.fn(async () => [
  { taskId: 'task-1', action: 'dispatch_task', outcome: 'repaired' },
])
const hasCandidatesMock = vi.fn(async () => true)

vi.mock('@/lib/agent/durable/reconciler', () => ({
  reconcileAgentTasks: (arg: unknown) => (reconcileMock as unknown as (value: unknown) => unknown)(arg),
  hasReconcilerCandidates: () => hasCandidatesMock(),
}))

import { GET } from './route'

const SECRET = 'cron-secret'

function req(authHeader: string | null) {
  return { headers: { get: (name: string) => (name === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  hasCandidatesMock.mockResolvedValue(true)
  process.env.CRON_SECRET = SECRET
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/agent-reconcile', () => {
  it('fails closed when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET

    const response = await GET(req(`Bearer ${SECRET}`))

    expect(response.status).toBe(401)
    expect(reconcileMock).not.toHaveBeenCalled()
  })

  it('rejects missing or wrong bearer tokens', async () => {
    expect((await GET(req(null))).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    expect(reconcileMock).not.toHaveBeenCalled()
  })

  it('runs a bounded reconciliation batch for the authenticated cron', async () => {
    const response = await GET(req(`Bearer ${SECRET}`))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(reconcileMock).toHaveBeenCalledWith(expect.objectContaining({ batchSize: 25 }))
    expect(body).toEqual({
      processed: 1,
      repaired: 1,
      escalated: 0,
      unchanged: 0,
      skipped_idle: false,
      results: [{ taskId: 'task-1', action: 'dispatch_task', outcome: 'repaired' }],
    })
  })

  it('skips reconciliation when the idle probe finds no candidates', async () => {
    hasCandidatesMock.mockResolvedValueOnce(false)

    const response = await GET(req(`Bearer ${SECRET}`))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(reconcileMock).not.toHaveBeenCalled()
    expect(body).toMatchObject({ processed: 0, skipped_idle: true, results: [] })
  })

  it('is registered as a once-per-minute Vercel cron', () => {
    expect(vercelConfig.crons).toContainEqual({
      path: '/api/cron/agent-reconcile',
      schedule: '* * * * *',
    })
  })
})
