import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sendTransactionalEmailMock = vi.fn()
vi.mock('@/lib/email/transactional', () => ({
  sendTransactionalEmail: (...args: unknown[]) => sendTransactionalEmailMock(...args),
}))

import { buildUrgentAlertEmail, noticeAfterReport, sendUrgentReminders } from './notify-urgent-alert'
import { URGENT_ALERT_RECIPIENTS } from './urgent-alerts'

const AUTH_IDS = ['auth-ken', 'auth-andre', 'auth-haris']

interface Fake {
  service: SupabaseClient
  bells: Record<string, unknown>[]
  stateUpdates: Array<{ id: string; context: Record<string, unknown> }>
}

function fakeService(
  openAlerts: Record<string, unknown>[] = [],
  options: { bellError?: boolean; users?: Array<{ id: string; email: string }> } = {},
): Fake {
  const bells: Record<string, unknown>[] = []
  const stateUpdates: Fake['stateUpdates'] = []
  const service = {
    auth: {
      admin: {
        listUsers: async () => ({
          data: {
            users: options.users ?? URGENT_ALERT_RECIPIENTS.map((person, index) => ({
              id: AUTH_IDS[index]!,
              email: person.email,
            })),
          },
          error: null,
        }),
      },
    },
    from(table: string) {
      if (table === 'notifications') {
        return {
          insert: async (rows: Record<string, unknown>[]) => {
            if (options.bellError) return { error: { message: 'insert refused' } }
            bells.push(...rows)
            return { error: null }
          },
        }
      }
      let patch: Record<string, unknown> | null = null
      const query = {
        select: () => query,
        order: () => query,
        limit: () => query,
        update: (next: Record<string, unknown>) => {
          patch = next
          return query
        },
        eq: (column: string, value: unknown) => {
          if (patch && column === 'id') {
            stateUpdates.push({ id: String(value), context: patch.context as Record<string, unknown> })
          }
          return query
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: patch ? null : openAlerts, error: null }).then(resolve),
      }
      return query
    },
  } as unknown as SupabaseClient
  return { service, bells, stateUpdates }
}

const critical = {
  id: 'alert-1',
  kind: 'vendor_wallet',
  dedupeKey: 'vendor_wallet:fal:critical',
  message: 'Critical: fal wallet $16.34 remaining (2.5 days)',
  context: { provider: 'fal' },
}

beforeEach(() => {
  process.env.VERCEL_ENV = 'production'
  sendTransactionalEmailMock.mockReset()
  sendTransactionalEmailMock.mockResolvedValue({ sent: true })
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  delete process.env.VERCEL_ENV
  vi.restoreAllMocks()
})

describe('noticeAfterReport — the first email + bell', () => {
  it('emails all three and rings each bell when an urgent alert opens', async () => {
    const fake = fakeService()
    await noticeAfterReport(fake.service, { ...critical, status: 'open', outcome: 'inserted', occurrenceCount: 1 })

    expect(sendTransactionalEmailMock).toHaveBeenCalledTimes(1)
    const email = sendTransactionalEmailMock.mock.calls[0]![0] as Record<string, unknown>
    expect(email.to).toEqual(URGENT_ALERT_RECIPIENTS.map((person) => person.email))
    expect(email.subject).toBe('[Urgent] Critical: fal wallet $16.34 remaining (2.5 days)')
    expect(email.text).toContain('/mission-control')
    expect(email.text).not.toMatch(/sk_live|Bearer |api[_-]?key|service_role/i)
    expect(email.idempotencyKey).toBe('ops-alert:alert-1:first:1')
    expect(fake.bells.map((bell) => bell.publisher_id)).toEqual(AUTH_IDS)
    expect(fake.bells[0]).toMatchObject({ type: 'system', preview_data: { href: '/mission-control' } })
    expect(fake.stateUpdates[0]!.context.urgent).toMatchObject({ streak: 1, remindersSent: 0 })
    expect((fake.stateUpdates[0]!.context.urgent as { firstSentAt: string | null }).firstSentAt).not.toBeNull()
    expect(fake.stateUpdates[0]!.context.provider).toBe('fal')
  })

  it('sends nothing for a panel-only alert and writes no state', async () => {
    const fake = fakeService()
    await noticeAfterReport(fake.service, {
      ...critical,
      dedupeKey: 'vendor_wallet:fal:warn',
      status: 'open',
      outcome: 'inserted',
      occurrenceCount: 1,
    })
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled()
    expect(fake.stateUpdates).toHaveLength(0)
  })

  it('does not email again when an announced alert simply fires again', async () => {
    const fake = fakeService()
    await noticeAfterReport(fake.service, {
      ...critical,
      context: { urgent: { streak: 3, firstSentAt: '2026-10-15T10:00:00Z', remindersSent: 0, lastSentAt: '2026-10-15T10:00:00Z' } },
      status: 'open',
      outcome: 'bumped',
      occurrenceCount: 4,
    })
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled()
    expect(fake.stateUpdates[0]!.context.urgent).toMatchObject({ streak: 4 })
  })

  it('does not email an alert someone already pressed Noted on', async () => {
    const fake = fakeService()
    await noticeAfterReport(fake.service, { ...critical, status: 'acked', outcome: 'bumped', occurrenceCount: 2 })
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled()
  })

  it('waits for the second failed check before "cannot be read" emails', async () => {
    const fake = fakeService()
    const cannotRead = { ...critical, dedupeKey: 'vendor_wallet:monid:could_not_measure', message: 'Vendor wallet monid remaining cannot be read: Monid wallet HTTP 500' }

    await noticeAfterReport(fake.service, { ...cannotRead, status: 'open', outcome: 'inserted', occurrenceCount: 1 })
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled()

    const afterFirst = fake.stateUpdates[0]!.context
    await noticeAfterReport(fake.service, { ...cannotRead, context: afterFirst, status: 'open', outcome: 'bumped', occurrenceCount: 2 })
    expect(sendTransactionalEmailMock).toHaveBeenCalledTimes(1)
  })

  it('starts over when a resolved alert comes back', async () => {
    const fake = fakeService()
    await noticeAfterReport(fake.service, {
      ...critical,
      context: { urgent: { streak: 5, firstSentAt: '2026-10-01T10:00:00Z', remindersSent: 3, lastSentAt: '2026-10-04T04:00:00Z' } },
      status: 'open',
      outcome: 'reopened',
      occurrenceCount: 6,
    })
    expect(sendTransactionalEmailMock).toHaveBeenCalledTimes(1)
    expect(fake.stateUpdates[0]!.context.urgent).toMatchObject({ streak: 1, remindersSent: 0 })
  })

  it('on staging, logs what it would send and emails nobody', async () => {
    process.env.VERCEL_ENV = 'preview'
    const fake = fakeService()
    await noticeAfterReport(fake.service, { ...critical, status: 'open', outcome: 'inserted', occurrenceCount: 1 })
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled()
    expect(fake.bells).toHaveLength(0)
    expect(console.info).toHaveBeenCalledWith(
      '[urgent-alert] email/bell skipped: not production',
      expect.objectContaining({ subject: '[Urgent] Critical: fal wallet $16.34 remaining (2.5 days)' }),
    )
    expect((fake.stateUpdates[0]!.context.urgent as { firstSentAt: string | null }).firstSentAt).toBeNull()
  })

  it('still emails the three addresses when none of them resolve to an auth user', async () => {
    const fake = fakeService([], { users: [] })
    await noticeAfterReport(fake.service, { ...critical, status: 'open', outcome: 'inserted', occurrenceCount: 1 })
    const email = sendTransactionalEmailMock.mock.calls[0]![0] as Record<string, unknown>
    expect(email.to).toEqual(URGENT_ALERT_RECIPIENTS.map((person) => person.email))
    expect(fake.bells).toHaveLength(0)
    expect((fake.stateUpdates[0]!.context.urgent as { firstSentAt: string | null }).firstSentAt).not.toBeNull()
  })

  it('never throws when the email and the bell both fail, and retries on the next firing', async () => {
    sendTransactionalEmailMock.mockResolvedValue({ sent: false, reason: 'provider-error' })
    const fake = fakeService([], { bellError: true })
    await expect(
      noticeAfterReport(fake.service, { ...critical, status: 'open', outcome: 'inserted', occurrenceCount: 1 }),
    ).resolves.toMatchObject({ streak: 1, firstSentAt: null, remindersSent: 0 })
    expect((fake.stateUpdates[0]!.context.urgent as { firstSentAt: string | null }).firstSentAt).toBeNull()
  })
})

describe('sendUrgentReminders', () => {
  const now = new Date('2026-10-16T04:00:30Z')
  const row = (urgent: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
    id: 'alert-1',
    kind: 'vendor_wallet',
    dedupe_key: 'vendor_wallet:fal:critical',
    message: critical.message,
    status: 'open',
    context: { urgent: { streak: 2, firstSentAt: '2026-10-15T10:00:00Z', remindersSent: 0, lastSentAt: '2026-10-15T10:00:00Z', ...urgent } },
    ...overrides,
  })

  it('sends one numbered reminder and records it', async () => {
    const fake = fakeService([row({})])
    expect(await sendUrgentReminders(fake.service, now)).toEqual({ due: 1, sent: 1 })
    const email = sendTransactionalEmailMock.mock.calls[0]![0] as Record<string, unknown>
    expect(email.subject).toBe('[Reminder 1/3] Critical: fal wallet $16.34 remaining (2.5 days)')
    expect(fake.bells[0]).toMatchObject({ title: 'Reminder: urgent platform alert' })
    expect(fake.stateUpdates[0]!.context.urgent).toMatchObject({ remindersSent: 1, lastSentAt: now.toISOString() })
  })

  it('skips alerts already reminded today, capped, or panel-only', async () => {
    const fake = fakeService([
      row({ remindersSent: 1, lastSentAt: '2026-10-16T04:00:01Z' }),
      row({ remindersSent: 3 }, { id: 'alert-2' }),
      row({}, { id: 'alert-3', dedupe_key: 'vendor_wallet:fal:warn' }),
    ])
    expect(await sendUrgentReminders(fake.service, now)).toEqual({ due: 0, sent: 0 })
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled()
  })

  it('sends nothing off production', async () => {
    process.env.VERCEL_ENV = 'preview'
    const fake = fakeService([row({})])
    expect(await sendUrgentReminders(fake.service, now)).toEqual({ due: 1, sent: 0 })
    expect(sendTransactionalEmailMock).not.toHaveBeenCalled()
  })
})

describe('buildUrgentAlertEmail', () => {
  it('tells the reader how to stop the reminders', () => {
    const { text } = buildUrgentAlertEmail(critical, { type: 'first', occurrence: 1 })
    expect(text).toContain('Press "Noted"')
    expect(text).toContain('close themselves')
  })
})
