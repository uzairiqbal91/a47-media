/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/mcp/route'
import { signAccessToken } from '@/lib/mcp/oauth/crypto'
import * as toolAccess from '@/lib/mcp/tool-access'
import { USAGE_LEFT_UNAVAILABLE, isInsufficientUsage, notEnoughUsageText, readUsageLeft, usageLeftText } from '@/lib/mcp/usage-left'
import { usageMeterSentence, usageMeterView } from '@/lib/usage/usage-meter'
import { usageSnapshotFromRead, weeklyLeftCents, type UsageAllowanceRead } from '@/lib/usage/usage-left'
import { rolledUsage, usageLeftCents, type UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const RAW_KEY = 'personal-key-personal-key-personal'
const OTHER_PUBLISHER = '99999999-9999-4999-8999-999999999999'
const NOW = Date.parse('2026-11-08T12:00:00.000Z')
const RESETS_AT = '2026-11-12T00:00:00.000Z'

const CREATOR: UsageSnapshot = {
  plan: 'creator',
  weeklyLimitCents: 375,
  usedCents: 150,
  resetsAt: RESETS_AT,
  extraCents: 120,
  isStaff: false,
  emailVerified: true,
}

const WRITING_RPCS = ['usage_summary', 'ensure_usage_allowance', 'usage_lock_and_roll', 'deduct_credits', 'usage_take']

type UsageRows = {
  credits: { balance: number } | null
  allowance: UsageAllowanceRead | null
  staffRole?: boolean
  unlimited?: boolean
  emailVerified?: boolean
  readError?: boolean
}

type UsageClient = {
  writes: { table: string; op: string }[]
  reads: { table: string; column: string; value: unknown }[]
  rpcs: { name: string; args: unknown }[]
}

function installClient(rows: UsageRows): UsageClient {
  const client: UsageClient = { writes: [], reads: [], rpcs: [] }
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          client.reads.push({ table: name, column, value })
          return chain
        },
        is: () => chain,
        maybeSingle: async () => {
          if (name === 'api_keys') {
            return {
              data: {
                publisher_id: PUBLISHER_ID,
                scopes: ['media:read', 'media:write'],
                revoked_at: null,
              },
              error: null,
            }
          }
          if (name === 'publishers') {
            if (rows.readError) return { data: null, error: { message: 'read failed' } }
            return { data: { is_staff: rows.staffRole === true, unlimited_usage: rows.unlimited === true }, error: null }
          }
          if (name === 'credits') {
            if (rows.readError) return { data: null, error: { message: 'read failed' } }
            return { data: rows.credits, error: null }
          }
          if (name === 'usage_allowances') {
            if (rows.readError) return { data: null, error: { message: 'read failed' } }
            return { data: rows.allowance, error: null }
          }
          throw new Error(`unexpected table ${name}`)
        },
        insert: () => {
          client.writes.push({ table: name, op: 'insert' })
          return chain
        },
        update: () => {
          client.writes.push({ table: name, op: 'update' })
          return chain
        },
        upsert: () => {
          client.writes.push({ table: name, op: 'upsert' })
          return chain
        },
        delete: () => {
          client.writes.push({ table: name, op: 'delete' })
          return chain
        },
      }
      return chain
    },
    rpc: async (name: string, args: unknown) => {
      client.rpcs.push({ name, args })
      return { data: null, error: null }
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: {
            user: id === PUBLISHER_ID
              ? { id, email_confirmed_at: rows.emailVerified === false ? null : '2026-01-01T00:00:00.000Z' }
              : null,
          },
          error: null,
        }),
      },
    },
  }) as never)
  return client
}

function openWeekRows(over: Partial<UsageRows> = {}): UsageRows {
  const periodStart = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
  return {
    credits: { balance: 120 },
    allowance: {
      plan: 'creator',
      weekly_limit_cents: 375,
      used_cents: 150,
      period_start: periodStart,
      anchor_at: periodStart,
    },
    emailVerified: true,
    ...over,
  }
}

function expectReadOnly(client: UsageClient) {
  expect(client.writes).toEqual([])
  for (const name of WRITING_RPCS) expect(client.rpcs.map((call) => call.name)).not.toContain(name)
}

function expectCallerOnly(client: UsageClient) {
  const usageReads = client.reads.filter((read) => read.table === 'credits' || read.table === 'usage_allowances' || read.table === 'publishers')
  expect(usageReads.length).toBeGreaterThan(0)
  expect(usageReads.every((read) => read.value === PUBLISHER_ID)).toBe(true)
}

function post(body: unknown, authorization = `Bearer ${RAW_KEY}`) {
  return POST(new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(authorization ? { authorization } : {}),
      host: 'localhost:3000',
    },
    body: JSON.stringify(body),
  }))
}

async function rpcPayload(res: Response) {
  const raw = await res.text()
  const dataLines = raw
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .filter((line) => line && line !== '[DONE]')
  const jsonLine = dataLines.at(-1) ?? raw
  return JSON.parse(jsonLine) as {
    result?: { isError?: boolean; content?: { type?: string; text?: string }[] }
  }
}

function callUsageLeft(publisherId?: string) {
  return {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'usage_left',
      arguments: publisherId ? { publisherId } : {},
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('usageLeftText', () => {
  it('matches the usage bar and the cents make_ad spends', () => {
    const text = usageLeftText(CREATOR, NOW)
    const current = rolledUsage(CREATOR, NOW) ?? CREATOR
    expect(text.startsWith(`${usageMeterSentence(usageMeterView(current, NOW))}.`)).toBe(true)
    expect(text).toContain('40% of this week used')
    expect(text).toContain('$1.20 extra usage left')
    expect(text).toContain('usedCents: 150')
    expect(text).toContain(`leftCents: ${usageLeftCents(current)}`)
    expect(text).toContain('leftCents: 345')
    expect(text).not.toContain('leftCents: 120')
    expect(text).not.toContain('leftCents: 225')
    expect(text).toContain('period: week')
    expect(text).toContain('weeklyLimitCents: 375')
    expect(text).toContain('extraCents: 120')
    expect(text).toContain(`resetsAt: ${RESETS_AT}`)
    expect(text).toContain('plan: creator')
  })

  it('rolls a finished week before it counts used and left', () => {
    const stale: UsageSnapshot = {
      ...CREATOR,
      resetsAt: '2020-01-01T00:00:00.000Z',
    }
    const now = Date.parse('2020-01-10T00:00:00.000Z')
    const text = usageLeftText(stale, now)
    expect(text).toContain('usedCents: 0')
    expect(text).toContain(`leftCents: ${375 + 120}`)
    expect(text).toContain('0% of this week used')
  })

  it('says unlimited for an account that is never charged', () => {
    const text = usageLeftText({ ...CREATOR, isStaff: true }, NOW)
    expect(text).toContain('usedCents: 150')
    expect(text).toContain('leftCents: unlimited')
    expect(text).not.toContain('leftCents: 345')
    expect(text).toContain('period: week')
  })
})

describe('POST /api/mcp usage_left', () => {
  it('returns this account only and does not charge', async () => {
    const client = installClient(openWeekRows())
    const res = await post(callUsageLeft(OTHER_PUBLISHER))
    expect(res.status).toBe(200)
    const body = await rpcPayload(res)
    const text = body.result?.content?.[0]?.text ?? ''
    expect(body.result?.isError).not.toBe(true)
    expect(text).toContain('40% of this week used')
    expect(text).toContain('usedCents: 150')
    expect(text).toContain('leftCents: 345')
    expect(text).toContain('period: week')
    expect(text).toContain('plan: creator')
    expect(text).not.toContain(OTHER_PUBLISHER)
    expectReadOnly(client)
    expectCallerOnly(client)
  })

  it('lets a metered staff account see the same cents, and an unlimited account see unlimited', async () => {
    installClient(openWeekRows({ staffRole: true, unlimited: false }))
    const metered = await rpcPayload(await post(callUsageLeft()))
    expect(metered.result?.content?.[0]?.text).toContain('leftCents: 345')

    installClient(openWeekRows({ staffRole: true, unlimited: true }))
    const unlimited = await rpcPayload(await post(callUsageLeft()))
    expect(unlimited.result?.isError).not.toBe(true)
    expect(unlimited.result?.content?.[0]?.text).toContain('leftCents: unlimited')
  })

  it('stays free on a read-only token', async () => {
    process.env.MCP_OAUTH_SIGNING_SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'
    installClient(openWeekRows())
    const { token } = await signAccessToken({
      publisherId: PUBLISHER_ID,
      clientId: 'oauth-client-not-the-publisher',
      scopes: ['media:read'],
      issuer: 'http://localhost:3000',
      audience: 'http://localhost:3000/api/mcp',
    })
    const res = await post(callUsageLeft(), `Bearer ${token}`)
    expect(res.status).not.toBe(403)
    expect(res.headers.get('www-authenticate') ?? '').not.toContain('insufficient_scope')
    const body = await rpcPayload(res)
    expect(body.result?.isError).not.toBe(true)
    expect(body.result?.content?.[0]?.text).toContain('leftCents: 345')
  })

  it('says usage is unavailable when the read fails', async () => {
    const client = installClient(openWeekRows({ readError: true }))
    const body = await rpcPayload(await post(callUsageLeft()))
    expect(body.result?.isError).toBe(true)
    expect(body.result?.content?.[0]?.text).toBe(USAGE_LEFT_UNAVAILABLE)
    expectReadOnly(client)
  })

  it('matches the verify sentence when the email is not confirmed, and keeps plan none', async () => {
    const client = installClient({
      credits: { balance: 0 },
      allowance: {
        plan: 'none',
        weekly_limit_cents: 0,
        used_cents: 0,
        period_start: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        anchor_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      },
      emailVerified: false,
    })
    const body = await rpcPayload(await post(callUsageLeft()))
    expect(body.result?.isError).not.toBe(true)
    expect(body.result?.content?.[0]?.text).toContain('Verify your email to get free usage every week')
    expect(body.result?.content?.[0]?.text).toContain('leftCents: 0')
    expect(body.result?.content?.[0]?.text).toContain('plan: none')
    expect(body.result?.content?.[0]?.text).not.toContain('plan: free')
    expectReadOnly(client)
  })

  it('calculates a missing row without inserting one', async () => {
    const client = installClient({ credits: null, allowance: null, emailVerified: true })
    const outcome = await readUsageLeft(PUBLISHER_ID, { role: 'b2c' }, Date.now())
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.text).toContain('usedCents: 0')
    expect(outcome.text).toContain('leftCents: 0')
    expect(outcome.text).toContain('plan: none')
    expect(outcome.text).toContain('resetsAt: none')
    expect(outcome.text).not.toContain('plan: free')
    expectReadOnly(client)
    expectCallerOnly(client)
  })

  it('calculates an ended week without updating the stored rows or the plan', async () => {
    const anchor = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString()
    const allowance: UsageAllowanceRead = {
      plan: 'none',
      weekly_limit_cents: 100,
      used_cents: 80,
      period_start: anchor,
      anchor_at: anchor,
    }
    const client = installClient({
      credits: { balance: 25 },
      allowance,
      emailVerified: true,
    })
    const now = Date.now()
    const outcome = await readUsageLeft(PUBLISHER_ID, { role: 'b2c' }, now)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const view = usageSnapshotFromRead({ allowance, extraCents: 25, unlimited: false, emailVerified: true }, now)
    expect(outcome.text).toContain('usedCents: 0')
    expect(outcome.text).toContain(`leftCents: ${weeklyLeftCents(allowance, now) + 25}`)
    expect(outcome.text).toContain('plan: none')
    expect(outcome.text).toContain(`resetsAt: ${view.resetsAt}`)
    expect(outcome.text).not.toContain('plan: free')
    expect(outcome.text).not.toContain('usedCents: 80')
    expectReadOnly(client)
    expectCallerOnly(client)
  })

  it('re-checks the caller role before it reads usage', async () => {
    installClient(openWeekRows())
    const spy = vi.spyOn(toolAccess, 'assertToolAllowed')
    const outcome = await readUsageLeft(PUBLISHER_ID, { role: 'staff' }, NOW)
    expect(spy).toHaveBeenCalledWith('usage_left', { role: 'staff' })
    expect(outcome.ok).toBe(true)
    spy.mockRestore()
  })
})

describe('ENG-2097 not-enough-usage reply', () => {
  it('says what it needed, what is left, that nothing was charged, and what to do', () => {
    const text = notEnoughUsageText(858, CREATOR, NOW)
    expect(text).toBe(
      `Not enough usage to start this. It needs $8.58 and this account has $${(usageLeftCents(CREATOR) / 100).toFixed(2)} left. `
      + 'Nothing was charged. Weekly usage resets on 12 Nov (UTC), or add extra usage in Settings → Usage on a47media.com.',
    )
    expect(text).not.toMatch(/insufficient credits/i)
  })

  it('leaves the left and reset parts out when usage could not be read', () => {
    expect(notEnoughUsageText(858, null, NOW)).toBe(
      'Not enough usage to start this. It needs $8.58. Nothing was charged. Add extra usage in Settings → Usage on a47media.com.',
    )
  })

  it('uses the rolled-over week once the reset has passed', () => {
    const later = Date.parse('2026-11-13T00:00:00.000Z')
    const text = notEnoughUsageText(858, CREATOR, later)
    expect(text).toContain(`has $${(usageLeftCents(rolledUsage(CREATOR, later) ?? CREATOR) / 100).toFixed(2)} left`)
    expect(text).toContain('resets on 19 Nov (UTC)')
  })

  it('never says the account has at least what it needed', () => {
    const plenty = usageLeftCents(CREATOR)
    expect(notEnoughUsageText(plenty, CREATOR, NOW)).toBe(
      `Not enough usage to start this. It needs $${(plenty / 100).toFixed(2)}. Nothing was charged. Add extra usage in Settings → Usage on a47media.com.`,
    )
    expect(notEnoughUsageText(plenty + 1, CREATOR, NOW)).toContain(`has $${(plenty / 100).toFixed(2)} left`)
  })

  it('recognises the route refusal by status or by its text', () => {
    expect(isInsufficientUsage(402, null)).toBe(true)
    expect(isInsufficientUsage(400, 'Insufficient credits')).toBe(true)
    expect(isInsufficientUsage(400, 'Prompt too long')).toBe(false)
    expect(isInsufficientUsage(500, undefined)).toBe(false)
  })
})
