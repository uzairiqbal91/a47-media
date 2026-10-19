import { describe, expect, it, vi } from 'vitest'

import { recordSignupEvent, SIGNUP_EVENT_MAX_AGE_MS, signupEventRow } from './signup-event'

const NOW = Date.parse('2026-10-19T08:00:00Z')

function headers(values: Record<string, string>) {
  return new Headers(values)
}

const user = (createdAt: string, provider = 'email') => ({
  id: 'user-1',
  created_at: createdAt,
  app_metadata: { provider },
})

describe('signupEventRow', () => {
  it('records the first forwarded IP, user agent, country and method for a new account', () => {
    const row = signupEventRow(
      user('2026-10-19T07:55:00Z', 'google'),
      headers({
        'x-forwarded-for': '49.144.52.120, 10.0.0.1',
        'user-agent': 'Mozilla/5.0 (Linux; Android 14)',
        'x-vercel-ip-country': 'PH',
      }),
      NOW,
    )
    expect(row).toEqual({
      user_id: 'user-1',
      ip: '49.144.52.120',
      user_agent: 'Mozilla/5.0 (Linux; Android 14)',
      country: 'PH',
      method: 'google',
    })
  })

  it('falls back to x-real-ip and accepts IPv6', () => {
    const row = signupEventRow(user('2026-10-19T07:00:00Z'), headers({ 'x-real-ip': '2001:db8::1' }), NOW)
    expect(row?.ip).toBe('2001:db8::1')
  })

  it('drops a junk IP header instead of failing the inet cast', () => {
    const row = signupEventRow(user('2026-10-19T07:00:00Z'), headers({ 'x-forwarded-for': 'unknown' }), NOW)
    expect(row).toMatchObject({ ip: null, user_agent: null, country: null })
  })

  it('caps the user agent at 512 characters', () => {
    const row = signupEventRow(user('2026-10-19T07:00:00Z'), headers({ 'user-agent': 'a'.repeat(2000) }), NOW)
    expect(row?.user_agent).toHaveLength(512)
  })

  it('skips accounts older than the signup window', () => {
    const old = new Date(NOW - SIGNUP_EVENT_MAX_AGE_MS - 1000).toISOString()
    expect(signupEventRow(user(old), headers({ 'x-forwarded-for': '1.2.3.4' }), NOW)).toBeNull()
  })

  it('skips a malformed creation date', () => {
    expect(signupEventRow(user('not-a-date'), headers({}), NOW)).toBeNull()
  })
})

describe('recordSignupEvent', () => {
  const row = { user_id: 'user-1', ip: '1.2.3.4', user_agent: null, country: null, method: 'email' }

  it('inserts once and never overwrites the first row', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const from = vi.fn(() => ({ upsert }))
    await recordSignupEvent({ from } as never, row)
    expect(from).toHaveBeenCalledWith('signup_events')
    expect(upsert).toHaveBeenCalledWith(row, { onConflict: 'user_id', ignoreDuplicates: true })
  })

  it('never throws when the write fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const from = vi.fn(() => {
      throw new Error('boom')
    })
    await expect(recordSignupEvent({ from } as never, row)).resolves.toBeUndefined()
    error.mockRestore()
  })
})
