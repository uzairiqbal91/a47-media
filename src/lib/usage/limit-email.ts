/**
 * ENG-1142 (b) — the "you've used all of this week's usage" email, sent ONCE per person per
 * weekly window. Server only (service-role client, Resend).
 *
 * Sent ONLY by the 5-minute cron sweep (/api/cron/usage-limit-emails), and only for a week that has
 * stayed used up for at least 10 minutes (`usage_allowances.limit_reached_at`). Several charges are
 * temporary — exact-cost holds settle down, failed jobs are refunded — so a send straight after a
 * charge could burn the week's only email on a false "out of usage" notice.
 * `claim_usage_limit_emails` re-checks the limit and stamps the window in one statement, so a row
 * is never claimed twice.
 *
 * Never throws. Without RESEND_API_KEY nothing is claimed (so turning the key on later still sends
 * for the current window). A failed send releases its claim so the next sweep retries. A crash
 * between the claim and the send loses that week's email — accepted; the in-app banner still shows.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendTransactionalEmail } from '@/lib/email/transactional'
import { formatUsageDollars } from '@/lib/usage/prices'
import { WALL_OFFER_PLAN, paidPlanInfo, wallOfferFirstMonthCents, wallOfferTimeLeft } from '@/lib/billing/plans'
import { loadWallOffer } from '@/lib/billing/wall-offer'

export interface ClaimedLimitEmail {
  publisher_id: string
  period_start: string
  resets_at: string
  extra_cents: number
}

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://a47media.com').replace(/\/+$/, '')
}

/** "Tuesday 14 October at 15:00 UTC" — the email cannot know the reader's time zone. */
export function formatResetForEmail(resetsAt: string): string {
  const at = new Date(resetsAt)
  if (!Number.isFinite(at.getTime())) return 'next week'
  const day = at.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })
  return `${day} at ${time} UTC`
}

export function buildWeeklyLimitEmail(input: {
  resetsAt: string
  extraCents: number
  /** ENG-2255: the open wall offer, when this person has one. */
  wallOffer?: { endsAt: string } | null
}, nowMs: number = Date.now()): { subject: string; text: string } {
  const when = formatResetForEmail(input.resetsAt)
  const extra = input.extraCents > 0
    ? `You have ${formatUsageDollars(input.extraCents)} of extra usage, so your work keeps running — what this week can't cover comes out of that extra usage.`
    // ENG-2275: Free can have a few cents left (an image may still fit), so this names videos.
    : "Until then there isn't enough left for a new video. Anything already running will finish."
  const text = [
    'Hi,',
    '',
    // ENG-2275: also sent to Free with a little left that no video fits, so not "all of".
    "You've reached this week's usage limit on A47 Media.",
    '',
    `Your weekly usage resets on ${when}.`,
    extra,
    '',
    ...(input.wallOffer
      ? [
          `For the next ${wallOfferTimeLeft(input.wallOffer.endsAt, nowMs)}, your first month of ${paidPlanInfo(WALL_OFFER_PLAN).label} is half price: ${formatUsageDollars(wallOfferFirstMonthCents())}, then ${formatUsageDollars(paidPlanInfo(WALL_OFFER_PLAN).monthlyCents)} a month.`,
          `See plans: ${appUrl()}/dashboard/settings?tab=billing&plan=${WALL_OFFER_PLAN}`,
          '',
        ]
      : []),
    `See your usage: ${appUrl()}/dashboard/settings?tab=billing`,
    '',
    'We only send this once a week.',
    '— A47 Media',
  ].join('\n')
  return { subject: "You've used this week's usage", text }
}

/** The owner's address; `undefined` when the lookup itself failed (retryable), `null` when they have none. */
async function emailFor(service: SupabaseClient, publisherId: string): Promise<string | null | undefined> {
  try {
    const { data, error } = await service.auth.admin.getUserById(publisherId)
    if (error) return undefined
    return data.user?.email ?? null
  } catch {
    return undefined
  }
}

async function sendClaimed(service: SupabaseClient, row: ClaimedLimitEmail): Promise<boolean> {
  const to = await emailFor(service, row.publisher_id)
  // The offer line is a bonus: if it can't be read, the usual email still goes out.
  const wallOffer = await loadWallOffer(service, row.publisher_id, { open: true }).catch(() => null)
  const message = buildWeeklyLimitEmail({ resetsAt: row.resets_at, extraCents: row.extra_cents, wallOffer })
  const result = to
    ? await sendTransactionalEmail({ to, ...message, tag: 'weekly-limit-reached' })
    : { sent: false, reason: to === null ? 'no-recipient' : 'lookup-failed' }
  if (result.sent) return true
  if (result.reason === 'no-recipient') return false // Nobody to email — keep the claim; retrying cannot help.
  try { // rpc-trycatch-ok: { error } checked below; the try guards a network throw
    const { error } = await service.rpc('release_usage_limit_email', { p_publisher_id: row.publisher_id, p_period_start: row.period_start })
    if (error) console.error('[usage-limit-email] release failed:', error.message)
  } catch (error) {
    console.error('[usage-limit-email] release failed:', error instanceof Error ? error.message : String(error))
  }
  return false
}

function claimedRows(data: unknown): ClaimedLimitEmail[] {
  if (!Array.isArray(data)) return []
  return data.filter((row): row is ClaimedLimitEmail =>
    !!row && typeof row === 'object'
    && typeof (row as ClaimedLimitEmail).publisher_id === 'string'
    && typeof (row as ClaimedLimitEmail).period_start === 'string'
    && typeof (row as ClaimedLimitEmail).resets_at === 'string')
    .map((row) => ({ ...row, extra_cents: Number(row.extra_cents) || 0 }))
}

/**
 * Sweep up to `limit` people whose week has stayed used up (`publisherId` narrows it to one, for
 * ops). Returns how many emails were sent.
 */
export async function notifyWeeklyLimitReached(
  service: SupabaseClient,
  options: { publisherId?: string; limit?: number } = {},
): Promise<number> {
  if (!process.env.RESEND_API_KEY) return 0
  try { // rpc-trycatch-ok: { error } checked below; the try keeps the sweep from ever throwing
    const { data, error } = await service.rpc('claim_usage_limit_emails', {
      p_publisher_id: options.publisherId ?? null,
      p_limit: options.limit ?? 50,
    })
    if (error) {
      console.error('[usage-limit-email] claim failed:', error.message)
      return 0
    }
    let sent = 0
    for (const row of claimedRows(data)) {
      if (await sendClaimed(service, row)) sent += 1
    }
    return sent
  } catch (error) {
    console.error('[usage-limit-email] unexpected error:', error instanceof Error ? error.message : String(error))
    return 0
  }
}
