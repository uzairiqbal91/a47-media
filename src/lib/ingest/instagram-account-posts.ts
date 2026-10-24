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
 *
 * ENG-577 — the VALUE now lives in `agent/tool-costs.ts` and is re-exported here, because
 * `read_social_account` quotes both bounds in its model-facing schema and the tool registry is
 * bundled for a runtime with no Node. Importing this module from there would drag in `./apify` and
 * `node:crypto` and break `npm run build` — the only check that can see it. A second copy of the
 * number would drift, so there is one, in the module both sides may safely reach.
 */
export {
  ACCOUNT_POSTS_WINDOW_HOURS,
  ACCOUNT_POSTS_MAX,
  ACCOUNT_POST_CAPTION_CHARS,
} from '@/lib/agent/tool-costs'
import {
  ACCOUNT_POSTS_WINDOW_HOURS,
  ACCOUNT_POSTS_MAX,
  ACCOUNT_POST_CAPTION_CHARS,
} from '@/lib/agent/tool-costs'

/**
 * Cost ceiling for ONE account's listing.
 *
 * Deliberately its own constant rather than a borrowed one: `SINGLE_POST_MAX_CHARGE_USD` bounds a
 * one-item fetch a human asked for, and this is an unattended run over a dozen posts that nobody is
 * watching. A budget named after the thing it bounds is one somebody can argue with.
 */
export const ACCOUNT_POSTS_MAX_CHARGE_USD = 0.15

/**
 * The actor's own timeout, and our poll deadline.
 *
 * ⚠ MEASURED, not guessed. ENG-607: at 45 s the Apify run was being killed BY APIFY mid-scrape —
 * `[instagram-account-posts] run did not succeed { handle: 'variety', status: 'TIMED-OUT' }` — and
 * the morning reported that account as one it "could not be read". A different account failed each
 * run because 45 s sat right on the edge: a cold actor spends much of it booting before it scrapes.
 *
 * That is what made the failures look random and account-specific. They were neither.
 *
 * ── The chain these two sit in ──
 *
 *   ACCOUNT_POSTS_TIMEOUT_SECS   70 s   Apify kills the run
 *   ACCOUNT_POSTS_WAIT_MS        78 s   we stop listening
 *   WATCHED_TOTAL_BUDGET_MS      85 s   `withCap` abandons the whole step
 *
 * The order matters in both directions. Apify must give up FIRST, or we stop listening to a run
 * that is still charging and the outcome is `indeterminate` — an unknown effect somebody has to
 * chase. And the step budget must be last, or `withCap` cuts a run our own wait would have caught.
 *
 * `morning-budget.test.ts` asserts the whole chain, for this reader and the TikTok one, because
 * TikTok's numbers had drifted to a 100 s wait inside a 60 s step budget and nothing noticed.
 */
export const ACCOUNT_POSTS_TIMEOUT_SECS = 70
export const ACCOUNT_POSTS_WAIT_MS = 78_000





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
  /**
   * ENG-1133 — the WATCHED handle we queried to find this post, `@`-prefixed and lowercased. Differs
   * from {@link account} on a collab or repost: @lovinabudhabi's post found on @lovindubai's feed.
   * Absent on pseudo-posts built for text matching, which no account was queried for.
   */
  foundThrough?: string
  caption: string
  /** The permalink. Shown to an operator so a lead can be checked; never cited as a source. */
  postUrl: string
  postedAt: string | null
  /** `Image`, `Sidecar` (carousel) or `Video`, as the actor spells it. Null when it does not say. */
  postType: string | null
  /** Likes + comments where the actor reports them. A lead with traction is a stronger steer. */
  engagement: number | null
  /**
   * ENG-577 — likes ALONE, kept apart from {@link engagement}.
   *
   * The morning card only ever needed "has traction", so both numbers were summed on the way in and
   * the halves were unrecoverable. The moment an operator asks for the "most LIKED" posts, a sum of
   * likes and comments answers a question nobody asked: a post with 400 likes and 900 comments
   * outranks one with 1,000 likes on `engagement` and loses on this. Null means the actor did not
   * report the field — which is NOT zero, and must never be ranked as zero.
   */
  likes: number | null
  /** Comments alone, for the same reason. Null means not reported. */
  comments: number | null
  /**
   * ENG-598 (U4) — VIEWS, kept apart from every other number here.
   *
   * Added because Andre's trending bar has two halves — likes OR views (ENG-599; since 6 Oct 2026
   * "more than 500 likes or more than 5,000 views") — and a bar with two
   * halves cannot be measured from a shape that carries one. Without this the rule would have been
   * silently reduced to its likes half, and its own tests would have agreed.
   *
   * Null means the platform did not report it — which is NOT zero and must never be ranked as zero.
   * On Instagram it is `videoViewCount`, so a non-video post legitimately has none; on TikTok it is
   * `playCount` and is present on every row.
   */
  views: number | null
  /**
   * ENG-1033 — a video's length in seconds, when the platform reports it (`videoDuration` on
   * Instagram, `videoMeta.duration` on TikTok). Null for a still image, or when not reported — the
   * download step then measures the file. Optional so older fixtures stay valid.
   */
  durationSeconds?: number | null
}

function str(row: Record<string, unknown>, key: string): string | undefined {
  const value = row[key]
  // Trimmed, like `parseReelItem`'s copy. An untrimmed `"Sidecar\n"` renders a newline into the
  // middle of a chatter line, and an untrimmed url fails every later exact-match for no visible
  // reason.
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/**
 * A reported count, or null.
 *
 * ⚠ ENG-599 — a NEGATIVE value is Instagram saying it HID the count, not a count.
 *
 * Measured 2026-09-10: 5 of 334 posts across A47 News's real accounts came back with
 * `likesCount: -1` (on `@socialkandura`, `@thenationalnews.com` and two of The National's
 * sub-brands). Passed through as a number, -1 sorts BELOW a post with zero likes, silently fails
 * every traction bar, and would be rendered to a client as "-1 likes".
 *
 * Null is the honest reading and the one the rest of this file already gives a missing field: "the
 * platform did not report it", which is NOT zero and must never be ranked as zero.
 */
function num(row: Record<string, unknown>, key: string): number | null {
  const value = row[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value < 0 ? null : value
}

/**
 * One dataset row → one lead, or null.
 *
 * A row with no caption AND no permalink is dropped: there is nothing to steer on and nothing to
 * check it against. A row with a caption but no URL is also dropped — an operator who cannot open
 * the post cannot disagree with the lead, and an unverifiable lead is the kind that quietly becomes
 * treated as a fact.
 */
export function parseAccountPost(
  row: unknown,
  queriedAccount: string,
  captionChars: number = ACCOUNT_POST_CAPTION_CHARS,
): AccountPost | null {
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
    foundThrough: queriedAccount.toLowerCase(),
    caption: caption.slice(0, captionChars),
    postUrl,
    postedAt: str(r, 'timestamp') ?? str(r, 'takenAt') ?? null,
    postType: str(r, 'type') ?? str(r, 'productType') ?? null,
    engagement,
    likes,
    comments,
    // ENG-598 — absent on a still image, which is why this is `null` and not `0`.
    views: num(r, 'videoViewCount'),
    durationSeconds: num(r, 'videoDuration'),
  }
}

/** `@handle` → `handle`. The profile url is built from this. */
function bareHandle(handle: string): string {
  return handle.trim().replace(/^@+/, '').replace(/\/+$/, '').toLowerCase()
}

/**
 * ENG-577 — what one listing actually did, for a caller that has to tell a human.
 *
 * {@link listRecentPostsForAccount} collapses "the account posted nothing", "the account cannot be
 * read" and "we stopped listening" into one empty array, and that is RIGHT for the morning card: it
 * has nobody to tell, and one account's outage must not cost the morning its other accounts.
 *
 * An operator who ASKED about an account is owed the difference. "Nothing in the last 24 hours" and
 * "we could not read it" are different answers, and returning the second as the first is a false
 * claim about somebody's account — the same shape as `scan_trending`'s `uncorroborated` vs
 * `nothing_found`, which exists because reporting one as the other told operators a platform was
 * quiet when it was not. So the outcome is the real return type and the array is a wrapper over it.
 */
/**
 * ENG-599 — the shared, platform-blind shape for "what happened when we read one watched account".
 *
 * A narrower view of {@link AccountPostsOutcome} that the TikTok reader also returns, so the morning
 * can tell UNREAD from QUIET without knowing which platform an account lives on.
 *
 * The distinction is not academic. `@aljazeeraenglish` — 9.8M followers, posting minutes ago — is
 * unreadable by `apify/instagram-scraper`, reproducibly, in both of its modes. Flattened to `[]`
 * that account has been contributing nothing to A47's mornings while the screen said we were
 * reading it. Never report `unavailable` as "they posted nothing".
 */
export type WatchedReadStatus =
  | 'ok'
  | 'nothing_in_window'
  | 'unavailable'
  | 'indeterminate'
  | 'not_configured'
  | 'no_handle'

export interface WatchedReadOutcome {
  status: WatchedReadStatus
  posts: readonly AccountPost[]
  /** Why, when the status is one we owe a human an explanation for. */
  detail?: string
}

export type AccountPostsOutcome = Readonly<
  | { status: 'ok'; posts: AccountPost[]; windowHours: number }
  /** No Apify token in this environment. Nothing ran, nothing was charged. */
  | { status: 'not_configured'; posts: readonly []; windowHours: number }
  | { status: 'no_handle'; posts: readonly []; windowHours: number }
  /**
   * The run SUCCEEDED and returned nothing for the window.
   *
   * Still not proof the account was silent: a private, renamed or deleted account crawls clean and
   * empty too. Callers must say "no posts we could read", never "they posted nothing".
   */
  | { status: 'nothing_in_window'; posts: readonly []; windowHours: number }
  /** The run did not succeed. Never to be reported as the account having posted nothing. */
  | { status: 'unavailable'; posts: readonly []; windowHours: number; detail: string }
  /** We stopped listening before it resolved; it may have run and been charged. Escalated, not failed. */
  | { status: 'indeterminate'; posts: readonly []; windowHours: number; detail: string }
>

/**
 * Recent posts for one account. Never throws; `[]` covers every failure.
 *
 * Kept as the morning card's entry point precisely BECAUSE it flattens every failure — see
 * {@link AccountPostsOutcome} for why an operator-facing caller must use {@link readRecentPostsForAccount}
 * instead.
 *
 * @param handle `@handle` or `handle`
 * @param limit  posts wanted, clamped to {@link ACCOUNT_POSTS_MAX}
 * @param sink   ledger + alert target. Omit only where there is no workspace to bill.
 */
export async function listRecentPostsForAccount(
  input: Parameters<typeof readRecentPostsForAccount>[0],
  sink?: CostSink,
): Promise<AccountPost[]> {
  const outcome = await readRecentPostsForAccount(input, sink)
  return outcome.status === 'ok' ? outcome.posts : []
}

/**
 * The same read, with the outcome intact. See {@link AccountPostsOutcome}.
 *
 * Never throws either — a caller that must tell a human still must not take the turn down.
 */
export async function readRecentPostsForAccount(
  input: {
    handle: string
    limit: number
    now?: Date
    windowHours?: number
    /**
     * Daily Editorial (Andre, 6 Oct): the morning reads EVERY post an account made in the window, so
     * it lifts the agent tool's {@link ACCOUNT_POSTS_MAX} and spend cap for its own read only.
     */
    maxPosts?: number
    maxChargeUsd?: number
    /**
     * ENG-1524 — the knowledge shelf's pull reads the brand's OWN last posts to learn how it writes,
     * so it lifts the window's 48-hour ceiling and the 400-character caption clip for its read only.
     */
    maxWindowHours?: number
    captionChars?: number
    /** ENG-1617 — the ledger operation the read is written under (a morning clean-copy trace's counts toward its cap). */
    operation?: string
  },
  sink?: CostSink,
): Promise<AccountPostsOutcome> {
  const handle = bareHandle(input.handle)
  const requestedWindow = Math.max(
    1,
    Math.min(
      Math.round(input.windowHours ?? ACCOUNT_POSTS_WINDOW_HOURS),
      input.maxWindowHours ?? ACCOUNT_POSTS_WINDOW_HOURS,
    ),
  )
  if (!handle) return { status: 'no_handle', posts: [], windowHours: requestedWindow }
  if (!isApifyConfigured()) {
    return { status: 'not_configured', posts: [], windowHours: requestedWindow }
  }

  const limit = Math.max(1, Math.min(Math.round(input.limit), input.maxPosts ?? ACCOUNT_POSTS_MAX))
  // ENG-577 — the window is a caller's DURATION, still turned into a timestamp from our own clock.
  // The agent tool needs it because an operator asking for "the last 24 hours" must not be answered
  // out of a 48-hour pull and told it was 24. Clamped to the morning's ceiling in both directions so
  // no caller can widen past what the leads window was sized for. Omitted keeps the old behaviour
  // exactly, which is what `morning-pack-loader.ts` relies on.
  const windowHours = requestedWindow
  const since = new Date((input.now?.getTime() ?? Date.now()) - windowHours * 3_600_000)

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
        maxChargeUsd: input.maxChargeUsd ?? ACCOUNT_POSTS_MAX_CHARGE_USD,
      },
    )

    // Recorded BEFORE the rows are judged: a run that produced nothing usable still billed.
    await recordApifyCost(sink, run, input.operation ?? 'instagram_account_posts')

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
      return {
        status: 'indeterminate',
        posts: [],
        windowHours,
        detail: `the read ended in an unknown state (${run.status})`,
      }
    }

    if (run.status !== 'SUCCEEDED' || !run.datasetId) {
      console.warn('[instagram-account-posts] run did not succeed', {
        handle,
        status: run.status,
      })
      return {
        status: 'unavailable',
        posts: [],
        windowHours,
        detail: `the read did not complete (${run.status})`,
      }
    }

    const rows = await fetchDatasetItems(run.datasetId)
    const posts = rows
      .map((row) => parseAccountPost(row, `@${handle}`, input.captionChars))
      .filter((post): post is AccountPost => post !== null)
      .slice(0, limit)
    // A SUCCEEDED run with no rows is the one empty case we may attribute to the window rather than
    // to a fault — and even then only as "nothing we could read": see AccountPostsOutcome.
    return posts.length === 0
      ? { status: 'nothing_in_window', posts: [], windowHours }
      : { status: 'ok', posts, windowHours }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    console.warn('[instagram-account-posts] listing failed', { handle, error: detail })
    return { status: 'unavailable', posts: [], windowHours, detail }
  }
}
