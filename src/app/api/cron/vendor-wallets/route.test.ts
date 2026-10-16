import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

const sendUrgentRemindersMock = vi.fn()
vi.mock('@/lib/ops/notify-urgent-alert', () => ({
  sendUrgentReminders: (...args: unknown[]) => sendUrgentRemindersMock(...args),
}))

const alertUpdates: Record<string, unknown>[] = []
/** Rows the fake `ops_alerts` read returns, filtered by the `.in()` / `.eq()` calls made on it. */
const opsAlertRows: Record<string, unknown>[] = []
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      let updating = false
      const query = {
        select: () => query,
        order: () => query,
        limit: () => query,
        gte: () => query,
        eq: (column: string, value: unknown) => {
          filters.push((row) => !(column in row) || row[column] === value)
          return query
        },
        in: (column: string, values: unknown[]) => {
          filters.push((row) => !(column in row) || values.includes(row[column]))
          return query
        },
        update: (patch: Record<string, unknown>) => {
          updating = true
          if (table === 'ops_alerts') alertUpdates.push(patch)
          return query
        },
        then: (resolve: (value: unknown) => unknown) => {
          const rows = table === 'ops_alerts' && !updating
            ? opsAlertRows.filter((row) => filters.every((keep) => keep(row)))
            : []
          return Promise.resolve({ data: rows, error: null }).then(resolve)
        },
      }
      return query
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
  opsAlertRows.length = 0
  sendUrgentRemindersMock.mockReset()
  sendUrgentRemindersMock.mockResolvedValue({ due: 0, sent: 0 })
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

  it('runs every 6 hours, starting 12:00 Malaysia (04:00 UTC) — ENG-1321', () => {
    const vercelJson = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as {
      crons: { path: string; schedule: string }[]
    }
    const cron = vercelJson.crons.find((c) => c.path === '/api/cron/vendor-wallets')
    expect(cron?.schedule).toBe('0 4,10,16,22 * * *')
  })
})

describe('ENG-1321 — says why, closes fixed alerts, reminds at 04:00 UTC', () => {
  function healthyFal() {
    readFalWalletMock.mockResolvedValue({ ok: true, provider: 'fal', remaining: 500, dailyBurn: 10, lastTopup: null, source: 'billing' })
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('puts the failure reason in the "cannot be read" alert', async () => {
    await GET(request())
    expect(alertMessages()).toContain(
      'Vendor wallet fal remaining cannot be read: Fal billing requires an Admin-scope FAL_BILLING_KEY',
    )
  })

  it('closes a vendor\'s critical alert once a check reads it fine, without anyone pressing a button', async () => {
    healthyFal()
    opsAlertRows.push({ id: 'a1', kind: 'vendor_wallet', dedupe_key: 'vendor_wallet:fal:critical', status: 'open', context: { provider: 'fal' } })
    const body = await (await GET(request())).json()
    expect(body.autoResolved).toContain('vendor_wallet:fal:critical')
    expect(alertUpdates).toContainEqual(expect.objectContaining({
      status: 'resolved',
      context: expect.objectContaining({ provider: 'fal', autoResolved: 'Resolved automatically: fal $500.00 remaining (50.0 days)' }),
    }))
    expect(body.alarms.join(',')).not.toMatch(/^fal:/)
  })

  it('leaves a vendor\'s alerts open while the check still cannot read it', async () => {
    opsAlertRows.push({ id: 'a1', kind: 'vendor_wallet', dedupe_key: 'vendor_wallet:fal:could_not_measure', status: 'open', context: {} })
    const body = await (await GET(request())).json()
    expect(body.autoResolved).not.toContain('vendor_wallet:fal:could_not_measure')
  })

  it('closes an auth alert once the key is accepted again', async () => {
    healthyFal()
    probeVendorAuthMock.mockResolvedValue([{ provider: 'byteplus', status: 'ok', httpStatus: 200 }])
    opsAlertRows.push({ id: 'a2', kind: 'vendor_wallet', dedupe_key: 'vendor_wallet:byteplus:auth', status: 'acked', context: {} })
    const body = await (await GET(request())).json()
    expect(body.autoResolved).toContain('vendor_wallet:byteplus:auth')
  })

  it('sends reminders on the 04:00 UTC run only', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-16T04:00:30Z'))
    await GET(request())
    expect(sendUrgentRemindersMock).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-10-16T10:00:30Z'))
    const body = await (await GET(request())).json()
    expect(sendUrgentRemindersMock).toHaveBeenCalledTimes(1)
    expect(body.reminders).toBeNull()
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
