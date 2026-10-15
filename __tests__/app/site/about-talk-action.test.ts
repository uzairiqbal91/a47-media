import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The About page's closing box (ENG-1300): same guardrails as the contact form.
vi.mock('next/headers', () => ({ headers: vi.fn() }))
vi.mock('@/lib/email/contact-message', () => ({ sendContactMessage: vi.fn() }))

import { requestTalk } from '@/app/(site)/about-us/actions'
import { sendContactMessage } from '@/lib/email/contact-message'
import { headers } from 'next/headers'
import { __resetRateLimits } from '@/lib/rateLimit'

function form(fields: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

let ip = '10.2.0.1'
beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimits()
  vi.mocked(headers).mockImplementation(async () => new Map([['x-forwarded-for', ip]]) as never)
  vi.mocked(sendContactMessage).mockResolvedValue('sent')
})
afterEach(() => vi.unstubAllEnvs())

describe('About us closing box', () => {
  it('sends the visitor’s email to the contact inbox', async () => {
    expect(await requestTalk(form({ email: 'jenna@example.com' }))).toEqual({ ok: true })
    expect(sendContactMessage).toHaveBeenCalledWith(expect.objectContaining({ email: 'jenna@example.com', about: 'About us page: Talk to us' }))
  })

  it('asks for a real email first', async () => {
    expect(await requestTalk(form({ email: 'nope' }))).toMatchObject({ ok: false })
    expect(sendContactMessage).not.toHaveBeenCalled()
  })

  it('drops bots that fill the honeypot', async () => {
    expect(await requestTalk(form({ email: 'bot@example.com', company_website: 'x' }))).toEqual({ ok: true })
    expect(sendContactMessage).not.toHaveBeenCalled()
  })

  it('says so when the send fails', async () => {
    vi.mocked(sendContactMessage).mockResolvedValue('failed')
    expect(await requestTalk(form({ email: 'jenna@example.com' }))).toMatchObject({ ok: false })
  })

  it('treats a missing mail key as an error on a deployed build', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.mocked(sendContactMessage).mockResolvedValue('skipped')
    expect(await requestTalk(form({ email: 'jenna@example.com' }))).toMatchObject({ ok: false })
  })

  it('limits one IP to 5 requests in 10 minutes', async () => {
    ip = '10.2.0.99'
    for (let i = 0; i < 5; i++) expect(await requestTalk(form({ email: 'jenna@example.com' }))).toEqual({ ok: true })
    expect(await requestTalk(form({ email: 'jenna@example.com' }))).toMatchObject({ ok: false })
  })
})
