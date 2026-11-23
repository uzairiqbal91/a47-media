import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sendTransactionalEmail = vi.hoisted(() => vi.fn())
vi.mock('@/lib/email/transactional', () => ({ sendTransactionalEmail }))

import { buildLifecycleEmail, sendLifecycleEmails, type LifecycleEmailKind } from '@/lib/email/lifecycle-emails'

function service(claimed: Array<{ publisher_id: string; period_key: string }>) {
  const rpc = vi.fn(async (fn: string) => (fn === 'claim_lifecycle_emails' ? { data: claimed, error: null } : { data: null, error: null }))
  const getUserById = vi.fn(async (id: string) => ({ data: { user: { email: `${id}@example.com` } }, error: null }))
  return { client: { rpc, auth: { admin: { getUserById } } } as never, rpc }
}

describe('ENG-2256 lifecycle emails', () => {
  beforeEach(() => { vi.stubEnv('RESEND_API_KEY', 'test'); sendTransactionalEmail.mockReset() })
  afterEach(() => { vi.unstubAllEnvs() })

  it.each<LifecycleEmailKind>(['welcome', 'nudge', 'reset'])('%s: signed by Andre, links home, never a weekly dollar amount', (kind) => {
    const { subject, text } = buildLifecycleEmail(kind)
    expect(subject.length).toBeGreaterThan(5)
    expect(text).toContain('Andre')
    expect(text).toMatch(/\/dashboard\b/)
    expect(text).not.toMatch(/\$\d/)
  })

  it('the reset email offers the plans with Editor picked', () => {
    expect(buildLifecycleEmail('reset').text).toContain('/dashboard/settings?tab=billing&plan=editor')
  })

  it('claims and sends nothing while switched off', async () => {
    const { client, rpc } = service([{ publisher_id: 'u1', period_key: '' }])
    expect(await sendLifecycleEmails(client, 'welcome', 10)).toBe(0)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('sends each claimed email once switched on, marks it sent, and releases a failed send', async () => {
    vi.stubEnv('LIFECYCLE_EMAILS_ENABLED', 'true')
    const { client, rpc } = service([{ publisher_id: 'u1', period_key: '' }, { publisher_id: 'u2', period_key: '' }])
    sendTransactionalEmail.mockResolvedValueOnce({ sent: true }).mockResolvedValueOnce({ sent: false, reason: 'provider-error' })
    expect(await sendLifecycleEmails(client, 'nudge', 10)).toBe(1)
    expect(sendTransactionalEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'u1@example.com', subject: 'Your free usage is waiting', tag: 'lifecycle-nudge', idempotencyKey: 'lifecycle-nudge-u1-',
    }))
    expect(rpc).toHaveBeenCalledWith('mark_lifecycle_email_sent', { p_publisher_id: 'u1', p_kind: 'nudge', p_period_key: '' })
    expect(rpc).toHaveBeenCalledWith('release_lifecycle_email', { p_publisher_id: 'u2', p_kind: 'nudge', p_period_key: '' })
  })

  it('keeps the claim when the outcome is unknown, so it is never blindly resent', async () => {
    vi.stubEnv('LIFECYCLE_EMAILS_ENABLED', 'true')
    const { client, rpc } = service([{ publisher_id: 'u1', period_key: '2026-11-30' }])
    sendTransactionalEmail.mockResolvedValueOnce({ sent: false, reason: 'exception' })
    expect(await sendLifecycleEmails(client, 'reset', 10)).toBe(0)
    expect(rpc).not.toHaveBeenCalledWith('release_lifecycle_email', expect.anything())
  })
})
