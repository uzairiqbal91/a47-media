import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const reportOpsAlertMock = vi.fn()
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => reportOpsAlertMock(...args),
}))

const readFalWalletMock = vi.fn()
const readOpenRouterWalletMock = vi.fn()
const readApifyWalletMock = vi.fn()
const readMonidWalletMock = vi.fn()
const readTopazWalletMock = vi.fn()
const probeVendorAuthMock = vi.fn()
vi.mock('@/lib/ops/vendor-wallets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ops/vendor-wallets')>()
  return {
    ...actual,
    readFalWallet: (...args: unknown[]) => readFalWalletMock(...args),
    readOpenRouterWallet: (...args: unknown[]) => readOpenRouterWalletMock(...args),
    readApifyWallet: (...args: unknown[]) => readApifyWalletMock(...args),
    readMonidWallet: (...args: unknown[]) => readMonidWalletMock(...args),
    readTopazWallet: (...args: unknown[]) => readTopazWalletMock(...args),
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

const SECRET = 'cron-secret-731'

function request(auth = `Bearer ${SECRET}`) {
  return new Request('https://example.com/api/cron/vendor-wallets', {
    headers: auth ? { authorization: auth } : {},
  })
}

function alertMessages(): string[] {
  return reportOpsAlertMock.mock.calls.map((call) => (call[1] as { message: string }).message)
}

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
  alertUpdates.length = 0
  reportOpsAlertMock.mockReset()
  readApifyWalletMock.mockReset()
  readApifyWalletMock.mockResolvedValue({ ok: true, provider: 'apify', remaining: 150, lastTopup: 199, dailyBurn: 1, source: 'test' })
  readMonidWalletMock.mockReset()
  readMonidWalletMock.mockResolvedValue({ ok: true, provider: 'monid', remaining: 50, lastTopup: 100, dailyBurn: 1, source: 'test' })
  // ENG-1250 added Topaz to the cron; healthy by default so it can't raise an alarm a test didn't ask for.
  readTopazWalletMock.mockReset()
  readTopazWalletMock.mockResolvedValue({ ok: true, provider: 'topaz', remaining: 50, lastTopup: 100, dailyBurn: 1, source: 'test' })
  reportOpsAlertMock.mockResolvedValue({ outcome: 'inserted', alertId: 'alert-1', context: {} })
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

  it('records a Mission Control alert on warn and does not open Linear', async () => {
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
    expect(reportOpsAlertMock).toHaveBeenCalled()
    expect(body).not.toHaveProperty('linear')
    const alert = reportOpsAlertMock.mock.calls[0]![1] as { message: string }
    expect(alert.message).toContain('fal')
    expect(alert.message).not.toContain('andreteow01')
  })

  it('records the ops alert when the balance is critical', async () => {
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
    expect(body).not.toHaveProperty('linear')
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
    expect(body).toHaveProperty('concurrency')
    const messages = reportOpsAlertMock.mock.calls.map((call) => (call[1] as { message: string }).message)
    expect(messages.some((message) => message.includes('openrouter'))).toBe(true)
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
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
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
    expect(alertMessages().some((message) => message.startsWith('Critical: apify wallet $1.00 remaining'))).toBe(true)
    expect(alertMessages().join('\n')).not.toMatch(/apify remaining cannot be read/)
  })
})

describe('ENG-1159 — the Monid wallet', () => {
  function healthyFal() {
    readFalWalletMock.mockResolvedValue({
      ok: true,
      provider: 'fal',
      remaining: 195,
      dailyBurn: 1,
      lastTopup: 200,
      source: 'billing',
    })
  }

  it('raises a warn alarm when the backup social reader is at 20% of its last top-up', async () => {
    healthyFal()
    readMonidWalletMock.mockResolvedValue({ ok: true, provider: 'monid', remaining: 2, lastTopup: 10, dailyBurn: 0.2, source: 'test' })
    const res = await GET(request())
    const body = await res.json()
    expect(body.monid).toMatchObject({ provider: 'monid', remaining: 2 })
    expect(body.alarms).toContain('monid:warn')
    expect(alertMessages().some((message) => message.startsWith('Warn: monid wallet $2.00 remaining'))).toBe(true)
    expect(alertMessages().join('\n')).not.toContain('cannot be read')
  })

  it('pages Critical with $ remaining at zero, not cannot be read', async () => {
    healthyFal()
    readMonidWalletMock.mockResolvedValue({ ok: true, provider: 'monid', remaining: 0, lastTopup: null, dailyBurn: null, source: 'test' })
    const res = await GET(request())
    const body = await res.json()
    expect(body.alarms).toContain('monid:critical')
    expect(alertMessages().some((message) => message.startsWith('Critical: monid wallet $0.00 remaining'))).toBe(true)
    expect(alertMessages().join('\n')).not.toContain('Vendor wallet monid remaining cannot be read')
  })
})
