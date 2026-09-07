import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { recordApifyCost, type CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import {
  fetchDatasetItems,
  isApifyConfigured,
  normalizeInstagramProfileUrl,
  runActorBounded,
} from './apify'

/**
 * ENG-558 — what a watched Instagram account posted recently.
 *
 * ── Why this is not `listRecentReelsForAccount` ──
 *
 * That one exists and works, and it is the wrong tool here. It runs
 * `apify/instagram-reel-scraper`, which returns REELS: video, with a `videoUrl` the compositor can
 * cut. Its whole purpose is to find footage we hold a licence for.
 *
 * This reads what an account SAID. A competitor's best signal is usually a carousel or a single
 * image — the reel scraper returns neither — and what matters is the caption, not the media. So it
 * runs `apify/instagram-scraper` in `posts` mode, the same actor `social-post-media.ts` already
 * uses for a single URL, pointed at a PROFILE url instead.
 *
 * ⚠ This actor is driven by `directUrls`. It has no `username` input — that is the REEL scraper's
 * field (`fetch-instagram-clip.ts`), and the first version of this file passed it here. Apify
 * accepts the run, finds nothing to crawl, bills it, and returns an empty dataset: a feature that
 * is silently dead while still spending. Both other call sites of this actor (`apify.ts`,
 * `social-post-media.ts`) use `directUrls`, which is why `normalizeInstagramProfileUrl` exists.
 *
 * ── We read text and a permalink, and take nothing else ──
 *
 * No media URL is returned, deliberately. A post read for ideas is CHATTER: it steers what we cover
 * and it is never republished and never cited. Not fetching the media is the cheapest way to make
 * that true rather than merely intended — there is nothing here for a later change to accidentally
 * put on screen. Licensed CLIPS come from the other function, gated on `clips_allowed`, which is a
 * different permission the client grants separately.
 *
 * ── Never throws ──
 *
 * Returns `[]` for an unconfigured Apify, a dead handle, a private account or a failed run. One
 * account's outage must not cost the morning its other accounts, and the morning card is worth more
 * than any lead on it.
 *
 * ── Every run is metered, and an unknown outcome is escalated ──
 *
 * The optional {@link CostSink} is how this obeys AGENTS.md rather than merely intending to. Apify
 * bills a run that returned nothing, so the spend is recorded BEFORE the rows are judged; and a run
 * we abandoned at the deadline is INDETERMINATE — it may have succeeded and been charged — so it
 * raises an ops alert instead of being logged as a failure. Without a sink this function still
 * works, and the morning always passes one.
 */

/** `apify/instagram-scraper`, in profile mode. Same actor `social-post-media.ts` uses per-URL. */
export const ACCOUNT_POSTS_ACTOR = 'apify/instagram-scraper'

/**
 * How far back a watched post may be and still count as chatter about TODAY.
 *
 * Candidates get `CANDIDATE_WINDOW_HOURS`; leads had no window at all, so an account whose pinned
 * post is a two-year-old brand promo with 40,000 likes would have supplied the highest-traction
 * lead on the card every single morning. Two days matches the candidate window it steers.
 */
export const ACCOUNT_POSTS_WINDOW_HOURS = 48

/**
 * Cost ceiling for ONE account's listing.
 *
 * Deliberately its own constant rather than a borrowed one: `SINGLE_POST_MAX_CHARGE_USD` bounds a
 * one-item fetch a human asked for, and this is an unattended run over a dozen posts that nobody is
 * watching. A budget named after the thing it bounds is one somebody can argue with.
 */
export const ACCOUNT_POSTS_MAX_CHARGE_USD = 0.15

/** The actor's own timeout, and our poll deadline. Kept under the morning's whole footage budget. */
export const ACCOUNT_POSTS_TIMEOUT_SECS = 45
export const ACCOUNT_POSTS_WAIT_MS = 50_000

/** Hard ceiling on posts per account, whatever a caller asks for. */
export const ACCOUNT_POSTS_MAX = 12

/** Caption characters kept. Enough to see the angle; a lead is not a document. */
export const ACCOUNT_POST_CAPTION_CHARS = 400

export interface AccountPost {
  /**
   * `@handle`, lowercased — the account the ROW says owns the post, when it says.
   *
   * Not the handle we queried. Asking Instagram for one account's recent posts returns collabs and
   * reposts owned by other accounts (`fetch-instagram-clip.ts` measured this: @nasa's three most
   * recent reels came back owned by `jeopardy`, `astro_anil` and `nasajohnson`). Stamping the
   * queried handle on all of them puts a factual claim on the morning card that is wrong for every
   * repost — so the row's own `ownerUsername` wins, and {@link ownerConfirmed} says which it was.
   */
  account: string
  /** True when the row named the owner. False means `account` is only where we FOUND the post. */
  ownerConfirmed: boolean
  caption: string
  /** The permalink. Shown to an operator so a lead can be checked; never cited as a source. */
  postUrl: string
  postedAt: string | null
  /** `Image`, `Sidecar` (carousel) or `Video`, as the actor spells it. Null when it does not say. */
  postType: string | null
  /** Likes + comments where the actor reports them. A lead with traction is a stronger steer. */
  engagement: number | null
}

function str(row: Record<string, unknown>, key: string): string | undefined {
  const value = row[key]
  // Trimmed, like `parseReelItem`'s copy. An untrimmed `"Sidecar\n"` renders a newline into the
  // middle of a chatter line, and an untrimmed url fails every later exact-match for no visible
  // reason.
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function num(row: Record<string, unknown>, key: string): number | null {
  const value = row[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * One dataset row → one lead, or null.
 *
 * A row with no caption AND no permalink is dropped: there is nothing to steer on and nothing to
 * check it against. A row with a caption but no URL is also dropped — an operator who cannot open
 * the post cannot disagree with the lead, and an unverifiable lead is the kind that quietly becomes
 * treated as a fact.
 */
export function parseAccountPost(row: unknown, queriedAccount: string): AccountPost | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>

  const postUrl = str(r, 'url') ?? str(r, 'postUrl') ?? str(r, 'inputUrl')
  if (!postUrl) return null

  const caption = (str(r, 'caption') ?? '').trim()
  if (!caption) return null

  const likes = num(r, 'likesCount')
  const comments = num(r, 'commentsCount')
  const engagement =
    likes === null && comments === null ? null : Math.max(0, (likes ?? 0) + (comments ?? 0))

  const owner = str(r, 'ownerUsername')

  return {
    account: owner ? `@${owner.replace(/^@+/, '').toLowerCase()}` : queriedAccount,
    ownerConfirmed: owner !== undefined,
    caption: caption.slice(0, ACCOUNT_POST_CAPTION_CHARS),
    postUrl,
    postedAt: str(r, 'timestamp') ?? str(r, 'takenAt') ?? null,
    postType: str(r, 'type') ?? str(r, 'productType') ?? null,
    engagement,
  }
}

/** `@handle` → `handle`. The profile url is built from this. */
function bareHandle(handle: string): string {
  return handle.trim().replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
}

/**
 * Recent posts for one account. Never throws; `[]` covers every failure.
 *
 * @param handle `@handle` or `handle`
 * @param limit  posts wanted, clamped to {@link ACCOUNT_POSTS_MAX}
 * @param sink   ledger + alert target. Omit only where there is no workspace to bill.
 */
export async function listRecentPostsForAccount(
  input: { handle: string; limit: number; now?: Date },
  sink?: CostSink,
): Promise<AccountPost[]> {
  const handle = bareHandle(input.handle)
  if (!handle || !isApifyConfigured()) return []

  const limit = Math.max(1, Math.min(Math.round(input.limit), ACCOUNT_POSTS_MAX))
  const since = new Date(
    (input.now?.getTime() ?? Date.now()) - ACCOUNT_POSTS_WINDOW_HOURS * 3_600_000,
  )

  try {
    const run = await runActorBounded(
      ACCOUNT_POSTS_ACTOR,
      {
        // `directUrls`, NOT `username` — see the file header. This actor has no username input.
        directUrls: [normalizeInstagramProfileUrl(handle)],
        resultsType: 'posts',
        resultsLimit: limit,
        // Today's chatter, not the account's greatest hits. Both are the actor's own filters, so
        // the rows we do not want are never fetched and never billed for.
        onlyPostsNewerThan: since.toISOString(),
        skipPinnedPosts: true,
        // The parent profile object doubles the payload and carries follower counts we have no use
        // for. A lead is a caption and a link.
        addParentData: false,
      },
      {
        timeoutSecs: ACCOUNT_POSTS_TIMEOUT_SECS,
        waitMs: ACCOUNT_POSTS_WAIT_MS,
        maxChargeUsd: ACCOUNT_POSTS_MAX_CHARGE_USD,
      },
    )

    // Recorded BEFORE the rows are judged: a run that produced nothing usable still billed.
    await recordApifyCost(sink, run, 'instagram_account_posts')

    if (run.indeterminate === true) {
      // AGENTS.md: an unknown external effect is OBSERVED, never reported as a failure. This run
      // may have succeeded and been charged after we stopped listening; a warn line in a cron log
      // nobody reads is not an observation.
      if (sink) {
        await reportOpsAlert(sink.service, {
          kind: 'watched_account_posts_indeterminate',
          dedupeKey: run.runId,
          message:
            `Reading @${handle}'s recent posts ended in an unknown state (${run.status})`
            + ' — it may have been charged.',
          context: {
            runId: run.runId,
            handle,
            status: run.status,
            workspaceId: sink.workspaceId,
          },
        })
      }
      return []
    }

    if (run.status !== 'SUCCEEDED' || !run.datasetId) {
      console.warn('[instagram-account-posts] run did not succeed', {
        handle,
        status: run.status,
      })
      return []
    }

    const rows = await fetchDatasetItems(run.datasetId)
    return rows
      .map((row) => parseAccountPost(row, `@${handle}`))
      .filter((post): post is AccountPost => post !== null)
      .slice(0, limit)
  } catch (error) {
    console.warn('[instagram-account-posts] listing failed', {
      handle,
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}
