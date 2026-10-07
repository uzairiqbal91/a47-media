/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const emailsSend = vi.hoisted(() => vi.fn())
vi.mock('resend', () => ({
  Resend: vi.fn(function Resend() {
    return { emails: { send: emailsSend } }
  }),
}))

import { DEFAULT_TRANSACTIONAL_FROM, sendTransactionalEmail } from './transactional'

const ENV = { key: process.env.RESEND_API_KEY, from: process.env.TRANSACTIONAL_EMAIL_FROM }

beforeEach(() => {
  emailsSend.mockReset()
  emailsSend.mockResolvedValue({ data: { id: 'e1' }, error: null })
  process.env.RESEND_API_KEY = 're_test'
  delete process.env.TRANSACTIONAL_EMAIL_FROM
})

afterEach(() => {
  if (ENV.key === undefined) delete process.env.RESEND_API_KEY
  else process.env.RESEND_API_KEY = ENV.key
  if (ENV.from === undefined) delete process.env.TRANSACTIONAL_EMAIL_FROM
  else process.env.TRANSACTIONAL_EMAIL_FROM = ENV.from
})

describe('sendTransactionalEmail', () => {
  it('is a no-op without RESEND_API_KEY', async () => {
    delete process.env.RESEND_API_KEY
    expect(await sendTransactionalEmail({ to: 'a@example.com', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'no-key' })
    expect(emailsSend).not.toHaveBeenCalled()
  })

  it('sends from notifications@mail.a47media.com by default, with an optional tag', async () => {
    expect(await sendTransactionalEmail({ to: ' a@example.com ', subject: 's', text: 't', tag: 'weekly-limit-reached' })).toEqual({ sent: true })
    expect(emailsSend).toHaveBeenCalledWith({
      from: DEFAULT_TRANSACTIONAL_FROM,
      to: ['a@example.com'],
      subject: 's',
      text: 't',
      tags: [{ name: 'category', value: 'weekly-limit-reached' }],
    })
    expect(DEFAULT_TRANSACTIONAL_FROM).toBe('A47 Media <notifications@mail.a47media.com>')
  })

  it('uses TRANSACTIONAL_EMAIL_FROM when set', async () => {
    process.env.TRANSACTIONAL_EMAIL_FROM = 'A47 <x@mail.a47media.com>'
    await sendTransactionalEmail({ to: ['a@example.com', 'b@example.com'], subject: 's', text: 't', html: '<p>t</p>' })
    expect(emailsSend).toHaveBeenCalledWith(expect.objectContaining({ from: 'A47 <x@mail.a47media.com>', to: ['a@example.com', 'b@example.com'], html: '<p>t</p>' }))
  })

  it('never throws: a provider error or an exception is reported, not raised', async () => {
    emailsSend.mockResolvedValueOnce({ data: null, error: { message: 'bad' } })
    expect(await sendTransactionalEmail({ to: 'a@example.com', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'provider-error' })
    emailsSend.mockRejectedValueOnce(new Error('network'))
    expect(await sendTransactionalEmail({ to: 'a@example.com', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'exception' })
    expect(await sendTransactionalEmail({ to: '  ', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'no-recipient' })
  })
})
