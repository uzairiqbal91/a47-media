import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// vi.mock is hoisted: keep factories self-contained, reach in via vi.mocked after imports.
vi.mock('next/headers', () => ({ headers: vi.fn() }))
vi.mock('@/lib/email/contact-message', () => ({ sendContactMessage: vi.fn() }))

import { sendContactForm } from '@/app/(site)/contact/actions'
import { sendContactMessage } from '@/lib/email/contact-message'
import { headers } from 'next/headers'
import { __resetRateLimits } from '@/lib/rateLimit'

function form(fields: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

const good = { email: 'maya@example.com', about: 'My account', message: 'Hi Andre, my credits did not show up.' }

beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimits()
  let n = 0
  vi.mocked(headers).mockImplementation(async () => new Map([['x-forwarded-for', `10.1.0.${++n}`]]) as never)
  vi.mocked(sendContactMessage).mockResolvedValue('sent')
})
afterEach(() => vi.unstubAllEnvs())

describe('contact form action (ENG-1186)', () => {
  it('sends a valid message to the team', async () => {
    expect(await sendContactForm(form(good))).toEqual({ ok: true })
    expect(sendContactMessage).toHaveBeenCalledWith(good)
  })

  it('asks for a real email before sending', async () => {
    const res = await sendContactForm(form({ ...good, email: 'not-an-email' }))
    expect(res).toMatchObject({ ok: false, field: 'email' })
    expect(sendContactMessage).not.toHaveBeenCalled()
  })

  it('asks for a message before sending', async () => {
    const res = await sendContactForm(form({ ...good, message: '   ' }))
    expect(res).toMatchObject({ ok: false, field: 'message' })
    expect(sendContactMessage).not.toHaveBeenCalled()
  })

  it('drops honeypot submissions silently', async () => {
    expect(await sendContactForm(form({ ...good, company_website: 'spam.biz' }))).toEqual({ ok: true })
    expect(sendContactMessage).not.toHaveBeenCalled()
  })

  it('tells the visitor when the email could not be sent', async () => {
    vi.mocked(sendContactMessage).mockResolvedValue('failed')
    const res = await sendContactForm(form(good))
    expect(res).toMatchObject({ ok: false })
    expect(!res.ok && res.error).toContain('andre@a47.ae')
  })

  it('never pretends to send on a deployed site without a mail key', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.mocked(sendContactMessage).mockResolvedValue('skipped')
    expect(await sendContactForm(form(good))).toMatchObject({ ok: false })
  })

  it('throttles one address after five messages', async () => {
    vi.mocked(headers).mockImplementation(async () => new Map([['x-forwarded-for', '10.9.9.9']]) as never)
    for (let i = 0; i < 5; i++) expect(await sendContactForm(form(good))).toEqual({ ok: true })
    expect(await sendContactForm(form(good))).toMatchObject({ ok: false })
  })
})
