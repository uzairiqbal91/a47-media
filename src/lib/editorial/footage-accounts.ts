/**
 * ENG-538 (ENG-529 U7) — reading and stamping `editorial_routines.cleared_footage_accounts`.
 *
 * ── Why this list gets its own module, and why the read is lenient ──
 * `cleared_footage_accounts` is the ONE jsonb column on the routine that `upsertRoutine` replaces
 * WHOLESALE rather than merging — deliberately, because "remove the account whose permission
 * lapsed" has to be expressible and a merge can only ever add. That makes every read of it on the
 * way to a write a data-loss risk: whatever the form ends up holding IS the new list.
 *
 * The first version of this read was `clearedFootageAccountsSchema.safeParse(stored)` with `[]` on
 * failure, and a test caught what that means. One entry the schema will not accept — an `added_by`
 * that is not an RFC-4122 UUID, a legacy row written before a field existed — makes the WHOLE list
 * fail, the settings screen opens with no accounts, and the next save deletes every §8 licence
 * record the workspace had. Silently, with a green tick, from a client who only opened the settings.
 *
 * So the read is per-entry and salvaging: an entry that parses is kept as it is, and an entry that
 * fails only on its bookkeeping still names a handle somebody cleared, so its handle and permission
 * note survive with the stamps dropped to null. `added_by: null` is an honest statement — "we no
 * longer have a valid record of who claimed this" — where carrying the current actor forward would
 * be a false one, and where dropping the row would be the deletion this exists to prevent.
 *
 * PURE: `types.ts` (zod only). Both the wizard's draft builder and the server's save read it.
 */

import {
  clearedFootageAccountSchema,
  WATCHED_ACCOUNT_PLATFORMS,
  type ClearedFootageAccount,
  type WatchedAccountPlatform,
} from './types'

/** `@handle`, lowercase, no URL. The compositor matches footage against this exact string. */
export function normalizeFootageHandle(raw: string): string {
  const withoutHost = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^https?:\/\/(www\.|m\.)?tiktok\.com\//i, '')
    .replace(/\/+$/, '')
  const bare = withoutHost.replace(/^@+/, '').trim().toLowerCase()
  if (!bare) return ''
  return `@${bare.slice(0, 60)}`
}

/**
 * Read the stored list without letting one bad entry delete the rest. Never throws.
 *
 * @see the module docblock for what a strict whole-list parse costs here.
 */
export function readStoredFootageAccounts(value: unknown): ClearedFootageAccount[] {
  if (!Array.isArray(value)) return []

  const out: ClearedFootageAccount[] = []
  for (const raw of value) {
    const parsed = clearedFootageAccountSchema.safeParse(raw)
    if (parsed.success) {
      out.push(parsed.data)
      continue
    }
    const salvaged = salvageFootageAccount(raw)
    if (salvaged) out.push(salvaged)
  }
  return out
}

/** The handle and the note, with the stamps dropped. Null when there is not even a handle. */
function salvageFootageAccount(raw: unknown): ClearedFootageAccount | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const handle = typeof record.handle === 'string' ? record.handle.trim() : ''
  if (!handle) return null
  return {
    // ENG-598 — the stored platform SURVIVES salvage. This hardcoded 'instagram' while the schema
    // only admitted that one value, which was harmless then and is data loss now: a TikTok row that
    // fails the strict parse for any unrelated reason (a bad `added_by`, a legacy shape) would come
    // back as Instagram, and the next save would write it back that way — silently moving somebody's
    // watch account to a platform they never chose, where the handle may belong to a stranger.
    platform: readPlatform(record.platform),
    handle: handle.slice(0, 200),
    permission_note:
      typeof record.permission_note === 'string' && record.permission_note.trim()
        ? record.permission_note.slice(0, 2000)
        : undefined,
    // ENG-557. `!== false`, not `=== true`: an entry written before these fields existed has
    // neither key, and it was on this list back when membership WAS clip clearance. Reading a
    // missing key as `false` would revoke a licence nobody revoked, on a row we are salvaging
    // precisely because we are trying not to lose anything.
    read_for_ideas: record.read_for_ideas !== false,
    clips_allowed: record.clips_allowed !== false,
    // ENG-1034 — on unless somebody turned it off.
    repost_videos: record.repost_videos !== false,
    repost_videos_changed_by: null,
    repost_videos_changed_at: typeof record.repost_videos_changed_at === 'string' ? record.repost_videos_changed_at : undefined,
    // Nulled, not guessed. Claiming the current actor cleared an account they have never seen is
    // the one thing this record must not do.
    added_by: null,
    added_at: typeof record.added_at === 'string' ? record.added_at : undefined,
  }
}

/**
 * A stored `platform` value we recognise, or the default. Never throws.
 *
 * `'instagram'` for anything unrecognised rather than dropping the row: an unknown platform is a
 * row we cannot route, and the safe reading is the one every pre-ENG-598 row already had.
 */
function readPlatform(value: unknown): WatchedAccountPlatform {
  return typeof value === 'string'
    && (WATCHED_ACCOUNT_PLATFORMS as readonly string[]).includes(value.toLowerCase())
    ? (value.toLowerCase() as WatchedAccountPlatform)
    : 'instagram'
}

/** One watched account: the same handle on two platforms is two people. */
function footageAccountKey(
  platform: WatchedAccountPlatform | undefined,
  handle: string,
): string {
  return `${platform ?? 'instagram'}\0${handle}`
}

function repostSwitch(
  requested: boolean | undefined,
  prior: ClearedFootageAccount | undefined,
  actorUserId: string,
  now: Date,
): Pick<ClearedFootageAccount, 'repost_videos' | 'repost_videos_changed_by' | 'repost_videos_changed_at'> {
  const before = prior?.repost_videos !== false
  const after = requested ?? before
  if (prior && after === before) {
    return {
      repost_videos: after,
      repost_videos_changed_by: prior.repost_videos_changed_by ?? null,
      ...(prior.repost_videos_changed_at ? { repost_videos_changed_at: prior.repost_videos_changed_at } : {}),
    }
  }
  // A new account that starts ON is not a change anybody made; a new account added OFF, or any flip, is.
  if (!prior && after) return { repost_videos: true, repost_videos_changed_by: null }
  return { repost_videos: after, repost_videos_changed_by: actorUserId, repost_videos_changed_at: now.toISOString() }
}

/**
 * Stamp `added_by`/`added_at` from the VERIFIED actor, preserving the stamps already recorded.
 *
 * Never from the request body: this list is the §8 licence record — "who claimed we have permission
 * to use this account's footage, and when" — and a stamp the client can send proves nothing. An
 * account already on the stored list keeps its ORIGINAL stamp, so re-saving the interview does not
 * rewrite history to whoever opened the settings last.
 *
 * De-duplicated as (platform, handle). `@x`, `x` and `instagram.com/x` on Instagram are one entry;
 * Instagram `@variety` and TikTok `@variety` are two — they are different people (ENG-598).
 */
export function stampClearedFootageAccounts(
  incoming: readonly {
    handle: string
    platform?: WatchedAccountPlatform
    permission_note?: string | null
    read_for_ideas?: boolean
    clips_allowed?: boolean
    repost_videos?: boolean
  }[],
  stored: readonly ClearedFootageAccount[],
  actorUserId: string,
  now: Date,
): ClearedFootageAccount[] {
  const priorByKey = new Map<string, ClearedFootageAccount>()
  for (const account of stored) {
    const handle = normalizeFootageHandle(account.handle)
    if (!handle) continue
    priorByKey.set(footageAccountKey(account.platform, handle), account)
  }

  const seen = new Set<string>()
  const out: ClearedFootageAccount[] = []
  for (const entry of incoming) {
    const handle = normalizeFootageHandle(entry.handle)
    if (!handle) continue
    const key = footageAccountKey(entry.platform, handle)
    if (seen.has(key)) continue
    seen.add(key)
    const prior = priorByKey.get(key)
    out.push({
      // ENG-598 — the CLIENT's answer wins, then the prior entry, then the default. Hardcoding
      // 'instagram' here would have re-platformed every TikTok account on every ordinary save.
      platform: entry.platform ?? prior?.platform ?? 'instagram',
      handle,
      permission_note: entry.permission_note?.trim() || undefined,
      // ENG-557 — the CLIENT's answer wins where they gave one, and a form that predates the ticks
      // falls back to the prior entry rather than to a default, so an unrelated save cannot flip a
      // permission the client never touched.
      read_for_ideas: entry.read_for_ideas ?? prior?.read_for_ideas ?? true,
      clips_allowed: entry.clips_allowed ?? prior?.clips_allowed ?? true,
      // ENG-1034 — the switch, stamped with WHO flipped it and WHEN, from the verified actor. An
      // unchanged switch keeps its stamp; a save that does not mention it keeps the prior value.
      ...repostSwitch(entry.repost_videos, prior, actorUserId, now),
      // A salvaged prior carries `added_by: null`, and `?? actorUserId` would quietly turn that
      // "we do not know" into "this person said so". `prior` existing at all is the test.
      added_by: prior ? prior.added_by ?? null : actorUserId,
      added_at: prior?.added_at ?? now.toISOString(),
    })
  }
  return out
}
