import type { SupabaseClient } from '@supabase/supabase-js'

import { currentOriginEnv } from '@/lib/agent/durable/origin-env'
import { sendTransactionalEmail } from '@/lib/email/transactional'
import {
  firingsBeforeFirstNotice,
  isUrgentAlert,
  MAX_URGENT_REMINDERS,
  readUrgentNoticeState,
  reminderDue,
  URGENT_ALERT_RECIPIENTS,
  type UrgentNoticeState,
} from '@/lib/ops/urgent-alerts'

/**
 * ENG-1321 — tell people about URGENT ops alerts: one email (Resend) to the three recipients plus
 * one bell notification each, then one reminder a day (at most {@link MAX_URGENT_REMINDERS}) while
 * the alert is still `open`. Noted, Resolve, or a vendor check that reads fine again all stop it.
 *
 * Production only. Staging, previews, local and tests compute everything and LOG what would have
 * been sent ("skipped: not production"), so the path can be proven on staging without emailing
 * anyone. Same fail-closed reading of `VERCEL_ENV` as `linearWriteRefusal`.
 *
 * Best-effort throughout: a failed email or bell is logged and never breaks the code that raised
 * the alert.
 */

const MISSION_CONTROL_PATH = '/mission-control'

interface AlertForNotice {
  id: string
  kind: string
  dedupeKey: string
  message: string
  context: Record<string, unknown>
}

type NoticePhase = { type: 'first'; occurrence: number } | { type: 'reminder'; number: number }

function isProduction(): boolean {
  return currentOriginEnv() === 'production'
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://a47media.com').replace(/\/+$/, '')
}

export function buildUrgentAlertEmail(alert: Pick<AlertForNotice, 'kind' | 'message'>, phase: NoticePhase): {
  subject: string
  text: string
} {
  const label = phase.type === 'first' ? 'Urgent' : `Reminder ${phase.number}/${MAX_URGENT_REMINDERS}`
  return {
    subject: `[${label}] ${alert.message}`.slice(0, 200),
    text: [
      `${phase.type === 'first' ? 'Urgent platform alert' : 'Still open'}: ${alert.message}`,
      `Alert type: ${alert.kind}`,
      '',
      `Open Mission Control → Platform alerts: ${appUrl()}${MISSION_CONTROL_PATH}`,
      '',
      'Press "Noted" when someone is on it — that stops the reminders for everyone.',
      'Vendor balance alerts close themselves once the next check reads the vendor fine.',
      '',
      '— A47 Mission Control',
    ].join('\n'),
  }
}

/**
 * Emails are the three addresses in {@link URGENT_ALERT_RECIPIENTS}. Bell rows need the Supabase
 * auth id for that address in THIS database. `PING_USERS` ids are Linear mention ids and are not
 * auth ids, so a bell insert with them fails the `notifications.publisher_id` foreign key and
 * `getUserById` finds nobody to email.
 */
async function resolveRecipients(service: SupabaseClient): Promise<{ emails: string[]; publisherIds: string[] }> {
  const wanted = new Set(URGENT_ALERT_RECIPIENTS.map((person) => person.email.toLowerCase()))
  const byEmail = new Map<string, string>()
  try {
    for (let page = 1; page <= 10 && byEmail.size < wanted.size; page += 1) {
      const { data, error } = await service.auth.admin.listUsers({ page, perPage: 200 })
      if (error || !data?.users?.length) break
      for (const user of data.users) {
        const email = user.email?.toLowerCase()
        if (email && wanted.has(email) && user.id) byEmail.set(email, user.id)
      }
      if (data.users.length < 200) break
    }
  } catch (err) {
    console.error('[urgent-alert] recipient lookup failed:', err instanceof Error ? err.message : err)
  }
  return {
    emails: URGENT_ALERT_RECIPIENTS.map((person) => person.email),
    publisherIds: URGENT_ALERT_RECIPIENTS.flatMap((person) => {
      const id = byEmail.get(person.email.toLowerCase())
      return id ? [id] : []
    }),
  }
}

/** Email + bell. True when at least one channel delivered, so a total failure retries later. */
async function deliver(service: SupabaseClient, alert: AlertForNotice, phase: NoticePhase): Promise<boolean> {
  const email = buildUrgentAlertEmail(alert, phase)
  if (!isProduction()) {
    console.info('[urgent-alert] email/bell skipped: not production', {
      alertId: alert.id,
      kind: alert.kind,
      phase: phase.type,
      recipients: URGENT_ALERT_RECIPIENTS.map((person) => person.email),
      subject: email.subject,
    })
    return false
  }

  const recipients = await resolveRecipients(service)
  const idempotencyKey = phase.type === 'first'
    ? `ops-alert:${alert.id}:first:${phase.occurrence}`
    : `ops-alert:${alert.id}:reminder:${phase.number}:${readUrgentNoticeState(alert.context).firstSentAt ?? ''}`
  const sent = await sendTransactionalEmail({
    to: recipients.emails,
    ...email,
    tag: 'ops-alert',
    idempotencyKey,
  })
  if (!sent.sent) console.error('[urgent-alert] email not sent:', { alertId: alert.id, reason: sent.reason })

  let rang = false
  try {
    if (recipients.publisherIds.length === 0) {
      console.error('[urgent-alert] bell not written: none of the recipients resolved to an auth user')
    } else {
      const { error } = await service.from('notifications').insert(
        recipients.publisherIds.map((publisherId) => ({
          publisher_id: publisherId,
          type: 'system',
          title: phase.type === 'first' ? 'Urgent platform alert' : 'Reminder: urgent platform alert',
          message: alert.message,
          preview_data: { href: MISSION_CONTROL_PATH },
        })),
      )
      if (error) console.error('[urgent-alert] bell not written:', { alertId: alert.id, error: error.message })
      else rang = true
    }
  } catch (err) {
    console.error('[urgent-alert] bell threw:', err instanceof Error ? err.message : err)
  }
  return sent.sent || rang
}

async function saveState(service: SupabaseClient, alert: AlertForNotice, state: UrgentNoticeState): Promise<void> {
  const { error } = await service
    .from('ops_alerts')
    .update({ context: { ...alert.context, urgent: state } })
    .eq('id', alert.id)
  if (error) console.error('[urgent-alert] state not saved:', { alertId: alert.id, error: error.message })
}

/**
 * Called by `reportOpsAlert` after every upsert. Counts firings since the alert was last opened and
 * sends the FIRST email + bell once the alert is urgent, still `open`, and has fired enough times
 * in a row ({@link firingsBeforeFirstNotice}). A recurrence of an announced alert sends nothing —
 * reminders are the daily sweep's job.
 */
export async function noticeAfterReport(
  service: SupabaseClient,
  alert: AlertForNotice & { status: string | null; outcome: 'inserted' | 'bumped' | 'reopened'; occurrenceCount: number },
): Promise<UrgentNoticeState | null> {
  try {
    if (!isUrgentAlert(alert)) return null
    const previous = readUrgentNoticeState(alert.context)
    const opened = alert.outcome !== 'bumped'
    const state: UrgentNoticeState = opened
      ? { streak: 1, firstSentAt: null, remindersSent: 0, lastSentAt: null }
      : { ...previous, streak: previous.streak + 1 }

    if (alert.status === 'open' && !state.firstSentAt && state.streak >= firingsBeforeFirstNotice(alert)) {
      if (await deliver(service, alert, { type: 'first', occurrence: alert.occurrenceCount })) {
        const now = new Date().toISOString()
        state.firstSentAt = now
        state.lastSentAt = now
      }
    }
    await saveState(service, alert, state)
    // Callers such as the editorial watchdog replace `ops_alerts.context` from this return value.
    // The bookkeeping has to travel with it, or the next firing looks unannounced and emails again.
    return state
  } catch (err) {
    console.error('[urgent-alert] notice threw:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * The daily reminder sweep, run by the vendor-wallet cron at its 04:00 UTC run. One reminder per
 * announced, still-`open` urgent alert per UTC day, at most {@link MAX_URGENT_REMINDERS} each.
 */
export async function sendUrgentReminders(
  service: SupabaseClient,
  now = new Date(),
): Promise<{ due: number; sent: number }> {
  try {
    const { data, error } = await service
      .from('ops_alerts')
      .select('id, kind, dedupe_key, message, context, status')
      .eq('status', 'open')
      .order('last_seen_at', { ascending: false })
      .limit(500)
    if (error) {
      console.error('[urgent-alert] reminder read failed:', error.message)
      return { due: 0, sent: 0 }
    }
    const due = ((data ?? []) as Array<Record<string, unknown>>)
      .map((row) => ({
        id: String(row.id),
        kind: String(row.kind),
        dedupeKey: String(row.dedupe_key),
        message: String(row.message),
        status: String(row.status),
        context: (row.context && typeof row.context === 'object' ? row.context : {}) as Record<string, unknown>,
      }))
      .filter((alert) => reminderDue(alert, now))

    let sent = 0
    for (const alert of due) {
      const state = readUrgentNoticeState(alert.context)
      const number = state.remindersSent + 1
      if (!(await deliver(service, alert, { type: 'reminder', number }))) continue
      await saveState(service, alert, { ...state, remindersSent: number, lastSentAt: now.toISOString() })
      sent += 1
    }
    return { due: due.length, sent }
  } catch (err) {
    console.error('[urgent-alert] reminders threw:', err instanceof Error ? err.message : err)
    return { due: 0, sent: 0 }
  }
}
