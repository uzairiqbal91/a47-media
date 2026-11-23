/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const send = vi.hoisted(() => vi.fn())
vi.mock('@/lib/email/transactional', () => ({ sendTransactionalEmail: send }))

import { buildWeeklyLimitEmail, formatResetForEmail, notifyWeeklyLimitReached } from './limit-email'

const ROW = {
  publisher_id: 'user-1',
  period_start: '2026-10-07T15:00:00.000Z',
  resets_at: '2026-10-14T15:00:00.000Z',
  extra_cents: 0,
}

/**
 * A stand-in for the claim RPC with the SQL's one property that matters here: a window is
 * claimed once, and a release makes it claimable again.
 */
function fakeService(opts: { rows?: typeof ROW[]; email?: string | null; claimError?: boolean; releaseError?: boolean; lookupError?: boolean } = {}) {
  const claimed = new Set<string>()
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'claim_usage_limit_emails') {
      if (opts.claimError) return { data: null, error: { message: 'boom' } }
      const due = (opts.rows ?? [ROW]).filter((row) =>
        (args.p_publisher_id == null || args.p_publisher_id === row.publisher_id)
        && !claimed.has(`${row.publisher_id}:${row.period_start}`))
      due.forEach((row) => claimed.add(`${row.publisher_id}:${row.period_start}`))
      return { data: due, error: null }
    }
    if (name === 'release_usage_limit_email') {
      if (opts.releaseError) return { data: null, error: { message: 'release boom' } }
      claimed.delete(`${args.p_publisher_id}:${args.p_period_start}`)
      return { data: true, error: null }
    }
    throw new Error(`unexpected rpc ${name}`)
  })
  const getUserById = vi.fn(async () => opts.lookupError
    ? { data: { user: null }, error: { message: 'auth blip' } }
    : { data: { user: opts.email === null ? null : { email: opts.email ?? 'owner@example.com' } }, error: null })
  return { client: { rpc, auth: { admin: { getUserById } } } as unknown as SupabaseClient, rpc, getUserById }
}

const ORIGINAL_KEY = process.env.RESEND_API_KEY

beforeEach(() => {
  process.env.RESEND_API_KEY = 're_test'
  send.mockReset()
  send.mockResolvedValue({ sent: true })
})

afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.RESEND_API_KEY
  else process.env.RESEND_API_KEY = ORIGINAL_KEY
})

describe('notifyWeeklyLimitReached — once per weekly window', () => {
  it('sends one email, and a second sweep in the same window sends nothing', async () => {
    const { client } = fakeService({ email: 'me@example.com' })
    expect(await notifyWeeklyLimitReached(client, {})).toBe(1)
    expect(await notifyWeeklyLimitReached(client, {})).toBe(0)
    expect(await notifyWeeklyLimitReached(client, { publisherId: 'user-1' })).toBe(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      to: 'me@example.com',
      subject: "You've used this week's usage",
      tag: 'weekly-limit-reached',
    }))
  })

  it('a new window emails again', async () => {
    const next = { ...ROW, period_start: '2026-10-14T15:00:00.000Z', resets_at: '2026-10-21T15:00:00.000Z' }
    const { client } = fakeService({ rows: [ROW, next] })
    expect(await notifyWeeklyLimitReached(client, {})).toBe(2)
  })

  it('the sweep looks the address up', async () => {
    const { client, getUserById } = fakeService({ email: 'away@example.com' })
    expect(await notifyWeeklyLimitReached(client, { limit: 50 })).toBe(1)
    expect(getUserById).toHaveBeenCalledWith('user-1')
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'away@example.com' }))
  })

  it('releases the claim when the send fails, so the next sweep retries', async () => {
    const { client, rpc } = fakeService()
    send.mockResolvedValueOnce({ sent: false, reason: 'provider-error' })
    expect(await notifyWeeklyLimitReached(client, {})).toBe(0)
    expect(rpc).toHaveBeenCalledWith('release_usage_limit_email', { p_publisher_id: 'user-1', p_period_start: ROW.period_start })
    expect(await notifyWeeklyLimitReached(client, {})).toBe(1)
  })

  it('reports a release the database refused, instead of passing it off as released', async () => {
    const { client } = fakeService({ releaseError: true })
    send.mockResolvedValueOnce({ sent: false, reason: 'provider-error' })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await notifyWeeklyLimitReached(client, {})).toBe(0)
      expect(log).toHaveBeenCalledWith('[usage-limit-email] release failed:', 'release boom')
    } finally {
      log.mockRestore()
    }
  })

  it('releases the claim when the address lookup fails, so a passing auth blip does not lose the week', async () => {
    const { client, rpc } = fakeService({ lookupError: true })
    expect(await notifyWeeklyLimitReached(client, {})).toBe(0)
    expect(send).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledWith('release_usage_limit_email', { p_publisher_id: 'user-1', p_period_start: ROW.period_start })
  })

  it('keeps the claim when there is nobody to email (retrying cannot help)', async () => {
    const { client, rpc } = fakeService({ email: null })
    expect(await notifyWeeklyLimitReached(client, {})).toBe(0)
    expect(send).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalledWith('release_usage_limit_email', expect.anything())
  })

  it('claims nothing without RESEND_API_KEY, so turning the key on still sends this week', async () => {
    delete process.env.RESEND_API_KEY
    const { client, rpc } = fakeService()
    expect(await notifyWeeklyLimitReached(client, { publisherId: 'user-1' })).toBe(0)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('never throws', async () => {
    const { client } = fakeService({ claimError: true })
    await expect(notifyWeeklyLimitReached(client, { publisherId: 'user-1' })).resolves.toBe(0)
    const broken = { rpc: () => { throw new Error('network') } } as unknown as SupabaseClient
    await expect(notifyWeeklyLimitReached(broken, {})).resolves.toBe(0)
  })
})

describe('the email', () => {
  it('says when the week resets, in UTC, and what happens next', () => {
    expect(formatResetForEmail('2026-10-14T15:00:00.000Z')).toBe('Wednesday 14 October at 15:00 UTC')
    const none = buildWeeklyLimitEmail({ resetsAt: ROW.resets_at, extraCents: 0 })
    expect(none.text).toContain('Your weekly usage resets on Wednesday 14 October at 15:00 UTC.')
    expect(none.text).toContain("Until then there isn't enough left for a new video.")
    const extra = buildWeeklyLimitEmail({ resetsAt: ROW.resets_at, extraCents: 1240 })
    expect(extra.text).toContain('You have $12.40 of extra usage, so your work keeps running')
    expect(extra.text).not.toMatch(/credit/i)
  })
})
