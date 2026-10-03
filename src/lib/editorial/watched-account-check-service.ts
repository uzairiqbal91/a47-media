/**
 * ENG-597 (ENG-594 U3) — check one watched account, remember the answer, bill at most once.
 *
 * ── The cache is the point, not an optimisation ──
 *
 * Every check is a paid Apify run (~$0.002 measured, 2026-09-10). The interaction this sits behind
 * is a human clicking a button, which means the ordinary shapes are: click Add twice because the
 * spinner was slow; type `@varietty`, be refused, fix it to `@variety`, and try the first one again
 * later in the same sitting; press Back and re-enter the step. Without a memory each of those is a
 * fresh charge for a question already answered.
 *
 * So `watched_account_checks` is read before the vendor is called, and it is keyed on exactly what
 * the caller asks about — `(workspace, platform, handle)`.
 *
 * ── Only the account-describing outcomes are cached ──
 *
 * `readable`, `not_found`, `private` and `no_posts` are statements about the ACCOUNT and are stable
 * over the minutes this cache lives. `unreadable` and `indeterminate` are statements about OUR run
 * — a timeout, a vendor blip — and serving one from a cache would turn "try again in a moment" into
 * a wall the client cannot get past by doing the thing we just told them to do. Those are recorded
 * for the trail and never served back.
 *
 * ── The TTL is sized for a sitting, not for truth ──
 *
 * Ten minutes. Long enough to cover one client working through one setup step; short enough that an
 * account which went private this morning is not vouched for all day. It is not a claim that the
 * answer is still true — `checked_at` travels with the row so a later reader can judge that itself.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { normalizeFootageHandle } from './footage-accounts'
import {
  checkAllowsAdd,
  watchedAccountCheckMessage,
  type WatchedAccountCheckStatus,
} from './watched-account-check-copy'
import {
  checkInstagramAccount,
  isPersistedCheckStatus,
  type AccountCheckDetail,
  type AccountCheckOutcome,
} from '@/lib/ingest/instagram-account-check'
import { checkTikTokAccount } from '@/lib/ingest/tiktok-account-check'
import type { WatchedAccountPlatform } from './types'

/** How long a stored answer about an account may be served instead of a fresh paid run. */
export const CHECK_CACHE_TTL_MS = 10 * 60 * 1000

/**
 * The statuses that may be served from cache. See the module docblock — this is deliberately NOT
 * every persisted status.
 */
const CACHEABLE: ReadonlySet<string> = new Set(['readable', 'not_found', 'private', 'no_posts'])

export interface WatchedAccountCheckResult {
  /** The normalised `@handle` the answer is about. Always echoed so a client can key on it. */
  handle: string
  status: WatchedAccountCheckStatus
  /** The sentence to show. One wording, rendered server-side, so cache and fresh agree. */
  message: string
  /** Whether this handle may join the list. */
  can_add: boolean
  /** True when this answer came from a stored row and cost nothing. */
  cached: boolean
  /** When the answer was learned — the stored `checked_at`, or now for a fresh run. */
  checked_at: string
  /** Whether this handle has EVER read clean for this workspace. Null when we have no record. */
  first_ok_at: string | null
  detail: AccountCheckDetail
}

interface StoredCheckRow {
  status: string
  detail: AccountCheckDetail | null
  first_ok_at: string | null
  checked_at: string
}

/**
 * Read the stored answer for a handle, or null.
 *
 * Never throws and never blocks a check: a cache whose failure mode is "refuse to check" is worse
 * than no cache. A read that errors is logged and treated as a miss, which costs one vendor call.
 */
async function readStoredCheck(
  service: SupabaseClient,
  workspaceId: string,
  platform: string,
  handle: string,
): Promise<StoredCheckRow | null> {
  try {
    const { data, error } = await service
      .from('watched_account_checks')
      .select('status, detail, first_ok_at, checked_at')
      .eq('client_workspace_id', workspaceId)
      .eq('platform', platform)
      .eq('handle', handle)
      .maybeSingle()
    if (error) {
      console.warn('[watched-account-check] cache read failed', { handle, error: error.message })
      return null
    }
    return (data as StoredCheckRow | null) ?? null
  } catch (error) {
    console.warn('[watched-account-check] cache read threw', {
      handle,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/**
 * ENG-1008 — the last recorded answer for one handle, as the setup screen reads it on load.
 *
 * Read with NO age limit, unlike the cache above. The cache asks "may this answer stand in for a
 * fresh paid run?"; the setup screen asks "what did the check say, and when?" — a question the row
 * answers for as long as it exists. Reading it through the ten-minute window is what made every
 * saved account show "Not checked" on the next visit.
 */
export interface StoredWatchedAccountCheck {
  platform: WatchedAccountPlatform
  /** `normalizeFootageHandle` output — the same key the list entry is matched on. */
  handle: string
  status: WatchedAccountCheckStatus
  /** When this answer was learned. */
  checkedAt: string
}

/** The table's CHECK set. A value outside it renders no sentence, so it is dropped, not shown. */
const STORED_STATUSES: ReadonlySet<string> = new Set([
  'readable', 'not_found', 'private', 'no_posts', 'unreadable', 'indeterminate',
])

/** Recent enough to cover every handle a workspace could plausibly have tried. One row per handle. */
const STORED_CHECKS_READ_LIMIT = 500

/**
 * Every stored check for a workspace, newest first. Best-effort: a failed read answers `[]`, which
 * shows the accounts as "Not checked" — the screen the client had before this existed — rather than
 * taking the settings screen down for a badge.
 */
export async function listStoredWatchedAccountChecks(
  service: SupabaseClient,
  workspaceId: string,
): Promise<StoredWatchedAccountCheck[]> {
  try {
    const { data, error } = await service
      .from('watched_account_checks')
      .select('platform, handle, status, checked_at')
      .eq('client_workspace_id', workspaceId)
      .order('checked_at', { ascending: false })
      .limit(STORED_CHECKS_READ_LIMIT)
    if (error) {
      console.warn('[watched-account-check] stored checks read failed', { workspaceId, error: error.message })
      return []
    }
    const rows = (data ?? []) as { platform: string; handle: string; status: string; checked_at: string }[]
    return rows.flatMap((row) =>
      (row.platform === 'instagram' || row.platform === 'tiktok') && STORED_STATUSES.has(row.status)
        ? [{
            platform: row.platform,
            handle: row.handle,
            status: row.status as WatchedAccountCheckStatus,
            checkedAt: row.checked_at,
          }]
        : [],
    )
  } catch (error) {
    console.warn('[watched-account-check] stored checks read threw', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

/**
 * Record what we saw. Never throws — a failed write must not turn a successful check into a refusal.
 *
 * `first_ok_at` is preserved when it exists and set on the first clean read. It is the only field
 * here that cannot be recovered from the current row, and it is what separates "this source broke"
 * from "this source never worked".
 */
async function writeStoredCheck(
  service: SupabaseClient,
  input: {
    workspaceId: string
    platform: string
    handle: string
    status: string
    detail: AccountCheckDetail
    actorUserId: string
    priorFirstOkAt: string | null
    now: Date
  },
): Promise<string | null> {
  const firstOkAt =
    input.priorFirstOkAt ?? (input.status === 'readable' ? input.now.toISOString() : null)
  try {
    const { error } = await service.from('watched_account_checks').upsert(
      {
        client_workspace_id: input.workspaceId,
        platform: input.platform,
        handle: input.handle,
        status: input.status,
        detail: input.detail,
        first_ok_at: firstOkAt,
        checked_at: input.now.toISOString(),
        checked_by: input.actorUserId,
      },
      { onConflict: 'client_workspace_id,platform,handle' },
    )
    if (error) {
      console.warn('[watched-account-check] record failed', { handle: input.handle, error: error.message })
    }
  } catch (error) {
    console.warn('[watched-account-check] record threw', {
      handle: input.handle,
      error: error instanceof Error ? error.message : String(error),
    })
  }
  return firstOkAt
}

/**
 * Check one Instagram handle for one workspace.
 *
 * @param handle whatever the client typed. Normalised here, so the answer is keyed on the same
 *               string `cleared_footage_accounts` will store.
 */
export async function checkWatchedAccount(input: {
  service: SupabaseClient
  workspaceId: string
  /** The human `resolveWorkspaceActor` verified. Stamped on the record; never a service identity. */
  actorUserId: string
  handle: string
  /** ENG-598 — which platform to ask. Defaults to Instagram so a pre-U4 caller is unchanged. */
  platform?: WatchedAccountPlatform
  now?: Date
}): Promise<WatchedAccountCheckResult> {
  const now = input.now ?? new Date()
  const platform: WatchedAccountPlatform = input.platform ?? 'instagram'
  const handle = normalizeFootageHandle(input.handle)

  if (!handle) {
    return {
      handle: '',
      status: 'no_handle',
      message: watchedAccountCheckMessage('no_handle', ''),
      can_add: false,
      cached: false,
      checked_at: now.toISOString(),
      first_ok_at: null,
      detail: {},
    }
  }

  const stored = await readStoredCheck(input.service, input.workspaceId, platform, handle)
  if (stored && CACHEABLE.has(stored.status)) {
    const age = now.getTime() - new Date(stored.checked_at).getTime()
    // `age >= 0` guards a stored timestamp in the future — a clock skew or a hand-edited row would
    // otherwise make a stale answer immortal.
    if (age >= 0 && age < CHECK_CACHE_TTL_MS) {
      const status = stored.status as WatchedAccountCheckStatus
      const detail = stored.detail ?? {}
      return {
        handle,
        status,
        message: watchedAccountCheckMessage(status, handle, detail),
        can_add: checkAllowsAdd(status),
        cached: true,
        checked_at: stored.checked_at,
        first_ok_at: stored.first_ok_at,
        detail,
      }
    }
  }

  // ENG-598 — the platform decides the vendor, and it is also part of the cache key above, so the
  // same handle on two platforms is two questions with two answers rather than one that overwrites
  // the other. A handle is not a person: `@variety` on Instagram is the magazine and on TikTok is
  // an unrelated individual with seven followers (measured 2026-09-10).
  const sink = { service: input.service, workspaceId: input.workspaceId, actorUserId: input.actorUserId }
  const outcome: AccountCheckOutcome = platform === 'tiktok'
    ? await checkTikTokAccount({ handle }, sink)
    : await checkInstagramAccount({ handle }, sink)

  // `not_configured` and `no_handle` describe US, not the account, and writing them would let a
  // token outage overwrite a real answer we already hold about somebody's account.
  const firstOkAt = isPersistedCheckStatus(outcome.status)
    ? await writeStoredCheck(input.service, {
        workspaceId: input.workspaceId,
        platform,
        handle,
        status: outcome.status,
        detail: outcome.detail,
        actorUserId: input.actorUserId,
        priorFirstOkAt: stored?.first_ok_at ?? null,
        now,
      })
    : (stored?.first_ok_at ?? null)

  return {
    handle,
    status: outcome.status,
    message: watchedAccountCheckMessage(outcome.status, handle, outcome.detail),
    can_add: checkAllowsAdd(outcome.status),
    cached: false,
    checked_at: now.toISOString(),
    first_ok_at: firstOkAt,
    detail: outcome.detail,
  }
}
