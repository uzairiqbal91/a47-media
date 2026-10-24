/**
 * ENG-598 (ENG-594 U4) — what a watched TikTok account posted recently.
 *
 * Deliberately the same shape as `instagram-account-posts.ts`, returning the same {@link AccountPost}
 * rows, so U5's bar and U6's cross-account ranking cannot tell the two platforms apart. A morning
 * that had to branch per platform to rank a lead would grow a second definition of "traction".
 *
 * ── This does NOT contradict `scan-trending.ts` ──
 *
 * That file states, correctly and from measurement, that *"TikTok cannot be read for story
 * discovery. Its posts are video, and live search returns no usable text for them."* That is about
 * SEARCHING the platform. Reading a NAMED account is a different mechanism and a different endpoint,
 * and the spike below measured it returning full captions. Both statements are true; do not "fix"
 * either one against the other.
 *
 * ── The spike (2026-09-10, five runs, ~$0.03 total) ──
 *
 * Actor `clockworks/tiktok-scraper` in PROFILE mode — the same actor `social-post-media.ts` already
 * runs for a single post, selected by sending `profiles` instead of `postURLs`. Rows carry
 * `text` (the caption), `createTimeISO`, `webVideoUrl`, `playCount` (views), `diggCount` (likes),
 * `commentCount`, `shareCount` and `isPinned`.
 *
 * Three findings are baked into the code below, and none of them were guessable:
 *
 * 1. ⚠ **Pinned posts come back FIRST, with counts a live post cannot approach.**
 *    `@washingtonpost` led with a 7-month-old pinned post at **6,300,000 views** and a year-old one
 *    at 5,900,000, ahead of that morning's news at 3,205. This is the trap
 *    `instagram-account-posts.ts` already carries `skipPinnedPosts: true` for — except TikTok's
 *    pinned numbers are ~100x larger, so a pinned post clears any traction bar every morning
 *    forever and always outranks real news. This actor has no `skipPinned` input, so
 *    {@link parseTikTokAccountPost} drops them.
 *
 * 2. ⚠ **The actor's date filter is DAY-granular.** `oldestPostDateUnified` takes `YYYY-MM-DD`, not
 *    a timestamp. Asking for "since yesterday" returned a post 30 hours old. Instagram's
 *    `onlyPostsNewerThan` takes a full ISO instant; this does not. So the filter is sent as a cheap
 *    pre-narrowing (fewer rows fetched, fewer billed) and the REAL cut is made here against our own
 *    clock. Without that, "the last 24 hours" silently becomes "the last 24 to 48".
 *
 * 3. **Cost is fractions of a cent, not $0.50.** The ticket recorded a "$0.50 minimum charge per
 *    run"; that is wrong and the correction already existed in `social-post-media.ts:311` — $0.50
 *    is the smallest CAP the actor will accept (`max-total-charge-usd-below-minimum`), not a price.
 *    Measured runs: $0.004, $0, $0.025, $0, $0.001.
 *
 * ── Never throws ──
 *
 * Same contract as the Instagram reader: `[]` covers every failure, because one dead TikTok handle
 * must not cost the morning its other accounts.
 */
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { recordApifyCost, type CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { fetchDatasetItems, isApifyConfigured, runActorBounded } from './apify'
// The actor id and its cap come from the module that already proved them against real money. A
// second spelling of an actor id is precisely how the Instagram two-actor trap happened.
import { TIKTOK_ACTOR, TIKTOK_RUN_MAX_CHARGE_USD } from './social-post-media'
import {
  ACCOUNT_POSTS_WINDOW_HOURS,
  ACCOUNT_POSTS_MAX,
  ACCOUNT_POST_CAPTION_CHARS,
} from '@/lib/agent/tool-costs'
import type { AccountPost, WatchedReadOutcome } from './instagram-account-posts'

export { TIKTOK_ACTOR as TIKTOK_ACCOUNT_POSTS_ACTOR }

/**
 * Cost ceiling for ONE account's listing.
 *
 * ⚠ Must be at least $0.50 or the actor REFUSES the run outright with
 * `max-total-charge-usd-below-minimum` — a cap sized to the measured price (~$0.001) would produce
 * a reader that never runs at all. Re-exported from the single place that number is explained
 * rather than restated, so nobody "optimises" it down to the observed cost.
 */
export const TIKTOK_ACCOUNT_POSTS_MAX_CHARGE_USD = TIKTOK_RUN_MAX_CHARGE_USD

/** Measured 6–12.5 s per run. Sized like the Instagram reader's, which this runs alongside. */
/**
 * ⚠ ENG-607 — these were 90 s and 100 s, INSIDE a 60 s step budget.
 *
 * `withCap` abandons the whole watched-account step at `WATCHED_TOTAL_BUDGET_MS`, so a 100 s wait
 * could never be reached: the step cut the run first and the account was counted as one we could
 * not read. Two constants describing a patience the caller would never grant.
 *
 * Now aligned with the Instagram reader and with the step that runs them both. This is not a
 * reduction in practice — measured TikTok reads have been finishing well inside 60 s, which is why
 * the mismatch survived.
 */
export const TIKTOK_ACCOUNT_POSTS_TIMEOUT_SECS = 70
export const TIKTOK_ACCOUNT_POSTS_WAIT_MS = 78_000

/** `@handle` → `handle`. Matches the Instagram reader's normaliser exactly. */
function bareHandle(handle: string): string {
  return handle.trim().replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
}

function str(row: Record<string, unknown>, key: string): string | undefined {
  const value = row[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function num(row: Record<string, unknown>, key: string): number | null {
  const value = row[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * One dataset row → one lead, or null. Pure, so both refusals below are testable without spending.
 *
 * @param since the REAL window edge, from our clock. The actor's own filter is day-granular and
 *              cannot express it — see finding 2 in the header.
 */
export function parseTikTokAccountPost(
  row: unknown,
  queriedAccount: string,
  since: Date,
): AccountPost | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>

  // An informational row, not a post: `{ note: 'Profile has no videos (or is behind a login wall)' }`
  // or `{ error: 'This profile/hashtag does not exist.' }`. Both were measured in the spike. They
  // carry no caption and no url, so the checks below would drop them anyway — named here so a
  // reader of this file knows they exist and that U3's TikTok check can key on them.
  if (str(r, 'note') || str(r, 'error')) return null

  // ⚠ FINDING 1 — a pinned post is the account's greatest hit, not today's news. At 6.3M views it
  // wins every traction bar every morning, forever. The actor offers no `skipPinned` input, so this
  // is the only place it can be refused.
  if (r.isPinned === true) return null

  const postUrl = str(r, 'webVideoUrl')
  if (!postUrl) return null

  const caption = (str(r, 'text') ?? '').trim()
  // Same rule as the Instagram reader: a post with nothing to read steers nothing, and a lead an
  // operator cannot open is one that quietly becomes treated as a fact.
  if (!caption) return null

  const postedAt = str(r, 'createTimeISO') ?? null
  // ⚠ FINDING 2 — the REAL window cut. The actor was asked for the right day; only this compares
  // instants. A row with no timestamp is dropped rather than admitted: "we could not tell when this
  // was posted" must not become "it is from today".
  if (!postedAt) return null
  const postedMs = Date.parse(postedAt)
  if (!Number.isFinite(postedMs) || postedMs < since.getTime()) return null

  const likes = num(r, 'diggCount')
  const comments = num(r, 'commentCount')
  const views = num(r, 'playCount')
  const engagement =
    likes === null && comments === null ? null : Math.max(0, (likes ?? 0) + (comments ?? 0))

  // The row's own author, not the handle we queried — the same rule the Instagram reader keeps,
  // because a listing can return reposts and collabs owned by somebody else, and stamping the
  // queried handle on those puts a wrong factual claim on the morning card.
  const author = (r.authorMeta ?? null) as Record<string, unknown> | null
  const owner = author ? str(author, 'name') : undefined

  return {
    account: owner ? `@${owner.replace(/^@+/, '').toLowerCase()}` : queriedAccount,
    ownerConfirmed: owner !== undefined,
    foundThrough: queriedAccount.toLowerCase(),
    caption: caption.slice(0, ACCOUNT_POST_CAPTION_CHARS),
    postUrl,
    postedAt,
    // TikTok is video by definition. Spelled the way the Instagram actor spells its video type so
    // one downstream comparison serves both platforms.
    postType: r.isSlideshow === true ? 'Sidecar' : 'Video',
    engagement,
    likes,
    comments,
    views,
    // ENG-1033 — the video's length, when the actor reports it.
    durationSeconds: r.videoMeta && typeof r.videoMeta === 'object' ? num(r.videoMeta as Record<string, unknown>, 'duration') : null,
  }
}

/** The window edge, as the actor's day-granular filter wants it: `YYYY-MM-DD`. */
/**
 * ENG-1082 — the actor's marker for a date filter that matched no video. Measured 6 Oct 2026 on
 * @lovindubai and @dubai: both quiet in the 24 h window, both returned only this row.
 */
export function isEmptyWindowMarker(detail: string): boolean {
  return /no videos found to match the filter/i.test(detail)
}

export function oldestPostDateFor(since: Date): string {
  return since.toISOString().slice(0, 10)
}

/**
 * Recent posts for one TikTok account. Never throws; `[]` covers every failure.
 *
 * @param handle `@handle` or `handle`
 * @param limit  posts wanted, clamped to {@link ACCOUNT_POSTS_MAX}
 * @param sink   ledger + alert target. Omit only where there is no workspace to bill.
 */
export async function listRecentTikTokPostsForAccount(
  input: { handle: string; limit: number; now?: Date; windowHours?: number },
  sink?: CostSink,
): Promise<AccountPost[]> {
  const outcome = await readRecentTikTokPostsForAccount(input, sink)
  return outcome.status === 'ok' ? [...outcome.posts] : []
}

/**
 * The same read with the OUTCOME intact. Mirrors `readRecentPostsForAccount` on the Instagram side.
 *
 * ENG-599 — added because flattening every failure to `[]` is right for one account's leads and
 * wrong for the morning's summary. `@aljazeeraenglish` is the case: 9.8M followers, posting
 * minutes ago, and `apify/instagram-scraper` cannot read it at all — reproducibly, in both modes.
 * A47's morning has been reading FOUR accounts while the screen said five, because "we could not
 * read it" and "they were quiet" arrived here as the same empty array.
 *
 * Never throws either.
 */
export async function readRecentTikTokPostsForAccount(
  input: {
    handle: string; limit: number; now?: Date; windowHours?: number; maxPosts?: number; maxChargeUsd?: number
    /** ENG-1617 — a clean-copy trace looks further back for the original (a repost is days younger). */
    maxWindowHours?: number
    /** ENG-1617 — the ledger operation the read is written under (a morning clean-copy trace's counts toward its cap). */
    operation?: string
  },
  sink?: CostSink,
): Promise<WatchedReadOutcome> {
  const handle = bareHandle(input.handle)
  if (!handle) return { status: 'no_handle', posts: [] }
  if (!isApifyConfigured()) return { status: 'not_configured', posts: [] }

  const windowHours = Math.max(
    1,
    Math.min(Math.round(input.windowHours ?? ACCOUNT_POSTS_WINDOW_HOURS), input.maxWindowHours ?? ACCOUNT_POSTS_WINDOW_HOURS),
  )
  const limit = Math.max(1, Math.min(Math.round(input.limit), input.maxPosts ?? ACCOUNT_POSTS_MAX))
  const since = new Date((input.now?.getTime() ?? Date.now()) - windowHours * 3_600_000)

  try {
    const run = await runActorBounded(
      TIKTOK_ACTOR,
      {
        // PROFILE mode. `postURLs` is the single-post mode this same actor also serves —
        // sending the wrong key is the shape of the Instagram trap, so both are named here.
        profiles: [handle],
        resultsPerPage: limit,
        // A cheap pre-narrowing only: day-granular, so it fetches (and bills) fewer rows while the
        // real cut happens in `parseTikTokAccountPost`. See finding 2.
        oldestPostDateUnified: oldestPostDateFor(since),
        // We want the caption and the numbers. Downloading the MP4 costs time and money for a lead
        // that is never republished — licensed CLIPS come from a different, gated path.
        shouldDownloadVideos: false,
        shouldDownloadCovers: false,
        shouldDownloadSubtitles: false,
      },
      {
        timeoutSecs: TIKTOK_ACCOUNT_POSTS_TIMEOUT_SECS,
        waitMs: TIKTOK_ACCOUNT_POSTS_WAIT_MS,
        maxChargeUsd: input.maxChargeUsd ?? TIKTOK_ACCOUNT_POSTS_MAX_CHARGE_USD,
      },
    )

    // Recorded BEFORE the rows are judged: a run that produced nothing usable still billed.
    await recordApifyCost(sink, run, input.operation ?? 'tiktok_account_posts')

    if (run.indeterminate === true) {
      // AGENTS.md: an unknown external effect is OBSERVED, never reported as a failure.
      if (sink) {
        await reportOpsAlert(sink.service, {
          kind: 'watched_tiktok_posts_indeterminate',
          dedupeKey: run.runId,
          message:
            `Reading @${handle}'s recent TikTok posts ended in an unknown state (${run.status})`
            + ' — it may have been charged.',
          context: { runId: run.runId, handle, status: run.status, workspaceId: sink.workspaceId },
        }).catch(() => undefined)
      }
      return {
        status: 'indeterminate',
        posts: [],
        detail: `the read ended in an unknown state (${run.status})`,
      }
    }

    if (run.status !== 'SUCCEEDED' || !run.datasetId) {
      console.warn('[tiktok-account-posts] run did not succeed', { handle, status: run.status })
      return { status: 'unavailable', posts: [], detail: `the read did not complete (${run.status})` }
    }

    const rows = await fetchDatasetItems(run.datasetId)
    // A marker row is the actor SAYING it could not read the profile. Reporting that as "they
    // posted nothing" is the substitution this whole outcome type exists to prevent.
    const markers = rows.filter(
      (row): row is Record<string, unknown> =>
        Boolean(row) && typeof row === 'object'
        && (typeof (row as Record<string, unknown>).error === 'string'
          || typeof (row as Record<string, unknown>).note === 'string'),
    )
    const posts = rows
      .map((row) => parseTikTokAccountPost(row, `@${handle}`, since))
      .filter((post): post is AccountPost => post !== null)
      .slice(0, limit)

    if (posts.length === 0 && markers.length > 0) {
      const details = markers.map((marker) => String(marker.errorDescription ?? marker.error ?? marker.note))
      // ENG-1082 — "No videos found to match the filter" is the actor saying the account posted
      // nothing in the window, not that it could not read it. A quiet account is not a broken one.
      if (details.every(isEmptyWindowMarker)) return { status: 'nothing_in_window', posts: [] }
      return { status: 'unavailable', posts: [], detail: details[0] }
    }
    return posts.length === 0
      ? { status: 'nothing_in_window', posts: [] }
      : { status: 'ok', posts }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    console.warn('[tiktok-account-posts] listing failed', { handle, error: detail })
    return { status: 'unavailable', posts: [], detail }
  }
}
