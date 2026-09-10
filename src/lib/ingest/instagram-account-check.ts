/**
 * ENG-597 (ENG-594 U3) — can we read this Instagram account at all?
 *
 * ── Why this is not `readRecentPostsForAccount` ──
 *
 * That one answers "what did this account say in the last 48 hours", and it is the wrong question
 * to gate an Add on. A real, public, perfectly readable account that happened not to post for two
 * days would be REFUSED by it — the client would be told their correct handle was bad, and would
 * fix it by deleting it. A validator whose false-negative is "delete your good source" is worse
 * than no validator.
 *
 * So this runs the same actor in `details` mode, which asks about the PROFILE and carries no time
 * window at all. It is also markedly cheaper and faster: measured 2026-09-10 against the live actor,
 * ~$0.002 per handle and 6 s, against 21 s for a one-post read.
 *
 * ── What the actor actually returns (measured, not assumed) ──
 *
 * Six handles, one run, 2026-09-10, `resultsType: 'details'`:
 *
 *   zuck            → { private: false, postsCount: 440,  followersCount: 17154401 }
 *   kimkardashian   → { private: false, postsCount: 6679, followersCount: 344096113 }
 *   test            → { private: true,  postsCount: 0,    followersCount: 195795 }
 *   noposts         → { private: true,  postsCount: 0,    followersCount: 0 }
 *   privateaccount  → { private: false, postsCount: 0,    followersCount: 1161 }
 *   a               → { error: 'not_found', errorDescription: 'Post does not exist' }
 *
 * Three things in that table are load-bearing and none of them could have been guessed:
 *
 * 1. **A dead handle returns a ROW, not an empty dataset.** `{ error: 'not_found' }`. The posts
 *    reader drops that row on the floor (`parseAccountPost` needs a url and a caption), which is
 *    exactly why a typo has always been indistinguishable from a quiet morning.
 *
 * 2. **A private account returns its profile, not an error.** `private: true` is a real field with
 *    a real value, so "private" is a state we can name rather than infer from silence.
 *
 * 3. **A private account reports `postsCount: 0` even when it plainly has posts** — `test` has
 *    195,795 followers and reports zero. So `private` MUST be tested before `postsCount`, or every
 *    private account in the world gets reported to a client as "they have not posted anything".
 *    {@link parseAccountCheckRow} tests them in that order and a test pins it.
 *
 * ── Never throws ──
 *
 * Same contract as the posts reader. Every failure is a typed outcome; a validator that can take
 * the setup wizard down is a validator that costs more than it saves.
 *
 * ── Every run is metered, and an unknown outcome is escalated ──
 *
 * Apify bills a run that returned nothing, so the spend is recorded BEFORE the row is judged, and a
 * run we abandoned at the deadline is INDETERMINATE — it may have succeeded and been charged — so
 * it raises an ops alert rather than being logged as a failure. Identical ladder to
 * `instagram-account-posts.ts`, for identical reasons.
 */
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { recordApifyCost, type CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { fetchDatasetItems, isApifyConfigured, normalizeInstagramProfileUrl, runActorBounded } from './apify'

/** The same actor the posts reader uses, in `details` mode rather than `posts`. */
export const ACCOUNT_CHECK_ACTOR = 'apify/instagram-scraper'

/**
 * Cost ceiling for ONE handle check.
 *
 * Measured at ~$0.002 (2026-09-10, six handles for $0.0115). The cap is an order of magnitude above
 * that rather than at it: a cap set to the observed price turns a vendor's ordinary price movement
 * into a feature that stops working, and `maxItems` is a silent no-op on a PAY_PER_EVENT actor so
 * this is the only bound that binds.
 */
export const ACCOUNT_CHECK_MAX_CHARGE_USD = 0.05

/**
 * The actor's own timeout, and our poll deadline.
 *
 * Measured 6–19 s. Deliberately tighter than the posts reader's 45 s/50 s: a human is watching a
 * spinner in a wizard, not a cron. Past this we return `indeterminate` and say so, which is a
 * better answer than a wizard that appears to have hung.
 */
export const ACCOUNT_CHECK_TIMEOUT_SECS = 30
export const ACCOUNT_CHECK_WAIT_MS = 28_000

/** What we saw, kept for the record. Every field is optional because every outcome shows a different subset. */
export interface AccountCheckDetail {
  /** The handle the actor echoed back, if it did. Not necessarily the one we asked for. */
  username?: string
  private?: boolean
  verified?: boolean
  postsCount?: number
  followersCount?: number
  /** The actor's own error slug, verbatim (`not_found`). Never rendered to a client as-is. */
  error?: string
  errorDescription?: string
}

/**
 * The outcome of one check.
 *
 * `readable` is the ONLY status that lets a handle join the list. Everything else is a refusal the
 * client is shown a reason for, which is the whole point of the unit: the reasons are different and
 * reporting one as another is a false claim about somebody's account.
 */
export type AccountCheckOutcome = Readonly<
  | { status: 'readable'; handle: string; detail: AccountCheckDetail }
  /** The actor said `not_found`. A typo, a rename, or a deleted account — we cannot tell which. */
  | { status: 'not_found'; handle: string; detail: AccountCheckDetail }
  /** The profile came back with `private: true`. It exists; we cannot read it. */
  | { status: 'private'; handle: string; detail: AccountCheckDetail }
  /** Public and reachable and has posted nothing. There is nothing here to search through. */
  | { status: 'no_posts'; handle: string; detail: AccountCheckDetail }
  /** The run did not succeed. NEVER to be reported as the account having posted nothing. */
  | { status: 'unreadable'; handle: string; detail: AccountCheckDetail; reason: string }
  /** We stopped listening before it resolved; it may have run and been charged. Escalated. */
  | { status: 'indeterminate'; handle: string; detail: AccountCheckDetail; reason: string }
  /** No Apify token in this environment. Nothing ran, nothing was charged. */
  | { status: 'not_configured'; handle: string; detail: AccountCheckDetail }
  | { status: 'no_handle'; handle: string; detail: AccountCheckDetail }
>

/** The statuses that are persisted. `not_configured`/`no_handle` describe US, not the account. */
export type PersistedCheckStatus = Extract<
  AccountCheckOutcome['status'],
  'readable' | 'not_found' | 'private' | 'no_posts' | 'unreadable' | 'indeterminate'
>

export function isPersistedCheckStatus(status: AccountCheckOutcome['status']): status is PersistedCheckStatus {
  return status !== 'not_configured' && status !== 'no_handle'
}

function str(row: Record<string, unknown>, key: string): string | undefined {
  const value = row[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function num(row: Record<string, unknown>, key: string): number | undefined {
  const value = row[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function bool(row: Record<string, unknown>, key: string): boolean | undefined {
  const value = row[key]
  return typeof value === 'boolean' ? value : undefined
}

/**
 * One `details` dataset row → an outcome. Pure, so the ordering below is testable without spending.
 *
 * The order of the branches is the whole correctness of this function; see point 3 in the header.
 * `private` before `postsCount`, always.
 */
export function parseAccountCheckRow(row: unknown, handle: string): AccountCheckOutcome {
  if (!row || typeof row !== 'object') {
    return {
      status: 'unreadable',
      handle,
      detail: {},
      reason: 'the check came back in a shape we do not understand',
    }
  }
  const r = row as Record<string, unknown>

  const error = str(r, 'error')
  const errorDescription = str(r, 'errorDescription')
  const detail: AccountCheckDetail = {
    username: str(r, 'username'),
    private: bool(r, 'private'),
    verified: bool(r, 'verified'),
    postsCount: num(r, 'postsCount'),
    followersCount: num(r, 'followersCount'),
    ...(error ? { error } : {}),
    ...(errorDescription ? { errorDescription } : {}),
  }

  if (error) {
    // `not_found` is the only slug measured. Anything else is a real error we have not seen, and
    // guessing which of the named states it means would put a wrong sentence in front of a client —
    // so an unrecognised slug is `unreadable`, which claims nothing about the account.
    if (error === 'not_found') return { status: 'not_found', handle, detail }
    return {
      status: 'unreadable',
      handle,
      detail,
      reason: errorDescription ?? `the check returned "${error}"`,
    }
  }

  // A row with no error and no username is not a profile. Treating it as one would let an
  // unrecognised payload pass as `readable`, which is the one direction this must never fail in.
  if (!detail.username) {
    return {
      status: 'unreadable',
      handle,
      detail,
      reason: 'the check returned no profile for that handle',
    }
  }

  // FIRST. A private account reports postsCount: 0 while holding thousands of posts — see the
  // header. Testing posts first would tell every private account's owner they had posted nothing.
  if (detail.private === true) return { status: 'private', handle, detail }

  // Only meaningful now that `private` is known false.
  if (detail.postsCount === 0) return { status: 'no_posts', handle, detail }

  return { status: 'readable', handle, detail }
}

/** `@handle` → `handle`. Matches the posts reader's own normaliser. */
function bareHandle(handle: string): string {
  return handle.trim().replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
}

/**
 * Check one handle. Never throws.
 *
 * @param handle `@handle` or `handle` — a profile URL should be resolved by
 *               `parseInstagramAccountRef` before it gets here, so a post URL cannot arrive as a
 *               handle and be checked as a stranger's account.
 * @param sink   ledger + alert target. Omit only where there is no workspace to bill.
 */
export async function checkInstagramAccount(
  input: { handle: string },
  sink?: CostSink,
): Promise<AccountCheckOutcome> {
  const handle = bareHandle(input.handle)
  if (!handle) return { status: 'no_handle', handle: '', detail: {} }
  if (!isApifyConfigured()) return { status: 'not_configured', handle, detail: {} }

  try {
    const run = await runActorBounded(
      ACCOUNT_CHECK_ACTOR,
      {
        // `directUrls`, NOT `username` — this actor has no username input; that is the REEL
        // scraper's field. Passing it here is accepted, billed, and returns nothing.
        directUrls: [normalizeInstagramProfileUrl(handle)],
        // The whole reason this file exists rather than reusing the posts reader.
        resultsType: 'details',
        resultsLimit: 1,
        addParentData: false,
      },
      {
        timeoutSecs: ACCOUNT_CHECK_TIMEOUT_SECS,
        waitMs: ACCOUNT_CHECK_WAIT_MS,
        maxChargeUsd: ACCOUNT_CHECK_MAX_CHARGE_USD,
      },
    )

    // Recorded BEFORE the row is judged: a run that produced nothing usable still billed.
    await recordApifyCost(sink, run, 'instagram_account_check')

    if (run.indeterminate === true) {
      if (sink) {
        await reportOpsAlert(sink.service, {
          kind: 'watched_account_check_indeterminate',
          dedupeKey: run.runId,
          message:
            `Checking @${handle} ended in an unknown state (${run.status}) — it may have been charged.`,
          context: { runId: run.runId, handle, status: run.status, workspaceId: sink.workspaceId },
        })
      }
      return {
        status: 'indeterminate',
        handle,
        detail: {},
        reason: `the check ended in an unknown state (${run.status})`,
      }
    }

    if (run.status !== 'SUCCEEDED' || !run.datasetId) {
      console.warn('[instagram-account-check] run did not succeed', { handle, status: run.status })
      return {
        status: 'unreadable',
        handle,
        detail: {},
        reason: `the check did not complete (${run.status})`,
      }
    }

    const rows = await fetchDatasetItems(run.datasetId)
    // A SUCCEEDED run with no rows at all is not something the probe produced for any of the six
    // handles — every case returned exactly one row. Unrecognised, so it claims nothing.
    if (rows.length === 0) {
      return {
        status: 'unreadable',
        handle,
        detail: {},
        reason: 'the check returned nothing for that handle',
      }
    }
    return parseAccountCheckRow(rows[0], handle)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.warn('[instagram-account-check] check failed', { handle, error: reason })
    return { status: 'unreadable', handle, detail: {}, reason }
  }
}
