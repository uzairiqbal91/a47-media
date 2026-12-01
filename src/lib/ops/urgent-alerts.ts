/**
 * ENG-1321 — which ops alerts are URGENT: money is being lost, will run out within about three
 * days, or customers are blocked right now. Urgent alerts email and ring the bell for the people
 * in {@link URGENT_ALERT_RECIPIENTS}; everything else stays in the Mission Control panel only.
 *
 * Pure on purpose (no server imports): the Platform alerts panel imports it to sort and colour
 * rows, and the server notifier imports it to decide who to tell. One list, two readers.
 */

/** Kinds that are urgent every time they fire. */
const URGENT_KINDS: ReadonlySet<string> = new Set([
  'provider_quota_exhausted',
  'refund_failure',
  // ENG-2487 — a generation settled as unknown, or reported failed after it completed: never refunded
  // on its own, so a person must check it.
  'media_outcome_unknown',
  'video_charge_missing',
  'video_queue_ledger_unreadable',
  'billing_dispute',
  'billing_extra_usage_refund_after_use',
  'billing_extra_usage_over_ceiling',
  'billing_duplicate_subscriptions',
  'workspace_unlock_failure',
  'editorial_source_watchdog',
  'free_tier_spend',
  'farm_watch',
])

/** `vendor_wallet` arms that are urgent. `warn` is panel-only. */
const URGENT_WALLET_ARMS: ReadonlySet<string> = new Set(['critical', 'could_not_measure', 'auth'])

const WALLET_KIND = 'vendor_wallet'

/**
 * Ken, Andre, Haris — Linear mention ids for the vendor-wallet tracker (ENG-731).
 * These are Linear user ids. They are not Supabase auth ids, so the bell and the email
 * must not use them as `publisher_id`.
 */
export const PING_USERS = [
  { id: '8d6050fd-d50c-4c4f-a312-4395c438ea39', label: 'ken' },
  { id: '89505921-38f6-4bf3-a6ed-5cf6b02387e4', label: 'andreteow01' },
  { id: '55aada3c-ca83-44de-9730-01fd3af924a4', label: 'haris' },
] as const

/** Who receives the urgent email and bell. One list; looked up in the database this process is using. */
export const URGENT_ALERT_RECIPIENTS = [
  { email: 'ken@a47.ae', label: 'ken' },
  { email: 'andreteow01@gmail.com', label: 'andreteow01' },
  { email: 'andre@a47.ae', label: 'andre' },
  { email: 'haris@a47.ae', label: 'haris' },
] as const

/** At most this many reminders after the first email (4 emails in total). */
export const MAX_URGENT_REMINDERS = 3

/** Reminders only go out on the vendor-wallet run at this UTC hour (12 PM Malaysia, 8 AM Dubai). */
export const URGENT_REMINDER_UTC_HOUR = 4

/** The arm a `vendor_wallet` dedupe key ends with (`vendor_wallet:fal:critical` → `critical`). */
function walletArm(dedupeKey: string): string | null {
  const parts = dedupeKey.split(':')
  return parts.length === 3 && parts[0] === WALLET_KIND ? parts[2] : null
}

export function isUrgentAlert(alert: { kind: string; dedupeKey: string }): boolean {
  if (alert.kind === WALLET_KIND) {
    const arm = walletArm(alert.dedupeKey)
    return arm != null && URGENT_WALLET_ARMS.has(arm)
  }
  return URGENT_KINDS.has(alert.kind)
}

/**
 * How many firings in a row before the first email. "Cannot be read" waits for a second failed
 * check (about six hours) so one network blip does not email anyone; everything else is at once.
 */
export function firingsBeforeFirstNotice(alert: { kind: string; dedupeKey: string }): number {
  // ENG-2374: reported at most every 5 minutes while it lasts, so three is over 10 minutes.
  if (alert.kind === 'video_queue_ledger_unreadable') return 3
  return alert.kind === WALLET_KIND && walletArm(alert.dedupeKey) === 'could_not_measure' ? 2 : 1
}

/** Notification bookkeeping kept in `ops_alerts.context.urgent`. */
export interface UrgentNoticeState {
  /** Firings since the alert was last opened (insert or reopen). */
  streak: number
  firstSentAt: string | null
  remindersSent: number
  lastSentAt: string | null
}

export function readUrgentNoticeState(context: Record<string, unknown> | null | undefined): UrgentNoticeState {
  const raw = context?.urgent
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  return {
    streak: typeof value.streak === 'number' ? value.streak : 0,
    firstSentAt: typeof value.firstSentAt === 'string' ? value.firstSentAt : null,
    remindersSent: typeof value.remindersSent === 'number' ? value.remindersSent : 0,
    lastSentAt: typeof value.lastSentAt === 'string' ? value.lastSentAt : null,
  }
}

/** Same UTC calendar day — the "one reminder a day" boundary. */
export function sameUtcDay(a: string | Date, b: string | Date): boolean {
  return new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10)
}

/**
 * Is a reminder due for this alert now? Only for an alert still `open` (Noted and Resolve both stop
 * reminders), already announced, under the cap, and not already reminded today.
 */
export function reminderDue(
  alert: { kind: string; dedupeKey: string; status: string; context: Record<string, unknown> | null },
  now: Date,
): boolean {
  if (alert.status !== 'open' || !isUrgentAlert(alert)) return false
  const state = readUrgentNoticeState(alert.context)
  if (!state.firstSentAt || state.remindersSent >= MAX_URGENT_REMINDERS) return false
  return !(state.lastSentAt && sameUtcDay(state.lastSentAt, now))
}
