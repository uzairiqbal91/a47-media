/**
 * ENG-1412: the farm-like signals Abuse watch highlights. Highlights only — nothing here
 * blocks, bans or charges anyone. Thresholds come from the ENG-1362 farm: throwaway domains,
 * a first video 2–8 minutes after signup, provider-blocked sexual prompts.
 */

export const ABUSE_WATCH_WINDOWS = [1, 7, 30] as const
export type AbuseWatchWindowDays = (typeof ABUSE_WATCH_WINDOWS)[number]

export const NEW_ACCOUNT_DAYS = 7
export const FAST_FIRST_GENERATION_MINUTES = 10
export const BURST_PER_HOUR = 6

export type AbuseFlag = 'new_unknown_domain' | 'fast_first_generation' | 'bursty' | 'blocked_prompts'

export const ABUSE_FLAG_LABELS: Record<AbuseFlag, string> = {
  new_unknown_domain: 'New, unknown domain',
  fast_first_generation: `First generation within ${FAST_FIRST_GENERATION_MINUTES} min of signup`,
  bursty: `${BURST_PER_HOUR}+ in one hour`,
  blocked_prompts: 'Provider blocked a prompt',
}

/** One row of `abuse_watch_accounts`. */
export type AbuseWatchAccount = {
  publisher_id: string
  email: string | null
  display_name: string | null
  account_created_at: string
  sign_in_provider: string
  email_confirmed: boolean
  domain_allowlisted: boolean
  free_plan_eligible: boolean
  banned: boolean
  plan: string | null
  videos: number
  images: number
  failed: number
  blocked: number
  first_generation_ever_at: string | null
  last_generation_at: string
  max_per_hour: number | null
  tag_status: 'suspected' | 'cleared' | null
  tag_note: string | null
  tagged_at: string | null
  tagged_by_name: string | null
}

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS

export function abuseWatchWindowDays(raw: string | string[] | undefined): AbuseWatchWindowDays {
  const value = Number(Array.isArray(raw) ? raw[0] : raw)
  return (ABUSE_WATCH_WINDOWS as readonly number[]).includes(value) ? (value as AbuseWatchWindowDays) : 1
}

/** Minutes from signup to the account's first generation ever, or null when unknown. */
export function minutesToFirstGeneration(account: Pick<AbuseWatchAccount, 'account_created_at' | 'first_generation_ever_at'>): number | null {
  if (!account.first_generation_ever_at) return null
  const ms = Date.parse(account.first_generation_ever_at) - Date.parse(account.account_created_at)
  return Number.isFinite(ms) ? Math.max(0, ms / MINUTE_MS) : null
}

export function abuseFlags(account: AbuseWatchAccount, now: number = Date.now()): AbuseFlag[] {
  const flags: AbuseFlag[] = []
  const ageMs = now - Date.parse(account.account_created_at)
  if (ageMs < NEW_ACCOUNT_DAYS * DAY_MS && account.sign_in_provider !== 'google' && !account.domain_allowlisted) {
    flags.push('new_unknown_domain')
  }
  const firstMinutes = minutesToFirstGeneration(account)
  if (firstMinutes !== null && firstMinutes <= FAST_FIRST_GENERATION_MINUTES) flags.push('fast_first_generation')
  if ((account.max_per_hour ?? 0) >= BURST_PER_HOUR) flags.push('bursty')
  if (account.blocked > 0) flags.push('blocked_prompts')
  return flags
}

export type FlaggedAccount = AbuseWatchAccount & { flags: AbuseFlag[] }

/** Suspected first, then the most flags, then the most recent activity. */
export function sortForReview(accounts: AbuseWatchAccount[], now: number = Date.now()): FlaggedAccount[] {
  return accounts
    .map((account) => ({ ...account, flags: abuseFlags(account, now) }))
    .sort((a, b) =>
      Number(b.tag_status === 'suspected') - Number(a.tag_status === 'suspected')
      || b.flags.length - a.flags.length
      || Date.parse(b.last_generation_at) - Date.parse(a.last_generation_at),
    )
}

export type AbuseWatchRate = { start: string; generations: number; from_new_accounts: number }

/** The rate strip: hours for the 24h window, whole UTC days for 7d and 30d. */
export function rateBuckets(hourly: AbuseWatchRate[], days: AbuseWatchWindowDays): AbuseWatchRate[] {
  if (days === 1) return hourly
  const byDay = new Map<string, AbuseWatchRate>()
  for (const row of hourly) {
    const start = `${row.start.slice(0, 10)}T00:00:00.000Z`
    const bucket = byDay.get(start) ?? { start, generations: 0, from_new_accounts: 0 }
    bucket.generations += row.generations
    bucket.from_new_accounts += row.from_new_accounts
    byDay.set(start, bucket)
  }
  return [...byDay.values()]
}
