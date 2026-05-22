import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.mock is hoisted — keep factories self-contained, reach in via vi.mocked after imports.
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))
vi.mock('next/headers', () => ({
  headers: vi.fn(),
}))

import { submitInvestorInquiry } from '@/app/(marketing)/investors/actions'
import { createServiceClient } from '@/lib/supabase/server'
import { headers } from 'next/headers'
import { __resetRateLimits } from '@/lib/rateLimit'

const insert = vi.fn()

function mockSupabase(insertResult: { error: unknown } = { error: null }) {
  insert.mockResolvedValue(insertResult)
  vi.mocked(createServiceClient).mockResolvedValue({
    from: () => ({ insert }),
  } as never)
}

function form(fields: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimits()
  // Distinct IP per call by default so the shared limiter never bleeds across tests.
  let n = 0
  vi.mocked(headers).mockImplementation(
    async () => new Map([['x-forwarded-for', `10.0.0.${++n}`]]) as never,
  )
  mockSupabase()
})

describe('submitInvestorInquiry', () => {
  it('silently accepts and drops honeypot submissions without inserting', async () => {
    const res = await submitInvestorInquiry(
      form({ company_website: 'http://spam.example', name: 'Bot', email: 'bot@x.com' }),
    )
    expect(res).toEqual({ ok: true })
    expect(insert).not.toHaveBeenCalled()
  })

  it('rejects a missing name', async () => {
    const res = await submitInvestorInquiry(form({ email: 'a@b.com' }))
    expect(res).toEqual({ ok: false, error: 'Please add your name.' })
    expect(insert).not.toHaveBeenCalled()
  })

  it('rejects an invalid email', async () => {
    const res = await submitInvestorInquiry(form({ name: 'Ada', email: 'not-an-email' }))
    expect(res).toEqual({ ok: false, error: 'Please add a valid email address.' })
    expect(insert).not.toHaveBeenCalled()
  })

  it('inserts trimmed fields on a valid submission', async () => {
    const res = await submitInvestorInquiry(
      form({ name: '  Ada Lovelace ', email: 'ada@x.com', firm: 'Analytical', role: 'GP', message: 'Hi' }),
    )
    expect(res).toEqual({ ok: true })
    expect(insert).toHaveBeenCalledWith({
      name: 'Ada Lovelace',
      email: 'ada@x.com',
      firm: 'Analytical',
      role: 'GP',
      message: 'Hi',
      source: 'investors-page',
    })
  })

  it('stores null for optional fields left blank', async () => {
    await submitInvestorInquiry(form({ name: 'Ada', email: 'ada@x.com' }))
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ firm: null, role: null, message: null }),
    )
  })

  it('truncates over-long fields to their server caps', async () => {
    await submitInvestorInquiry(form({ name: 'a'.repeat(200), email: 'ada@x.com' }))
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ name: 'a'.repeat(120) }))
  })

  it('returns a friendly error when the insert fails', async () => {
    mockSupabase({ error: { message: 'boom' } })
    const res = await submitInvestorInquiry(form({ name: 'Ada', email: 'ada@x.com' }))
    expect(res).toEqual({ ok: false, error: 'Something went wrong. Please email ali@a47.ae.' })
  })

  it('rate-limits repeated submissions from the same IP', async () => {
    // Pin one IP so the limiter accumulates across the loop.
    vi.mocked(headers).mockResolvedValue(
      new Map([['x-forwarded-for', '203.0.113.7']]) as never,
    )
    for (let i = 0; i < 5; i++) {
      expect(await submitInvestorInquiry(form({ name: 'Ada', email: 'ada@x.com' }))).toEqual({ ok: true })
    }
    const res = await submitInvestorInquiry(form({ name: 'Ada', email: 'ada@x.com' }))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/too many/i)
  })
})
