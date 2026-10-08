import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const reportOpsAlertMock = vi.fn()
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => reportOpsAlertMock(...args),
}))

const fileLinearIssueMock = vi.fn()
const readLinearIssueStateMock = vi.fn()
const reopenLinearIssueMock = vi.fn()
const commentOnLinearIssueMock = vi.fn()
const linearWriteRefusalMock = vi.fn<() => string | null>(() => null)
vi.mock('@/lib/ops/linear-issues', () => ({
  fileLinearIssue: (...args: unknown[]) => fileLinearIssueMock(...args),
  readLinearIssueState: (...args: unknown[]) => readLinearIssueStateMock(...args),
  reopenLinearIssue: (...args: unknown[]) => reopenLinearIssueMock(...args),
  commentOnLinearIssue: (...args: unknown[]) => commentOnLinearIssueMock(...args),
  linearWriteRefusal: () => linearWriteRefusalMock(),
}))

const readFalWalletMock = vi.fn()
const readOpenRouterWalletMock = vi.fn()
const readApifyWalletMock = vi.fn()
const probeVendorAuthMock = vi.fn()
vi.mock('@/lib/ops/vendor-wallets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ops/vendor-wallets')>()
  return {
    ...actual,
    readFalWallet: (...args: unknown[]) => readFalWalletMock(...args),
    readOpenRouterWallet: (...args: unknown[]) => readOpenRouterWalletMock(...args),
    readApifyWallet: (...args: unknown[]) => readApifyWalletMock(...args),
    probeVendorAuth: (...args: unknown[]) => probeVendorAuthMock(...args),
  }
})

const alertUpdates: Record<string, unknown>[] = []
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from(table: string) {
      return {
        update: (patch: Record<string, unknown>) => {
          if (table === 'ops_alerts') alertUpdates.push(patch)
          return { eq: () => Promise.resolve({ error: null }) }
        },
      }
    },
  }),
}))

import { GET } from './route'
import { PING_ASSIGNEE_ID, PING_SUBSCRIBER_IDS } from '@/lib/ops/vendor-wallets'

const SECRET = 'cron-secret-731'

function request(auth = `Bearer ${SECRET}`) {
  return new Request('https://example.com/api/cron/vendor-wallets', {
    headers: auth ? { authorization: auth } : {},
  })
}

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
  alertUpdates.length = 0
  reportOpsAlertMock.mockReset()
  readApifyWalletMock.mockReset()
  readApifyWalletMock.mockResolvedValue({ ok: true, provider: 'apify', remaining: 150, lastTopup: 199, dailyBurn: 1, source: 'test' })
  reportOpsAlertMock.mockResolvedValue({ outcome: 'inserted', alertId: 'alert-1', context: {} })
  linearWriteRefusalMock.mockReset()
  linearWriteRefusalMock.mockReturnValue(null)
  fileLinearIssueMock.mockReset()
  fileLinearIssueMock.mockResolvedValue({
    ok: true,
    data: { id: 'lin-1', identifier: 'ENG-7310', url: 'https://linear.app/x/issue/ENG-7310' },
  })
  readLinearIssueStateMock.mockReset()
  reopenLinearIssueMock.mockReset()
  commentOnLinearIssueMock.mockReset()
  commentOnLinearIssueMock.mockResolvedValue({ ok: true, data: { id: 'c1' } })
  readFalWalletMock.mockReset()
  readOpenRouterWalletMock.mockReset()
  probeVendorAuthMock.mockReset()
  readFalWalletMock.mockResolvedValue({
    ok: false,
    provider: 'fal',
    reason: 'forbidden',
    detail: 'Fal billing requires an Admin-scope FAL_BILLING_KEY',
  })
  readOpenRouterWalletMock.mockResolvedValue({
    ok: true,
    provider: 'openrouter',
    remaining: 3006,
    dailyBurn: 12.47,
    lastTopup: null,
    source: 'credits',
  })
  probeVendorAuthMock.mockResolvedValue([])
})

describe('auth', () => {
  it('401s without the bearer token', async () => {
    expect((await GET(request(''))).status).toBe(401)
  })

  it('401s when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(request())).status).toBe(401)
  })
})

describe('alarms', () => {
  it('does not treat a Fal 403 as remaining zero — it raises could_not_measure', async () => {
    const body = await (await GET(request())).json()
    expect(body.alarms).toContain('fal:could_not_measure')
    expect(body.alarms.join(',')).not.toMatch(/fal:(warn|critical)/)
  })

  it('files Linear assigned to Ken and subscribed to Ken/Andre/Haris on warn', async () => {
    readFalWalletMock.mockResolvedValue({
      ok: true,
      provider: 'fal',
      remaining: 40,
      dailyBurn: 1,
      lastTopup: 200,
      source: 'billing',
    })
    readOpenRouterWalletMock.mockResolvedValue({
      ok: true,
      provider: 'openrouter',
      remaining: 3006,
      dailyBurn: 12.47,
      lastTopup: null,
      source: 'credits',
    })

    const body = await (await GET(request())).json()
    expect(body.alarms).toContain('fal:warn')
    expect(fileLinearIssueMock).toHaveBeenCalled()
    const filed = fileLinearIssueMock.mock.calls[0]![0] as {
      assigneeId: string
      subscriberIds: string[]
      description: string
    }
    expect(filed.assigneeId).toBe(PING_ASSIGNEE_ID)
    expect(filed.subscriberIds).toEqual([...PING_SUBSCRIBER_IDS])
    expect(filed.description).toContain(PING_ASSIGNEE_ID)
    expect(filed.description).toContain('andreteow01')
    expect(filed.description).toContain('haris')
  })

  it('skips Linear writes off production and still records the ops alert', async () => {
    linearWriteRefusalMock.mockReturnValue('non-production environment (VERCEL_ENV=preview)')
    readFalWalletMock.mockResolvedValue({
      ok: true,
      provider: 'fal',
      remaining: 20,
      dailyBurn: 1,
      lastTopup: 200,
      source: 'billing',
    })

    const body = await (await GET(request())).json()
    expect(body.alarms).toContain('fal:critical')
    expect(reportOpsAlertMock).toHaveBeenCalled()
    expect(fileLinearIssueMock).not.toHaveBeenCalled()
    expect(body.linear['fal:critical']).toBe('skipped_non_production')
  })

  it('comments with the three mentions when reopening a closed ticket', async () => {
    reportOpsAlertMock.mockResolvedValue({
      outcome: 'bumped',
      alertId: 'alert-1',
      context: { linearIssueId: 'lin-1' },
    })
    readLinearIssueStateMock.mockResolvedValue({ ok: true, data: { closed: true, stateName: 'Done' } })
    reopenLinearIssueMock.mockResolvedValue({ ok: true, data: { stateName: 'Todo' } })
    readFalWalletMock.mockResolvedValue({
      ok: true,
      provider: 'fal',
      remaining: 20,
      dailyBurn: 1,
      lastTopup: 200,
      source: 'billing',
    })

    await GET(request())
    expect(reopenLinearIssueMock).toHaveBeenCalledWith('lin-1')
    expect(commentOnLinearIssueMock).toHaveBeenCalled()
    const comment = commentOnLinearIssueMock.mock.calls[0]![1] as string
    expect(comment).toContain('ken')
    expect(comment).toContain('haris')
  })

  it('still warns OpenRouter when the Fal wallet read throws', async () => {
    readFalWalletMock.mockRejectedValue(new Error('https://api.fal.ai/v1/account/billing timed out'))
    readOpenRouterWalletMock.mockResolvedValue({
      ok: true,
      provider: 'openrouter',
      remaining: 50,
      dailyBurn: 10,
      lastTopup: null,
      source: 'credits',
    })

    const response = await GET(request())
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.fal).toMatchObject({ ok: false, reason: 'http', detail: 'wallet read timed out' })
    expect(JSON.stringify(body)).not.toContain('api.fal.ai')
    expect(body.alarms).toEqual(expect.arrayContaining(['fal:could_not_measure', 'openrouter:warn']))
    expect(fileLinearIssueMock).toHaveBeenCalled()
    const titles = fileLinearIssueMock.mock.calls.map((call) => (call[0] as { title: string }).title)
    expect(titles.some((title) => title.includes('openrouter'))).toBe(true)
  })

  it('does not page when an auth probe only timed out', async () => {
    readFalWalletMock.mockResolvedValue({
      ok: true,
      provider: 'fal',
      remaining: 195,
      dailyBurn: 1,
      lastTopup: 200,
      source: 'billing',
    })
    readOpenRouterWalletMock.mockResolvedValue({
      ok: true,
      provider: 'openrouter',
      remaining: 3006,
      dailyBurn: 12,
      lastTopup: null,
      source: 'credits',
    })
    probeVendorAuthMock.mockResolvedValue([
      { provider: 'fal', status: 'skipped', detail: 'probe unreachable' },
    ])

    const body = await (await GET(request())).json()
    expect(body.alarms).not.toContain('fal:auth')
    expect(fileLinearIssueMock).not.toHaveBeenCalled()
  })

  it('pings auth failure without inventing a remaining %', async () => {
    readFalWalletMock.mockResolvedValue({
      ok: true,
      provider: 'fal',
      remaining: 195,
      dailyBurn: 1,
      lastTopup: 200,
      source: 'billing',
    })
    probeVendorAuthMock.mockResolvedValue([
      { provider: 'byteplus', status: 'auth_failed', httpStatus: 401 },
    ])

    const body = await (await GET(request())).json()
    expect(body.alarms).toContain('byteplus:auth')
    expect(body.alarms.join(',')).not.toMatch(/byteplus:(warn|critical)/)
  })

  it('runs at 12:00 Malaysia (04:00 UTC)', () => {
    const vercelJson = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as {
      crons: { path: string; schedule: string }[]
    }
    const cron = vercelJson.crons.find((c) => c.path === '/api/cron/vendor-wallets')
    expect(cron?.schedule).toBe('0 4 * * *')
  })
})

describe('ENG-1148 — the Apify cap', () => {
  it('raises a critical alarm when the Instagram reader is nearly out of its monthly cap', async () => {
    readApifyWalletMock.mockResolvedValue({ ok: true, provider: 'apify', remaining: 1, lastTopup: 29, dailyBurn: 2.5, source: 'test' })
    const res = await GET(request())
    const body = await res.json()
    expect(body.apify).toMatchObject({ provider: 'apify', remaining: 1 })
    expect(body.alarms).toContain('apify:critical')
  })
})
