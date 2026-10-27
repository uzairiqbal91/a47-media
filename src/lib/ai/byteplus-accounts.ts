/**
 * BytePlus multi-account key management.
 *
 * Video keys come from ARK_API_KEYS (comma-separated, original account first).
 * One key falls back to ARK_API_KEY / BYTEPLUS_MODELARK_API_KEY.
 *
 * Seedance stops are per account, not an even split of MAX_GLOBAL_CONCURRENT_JOBS.
 * Position 0 stops at 20 until 23 Oct 2026 (Malaysia time), then at 10. Position 1 stops at 10.
 * New videos fill position 0 first and overflow to position 1 only when position 0 is full.
 * The global number stays the queue ceiling (git default 200). A missing env
 * must not be read as permission to ignore those stops.
 */

import { SupabaseClient } from '@supabase/supabase-js'

const DEFAULT_MAX_PER_ACCOUNT = 200

/** Moment the original account's temporary 20 drops to 10: midnight 23 Oct 2026, Malaysia time. */
export const ORIGINAL_ACCOUNT_STOP_UNTIL = '2026-10-23T00:00:00+08:00'

const ACCOUNT_STOPS: ReadonlyArray<{ max: number; until?: string; after?: number }> = [
  { max: 20, until: ORIGINAL_ACCOUNT_STOP_UNTIL, after: 10 },
  { max: 10 },
]

/**
 * Parse and validate API keys from environment.
 * Called once at module load — fails fast on misconfiguration.
 */
function parseKeys(): string[] {
  const multi = process.env.ARK_API_KEYS
  if (multi) {
    const keys = multi.split(',').map(k => k.trim()).filter(k => k.length > 0)
    if (keys.length === 0) {
      throw new Error('ARK_API_KEYS is set but contains no valid keys after parsing')
    }
    console.log(`[byteplus-accounts] Loaded ${keys.length} accounts (global default ${keys.length * DEFAULT_MAX_PER_ACCOUNT})`)
    return keys
  }

  // Fallback to single key (backwards compat)
  const single = process.env.BYTEPLUS_MODELARK_API_KEY
    || process.env.ARK_API_KEY
    || process.env.BYTEPLUS_API_KEY

  if (single) {
    return [single]
  }

  // No keys configured — don't throw here (mock mode may not need keys)
  return []
}

const keys = parseKeys()

/** Number of configured BytePlus accounts */
export function getAccountCount(): number {
  return keys.length
}

/** Video key at a position. null stays on the original account. */
export function keyForAccount(orderedKeys: readonly string[], index: number | null): string {
  if (orderedKeys.length === 0) {
    throw new Error('No BytePlus API keys configured (set ARK_API_KEYS or ARK_API_KEY)')
  }
  if (index === null) return orderedKeys[0]
  if (index < 0 || index >= orderedKeys.length) {
    throw new Error(`account_index ${index} is out of range (${orderedKeys.length} accounts configured). Was a key removed from ARK_API_KEYS?`)
  }
  return orderedKeys[index]
}

/**
 * Get API key for a given account index.
 * - null → keys[0] (pre-migration fallback)
 * - out of range → throws (fail loud)
 */
export function getKeyForAccount(index: number | null): string {
  return keyForAccount(keys, index)
}

export function splitAccountList(raw: string | undefined): string[] {
  if (!raw) return []
  return raw.split(',').map(part => part.trim()).filter(part => part.length > 0)
}

export type PortraitCredentials = { accessKey: string; secretKey: string }

function portraitLists(): { accessKeys: string[]; secretKeys: string[] } | null {
  const accessKeys = splitAccountList(process.env.BYTEPLUS_ACCOUNT_AKS)
  const secretKeys = splitAccountList(process.env.BYTEPLUS_ACCOUNT_SKS)
  if (accessKeys.length === 0 && secretKeys.length === 0) return null
  if (accessKeys.length !== secretKeys.length) {
    console.error('[byteplus-accounts] BYTEPLUS_ACCOUNT_AKS and BYTEPLUS_ACCOUNT_SKS must be the same length')
    return null
  }
  return { accessKeys, secretKeys }
}

/**
 * Access key and secret for portrait upload and delete at this position.
 * Position 0 uses the list when it is present, otherwise the single BYTEPLUS_AK / BYTEPLUS_SK pair.
 * A later position has no pair until the lists include it.
 */
export function portraitCredentialsForAccount(index: number): PortraitCredentials | null {
  const lists = portraitLists()
  if (lists) {
    const accessKey = lists.accessKeys[index]
    const secretKey = lists.secretKeys[index]
    if (accessKey && secretKey) return { accessKey, secretKey }
  }
  if (index !== 0) return null
  const accessKey = process.env.BYTEPLUS_AK || process.env.TOS_ACCESS_KEY
  const secretKey = process.env.BYTEPLUS_SK || process.env.TOS_SECRET_KEY
  if (!accessKey || !secretKey) return null
  return { accessKey, secretKey }
}

/**
 * Face videos stay on position 0 when the portrait lists are missing.
 * When the lists are present, only positions that have a pair can host a portrait.
 */
export function portraitAccountCandidates(accountCount: number): number[] {
  const lists = portraitLists()
  if (!lists) return [0]
  const candidates: number[] = []
  const limit = Math.max(accountCount, 0)
  for (let index = 0; index < limit; index += 1) {
    if (lists.accessKeys[index] && lists.secretKeys[index]) candidates.push(index)
  }
  return candidates.length > 0 ? candidates : [0]
}

/** Every position with a portrait key pair: where a portrait whose position is unknown may sit. */
export function portraitAccountsWithKeys(): number[] {
  const lists = portraitLists()
  if (!lists) return portraitCredentialsForAccount(0) ? [0] : []
  return lists.accessKeys.flatMap((accessKey, index) => (accessKey && lists.secretKeys[index] ? [index] : []))
}

/**
 * Calendar day (YYYY-MM-DD) this position's temporary stop ends, or null when it has no end date.
 * The capacity page prints this day. The limit itself changes at the stored instant
 * (midnight in Malaysia for Account 1), then stays at `after` instead of closing.
 */
export function accountStopUntil(index: number): string | null {
  const until = ACCOUNT_STOPS[index]?.until
  if (!until) return null
  return until.slice(0, 10)
}

/** Written stop for this position. null means the account cannot take a new video. */
export function accountConcurrencyLimit(index: number, now = new Date()): number | null {
  const stop = ACCOUNT_STOPS[index]
  if (!stop) return null
  if (stop.until && now.getTime() >= Date.parse(stop.until)) return stop.after ?? null
  return stop.max
}

/**
 * Count active jobs per account index.
 * Only counts 'processing' — this is the status that consumes a BytePlus slot.
 * ('pending' = not yet sent, 'downloading' = BytePlus slot already freed)
 */
export async function getAccountCounts(client: SupabaseClient): Promise<Map<number, number>> {
  const counts = new Map<number, number>()

  // Initialize all accounts to 0
  for (let i = 0; i < keys.length; i++) {
    counts.set(i, 0)
  }

  // Query active jobs grouped by account_index
  const { data, error } = await client
    .from('ai_video_generations')
    .select('account_index')
    .eq('status', 'processing')
    .not('account_index', 'is', null)

  if (error || !data) {
    console.error('[byteplus-accounts] Failed to query account counts:', error?.message)
    return counts
  }

  for (const row of data) {
    const idx = row.account_index
    if (typeof idx === 'number') {
      counts.set(idx, (counts.get(idx) || 0) + 1)
    }
  }

  return counts
}

/**
 * Lowest position that still has room. Position 1 only takes a video when position 0 is full.
 * Returns null when every candidate is at its own stop.
 *
 * `only` pins the choice (an existing portrait, or a privacy retry).
 */
export function pickFillFirstAccount(
  counts: Map<number, number>,
  options?: { now?: Date; only?: readonly number[] },
): number | null {
  const indexes = [...counts.keys()].sort((a, b) => a - b)
  for (const index of indexes) {
    if (options?.only && !options.only.includes(index)) continue
    const limit = accountConcurrencyLimit(index, options?.now)
    if (limit !== null && (counts.get(index) ?? 0) < limit) return index
  }
  return null
}

/**
 * Where the next Seedance video goes.
 * A portrait that already exists stays on that account, even when another account has room.
 */
export function accountForSeedanceJob(input: {
  counts: Map<number, number>
  hasPortrait: boolean
  existingPortraitAccount?: number | null
  pinnedAccount?: number | null
  portraitCandidates?: readonly number[] | null
  now?: Date
}): number | null {
  const pinned = input.pinnedAccount ?? input.existingPortraitAccount
  if (typeof pinned === 'number') {
    return pickFillFirstAccount(input.counts, { now: input.now, only: [pinned] })
  }
  if (!input.hasPortrait) return pickFillFirstAccount(input.counts, { now: input.now })
  return pickFillFirstAccount(input.counts, {
    now: input.now,
    only: input.portraitCandidates ?? [0],
  })
}

/**
 * Global max concurrent jobs. Single source of truth.
 * Set MAX_GLOBAL_CONCURRENT_JOBS on Vercel to control everything.
 * Default: num_accounts × 200.
 */
export function getMaxGlobalConcurrent(): number {
  const defaultMax = keys.length * DEFAULT_MAX_PER_ACCOUNT
  const raw = process.env.MAX_GLOBAL_CONCURRENT_JOBS
  if (!raw) return defaultMax
  const parsed = parseInt(raw, 10)
  return (Number.isNaN(parsed) || parsed < 0) ? defaultMax : parsed
}
