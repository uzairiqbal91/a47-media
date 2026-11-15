import { createServiceClient } from '@/lib/supabase/server'
import { assertToolAllowed, type McpToolActor } from '@/lib/mcp/tool-access'
import { formatUsageDollars } from '@/lib/usage/prices'
import { usageMeterSentence, usageMeterView } from '@/lib/usage/usage-meter'
import {
  usageSnapshotFromRead,
  type UsageAllowanceRead,
} from '@/lib/usage/usage-left'
import {
  rolledUsage,
  usageLeftCents,
  type UsageSnapshot,
} from '@/lib/usage/usage-snapshot'

export const USAGE_LEFT_UNAVAILABLE = 'Usage is not available right now. Try again in a moment.'

export type UsageLeftOutcome =
  | { ok: true; text: string }
  | { ok: false; text: string }

/**
 * The same sentence the usage bar shows, then the cents `make_ad` and `check_ad` spend.
 * `leftCents` is this week's allowance left plus extra usage.
 * Unlimited usage (`publishers.unlimited_usage`) is `unlimited`, not a cent total.
 */
export function usageLeftText(snapshot: UsageSnapshot, now: number): string {
  const usage = rolledUsage(snapshot, now) ?? snapshot
  const sentence = usageMeterSentence(usageMeterView(usage, now))
  const leftCents = usage.isStaff ? 'unlimited' : String(usageLeftCents(usage))
  return [
    sentence,
    `usedCents: ${usage.usedCents}`,
    `leftCents: ${leftCents}`,
    'period: week',
    `weeklyLimitCents: ${usage.weeklyLimitCents}`,
    `extraCents: ${usage.extraCents}`,
    `resetsAt: ${usage.resetsAt ?? 'none'}`,
    `plan: ${usage.plan}`,
  ].join('. ') + '.'
}

function allowanceFrom(row: unknown): UsageAllowanceRead | null {
  if (!row || typeof row !== 'object') return null
  const record = row as Record<string, unknown>
  if (typeof record.plan !== 'string' || typeof record.period_start !== 'string') return null
  return {
    plan: record.plan,
    weekly_limit_cents: typeof record.weekly_limit_cents === 'number' ? record.weekly_limit_cents : 0,
    used_cents: typeof record.used_cents === 'number' ? record.used_cents : 0,
    period_start: record.period_start,
    anchor_at: typeof record.anchor_at === 'string' ? record.anchor_at : null,
  }
}

async function emailVerifiedForPublisher(publisherId: string): Promise<boolean | undefined> {
  try {
    const service = await createServiceClient()
    const { data, error } = await service.auth.admin.getUserById(publisherId)
    if (error || !data?.user) return undefined
    return Boolean(data.user.email_confirmed_at)
  } catch (error) {
    console.error('[mcp/usage-left] email check failed', error instanceof Error ? error.message : 'unknown')
    return undefined
  }
}

/**
 * Plain read of this publisher's credits and allowance. `usage_summary` is not called:
 * a missing row or an ended week is calculated here and nothing is inserted or updated.
 * `publisherId` must be the authenticated account, never a tool argument.
 */
export async function readUsageLeft(
  publisherId: string,
  actor: McpToolActor,
  now: number = Date.now(),
): Promise<UsageLeftOutcome> {
  assertToolAllowed('usage_left', actor)
  const snapshot = await readUsageSnapshot(publisherId, now)
  return snapshot ? { ok: true, text: usageLeftText(snapshot, now) } : { ok: false, text: USAGE_LEFT_UNAVAILABLE }
}

/** The usage snapshot `usage_left` reads, or null when it could not be read. Reads only; writes nothing. */
export async function readUsageSnapshot(publisherId: string, now: number = Date.now()): Promise<UsageSnapshot | null> {
  try {
    const service = await createServiceClient()
    const [emailVerified, publisher, credits, allowance] = await Promise.all([
      emailVerifiedForPublisher(publisherId),
      service.from('publishers').select('unlimited_usage').eq('id', publisherId).maybeSingle(),
      service.from('credits').select('balance').eq('publisher_id', publisherId).maybeSingle(),
      service.from('usage_allowances').select('plan, weekly_limit_cents, used_cents, period_start, anchor_at').eq('publisher_id', publisherId).maybeSingle(),
    ])
    if (publisher.error || credits.error || allowance.error) return null
    const balance = credits.data?.balance
    const publisherRow = publisher.data as { unlimited_usage?: boolean | null } | null
    return usageSnapshotFromRead({
      allowance: allowanceFrom(allowance.data),
      extraCents: typeof balance === 'number' ? balance : 0,
      unlimited: publisherRow?.unlimited_usage === true,
      ...(typeof emailVerified === 'boolean' ? { emailVerified } : {}),
    }, now)
  } catch (error) {
    console.error('[mcp/usage-left] read failed', error instanceof Error ? error.message : 'unknown')
    return null
  }
}

const RESET_DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/**
 * ENG-2097: what a person is told when a paid start is refused for lack of usage, instead of the
 * database's bare "Insufficient credits". Says what it needed, what is left, that nothing was
 * charged, and what to do. `snapshot` null (unreadable) leaves the "left" and reset parts out.
 */
export function notEnoughUsageText(neededCents: number, snapshot: UsageSnapshot | null, now: number = Date.now()): string {
  const rolled = snapshot ? rolledUsage(snapshot, now) ?? snapshot : null
  // A read taken after the refusal can show at least what was needed (a refund landing, or an
  // allowance the charge would have demoted). "Needs $3, has $5 left" contradicts itself, so the
  // left and reset parts are left out then.
  const usage = rolled && usageLeftCents(rolled) < neededCents ? rolled : null
  const left = usage ? ` and this account has ${formatUsageDollars(usageLeftCents(usage))} left` : ''
  const resetMs = usage?.resetsAt ? Date.parse(usage.resetsAt) : Number.NaN
  const reset = Number.isFinite(resetMs) ? `Weekly usage resets on ${RESET_DAY.format(resetMs)} (UTC), or add` : 'Add'
  return `Not enough usage to start this. It needs ${formatUsageDollars(neededCents)}${left}. Nothing was charged. ${reset} extra usage in Settings → Usage on a47media.com.`
}

/** The video route's refusal when the account cannot pay: HTTP 402, or its "Insufficient credits" text. */
export function isInsufficientUsage(status: number, error: string | null | undefined): boolean {
  return status === 402 || /insufficient credits/i.test(error ?? '')
}
