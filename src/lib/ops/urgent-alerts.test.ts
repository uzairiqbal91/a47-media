import { describe, expect, it } from 'vitest'

import {
  firingsBeforeFirstNotice,
  isUrgentAlert,
  MAX_URGENT_REMINDERS,
  PING_USERS,
  reminderDue,
  URGENT_ALERT_RECIPIENTS,
} from './urgent-alerts'

describe('isUrgentAlert', () => {
  it.each([
    ['vendor_wallet', 'vendor_wallet:fal:critical'],
    ['vendor_wallet', 'vendor_wallet:monid:could_not_measure'],
    ['vendor_wallet', 'vendor_wallet:byteplus:auth'],
    ['provider_quota_exhausted', 'apify:2026-10-16'],
    ['refund_failure', 'gen-1'],
    ['media_outcome_unknown', 'gen-3'],
    ['video_charge_missing', 'gen-2'],
    ['video_queue_ledger_unreadable', 'video_queue'],
    ['billing_dispute', 'dp_1'],
    ['billing_extra_usage_refund_after_use', 'pi_1'],
    ['billing_extra_usage_over_ceiling', 'pi_2'],
    ['billing_duplicate_subscriptions', 'cus_1'],
    ['workspace_unlock_failure', 'ws-1'],
    ['editorial_source_watchdog', 'daily'],
    ['free_tier_spend', 'free_tier_spend_daily'],
    ['farm_watch', 'farm_watch_daily'],
    ['farm_watch', 'farm_watch_test'],
  ])('%s %s is urgent', (kind, dedupeKey) => {
    expect(isUrgentAlert({ kind, dedupeKey })).toBe(true)
  })

  it.each([
    ['vendor_wallet', 'vendor_wallet:fal:warn'],
    ['vendor_wallet', 'not-a-wallet-key'],
    ['watched_account_check_indeterminate', 'acct-1'],
    ['agent_reconciliation', 'task-1'],
    ['slide_render_failure', 'run:1'],
    ['guideline_never_approved', 'ws-1'],
    ['billing_promo_repeat_use', 'promo-1'],
    ['free_tier_spend_probe', 'free_tier_spend_probe_failed'],
    ['farm_watch_probe', 'farm_watch_probe_failed'],
  ])('%s %s stays in the panel only', (kind, dedupeKey) => {
    expect(isUrgentAlert({ kind, dedupeKey })).toBe(false)
  })
})

describe('firingsBeforeFirstNotice', () => {
  it('waits for a second failed check before "cannot be read" emails anyone', () => {
    expect(firingsBeforeFirstNotice({ kind: 'vendor_wallet', dedupeKey: 'vendor_wallet:monid:could_not_measure' })).toBe(2)
  })

  it('waits for a third report that the video queue cannot read the ledger (ENG-2374)', () => {
    expect(firingsBeforeFirstNotice({ kind: 'video_queue_ledger_unreadable', dedupeKey: 'video_queue' })).toBe(3)
  })

  it('tells at once for everything else that is urgent', () => {
    expect(firingsBeforeFirstNotice({ kind: 'vendor_wallet', dedupeKey: 'vendor_wallet:fal:critical' })).toBe(1)
    expect(firingsBeforeFirstNotice({ kind: 'refund_failure', dedupeKey: 'gen-1' })).toBe(1)
  })
})

describe('reminderDue', () => {
  const now = new Date('2026-10-16T04:00:30Z')
  const announced = (urgent: Record<string, unknown>, status = 'open') => ({
    kind: 'vendor_wallet',
    dedupeKey: 'vendor_wallet:fal:critical',
    status,
    context: { urgent: { streak: 1, firstSentAt: '2026-10-15T10:00:00Z', remindersSent: 0, lastSentAt: '2026-10-15T10:00:00Z', ...urgent } },
  })

  it('is due the next day for an announced alert nobody has handled', () => {
    expect(reminderDue(announced({}), now)).toBe(true)
  })

  it('is not due twice on the same UTC day', () => {
    expect(reminderDue(announced({ lastSentAt: '2026-10-16T04:00:01Z', remindersSent: 1 }), now)).toBe(false)
  })

  it(`stops after ${MAX_URGENT_REMINDERS} reminders`, () => {
    expect(reminderDue(announced({ remindersSent: MAX_URGENT_REMINDERS }), now)).toBe(false)
  })

  it('stops once someone pressed Noted or Resolve', () => {
    expect(reminderDue(announced({}, 'acked'), now)).toBe(false)
    expect(reminderDue(announced({}, 'resolved'), now)).toBe(false)
  })

  it('never reminds about an alert that was never announced', () => {
    expect(reminderDue(announced({ firstSentAt: null, lastSentAt: null }), now)).toBe(false)
  })

  it('never reminds about a panel-only alert', () => {
    expect(reminderDue({ ...announced({}), dedupeKey: 'vendor_wallet:fal:warn' }, now)).toBe(false)
  })
})

describe('recipients', () => {
  it('emails Ken, Andre and Haris, and does not use the Linear mention ids as auth ids', () => {
    expect(URGENT_ALERT_RECIPIENTS.map((person) => person.email)).toEqual([
      'ken@a47.ae',
      'andreteow01@gmail.com',
      'andre@a47.ae',
      'haris@a47.ae',
    ])
    expect(PING_USERS.map((user) => user.label)).toEqual(['ken', 'andreteow01', 'haris'])
    const linearIds = new Set<string>(PING_USERS.map((user) => user.id))
    expect(URGENT_ALERT_RECIPIENTS.every((person) => !linearIds.has(person.email))).toBe(true)
  })
})
