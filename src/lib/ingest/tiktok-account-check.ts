/**
 * ENG-598 (ENG-594 U4) — can we read this TikTok account at all?
 *
 * The TikTok half of ENG-597's check, so U3's guarantee — *pressing Next means every account on the
 * list was readable when it was added* — holds for both platforms rather than only the one it
 * shipped with. Returns the same {@link AccountCheckOutcome} union as the Instagram checker, so the
 * service, the copy and the stored record need no per-platform branch.
 *
 * ── What the actor returns (measured, 2026-09-10, five runs) ──
 *
 *   zqx9notarealtiktok7731a → { error: 'This profile/hashtag does not exist.' }
 *   variety                 → { note: 'Profile has no videos (or is behind a login wall)',
 *                               authorMeta: { privateAccount: false, video: 0, fans: 7 } }
 *   washingtonpost          → real post rows
 *
 * Two things follow from that and neither was guessable:
 *
 * 1. **The "no videos" note is ambiguous by the actor's own admission** — it says *"or is behind a
 *    login wall"*. It cannot separate an empty public account from a private one. So the note alone
 *    is never reported as `private`: `authorMeta.privateAccount` decides that, and the note only
 *    means `no_posts` when the profile is demonstrably public. Reporting "that account is private"
 *    about a public account that simply has not posted is a claim about somebody's account we
 *    cannot support — the same standard ENG-597 held for Instagram's `not_found`.
 *
 * 2. **`authorMeta` arrives even on the failure rows**, so a client gets a real reason rather than
 *    a generic outage, and the follower/video counts are recorded for the trail.
 *
 * Never throws. Same contract as its Instagram twin.
 */
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { recordApifyCost, type CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { fetchDatasetItems, isApifyConfigured, runActorBounded } from './apify'
import { TIKTOK_ACTOR, TIKTOK_RUN_MAX_CHARGE_USD } from './social-post-media'
import type { AccountCheckDetail, AccountCheckOutcome } from './instagram-account-check'

/** ⚠ Must be ≥ $0.50 — the actor refuses a lower cap outright. See `social-post-media.ts:311`. */
export const TIKTOK_CHECK_MAX_CHARGE_USD = TIKTOK_RUN_MAX_CHARGE_USD
export const TIKTOK_CHECK_TIMEOUT_SECS = 60
export const TIKTOK_CHECK_WAIT_MS = 55_000

function str(row: Record<string, unknown>, key: string): string | undefined {
  const value = row[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function num(row: Record<string, unknown>, key: string): number | undefined {
  const value = row[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** `@handle` → `handle`. Matches the readers' normaliser. */
function bareHandle(handle: string): string {
  return handle.trim().replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
}

/**
 * The dataset rows for one handle → an outcome. Pure, so the ordering below is testable.
 *
 * Takes the WHOLE row set rather than one row: unlike Instagram's `details` mode, a readable TikTok
 * profile answers with N post rows and an unreadable one with a single marker row, so "did we get
 * posts" is a property of the set.
 */
export function parseTikTokCheckRows(rows: readonly unknown[], handle: string): AccountCheckOutcome {
  const objects = rows.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
  if (objects.length === 0) {
    return {
      status: 'unreadable',
      handle,
      detail: {},
      reason: 'the check returned nothing for that handle',
    }
  }

  const author = (objects[0].authorMeta ?? null) as Record<string, unknown> | null
  const detail: AccountCheckDetail = {
    username: author ? str(author, 'name') : undefined,
    private: author ? (typeof author.privateAccount === 'boolean' ? author.privateAccount : undefined) : undefined,
    verified: author ? (typeof author.verified === 'boolean' ? author.verified : undefined) : undefined,
    postsCount: author ? num(author, 'video') : undefined,
    followersCount: author ? num(author, 'fans') : undefined,
  }

  const error = str(objects[0], 'error')
  if (error) {
    const withError = { ...detail, error }
    // The one measured slug. Anything else is an error we have not seen, and guessing which named
    // state it means would put a specific wrong claim about somebody's account in front of a client.
    if (/does not exist/i.test(error)) return { status: 'not_found', handle, detail: withError }
    return { status: 'unreadable', handle, detail: withError, reason: error }
  }

  // A real post row is the only proof of readability. `id` is present on posts and absent on the
  // marker rows.
  const hasPosts = objects.some((row) => str(row, 'id') && str(row, 'webVideoUrl'))
  if (hasPosts) return { status: 'readable', handle, detail }

  const note = str(objects[0], 'note')
  if (note) {
    const withNote = { ...detail, errorDescription: note }
    // FIRST, and only on the profile's OWN flag — never on the note, which the actor itself says
    // conflates "no videos" with "behind a login wall".
    if (detail.private === true) return { status: 'private', handle, detail: withNote }
    // Public and demonstrably empty. `postsCount` is only trustworthy once `private` is known false.
    if (detail.private === false) return { status: 'no_posts', handle, detail: withNote }
    // We could not tell which. Claim neither.
    return {
      status: 'unreadable',
      handle,
      detail: withNote,
      reason: 'that account has nothing we can read, and we cannot tell whether it is private or empty',
    }
  }

  return {
    status: 'unreadable',
    handle,
    detail,
    reason: 'the check returned no posts for that handle',
  }
}

/**
 * Check one TikTok handle. Never throws.
 *
 * Asks for ONE post: a single row is all the proof of readability anyone needs, and the actor bills
 * per row.
 */
export async function checkTikTokAccount(
  input: { handle: string },
  sink?: CostSink,
): Promise<AccountCheckOutcome> {
  const handle = bareHandle(input.handle)
  if (!handle) return { status: 'no_handle', handle: '', detail: {} }
  if (!isApifyConfigured()) return { status: 'not_configured', handle, detail: {} }

  try {
    const run = await runActorBounded(
      TIKTOK_ACTOR,
      {
        // PROFILE mode — `postURLs` is this same actor's single-post mode.
        profiles: [handle],
        resultsPerPage: 1,
        shouldDownloadVideos: false,
        shouldDownloadCovers: false,
        shouldDownloadSubtitles: false,
      },
      {
        timeoutSecs: TIKTOK_CHECK_TIMEOUT_SECS,
        waitMs: TIKTOK_CHECK_WAIT_MS,
        maxChargeUsd: TIKTOK_CHECK_MAX_CHARGE_USD,
      },
    )

    await recordApifyCost(sink, run, 'tiktok_account_check')

    if (run.indeterminate === true) {
      if (sink) {
        await reportOpsAlert(sink.service, {
          kind: 'watched_tiktok_check_indeterminate',
          dedupeKey: run.runId,
          message: `Checking TikTok @${handle} ended in an unknown state (${run.status}) — it may have been charged.`,
          context: { runId: run.runId, handle, status: run.status, workspaceId: sink.workspaceId },
        }).catch(() => undefined)
      }
      return {
        status: 'indeterminate',
        handle,
        detail: {},
        reason: `the check ended in an unknown state (${run.status})`,
      }
    }

    if (run.status !== 'SUCCEEDED' || !run.datasetId) {
      console.warn('[tiktok-account-check] run did not succeed', { handle, status: run.status })
      return {
        status: 'unreadable',
        handle,
        detail: {},
        reason: `the check did not complete (${run.status})`,
      }
    }

    return parseTikTokCheckRows(await fetchDatasetItems(run.datasetId), handle)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.warn('[tiktok-account-check] check failed', { handle, error: reason })
    return { status: 'unreadable', handle, detail: {}, reason }
  }
}
