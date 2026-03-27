/**
 * BytePlus Multi-Account Key Management
 *
 * Manages multiple BytePlus API keys for load-balanced video generation.
 * Each account has a 200-concurrent-task limit; distributing across N accounts
 * gives N×200 total concurrent capacity.
 *
 * Key resolution:
 * - ARK_API_KEYS (comma-separated) → multiple accounts
 * - Falls back to ARK_API_KEY / BYTEPLUS_MODELARK_API_KEY → single account
 */

import { SupabaseClient } from '@supabase/supabase-js'

const DEFAULT_MAX_PER_ACCOUNT = 200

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
    console.log(`[byteplus-accounts] Loaded ${keys.length} accounts (max ${keys.length * DEFAULT_MAX_PER_ACCOUNT} concurrent)`)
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

/**
 * Get API key for a given account index.
 * - null → keys[0] (pre-migration fallback)
 * - out of range → throws (fail loud)
 */
export function getKeyForAccount(index: number | null): string {
  if (keys.length === 0) {
    throw new Error('No BytePlus API keys configured (set ARK_API_KEYS or ARK_API_KEY)')
  }

  if (index === null) {
    return keys[0]
  }

  if (index < 0 || index >= keys.length) {
    throw new Error(`account_index ${index} is out of range (${keys.length} accounts configured). Was a key removed from ARK_API_KEYS?`)
  }

  return keys[index]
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
 * Pick the account with the fewest active jobs that hasn't hit the per-account limit.
 * Returns null if ALL accounts are at capacity.
 * Tie-breaking: random among tied accounts (prevents load concentration on account 0).
 *
 * Per-account limit = MAX_GLOBAL_CONCURRENT_JOBS / num_accounts.
 * This ensures one env var controls everything.
 */
export function pickLeastLoadedAccount(
  counts: Map<number, number>,
  maxPerAccount: number = getMaxPerAccount()
): number | null {
  let minCount = Infinity
  let candidates: number[] = []

  for (const [index, count] of counts.entries()) {
    if (count >= maxPerAccount) continue

    if (count < minCount) {
      minCount = count
      candidates = [index]
    } else if (count === minCount) {
      candidates.push(index)
    }
  }

  if (candidates.length === 0) return null

  // Random tie-breaking
  return candidates[Math.floor(Math.random() * candidates.length)]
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

/**
 * Per-account limit derived from global limit.
 * With 1 key and MAX_GLOBAL_CONCURRENT_JOBS=200 → per-account = 200.
 * With 2 keys and MAX_GLOBAL_CONCURRENT_JOBS=200 → per-account = 100.
 */
function getMaxPerAccount(): number {
  const numAccounts = keys.length || 1
  return Math.ceil(getMaxGlobalConcurrent() / numAccounts)
}
