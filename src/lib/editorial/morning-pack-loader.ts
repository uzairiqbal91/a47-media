import type { SupabaseClient } from '@supabase/supabase-js'
import { knowledgeBriefExcerpt, loadKnowledgeBrief, MORNING_BRIEF_EXCERPT_CHARS } from '@/lib/knowledge/brief-delivery'

import { APIFY_QUOTA_REASON, isApifyQuotaError, reportApifyQuotaExhausted } from '@/lib/ops/apify-quota'
import { loadWorkspaceBeat } from '@/lib/agent/workspace-beat-loader'
import { scanTrendingForWorkspace } from '@/lib/agent/scan-trending-service'
import {
  SCAN_PLATFORMS,
  SCAN_PLATFORM_SPECS,
  type ScanPlatform,
} from '@/lib/agent/scan-trending'
import { loadApprovedEditorialGuideline, loadBrandIdentity } from '@/lib/brand/brand-identity'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { generatedContentTitle } from '@/lib/content/article-title'
import { listFeedArticlesForWorkspace, listWorkspaceFeeds } from '@/lib/feed/workspace-feeds'
import { unreadableArticlePublisher } from '@/lib/feed/known-publishers'
import {
  listRecentPostsForAccount,
  readRecentPostsForAccount,
  type AccountPost,
  type WatchedReadOutcome,
} from '@/lib/ingest/instagram-account-posts'
import { readRecentTikTokPostsForAccount } from '@/lib/ingest/tiktok-account-posts'
import { clusterByStory, type StoryCluster } from './story-clusters'
import { applySocialOrigin, type OriginatedCandidate, type SocialAgreement, type UnreportedStory } from './social-origin'
import { dismissedFilter, listStoryDismissals } from './watched-story-dismissals'
import { headStartHours, listOpenLeads, recordLeads, resolveLeads, type HeadStart } from './watched-story-leads'
import { filterStoriesToBeat } from './watched-story-beat'
import { matchStoriesToPack } from './watched-story-match'
import { type CorroborationSearch } from './watch-list-corroboration'
import { aiSameStoryJudge, type SameStoryJudge } from './same-story-judge'
import { beatSearchQueries, pageKey, recentMorningsThin, searchTheBeat, type BeatSearchResult } from './beat-search'
import { exaWebSearch } from './second-search'
import { screenWatchListForNews } from './watch-list-news-screen'
import {
  SOCIAL_FIRST_SEARCH_POOL,
  SOCIAL_FIRST_STORY_CAP,
  sourceTheWatchList,
  withoutWatchListDuplicates,
  type SocialRankMode,
} from './social-first'
import { sameStoryReports, type SourceSearch } from './two-source-search'
import {
  aiOutletJudge,
  loadWorkspaceOutletTrust,
  OUTLET_JUDGE_TIMEOUT_MS,
  OUTLET_JUDGE_WORST_MS,
  supabaseOutletVerdictStore,
  type OutletJudge,
  type OutletVerdictStore,
} from './outlet-reputability'
import {
  isClearedFootageAccount,
  listRecentReelsForAccount,
  type CostSink,
  type InstagramReelCandidate,
} from '@/lib/clip-reel/fetch-instagram-clip'
import type { DailyPlanItemRow, EditorialRoutineRow } from '@/types/database'

import { inferBrandAudience, resolveBrandAudience, type BrandAudience } from './brand-audience'
import type { MorningFeedRead, MorningUnsearchedPlatform } from './morning-pack'
import { MORNING_TIMEOUT_MS } from './morning-prompt'
import {
  CANDIDATE_SUMMARY_CHARS,
  CANDIDATE_WINDOW_HOURS,
  FOOTAGE_CAPTION_CHARS,
  FOOTAGE_REELS_PER_ACCOUNT,
  FOOTAGE_TOTAL_BUDGET_MS,
  MAX_CANDIDATES,
  MAX_FOOTAGE_ACCOUNTS,
  WATCHED_ACCOUNTS_READ_PER_MORNING,
  WATCHED_POSTS_PER_ACCOUNT,
  WATCHED_POSTS_WINDOW_HOURS,
  WATCHED_READ_MAX_CHARGE_USD,
  TRENDING_MIN_LIKES,
  TRENDING_MIN_VIEWS,
  WATCHED_TOTAL_BUDGET_MS,
  RECENT_OUTPUT_DAYS,
  RECENT_PICK_DAYS,
  UAE_HOLIDAYS_2026,
  clearedAccountsOf,
  expandOffLimits,
  prefersClipReel,
  type MorningCalendar,
  type MorningCandidate,
  type MorningFootageCandidate,
  type MorningGuardrails,
  type MorningLead,
  type MorningFallbackReason,
  type MorningPack,
  type MorningSourceMode,
} from './morning-pack'
import { normalizeFootageHandle } from './footage-accounts'
import { loadVideoCandidates } from './video-candidates'
import { isWeekendInTz, maxPiecesForDay, resolveRoutineTimezone } from './time'
import { MORNING_ONLY_SCAN_PLATFORMS, TREND_SCAN_CREDITS, chargedScanPlatforms, clipReelsEnabled, type ClearedFootageAccount, type PlanScanSummary } from './types'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { loadWorkspaceLessons } from '@/lib/learning/lessons'

/**
 * ENG-2138 — a morning Instagram/TikTok scan gets 75 s, not the chat's 90 s: keywords (15 s), a 45 s
 * search and grouping (15 s) still fit, and the scans, footage (90 s) and the model (90 s) stay inside
 * the route's 300 s.
 */
const MORNING_SOCIAL_SCAN_MAX_MS = 75_000

/**
 * ENG-532 (ENG-529 U2) — the reads behind the morning pack. The NODE half.
 *
 * ⚠ NODE-ONLY, AND IT MUST STAY UNREACHABLE FROM ANY FILE NAMED `*prompt*`. It reaches
 * `workspace-beat-loader` (which pulls `undici`/`node:dns` through `loadBrandIdentity`) and the
 * scan service (`node:crypto`). `read-path-isolation.test.ts` walks the static import graph of
 * every protected read path — including comments, which it cannot distinguish from code — and this
 * chain lands in `src/lib/platform-learning`. The shapes and caps a prompt needs live in
 * `morning-pack.ts`; only database work belongs here.
 *
 * Nothing here throws for a MISSING input — a workspace with no guideline, no beat or no cleared
 * accounts is a normal workspace, and a morning that refused to run without them would refuse for
 * most clients. A feed read that FAILS outright does propagate, because a silent empty candidate
 * list is indistinguishable from a quiet day.
 */

/**
 * Footage candidates for the day — the ENG-535 seam, WIRED by ENG-557.
 *
 * ── What this was ──
 *
 * A stub returning `[]` with a `// TODO(ENG-535)`, written before the compositor landed. ENG-535
 * then merged and nothing came back to finish the sentence, so `listRecentReelsForAccount` shipped
 * working and was never called: every clip_reel the agent ever proposed was silently downgraded to
 * a carousel, and the cleared-accounts list a client fills in had never once been read.
 *
 * That is the shape a named seam is supposed to prevent and did not. The seam was right; nobody
 * came back.
 *
 * ── The contract, now kept ──
 *
 * At most {@link MAX_FOOTAGE_ACCOUNTS} handles, fetched in parallel, {@link FOOTAGE_TOTAL_BUDGET_MS}
 * for the lot, per-account failures tolerated (a dead handle must not cost the morning), and every
 * returned candidate re-checked against the routine's cleared list — `cleared` is what
 * `morning-validate.ts` reads to decide whether a proposed clip_reel may stand, so it has to answer
 * the same question the compositor's own gate will ask later, not a cached version of it.
 *
 * ── Cost ──
 *
 * Each polled account is one Apify actor run, metered per event, with the caps that already live in
 * `fetch-instagram-clip.ts`. Five accounts once a morning per client; the budget above is the
 * ceiling on the whole step and it gives up rather than delaying the card.
 */
/**
 * ENG-598 (U4) — one watched account's recent posts, from whichever platform it lives on.
 *
 * The ONE place a watched handle is matched to a vendor. Both readers share the `AccountPost`
 * return shape deliberately, so this is the only function in the morning path that knows a platform
 * exists — U5's traction bar and U6's cross-account ranking stay platform-blind, which is what the
 * epic requires of them.
 *
 * `?? 'instagram'` is the whole backward-compatibility story: every row written before ENG-598 has
 * no `platform` key and must keep going exactly where it always went.
 *
 * Exported for its own test rather than reached through `assembleMorningPack`: this is the seam
 * where a wrong answer is a billed vendor run returning a STRANGER'S posts under the same handle,
 * and a test that had to assemble a whole morning pack to reach it would be testing the pack.
 */
export async function readPostsForWatchedAccount(
  account: ClearedFootageAccount,
  sink: CostSink,
  /** ENG-1072 — a refresh reads only the hours since the last card. */
  windowHours: number = WATCHED_POSTS_WINDOW_HOURS,
): Promise<WatchedReadOutcome> {
  // Every post in the last 24 hours, up to the per-account ceiling (Andre, 6 Oct 2026).
  const input = {
    handle: account.handle,
    limit: WATCHED_POSTS_PER_ACCOUNT,
    maxPosts: WATCHED_POSTS_PER_ACCOUNT,
    windowHours,
  }
  // The spend cap is Instagram's only. The TikTok actor REFUSES a cap under $0.50
  // (`max-total-charge-usd-below-minimum`), so it keeps its own, which already sits at that floor.
  return (account.platform ?? 'instagram') === 'tiktok'
    ? readRecentTikTokPostsForAccount(input, sink)
    : readRecentPostsForAccount({ ...input, maxChargeUsd: WATCHED_READ_MAX_CHARGE_USD }, sink)
}

/**
 * ENG-599 — does this post have enough traction to be worth a client's morning?
 *
 * A FLOOR against noise, not a ranking; ENG-600 does the ordering. Both halves are measured
 * constants — see {@link TRENDING_MIN_LIKES} and {@link TRENDING_MIN_VIEWS} for the numbers and the
 * week they came from.
 *
 * A null count is NOT a zero and never clears the bar on its own — a post whose likes Instagram hid
 * has not demonstrated traction, it has merely declined to say. That is the same rule the parse
 * layer applies when it turns `-1` into null.
 */
export function clearsTrendingBar(post: AccountPost, scaledAt?: Date): boolean {
  const scale = scaledAt ? trendingBarScale(post, scaledAt) : 1
  // MORE THAN, not at least (Andre, 6 Oct 2026: "more than 500 likes or more than 5,000 views").
  if (post.likes !== null && post.likes > TRENDING_MIN_LIKES * scale) return true
  if (post.views !== null && post.views > TRENDING_MIN_VIEWS * scale) return true
  return false
}

/**
 * ENG-1072 — a refresh's bar, scaled to the post's age (Andre, 6 Oct 2026): the 24-hour bar, pro
 * rata, so a three-hour-old post needs 500 × 3/24 ≈ 63 likes. Counted from one hour, so a post from
 * ten minutes ago is not asked for almost nothing; a post with no time keeps the full bar.
 */
export function trendingBarScale(post: Pick<AccountPost, 'postedAt'>, now: Date): number {
  const at = post.postedAt ? Date.parse(post.postedAt) : Number.NaN
  if (!Number.isFinite(at)) return 1
  const hours = Math.max(1, (now.getTime() - at) / 3_600_000)
  return Math.min(1, hours / WATCHED_POSTS_WINDOW_HOURS)
}

/** ENG-1072 — the hours a refresh reads: since the last card, at least one, at most the day. */
export function refreshWindowHours(since: Date, now: Date): number {
  return Math.min(WATCHED_POSTS_WINDOW_HOURS, Math.max(1, Math.ceil((now.getTime() - since.getTime()) / 3_600_000)))
}

export async function loadFootageCandidates(
  _client: SupabaseClient,
  params: { routine: EditorialRoutineRow; accounts: ClearedFootageAccount[] },
): Promise<MorningFootageCandidate[]> {
  // ENG-557 — only the accounts whose clips we may actually USE. An account watched for story
  // ideas is not a licence, and fetching its reels here would spend an Apify run producing
  // candidates `resolveFootageForPick` will refuse at the clearance gate anyway.
  //
  // ENG-598 — and only INSTAGRAM ones. `listRecentReelsForAccount` runs an Instagram actor; a
  // TikTok row reaching it is a billed run against `instagram.com/<handle>`, which is a DIFFERENT
  // PERSON's account, whose reels would then be offered to this client as licensed footage. The
  // filter was on permissions alone and never on platform, which was inert only while 'instagram'
  // was the single value the schema admitted. Licensed TikTok footage is not a capability this
  // unit adds; scoping the filter is therefore the correct fix, not widening the reader.
  const licensed = params.accounts.filter(
    (account) => account.clips_allowed !== false
      && account.repost_videos !== false // ENG-1034 — switched off after a takedown
      && (account.platform ?? 'instagram') === 'instagram',
  )
  if (licensed.length === 0) return []

  const polled = licensed.slice(0, MAX_FOOTAGE_ACCOUNTS)

  // In parallel, individually caught, and capped by a REAL timer: §8's own rule is that a clip is
  // never worth the morning, so one dead handle must cost its own candidates and nothing else. The
  // guard here used to be a `Date.now()` comparison inside each callback — all of which run at the
  // same instant under `Promise.all`, so it could never fire. See {@link withCap}.
  const perAccount = await withCap(
    polled.map(async (account) => {
      try {
        const reels = await listRecentReelsForAccount({
          handle: account.handle,
          limit: FOOTAGE_REELS_PER_ACCOUNT,
        })
        return reels.map((reel: InstagramReelCandidate) => ({
          id: reel.postUrl,
          account: normalizeFootageHandle(account.handle).replace(/^@/, ''),
          caption: (reel.caption ?? '').trim().slice(0, FOOTAGE_CAPTION_CHARS),
          postedAt: reel.postedAt ?? null,
          postUrl: reel.postUrl,
          // Re-checked against the routine's list rather than trusted from the loop above: this is
          // the field `morning-validate.ts` reads to decide whether a clip_reel may stand, and it
          // must answer the same question the compositor's gate will ask later.
          cleared: isClearedFootageAccount(params.routine.cleared_footage_accounts as never, account.handle),
        }))
      } catch (error) {
        console.error('[morning-pack] footage listing failed', {
          handle: account.handle,
          error: (error as Error).message,
        })
        return []
      }
    }),
    FOOTAGE_TOTAL_BUDGET_MS,
  )

  return perAccount.flat()
}

export interface AssembleMorningPackInput {
  routine: EditorialRoutineRow
  planDate: string
  now: Date
  /** The plan's `id` and `attempt`, so each scan charges once per attempt and not once per retry. */
  planId: string
  attempt: number
  /** Test seam. `search` replaces the Tavily call behind the watch-list corroboration. */
  deps?: { search?: CorroborationSearch }
  /**
   * ENG-1025 — the morning's reads and writes, swappable so the replay can plan a PAST morning with
   * only what existed then and write nothing. Every field defaults to the live behaviour.
   */
  io?: MorningIo
  /**
   * ENG-1072 — a refresh of today's card: read only the watched posts since `since` (the last card),
   * with the age-scaled bar, offer only those, and charge its scans under its own key (`key` is the
   * instant this refresh took the card's lock — unique per refresh, even one that crashed before it
   * recorded anything), never the morning's: a shared key would skip the charge and mint a refund.
   */
  refresh?: { since: Date; key: string }
  /**
   * ENG-1141 — the morning run every paid read and search here is charged to; its `onCost` hears
   * each recorded figure so the run can total its own vendor spend.
   */
  attribution?: CostAttribution
}

export interface MorningIo {
  /** Replay: read feed articles only up to `now` (published AND ingested before it). */
  asOf?: boolean
  /** Replay: the watched-account read, already sliced to the 48 hours before `now`. */
  readWatchedPosts?: (account: ClearedFootageAccount, sink: CostSink) => Promise<WatchedReadOutcome>
  /** `false` skips the X/Reddit trending scans (the replay cannot rebuild past trending). */
  scans?: boolean
  /** The two-source search; defaults to Tavily. */
  search?: SourceSearch
  /** The second search engine beside it; defaults to Exa (`second-search.ts`), `null` turns it off. */
  secondSearch?: SourceSearch | null
  /** A replay drops search results with no date, which cannot prove they predate the morning. */
  requireDatedBefore?: boolean
  outletStore?: OutletVerdictStore
  outletJudge?: OutletJudge
  /** ENG-1070 — the AI same-event check; defaults to the live one. */
  sameStory?: SameStoryJudge
  /** ENG-1070 — this workspace's own site decisions; defaults to reading `editorial_outlet_trust`. */
  workspaceTrust?: ReadonlyMap<string, boolean>
  rankMode?: SocialRankMode
  /** `false` keeps `watched_story_leads` untouched (replay). */
  recordLeads?: boolean
  /**
   * ENG-1353 — the beat news search after a thin streak (`beat-search.ts`). `false` turns it off;
   * a replay (`asOf`) and a refresh never run it.
   */
  beatSearch?: boolean
  /** `false` reads no open leads (replay: today's table knows how they ended). */
  openLeads?: boolean
  /** `false` lists no footage (replay: a live Apify read of today's reels, and carousels need none). */
  footage?: boolean
  /** ENG-1033 — `false` skips the video candidates (and their brand-fit screen). */
  videos?: boolean
  /**
   * Replay: the repeat gate's evidence. A replayed morning must see the REPLAY's own earlier picks,
   * not the cards that actually ran — or the new design repeats yesterday's story and is judged for it.
   */
  recentPicks?: string[]
  recentOutput?: string[]
  /** ENG-1504 — `false` skips reading the brand's own Instagram (replay; tests inject their own lines). */
  ownPosts?: false | string[]
}

/**
 * The two-source check's own worst case (ENG-1025): ceil(stories / pool) rounds of Tavily's 8 s
 * timeout, then the one outlet-judge call. The second engine (`second-search.ts`) searches in the
 * same round under the same 8 s timeout, so it adds nothing here.
 */
export const CORROBORATION_WORST_MS =
  Math.ceil(SOCIAL_FIRST_STORY_CAP / SOCIAL_FIRST_SEARCH_POOL) * 8_000 + OUTLET_JUDGE_WORST_MS

/**
 * ENG-1025 — the post-model two-source gate's worst case: its searches run in one round (at most
 * picks + backups, `TWO_SOURCE_GATE_POOL` at a time), then one outlet-judge call. It runs AFTER the
 * model, inside the same sweep, so the budget below reserves it too.
 */
export const TWO_SOURCE_GATE_WORST_MS = 8_000 + OUTLET_JUDGE_TIMEOUT_MS

/**
 * ENG-643 — the web search runs only while ONE model attempt still fits after it.
 *
 * The first rule (2026-09-14) was 75 s: keep the pack inside its 100 s allowance. On A47 News's
 * first real morning (2026-09-15) the pack reached the judges at 114 s — two of ten watched
 * accounts hung to the read's 85 s cap — so the search was skipped and twenty-one watch-list stories
 * went unchecked: the check never ran for the one production client. Re-derived from what has to
 * come AFTER it: the sweep's 285 s, less one model attempt (`MORNING_TIMEOUT_MS`), less the search
 * itself, less a margin — 161 s. The second, schema-repair attempt is not reserved: since #941 no
 * run has needed one (0 of 8 on 09-14/15), and a pack past 105 s could not have afforded it anyway.
 * The card without the search is still the card every morning had before U5.
 */
export const CORROBORATION_SKIP_AFTER_MS =
  285_000 - MORNING_TIMEOUT_MS - CORROBORATION_WORST_MS - TWO_SOURCE_GATE_WORST_MS - 10_000

/** ENG-1025 — the most watch-list stories one morning's judges are shown (each caps at 120). */
export const WATCH_STORIES_JUDGED = 100

/** Read everything the day's decision may rest on. See the file docblock for the posture. */
export async function assembleMorningPack(
  client: SupabaseClient,
  input: AssembleMorningPackInput,
): Promise<MorningPack> {
  const { routine, planDate, now, planId, attempt } = input
  const startedAt = Date.now()
  const sinceIso = new Date(now.getTime() - CANDIDATE_WINDOW_HOURS * 3_600_000).toISOString()

  const [feeds, articles, beat, guardrails, regulated, audience, brief, topicLessons] = await Promise.all([
    // Read alongside the articles rather than derived from them: `listFeedArticlesForWorkspace`
    // reads the same small table internally, but only returns the ARTICLES. The feed rows are what
    // carry `last_fetch_status`, and without them "nothing came back" cannot be told apart from
    // "nothing could be read". One extra read of a per-workspace table once a morning is the
    // cheapest way to keep those two answers distinguishable.
    listWorkspaceFeeds(client, routine.client_workspace_id),
    listFeedArticlesForWorkspace(client, {
      workspaceId: routine.client_workspace_id,
      sinceIso,
      limit: MAX_CANDIDATES,
      ...(input.io?.asOf ? { untilIso: now.toISOString() } : {}),
    }),
    loadWorkspaceBeat(routine.client_workspace_id, client),
    readGuidelineGuardrails(client, routine.client_workspace_id),
    isRegulatedWorkspace(client, routine.client_workspace_id).catch(() => {
      // A failed compliance read is treated as REGULATED. The direction matters: guessing
      // "unregulated" would propose a video that the publish gate refuses hours later, with the
      // fetch and the compose already paid for.
      console.error('[morning-pack] regulated lookup failed; assuming regulated', {
        workspaceId: routine.client_workspace_id,
      })
      return true
    }),
    readBrandAudience(client, routine),
    // ENG-1527 — never throws: a failed read is no excerpt, never a failed morning.
    loadKnowledgeBrief(client, routine.client_workspace_id),
    readTopicLessons(client, routine.client_workspace_id),
  ])

  /**
   * ⚠ A candidate's `publisher` is the feed's NAME, resolved here, once.
   *
   * `feed_articles.source` is the feed SLUG — `gulfnews-com-stories-rss`,
   * `thenationalnews-com-arc-outboundfeeds-rss-category-aca8169e`. Found on production 2026-09-11
   * (ENG-613): the slug reached every SOURCES chip on every card, on every workspace, because the
   * candidate carried it and four readers downstream (the chip, the prompt's candidate block, the
   * head-start credit, the reel's source name) each trusted it as a name. Resolving at the one
   * place the candidate is built means no renderer has to know the column was ever a slug.
   *
   * Looked up across ALL of the workspace's feeds, not only the enabled ones: an article read two
   * days ago from a feed disabled since still names its publication. Falls back to the slug rather
   * than to 'unknown' — an ugly name beats an unattributed source.
   */
  const feedNameBySlug = new Map(feeds.map((feed) => [feed.source_slug, feed.name]))
  const usableArticles = articles.filter((article) => article.source_url && article.title)
  const numbered: MorningCandidate[] = usableArticles
    .map((article, index) => ({
      id: `c${index + 1}`,
      title: article.title ?? '',
      summary: (article.summary ?? '').trim().slice(0, CANDIDATE_SUMMARY_CHARS),
      publisher: (article.source && feedNameBySlug.get(article.source)) || article.source || 'unknown',
      url: article.source_url ?? '',
      tier: article.tier ?? 'unknown',
      publishedAt: article.published_at,
      feedArticleId: article.id,
    }))
  /**
   * ENG-999 — a story whose article we cannot open never becomes a candidate.
   *
   * A scheduled piece researches EXACTLY its planned source URLs, and a pinned read that fails is
   * terminal — so an FT pick was a piece that could only die at 11:00 (andre-trungphan,
   * 2026-10-01), and the planner had no way to know. The same story from a paper we can read is its
   * own candidate and stays, so THAT is the readable source the piece is made from; a story only a
   * paywalled paper carries is skipped. Never re-sourced by a search: that would widen a scheduled
   * run past what was planned.
   *
   * Left out BEFORE the watch-list matchers, so a story's agreement and head-start credit land on
   * the readable copy rather than on one that is then thrown away. A watched story only the FT
   * carries therefore reaches the corroboration search like any unreported story, which names the
   * FT as having reported it without making it a pick (`watch-list-corroboration.ts`).
   *
   * Numbered BEFORE the filter: ids stay stable and the corroborated candidates' numbering, which
   * starts after the last id, cannot collide with one.
   */
  const candidates = numbered.filter((candidate) => !unreadableArticlePublisher(candidate.url))
  const unreadableLeftOut = numbered.length - candidates.length

  const enabledFeeds = feeds.filter((feed) => feed.enabled)
  const feedHealth = {
    enabled: enabledFeeds.length,
    failing: enabledFeeds.filter((feed) => (feed.last_fetch_status ?? '').startsWith('failed'))
      .length,
  }

  // ENG-556 — what each feed actually contributed. Counted from the articles already in hand, so
  // this costs no extra read; built from the FEED list rather than the article list so a feed that
  // returned nothing still appears as 0. A missing row explains nothing; a zero explains a lot.
  const articlesPerSlug = new Map<string, number>()
  for (const article of articles) {
    // `source` is nullable on the row. A story with no source cannot be attributed to a feed, so it
    // is left out of the per-feed counts rather than invented into one.
    if (!article.source) continue
    articlesPerSlug.set(article.source, (articlesPerSlug.get(article.source) ?? 0) + 1)
  }
  // ENG-999 — of those, the ones left out above because their articles cannot be opened. Counted
  // from the SAME usable rows the candidates were built from, so the per-feed numbers add up to the
  // total the receipt states.
  const unreadablePerSlug = new Map<string, number>()
  for (const article of usableArticles) {
    if (!article.source || !unreadableArticlePublisher(article.source_url ?? '')) continue
    unreadablePerSlug.set(article.source, (unreadablePerSlug.get(article.source) ?? 0) + 1)
  }
  const feedsRead: MorningFeedRead[] = enabledFeeds.map((feed) => {
    const unreadableArticles = unreadablePerSlug.get(feed.source_slug) ?? 0
    return {
      name: feed.name,
      slug: feed.source_slug,
      articles: articlesPerSlug.get(feed.source_slug) ?? 0,
      status: feed.last_fetch_status ?? null,
      ...(unreadableArticles > 0 ? { unreadableArticles } : {}),
    }
  })
  // ⚠ Derived from the RAW read, not from `candidates`: the candidate list drops rows with no url
  // or title, so deriving it there would let the receipt name a count as "its ceiling" that is
  // several below the actual ceiling. The two halves of that sentence have to come from one array.
  const candidatesCapped = articles.length >= MAX_CANDIDATES

  const scans = input.io?.scans === false
    ? { leads: [], summaries: [], creditsCharged: 0 }
    : await runScans(client, { routine, planId, attempt, refreshKey: input.refresh?.key, attribution: input.attribution })
  const unsearchedPlatforms = describeUnsearchedPlatforms(routine.scan_platforms ?? [])

  const clearedAccounts = clearedAccountsOf(routine)

  // Every Apify run the watched step makes is billed to the routine's OWNER, the same publisher
  // account the scans charge. There is no acting human in a cron.
  const sink: CostSink = {
    service: client,
    workspaceId: routine.client_workspace_id,
    actorUserId: routine.owner_user_id,
    ...(input.attribution?.runId ? { runId: input.attribution.runId } : {}),
    ...(input.attribution?.onCost ? { onCost: input.attribution.onCost } : {}),
  }

  // ENG-558 — the watched accounts are read ALONGSIDE the footage fetch, not after it. The two
  // filter the same list on different ticks and neither depends on the other's result, so running
  // them in series would add a minute to every morning for no reason.
  const beatSearchAllowed = input.io?.beatSearch !== false && !input.io?.asOf && !input.refresh
  const [recentOutput, recentPicks, footage, watched, dismissals, openLeads, thinStreak] = await Promise.all([
    input.io?.recentOutput
      ? Promise.resolve(input.io.recentOutput)
      : Promise.all([
        readRecentOutput(client, routine.client_workspace_id, now, input.io?.asOf),
        // ENG-1504 (D2) — what the brand posted itself (Canva, by hand), so yesterday's story is not
        // planned again when it was never made here. Not on a replay or a refresh.
        Array.isArray(input.io?.ownPosts)
          ? Promise.resolve(input.io.ownPosts)
          : input.io?.ownPosts === false || input.io?.asOf || input.refresh ? Promise.resolve([]) : readOwnRecentPosts(client, routine.client_workspace_id, sink),
      ]).then(([made, posted]) => [...made, ...posted]),
    input.io?.recentPicks ? Promise.resolve(input.io.recentPicks) : readRecentPicks(client, routine.client_workspace_id, now, input.io?.asOf),
    input.io?.footage === false ? Promise.resolve([]) : loadFootageCandidates(client, { routine, accounts: clearedAccounts ?? [] }),
    loadWatchedAccountLeads(
      clearedAccounts,
      sink,
      input.io?.readWatchedPosts
        ?? (input.refresh
          ? (account, accountSink) => readPostsForWatchedAccount(account, accountSink, refreshWindowHours(input.refresh!.since, now))
          : undefined),
      input.refresh ? { since: input.refresh.since, now } : undefined,
    ),
    listStoryDismissals(client, routine.client_workspace_id, input.io?.asOf ? now : undefined),
    input.io?.openLeads === false ? Promise.resolve([]) : listOpenLeads(client, routine.client_workspace_id, now),
    beatSearchAllowed ? recentMorningsThin(client, routine.id, planDate) : Promise.resolve(false),
  ])

  const { timezone } = resolveRoutineTimezone(routine)
  const calendar: MorningCalendar = {
    planDate,
    weekday: new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: timezone }).format(now),
    isWeekend: isWeekendInTz(routine, now),
    holidayNote: UAE_HOLIDAYS_2026[planDate] ?? null,
  }

  /**
   * ENG-601 (U7) — the inversion. Social decides what MATTERS; news decides what is PUBLISHABLE.
   *
   * A story the watch list agrees on is matched against the feed's articles. A match annotates the
   * article with who was talking about it and keeps the article's citability.
   *
   * ENG-606 (U10) — a story that matches NOTHING no longer becomes a candidate. It comes back
   * separately and the card renders it, because as a candidate the model refused every one of them
   * on gate G2 and the client was shown a blank day over three Deadline exclusives.
   */
  const originated = applySocialOrigin(watched.clusters, candidates)

  /**
   * ENG-606 (U10) — a story the client dismissed does not come back tomorrow.
   *
   * ⚠ This is the half that makes dismiss mean anything. The watched-account read covers the last
   * 24 hours, so this morning's post is still in range at the next run and the story is
   * re-detected — usually under a DIFFERENT lead post, because a post gains engagement overnight
   * and `clusterByStory` leads with the biggest. Matching on the permalink alone would hand the
   * client back the story they put aside, which is the complaint again.
   *
   * `dismissedFilter` therefore matches on `sameStory` as well as on the url — ENG-600's matcher,
   * reused rather than re-invented.
   */
  /**
   * ENG-1025 — with 25 watched accounts a morning holds ~140 stories (measured on the replay, 5 Oct),
   * past the 120-story limit of each small judge after this — and a judge over its limit SKIPS and
   * keeps everything, so the beat filter, the meaning match and the news screen all silently stopped.
   * The judges see the strongest {@link WATCH_STORIES_JUDGED} instead (most accounts first, then
   * engagement); the quiet tail — one account, low traction — is what is left out, and said so.
   */
  const allOnBeat = dismissedFilter(originated.unreported, dismissals)
  const onBeat = [...allOnBeat]
    .sort((a, b) => b.accounts.length - a.accounts.length || (b.topEngagement ?? -1) - (a.topEngagement ?? -1))
    .slice(0, WATCH_STORIES_JUDGED)
  if (allOnBeat.length > onBeat.length) {
    watched.summary.note = [watched.summary.note, `${allOnBeat.length - onBeat.length} quieter story(ies) left out`]
      .filter(Boolean)
      .join('; ')
  }

  /**
   * ENG-599's deferred half — a story that is not this newsroom's subject does not reach the card.
   *
   * The original deferral said the morning's own model already judges leads against the beat, so a
   * second pass would duplicate it. ENG-606 made that FALSE for these stories specifically: they no
   * longer reach the model at all — that was the whole point, because as candidates gate G2 refused
   * every one. So the section renders raw watch-list output, ranked by agreement and by nothing
   * else, and measured on THR's real leads that is 24% off-beat on the tightest possible watch
   * list.
   *
   * ⚠ Fails OPEN, and the count is reported rather than hidden. See `watched-story-beat.ts`.
   *
   * ENG-643 (U5, step 1) — beside it, the same shape of call asks a second question of the same
   * stories: is this the same EVENT as a headline already in the pack? The word match above missed
   * eight derby posts against a Guardian match report on 2026-09-14; the press had the story and
   * the card said nobody did. Both judges run together — neither waits on the other — and only a
   * story the beat judge KEPT can take a match. See `watched-story-match.ts`.
   */
  const [beatFiltered, meaning] = await Promise.all([
    filterStoriesToBeat(onBeat, beat),
    matchStoriesToPack(onBeat, originated.candidates),
  ])
  const reported = reportedByMeaning(onBeat, beatFiltered.kept, meaning.matched, originated.candidates, now)
  const unreportedSocial = beatFiltered.kept.filter((story) => !reported.stories.has(story))

  // ENG-599 — "your accounts were busy, just about other things". The requirement behind the count,
  // stated in the same sentence as the other two ways a morning can come back thin.
  if (beatFiltered.droppedCount > 0) {
    watched.summary.note = [
      watched.summary.note,
      `${beatFiltered.droppedCount} story(ies) were about something else`,
    ]
      .filter(Boolean)
      .join('; ')
  }
  if (reported.stories.size > 0) {
    watched.summary.note = [
      watched.summary.note,
      `${reported.stories.size} story(ies) matched a story the press had`,
    ]
      .filter(Boolean)
      .join('; ')
  }

  /**
   * ENG-606 step 4 — the payoff. A story this watch list had days ago, now carried by a paper the
   * client reads, becomes an ordinary makeable piece and says so.
   *
   * Matched against the FEED candidates rather than today's stories: the whole point is that a
   * news article now exists. `sameStory` again — the same matcher that grouped the posts and
   * matched the story to an article in the first place.
   *
   * ⚠ The leads are CLOSED after the plan row is written, not here. See `closeResolvedLeads`.
   *
   * The credit's `publisher` is the feed's NAME because the candidate's already is — see
   * `feedNameBySlug` where the candidates are built. A per-renderer lookup used to live here; it
   * fixed this one sentence on 2026-09-11 and left the SOURCES chip reading the slug (ENG-613).
   */
  /**
   * ENG-643 (U5, step 2) — the web proves it. For the on-beat stories still unreported after both
   * matchers, one news search each; an article from one of the client's OWN publications becomes a
   * candidate, any other outlet's is shown on the story. Skipped outright when the pack has already
   * spent most of its allowance — a late search is a search that gets the whole card killed at the
   * route's ceiling, and a card without it is the card every morning had until today.
   */
  /**
   * ENG-1025 — the watch list leads. Promos, ads and mood posts are screened out first; then the
   * top stories (and the feed articles the watch list agreed with) are searched for TWO separate
   * reputable outlets. Two → a `watch_list` candidate carrying both; fewer → the story stays under
   * "Breaking on your watch list", or stays an ordinary feed article.
   *
   * Replaces ENG-643's one-outlet corroboration, which accepted only the client's own feeds or the
   * catalogue and kept the FIRST match. Same time rule: skipped when the pack has spent its
   * allowance, so one slow morning cannot cost the model its turn.
   */
  const screened = await screenWatchListForNews(unreportedSocial)
  if (screened.droppedCount > 0) {
    watched.summary.note = [watched.summary.note, `${screened.droppedCount} post(s) were not news`]
      .filter(Boolean)
      .join('; ')
  }
  const feedWithAgreement: OriginatedCandidate[] = originated.candidates.map((candidate) => {
    const byMeaning = reported.byCandidate.get(candidate.id)
    return byMeaning && !candidate.agreement ? { ...candidate, agreement: byMeaning.agreement } : candidate
  })
  const searchesFit = Date.now() - startedAt <= CORROBORATION_SKIP_AFTER_MS
  const beatQueries = thinStreak && searchesFit ? beatSearchQueries(beat, scans.leads) : []
  const outlets = searchesFit
    ? {
      feeds,
      store: input.io?.outletStore ?? supabaseOutletVerdictStore(client),
      judge: input.io?.outletJudge ?? aiOutletJudge(),
      workspaceTrust: input.io?.workspaceTrust ?? await loadWorkspaceOutletTrust(client, routine.client_workspace_id),
    }
    : null
  // ENG-1353 — the beat news search runs BESIDE the two-source check, so it costs the morning no
  // extra round. It only runs for a workspace whose recent mornings were thin (`beat-search.ts`).
  const [sourcing, beatFound] = await Promise.all([
    outlets
      ? sourceTheWatchList({
        stories: screened.kept,
        feedCandidates: feedWithAgreement,
        leads: scans.leads,
        now,
        nextCandidateNumber: numbered.length + 1,
        rankMode: input.io?.rankMode ?? 'engagement_boost',
        two: {
          now,
          search: input.io?.search ?? input.deps?.search,
          secondSearch: input.io?.secondSearch === null ? undefined : input.io?.secondSearch ?? exaWebSearch,
          requireDatedBefore: input.io?.requireDatedBefore,
          outlets,
          sameStory: input.io?.sameStory ?? aiSameStoryJudge(),
          ...(input.attribution ? { attribution: input.attribution } : {}),
        },
      })
      : Promise.resolve(null),
    outlets && beatQueries.length > 0
      ? searchTheBeat({
        queries: beatQueries,
        existing: feedWithAgreement,
        now,
        outlets,
        search: input.io?.search ?? input.deps?.search,
        ...(input.attribution ? { attribution: input.attribution } : {}),
      }).catch((error): BeatSearchResult | null => {
        // A failed beat search leaves the morning it would have had without one.
        console.error('[morning-pack] beat news search failed', {
          workspaceId: routine.client_workspace_id,
          error: (error as Error).message,
        })
        return null
      })
      : Promise.resolve(null),
  ])
  if (sourcing === null) {
    console.warn('[morning-pack] two-source check skipped — pack allowance nearly spent', {
      workspaceId: routine.client_workspace_id,
      elapsedMs: Date.now() - startedAt,
    })
  }
  const watchCandidates = sourcing?.watchCandidates ?? []
  const feedSide = sourcing?.feedCandidates ?? feedWithAgreement
  const stillUnreported = sourcing?.stillUnreported ?? screened.kept

  // ENG-1025 follow-up — the feed copies of watch-list stories are left out BEFORE leads resolve, so a
  // lead that matched the feed copy credits the watch-list copy the model will actually see.
  const watchSide = [...watchCandidates, ...feedSide.filter((c) => c.origin === 'watch_list')]
  const feedOnly = feedSide.filter((c) => c.origin !== 'watch_list')
  const feedKept = withoutWatchListDuplicates(feedOnly, watchSide)
  // ENG-1353 — the beat search's articles, numbered after the watch list's new candidates, less any
  // that turned out to be a story the watch list now carries. Built before the leads resolve, so a
  // lead one of them now covers is closed and credited like any other.
  const watchTexts = watchSide.map((c) => ({ title: c.title, summary: c.summary }))
  const watchPages = new Set(watchSide.flatMap((c) => [c.url, ...(c.sources ?? []).map((source) => source.url)]).map(pageKey))
  let nextNumber = numbered.length + 1 + watchCandidates.length
  const beatKept: OriginatedCandidate[] = (beatFound?.candidates ?? [])
    .filter((c) => !watchPages.has(pageKey(c.url)) && sameStoryReports(`${c.title} ${c.summary}`, watchTexts).length === 0)
    .map((c) => ({ ...c, id: `c${nextNumber++}` }))
  const resolvedLeads = resolveLeads(openLeads, [...watchSide, ...beatKept, ...feedKept], now)
  const headStarts = new Map(resolvedLeads.map((r) => [r.candidateId, r.headStart]))

  if (input.io?.recordLeads !== false) {
    await recordLeads(client, {
      workspaceId: routine.client_workspace_id,
      stories: stillUnreported,
      openLeads,
      now,
    })
  }

  // A lead from a previous morning knows when WE first saw the story; a meaning match today knows
  // only the post's own time. The lead's credit is the better-founded one when both exist.
  const withHeadStart = (candidate: OriginatedCandidate): OriginatedCandidate => {
    const headStart = headStarts.get(candidate.id)
      ?? candidate.headStart
      ?? reported.byCandidate.get(candidate.id)?.headStart
    return headStart ? { ...candidate, headStart } : candidate
  }
  const watchList = watchSide.map(withHeadStart)
  const fromBeatSearch = beatKept.map(withHeadStart)
  // ENG-1025 follow-up (6 Oct) — a feed article that is the SAME story as a watch-list candidate is
  // left out, so the watch-list copy is the only one the model can keep. On A47 News's first
  // social-first morning the model rejected the watch-list "Golden Visas for teachers" as a duplicate
  // of the Khaleej Times feed copy and made the feed copy a backup: the safety net won over the lead.
  const fromFeeds = feedKept.map(withHeadStart)
  const feedDuplicates = feedOnly.length - fromFeeds.length
  if (feedDuplicates > 0 && sourcing?.summary) {
    sourcing.summary.note = [sourcing.summary.note, `${feedDuplicates} feed ${feedDuplicates === 1 ? 'copy' : 'copies'} of watch-list stories left out`]
      .filter(Boolean)
      .join('; ')
  }
  const { sourceMode, fallbackReason } = morningSourceMode(watched, watchList.length, sourcing === null)

  // ENG-1033 — the day's trending videos, from the posts the watch list already returned (no second
  // read). Only for a client who wants reels and can publish video, and only once reposts are on.
  // Not on a refresh: a refreshed card offers stories, and a screen there would be paid for and unread.
  const wantsVideo = clipReelsEnabled() && !regulated && prefersClipReel(routine) && input.io?.videos !== false && !input.refresh
  const video = wantsVideo
    ? await loadVideoCandidates({
        posts: watched.readPosts,
        accounts: clearedAccounts,
        readHandles: watched.readHandles,
        guardrails: { brandName: 'this news brand', beat, audience: audience.label, offLimits: expandOffLimits(routine.off_limits) },
        deps: { service: client, workspaceId: routine.client_workspace_id, actorUserId: routine.owner_user_id },
        // ENG-1032 review — not here: a 12 s call inside pack assembly is time the carousel morning
        // never budgeted, paid even on days no video can be chosen. The video check after the
        // carousels (`morning-videos.ts`) applies the same gates and more.
        screen: false,
      })
    : null

  return {
    routineId: routine.id,
    workspaceId: routine.client_workspace_id,
    audience,
    sourceMode,
    ...(fallbackReason ? { fallbackReason } : {}),
    // ⚠ FIRST. The prompt's candidate block is cut from the END when it is over budget, and a full
    // feed pack fills it; appended, the watch-list stories would be exactly the ones dropped.
    // ENG-1072 — a refresh offers only what the watch list posted since the last card: the feeds'
    // articles were the morning's to offer, and re-offering them would make "nothing new" impossible.
    // ENG-1353 — the beat search's articles BEFORE the feeds, for the same reason: on a thin streak
    // they are what the feeds were missing, and the feeds alone fill the block.
    candidates: input.refresh ? [...watchList] : [...watchList, ...fromBeatSearch, ...fromFeeds],
    unreportedSocial: stillUnreported,
    storiesMatchedByMeaning: reported.stories.size,
    corroboratedCount: watchList.length,
    unreadableLeftOut,
    resolvedLeads,
    feedsRead,
    unsearchedPlatforms,
    candidatesCapped,
    // Trending topics first, then what the watched accounts posted. One list because they are the
    // same KIND of thing — chatter that may steer a pick and may never be its source — and the
    // prompt, the validator and `SOCIAL_HOST_SUFFIXES` already treat that kind correctly.
    leads: [...scans.leads, ...watched.leads],
    footage,
    videoCandidates: video?.candidates ?? [],
    videoRead: video?.summary ?? null,
    recentOutput,
    recentPicks,
    calendar,
    guardrails: {
      beat,
      ...guardrails,
      offLimits: expandOffLimits(routine.off_limits),
      regulated,
      knowledge: brief.ok && brief.body ? knowledgeBriefExcerpt(brief.body, MORNING_BRIEF_EXCERPT_CHARS) : null,
      topicLessons,
    },
    scanSummaries: [
      ...scans.summaries,
      watched.summary,
      ...(sourcing?.summary ? [sourcing.summary] : []),
      ...(beatFound ? [beatFound.summary] : []),
    ],
    maxPieces: maxPiecesForDay(routine, now),
    videoAllowed: !regulated,
    // ENG-561 — the client's own reel preference, read for the first time. See MorningPack.
    preferClipReel: prefersClipReel(routine),
    feedHealth,
    creditsCharged: scans.creditsCharged,
    // Counted, not `scanSummaries.length`: the watched step files a summary even when it made no
    // vendor call at all, and one of the two is a spend record.
    vendorCalls: scans.summaries.length + watched.vendorCalls + (sourcing?.searched ?? 0) + (beatFound?.searched ?? 0),
  }
}

interface ScanOutcome {
  leads: MorningLead[]
  summaries: PlanScanSummary[]
  creditsCharged: number
}

/**
 * One charged scan per configured platform, SEQUENTIALLY.
 *
 * Sequential rather than parallel on purpose: each is a live search of up to two minutes billed to
 * the same account, and two in flight makes an "insufficient credits" answer arrive after the
 * second has already spent. A failure is recorded and the morning continues — a dead platform is
 * not a dead day.
 */
/** ENG-1369 — Instagram and TikTok topics a morning offers the planner, each (its strongest). */
const MORNING_SOCIAL_TOPICS = 3

async function runScans(
  client: SupabaseClient,
  params: { routine: EditorialRoutineRow; planId: string; attempt: number; refreshKey?: string; attribution?: CostAttribution },
): Promise<ScanOutcome> {
  const { routine, planId, attempt, refreshKey } = params
  const leads: MorningLead[] = []
  const summaries: PlanScanSummary[] = []
  let creditsCharged = 0

  // ENG-1369 (Andre, 20 Oct: no price change) — a refresh is charged per scan: it scans X and Reddit
  // alone, as before; Instagram and TikTok are the morning's own.
  const platforms = refreshKey ? chargedScanPlatforms(routine.scan_platforms ?? []) : routine.scan_platforms ?? []
  const scanOne = async (platform: string): Promise<{ summary: PlanScanSummary; leads: MorningLead[]; charged: boolean }> => {
    const outcome = await scanTrendingForWorkspace(client, {
      workspaceId: routine.client_workspace_id,
      // The routine's owner is who the run acts as. ENG-1144: the charge goes to whoever pays for the
      // workspace (its client account), and the morning's own scans are inside the morning run's
      // price — only a "Refresh today's card" scan is charged on its own.
      publisherUserId: routine.owner_user_id,
      includedInMorningRun: !refreshKey,
      platform,
      ...(params.attribution ? { attribution: params.attribution } : {}),
      // Never a subject: the workspace's own beat IS the subject of a morning scan.
      subject: null,
      // ENG-2138 — the scans run before footage and the model, inside the route's 300 s.
      socialScanMaxMs: MORNING_SOCIAL_SCAN_MAX_MS,
      // ENG-1369 — TikTok searches the routine's own audience.
      region: routine.audience_region ?? null,
      // One charge per platform per ATTEMPT. A reclaimed day is a genuinely new vendor call and
      // pays for itself; a retry inside one attempt cannot double-charge.
      idempotencyKey: refreshKey
        ? `editorial-refresh:${planId}:${refreshKey}:${platform}`
        : `editorial-morning:${planId}:${attempt}:${platform}`,
    })

    if (!outcome.ok) {
      return {
        summary: {
          platform,
          platform_label: SCAN_PLATFORM_SPECS[platform as ScanPlatform]?.label ?? platform,
          status: `error:${outcome.reason}`,
          note: outcome.detail ?? outcome.message,
        },
        leads: [],
        charged: false,
      }
    }

    const summary: PlanScanSummary = {
      platform,
      // ENG-556 — recorded, not re-derived. The card cannot import `SCAN_PLATFORM_SPECS` (that
      // module pulls in OpenRouter and `node:crypto`), and title-casing the platform key on the
      // client produced "Tiktok" and "Linkedin" beside the correct labels in the same block.
      platform_label: outcome.result.platform_label,
      status: outcome.result.status,
      topics_found: outcome.result.topics.length,
      // `unreadable_reason` on `platform_unreadable`; on `uncorroborated` the count of topics the
      // scan found and could not evidence, which is what stops "read, nothing trending" being said
      // about a platform that was not quiet.
      note:
        outcome.result.unreadable_reason
        ?? outcome.result.nothing_found_reason
        ?? (outcome.result.discarded_uncorroborated
          ? `${outcome.result.discarded_uncorroborated} topic(s) had no post behind them`
          : undefined),
    }
    // ENG-1369 — an Instagram or TikTok scan offers its strongest few: the planner's chatter block
    // drops from its end, and the watch list's own leads come after the scans'.
    const kept = MORNING_ONLY_SCAN_PLATFORMS.includes(platform) ? outcome.result.topics.slice(0, MORNING_SOCIAL_TOPICS) : outcome.result.topics
    return {
      summary,
      leads: kept.map((topic) => ({ platform, rank: topic.rank, topic: topic.topic, whyTrending: topic.why_trending, traction: topic.traction })),
      charged: outcome.charged,
    }
  }

  // ENG-1369 — the morning's own (unbilled) Instagram and TikTok scans run side by side, beside the
  // others: each is several calls, and in series they would push the pack past its time. The charged
  // scans stay one after another (an "insufficient usage" answer must arrive before the next spends).
  const social = Promise.all(platforms.filter((p) => !refreshKey && MORNING_ONLY_SCAN_PLATFORMS.includes(p)).map(scanOne))
  // Handled even if a scan below throws first (it is still awaited, and still rejects, after the loop).
  social.catch(() => undefined)
  const done = new Map<string, Awaited<ReturnType<typeof scanOne>>>()
  for (const platform of platforms.filter((p) => refreshKey || !MORNING_ONLY_SCAN_PLATFORMS.includes(p))) done.set(platform, await scanOne(platform))
  for (const result of await social) done.set(result.summary.platform, result)
  for (const platform of platforms) {
    const result = done.get(platform)
    if (!result) continue
    summaries.push(result.summary)
    leads.push(...result.leads)
    if (result.charged) creditsCharged += TREND_SCAN_CREDITS
  }

  return { leads, summaries, creditsCharged }
}


/**
 * ENG-558 — what the accounts this client WATCHES posted, as leads.
 *
 * ── Why these are leads and not candidates ──
 *
 * A competitor's post is evidence about what an audience is engaging with. It is not a story we can
 * stand behind: it carries no publisher, no byline and nothing the claim gate could check. It
 * therefore arrives as a {@link MorningLead}, which by SHAPE has no id `morning-validate.ts` will
 * accept as a source — the same structural guarantee the trending scan's topics already rely on,
 * inherited rather than re-argued. `instagram.com` also sits on `SOCIAL_HOST_SUFFIXES`, so the
 * validator refuses one as a source even if the model tries.
 *
 * ── Gated on `read_for_ideas`, not on membership ──
 *
 * ENG-557 split the list in two. An account we may cut clips from is not automatically one we read,
 * and vice versa. Reading a handle ticked only for clips would spend a run the client never asked
 * for; the filter is the tick, exactly as `loadFootageCandidates` filters on `clips_allowed`.
 *
 * ── Cost ──
 *
 * One Apify run per account, capped by `ACCOUNT_POSTS_MAX_CHARGE_USD`, at most
 * {@link WATCHED_ACCOUNTS_READ_PER_MORNING} of them, the lot abandoned after {@link WATCHED_TOTAL_BUDGET_MS}.
 * Per-account failures are tolerated: `listRecentPostsForAccount` answers `[]` rather than throwing,
 * so one private or renamed handle costs its own leads and nothing else.
 */
interface WatchedAccountsRead {
  leads: MorningLead[]
  clusters: StoryCluster[]
  summary: PlanScanSummary
  vendorCalls: number
  /** Accounts the morning tried to read, and how many answered. ENG-1025: none answering is a fallback. */
  polled: number
  readOk: number
  /** ENG-1033 — every post the read returned (de-duplicated), the video candidates' only source. */
  readPosts: AccountPost[]
  /** ENG-1033 — `platform:@handle` of every account the read reached, so a partial read is told apart. */
  readHandles: Set<string>
}

/**
 * De-duplicated by permalink, which is what makes `postUrl` a hard parse requirement rather than a
 * field nobody reads: now that a post is attributed to the account that OWNS it, one collab between
 * two watched accounts comes back from both queries as the same post.
 *
 * ENG-1133 — and so which copy survives says nothing about which accounts are watched. A post whose
 * OWNER is itself on the watch list (same platform) counts as found through its owner, whichever
 * partner's read returned it first; only an owner we do not watch keeps the handle we queried, so
 * the card can say "@owner with @watched".
 */
export function dedupeWatchedPosts(
  results: readonly { account: Pick<ClearedFootageAccount, 'platform' | 'handle'>; outcome: { posts: readonly AccountPost[] } }[],
  watchlist: readonly Pick<ClearedFootageAccount, 'platform' | 'handle'>[],
): AccountPost[] {
  const watchedHandle = (platform: string | null | undefined, handle: string) =>
    `${platform ?? 'instagram'}:${normalizeFootageHandle(handle)}`
  const watchedHandles = new Set(watchlist.map((account) => watchedHandle(account.platform, account.handle)))
  const seen = new Set<string>()
  const readPosts: AccountPost[] = []
  for (const result of results) {
    for (const post of result.outcome.posts) {
      if (seen.has(post.postUrl)) continue
      seen.add(post.postUrl)
      readPosts.push(
        watchedHandles.has(watchedHandle(result.account.platform, post.account))
          ? { ...post, foundThrough: post.account.toLowerCase() }
          : post,
      )
    }
  }
  return readPosts
}

/**
 * ENG-1025 — whether the watch list led this morning, and if not, why. The card says which, because
 * "nothing on your watch list was news" and "we could not read your watch list" ask different things
 * of the client.
 */
export function morningSourceMode(
  watched: Pick<WatchedAccountsRead, 'polled' | 'readOk' | 'summary'>,
  watchListCandidates: number,
  sourcingSkipped: boolean,
): { sourceMode: MorningSourceMode; fallbackReason?: MorningFallbackReason } {
  if (watchListCandidates > 0) return { sourceMode: 'social_first' }
  if (watched.summary.status === 'accounts_unreadable') {
    return { sourceMode: 'feeds_fallback', fallbackReason: 'watch_list_unread' }
  }
  if (watched.summary.status === 'not_read_for_ideas') {
    return { sourceMode: 'feeds_fallback', fallbackReason: 'none_read_for_ideas' }
  }
  if (watched.polled === 0) return { sourceMode: 'feeds_fallback', fallbackReason: 'no_watch_list' }
  if (watched.readOk === 0 || sourcingSkipped) {
    return { sourceMode: 'feeds_fallback', fallbackReason: 'watch_list_unread' }
  }
  return { sourceMode: 'feeds_fallback', fallbackReason: 'nothing_newsworthy' }
}

/** ENG-1148 — "N could not be read (…)", naming our reader's spent budget as the cause when it is. */
export function unreadableNotePart(handles: readonly string[], readerOutOfBudget: boolean): string {
  return `${handles.length} could not be read${readerOutOfBudget ? ` because ${APIFY_QUOTA_REASON}` : ''} (${handles.join(', ')})`
}

async function loadWatchedAccountLeads(
  accounts: ClearedFootageAccount[] | null,
  sink: CostSink,
  readAccountPosts: (account: ClearedFootageAccount, sink: CostSink) => Promise<WatchedReadOutcome> = readPostsForWatchedAccount,
  /** ENG-1072 — a refresh: only posts since the last card, judged on the age-scaled bar. */
  fresh?: { since: Date; now: Date },
): Promise<WatchedAccountsRead> {
  // `null` means the routine's `cleared_footage_accounts` could not be read AT ALL. That is our
  // failure, and reporting it to the client as "you have not asked us to watch anyone" is the same
  // collapse `assessPackThinness` goes to lengths to avoid.
  if (accounts === null) {
    return {
      leads: [],
      clusters: [],
      vendorCalls: 0,
      polled: 0,
      readOk: 0,
      readPosts: [],
      readHandles: new Set<string>(),
      summary: {
        platform: 'instagram_watch',
        // ENG-556 records a label on every summary; the card renders it verbatim rather
        // than title-casing the key, which would put "Instagram_watch" on a screen.
        platform_label: 'Watched accounts',
        status: 'accounts_unreadable',
        topics_found: 0,
        note: 'the saved list of watched accounts could not be read',
      },
    }
  }

  if (accounts.length === 0) {
    return {
      leads: [],
      clusters: [],
      vendorCalls: 0,
      polled: 0,
      readOk: 0,
      readPosts: [],
      readHandles: new Set<string>(),
      summary: {
        platform: 'instagram_watch',
        platform_label: 'Watched accounts',
        status: 'no_accounts',
        topics_found: 0,
      },
    }
  }

  const watched = accounts.filter((account) => account.read_for_ideas !== false)
  if (watched.length === 0) {
    // Accounts exist; every one is ticked for clips only. Telling this client to add accounts they
    // already added is worse than saying nothing — ENG-557 created this split deliberately.
    return {
      leads: [],
      clusters: [],
      vendorCalls: 0,
      polled: 0,
      readOk: 0,
      readPosts: [],
      readHandles: new Set<string>(),
      summary: {
        platform: 'instagram_watch',
        platform_label: 'Watched accounts',
        status: 'not_read_for_ideas',
        topics_found: 0,
        note: `${accounts.length} cleared account(s), none ticked "read for ideas"`,
      },
    }
  }

  const polled = watched.slice(0, WATCHED_ACCOUNTS_READ_PER_MORNING)

  // A REAL deadline. The first version tested `Date.now() >= deadline` inside each callback, which
  // `Promise.all` invokes at the same instant — every check ran at t≈0 against a 60-second budget,
  // so nothing was ever abandoned and the constant described a guard that did not exist. `withCap`
  // races the lot against one timer instead.
  const perAccount = await withCap(
    polled.map((account) =>
      // ENG-598 — ROUTED BY PLATFORM. Both readers return the same `AccountPost` shape, so
      // everything downstream (U5's bar, U6's ranking) stays platform-blind while the vendor call
      // does not. Sending a TikTok handle to the Instagram reader would bill a run and hand this
      // client a stranger's posts under the same handle; that is why PR #859 was closed.
      readAccountPosts(account, sink)
        .then((outcome) => [{ account, outcome }])
        .catch((error: unknown) => {
          // The readers catch their own vendor failures; this covers everything outside that try —
          // a missing env read, a client constructor throw — because a rejection here would
          // propagate out of `assembleMorningPack` and take the whole card with it.
          const detail = error instanceof Error ? error.message : String(error)
          console.error('[morning-pack] watched account listing failed', {
            handle: account.handle,
            error: detail,
          })
          return [{ account, outcome: { status: 'unavailable' as const, posts: [], detail } }]
        }),
    ),
    WATCHED_TOTAL_BUDGET_MS,
  )

  const results = perAccount.flat()

  /**
   * ENG-599 — accounts we could NOT read, kept apart from accounts that were quiet.
   *
   * `@aljazeeraenglish` is why this exists: 9.8M followers, posting minutes before we looked, and
   * `apify/instagram-scraper` cannot read it at all. Flattened into "no posts" it made A47's
   * morning read four accounts while the screen said five, silently, for as long as it has been on
   * their list. An empty morning that is really an outage must not be reported as a quiet one —
   * ENG-602's quiet-day fallback would otherwise fire on a lie.
   *
   * `withCap` yields `[]` for an account that ran out of budget, so a missing result is counted as
   * unread too rather than as silence.
   */
  const unreadable = results.filter(
    (r) => r.outcome.status === 'unavailable' || r.outcome.status === 'indeterminate',
  )

  /**
   * ENG-607 — WHY an account could not be read, recorded rather than logged.
   *
   * The note tells a client WHICH account failed, which is what they can act on. It deliberately
   * does not say "TIMED-OUT" — that is our machinery. But until this existed the reason lived only
   * in a Vercel runtime log, and diagnosing one intermittent failure meant paging through logs that
   * time out on any query wide enough to find it. Two real causes were sitting there for days:
   * an Apify actor whose permissions had never been approved, and a 45 s run timeout that a cold
   * actor could not finish inside.
   *
   * Recorded on the plan so the next occurrence explains itself from the row.
   */
  const unreadableDetail = unreadable.map((r) => ({
    handle: r.account.handle,
    platform: r.account.platform ?? 'instagram',
    status: r.outcome.status,
    // `?? null`, not the bare read: `detail` is optional on some outcome variants, so the `in`
    // narrowing still yields `string | undefined` and the schema's field is `string | null`.
    detail: ('detail' in r.outcome ? r.outcome.detail : null) ?? null,
  }))
  const timedOut = polled.length - results.length

  // Every cleared account, not only the ones read this morning: a collab owned by account #20, or
  // by a clips-only account, is still an account this client watches.
  const readPosts = dedupeWatchedPosts(results, accounts)

  /**
   * ENG-599 — the traction bar, applied AFTER de-duplication so a post is judged once.
   *
   * The count of what it dropped travels with the summary. Without it the card cannot tell "your
   * accounts were quiet" from "your accounts were busy about things nobody engaged with", and those
   * are different mornings that deserve different sentences.
   */
  const sinceLastCard = fresh
    ? readPosts.filter((post) => post.postedAt !== null && Date.parse(post.postedAt) >= fresh.since.getTime())
    : readPosts
  const posts = sinceLastCard.filter((post) => clearsTrendingBar(post, fresh?.now))
  const belowBar = sinceLastCard.length - posts.length

  /**
   * ENG-600 (U6) — one story from several accounts is ONE lead, ranked above one account's big post.
   *
   * This is what makes a watch list worth more than the sum of its accounts. Before it, ten accounts
   * were ten separate popularity contests and the loudest single post always led.
   *
   * Deterministic and free — see `story-clusters.ts` for why this needs no model, and why the same
   * word-matching that was rejected for U5's beat filter is right here.
   */
  const clusters = clusterByStory(posts)

  const leads: MorningLead[] = clusters.map((cluster, index) => ({
    platform: 'instagram_watch',
    // Position in the morning's own list. Now MEANS something — clusters arrive ranked by how many
    // accounts agree, then by traction — where before it was arrival order.
    rank: index + 1,
    // The strongest post in the group speaks for it. It is client-adjacent text written by someone
    // who is not us, and it reaches the prompt inside `wrapUserContent` with every other lead.
    topic: cluster.lead.caption,
    whyTrending: describeAgreement(cluster),
    traction:
      cluster.topEngagement === null
        ? 'engagement not reported'
        : `${cluster.topEngagement} likes and comments`,
  }))

  /**
   * The note says what actually happened, in the order a human would ask about it.
   *
   * An account we could not read is named FIRST because it is the only part of this the client can
   * do something about, and because it is the part most easily mistaken for their accounts being
   * quiet.
   */
  const readOk = polled.length - unreadable.length - timedOut
  const noteParts = [`read ${readOk} of ${polled.length} watched account(s)`]
  // ENG-1148 — when the reader itself is out of budget, say so: the accounts are fine.
  const quotaDetail = unreadableDetail.find((row) => isApifyQuotaError(row.detail))?.detail ?? null
  if (quotaDetail) await reportApifyQuotaExhausted(sink.service, quotaDetail)
  if (unreadable.length > 0) noteParts.push(unreadableNotePart(unreadable.map((r) => r.account.handle), Boolean(quotaDetail)))
  if (timedOut > 0) noteParts.push(`${timedOut} ran out of time`)
  if (belowBar > 0) noteParts.push(`${belowBar} post(s) below the trending bar`)

  return {
    leads,
    // ENG-601 — the GROUPS travel with the leads. The pack matches them against feed candidates so
    // a story the watch list found can be proved by a news article, or shown as unverified when no
    // article covers it. Consumed by `applySocialOrigin`.
    clusters,
    vendorCalls: polled.length,
    polled: polled.length,
    readOk,
    readPosts,
    readHandles: new Set(
      results
        .filter((r) => r.outcome.status !== 'unavailable' && r.outcome.status !== 'indeterminate')
        .map((r) => `${r.account.platform ?? 'instagram'}:${normalizeFootageHandle(r.account.handle)}`),
    ),
    summary: {
      platform: 'instagram_watch',
      platform_label: 'Watched accounts',
      status: posts.length > 0 ? 'found' : 'nothing_found',
      topics_found: leads.length,
      note: noteParts.join('; '),
      // ENG-607 — for whoever has to diagnose this, not for the card. `readScanLines` renders
      // `note` and nothing else, so this rides along in the row without reaching a client.
      ...(unreadableDetail.length > 0 ? { unreadable: unreadableDetail } : {}),
    },
  }
}

/**
 * ENG-600 — the evidence line for one clustered lead.
 *
 * Says WHO and HOW MANY before it says how big, because that ordering is the unit's whole claim:
 * several accounts agreeing is a stronger signal than one account doing well. The earliest
 * timestamp is carried for a group because who ran it first is worth showing.
 *
 * A single-account group keeps the wording it had before U6, so nothing about an ordinary lead
 * reads as though it were corroborated.
 */
function describeAgreement(cluster: StoryCluster): string {
  const { accounts, lead, firstPostedAt } = cluster
  if (accounts.length < 2) {
    return `${lead.account} ${lead.ownerConfirmed ? 'posted this' : 'is where this surfaced'}`
      + `${lead.postType ? ` (${lead.postType.toLowerCase()})` : ''}`
  }
  const named = accounts.slice(0, 4).join(', ')
  const rest = accounts.length > 4 ? ` and ${accounts.length - 4} more` : ''
  const first = firstPostedAt ? `, first by ${earliestAccount(cluster)}` : ''
  // ENG-1133 — a collab owner reached through a watched feed is not itself watched.
  const watched = new Set(cluster.foundThrough)
  const allWatched = accounts.every((account) => watched.has(account))
  return `${accounts.length} ${allWatched ? 'watched accounts' : 'accounts'} posted this — ${named}${rest}${first}`
}

/** Which account in the group posted earliest. Falls back to the lead when no time is reported. */
function earliestAccount(cluster: StoryCluster): string {
  const timed = cluster.posts.filter((p) => p.postedAt)
  if (timed.length === 0) return cluster.lead.account
  return timed.reduce((a, b) => ((a.postedAt ?? '') <= (b.postedAt ?? '') ? a : b)).account
}

/**
 * Run everything, and stop waiting after `budgetMs` — the slow ones yield `[]`.
 *
 * The guard both this and `loadFootageCandidates` used to carry compared `Date.now()` inside
 * callbacks that all start together, so it could never fire. This one is a real timer: each promise
 * races the deadline, so a hung Apify poll costs its own account's leads and the morning goes on.
 */
async function withCap<T>(work: Promise<T[]>[], budgetMs: number): Promise<T[][]> {
  const expiry = new Promise<T[]>((resolve) => {
    const timer = setTimeout(() => resolve([]), budgetMs)
    // Never hold a serverless invocation open on a timer that has already lost the race.
    timer.unref?.()
  })
  return Promise.all(work.map((one) => Promise.race([one, expiry])))
}

/**
 * The platforms this routine did NOT scan this morning, with the reason each one was skipped.
 *
 * ENG-556. Two different absences, and the difference is the whole point of the line:
 *
 *   * a platform the SPEC says cannot be read (Instagram, TikTok, LinkedIn) — our finding, measured,
 *     and nothing a client can change;
 *   * a readable platform the client simply has switched off — theirs to turn back on.
 *
 * Reported for every known platform the routine did not run, so "why is there no Instagram
 * research" is answered on the card instead of in a code comment nobody can reach.
 */
function describeUnsearchedPlatforms(
  scanned: readonly string[],
): MorningUnsearchedPlatform[] {
  const ran = new Set(scanned)
  return SCAN_PLATFORMS.filter((platform) => !ran.has(platform)).map((platform) => {
    const spec = SCAN_PLATFORM_SPECS[platform]
    return {
      platform,
      label: spec.label,
      reason:
        spec.unreadable
        // Deliberately NOT "switch it on in your settings": `scan_platforms` has no screen. The
        // chat is the only door, so that is what the sentence points at.
        ?? `${spec.label} can be scanned. This routine is not set to scan it — ask in the chat to `
          + 'add it.',
    }
  })
}

/** The last three days of published titles — the repeat gate's evidence, not a preference. */
async function readRecentOutput(
  client: SupabaseClient,
  workspaceId: string,
  now: Date,
  /** ENG-1025 — replay: "recent" as of the morning being planned, not as of today. */
  asOf = false,
): Promise<string[]> {
  const since = new Date(now.getTime() - RECENT_OUTPUT_DAYS * 86_400_000).toISOString()
  const query = client
    .from('content_outputs')
    .select('content, created_at')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .gte('created_at', since)
  const { data, error } = await (asOf ? query.lt('created_at', now.toISOString()) : query)
    .order('created_at', { ascending: false })
    .limit(30)

  if (error) {
    // Non-fatal, and the consequence is named: with no recent output the repeat gate has nothing to
    // compare against and today may echo yesterday. Better than no card at all.
    console.error('[morning-pack] recent output read failed; the repeat gate is blind today', {
      workspaceId,
      error: error.message,
    })
    return []
  }

  return [
    ...new Set(
      (data ?? [])
        .map((row) => generatedContentTitle((row as { content?: unknown }).content))
        .filter((title): title is string => Boolean(title)),
    ),
  ]
}

/** ENG-1504 — how much of a post's caption names its story for the repeat gate. */
const OWN_POST_CAPTION_CHARS = 160
/** ENG-1504 — the most the morning waits for the brand's own posts (the watched reads take longer). */
export const OWN_POSTS_WAIT_MS = 25_000

/**
 * ENG-1504 (Asad, 20 Oct, D2: "it suggested yesterday's story again") — the brand's own recent
 * Instagram posts, for the repeat gate (G5). The team posts outside the Workbench too (Canva, by hand),
 * and the gate only saw what was made here. The account is the one connected for posting, and only
 * that: a handle typed elsewhere (the end card's) may be another platform's, and a stranger's posts
 * would block stories (review). One read of the last 48 hours under the account tool's own spend cap,
 * given at most {@link OWN_POSTS_WAIT_MS}: a slow, failed or missing read adds nothing (the gate falls
 * back to what was made here) and never holds the morning up.
 */
export async function readOwnRecentPosts(
  client: SupabaseClient,
  workspaceId: string,
  sink: CostSink,
  read: typeof readRecentPostsForAccount = readRecentPostsForAccount,
  waitMs = OWN_POSTS_WAIT_MS,
): Promise<string[]> {
  try {
    const { data: connection } = await client.from('social_connections').select('platform_username').eq('client_workspace_id', workspaceId).eq('platform', 'instagram').eq('connected', true).not('platform_username', 'is', null).limit(1).maybeSingle()
    const handle = ((connection as { platform_username?: string | null } | null)?.platform_username ?? '').replace(/^@+/, '').trim()
    if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) return []
    let timer: ReturnType<typeof setTimeout> | undefined
    const read_ = await Promise.race([
      read({ handle, limit: 12, windowHours: 48 }, sink),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs) }),
    ]).finally(() => clearTimeout(timer))
    if (!read_ || read_.status !== 'ok') return []
    return read_.posts
      .map((post) => post.caption.replace(/\s+/g, ' ').trim().slice(0, OWN_POST_CAPTION_CHARS))
      .filter(Boolean)
      .map((caption) => `Posted on our own Instagram (@${handle}): ${caption}`)
  } catch (error) {
    console.warn('[morning-pack] the brand\'s own posts could not be read; the repeat gate sees only what was made here', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

/** The last seven days of PROPOSED picks. Longer than the output window: a proposal is a commitment. */
export async function readRecentPicks(
  client: SupabaseClient,
  workspaceId: string,
  now: Date,
  /** ENG-1025 — replay: "recent" as of the morning being planned, not as of today. */
  asOf = false,
): Promise<string[]> {
  const since = new Date(now.getTime() - RECENT_PICK_DAYS * 86_400_000).toISOString()
  const query = client
    .from('daily_plan_items')
    .select('headline, kind, created_at')
    .eq('client_workspace_id', workspaceId)
    .eq('kind', 'pick')
    .gte('created_at', since)
  const { data, error } = await (asOf ? query.lt('created_at', now.toISOString()) : query)
    .order('created_at', { ascending: false })
    .limit(40)

  if (error) {
    console.error('[morning-pack] recent picks read failed; the repeat gate is blind today', {
      workspaceId,
      error: error.message,
    })
    return []
  }
  return [
    ...new Set(
      (data as Pick<DailyPlanItemRow, 'headline'>[] | null ?? [])
        .map((row) => row.headline)
        .filter((headline): headline is string => Boolean(headline)),
    ),
  ]
}

/**
 * The three guideline fields the writer already reads, read here for the SAME reason: they are the
 * client's asserted rules, and a morning that proposes a story the writer will refuse to write has
 * wasted the day.
 *
 * `alertNeverApproved: false` — reading a guideline to plan a day is not a generation run, and
 * raising the never-approved ops alert every morning for every un-onboarded workspace would bury
 * the alert that means something.
 */
/**
 * ENG-643 (U5, step 1) — the stories the meaning judge tied to a pack candidate, as the candidate's
 * evidence line and (when the watch list had it first) its head-start credit.
 *
 * Only a story the beat judge KEPT can take a match: an off-beat post that happens to describe a
 * pack story is still off the beat, and crediting the pack story with "3 watched accounts posted
 * this" from it would be the beat filter's work undone. One candidate takes one story (the judge's
 * first), the same rule `applySocialOrigin` applies to a word match.
 *
 * The head start is computed from the post's own time against the article's; a story with no post
 * time, or one the article predates, earns no credit — `headStartHours` answers null and nothing is
 * written. Zero would render as a credit and is exactly the number the card hides.
 */
function reportedByMeaning(
  onBeat: readonly UnreportedStory[],
  kept: readonly UnreportedStory[],
  matched: ReadonlyMap<number, string>,
  candidates: readonly OriginatedCandidate[],
  now: Date,
): { stories: Set<UnreportedStory>; byCandidate: Map<string, { agreement: SocialAgreement; headStart?: HeadStart }> } {
  const stories = new Set<UnreportedStory>()
  const byCandidate = new Map<string, { agreement: SocialAgreement; headStart?: HeadStart }>()
  const keptSet = new Set(kept)
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]))

  for (const [index, candidateId] of matched) {
    const story = onBeat[index]
    const candidate = candidateById.get(candidateId)
    if (!story || !candidate || !keptSet.has(story) || byCandidate.has(candidateId)) continue

    const agreement: SocialAgreement = {
      accounts: story.accounts,
      ...(story.foundThrough ? { foundThrough: story.foundThrough } : {}),
      firstBy: story.firstBy,
      topEngagement: story.topEngagement,
      postUrl: story.postUrl,
    }
    const hours = story.firstPostedAt
      ? headStartHours({ firstPostedAt: story.firstPostedAt, firstSeenAt: now.toISOString() }, candidate.publishedAt, now)
      : null
    const headStart: HeadStart | undefined = hours
      // ENG-1133 — "N of your accounts had this": the watched accounts, not every owner.
      ? { accounts: [...(story.foundThrough ?? story.accounts)], firstBy: story.firstBy, hours, publisher: candidate.publisher }
      : undefined
    stories.add(story)
    byCandidate.set(candidateId, headStart ? { agreement, headStart } : { agreement })
  }
  return { stories, byCandidate }
}

/**
 * ENG-642 — who this newsroom writes for, resolved the way step 1 resolves it.
 *
 * The saved answer wins (`editorial_routines.audience_region/label`); with nothing saved, the same
 * inference the setup screen shows — the lens, then the brand book's tier-1 sources, then the
 * time zone — so the region a client sees on step 1 is the region the morning runs with. One
 * known difference: step 1 reads the brand book's LIVE version and the morning reads the APPROVED
 * one, like every other morning read of it. They disagree only while an edit to the tier-1 sources
 * awaits approval AND the client has never saved a region; the plan records `audience_source` so
 * that case is diagnosable from the row.
 *
 * ONE `loadBrandIdentity` call, which returns the lens payload AND the approved guideline's payload
 * from the same read (its docblock: "a second read is a second version"). `alertNeverApproved` is
 * OFF for the same reason `loadWorkspaceBeat` turns it off: a morning is a read, and raising the
 * "generation ran without the approved guideline" alert every day for an un-onboarded workspace
 * would be noise the alert was not built for.
 *
 * NEVER THROWS. With nothing readable the inference falls to the routine's time zone — for every
 * live UAE routine that is Asia/Dubai, i.e. the same UAE rulebook as before — and the error is
 * logged. Silently running a brand as a different region is the failure this guards against, so
 * the fallback prefers the brand's own saved answer over anything inferred.
 */
async function readBrandAudience(
  client: SupabaseClient,
  routine: EditorialRoutineRow,
): Promise<BrandAudience> {
  const timezone = routine.timezone ?? null
  try {
    const brand = await loadBrandIdentity(routine.client_workspace_id, client, {
      withImageBranding: false,
      suppressGuidelineApprovalAlert: true,
    })
    const inferred = inferBrandAudience({
      lensPayload: brand.lensPayload,
      guidelinePayload: (brand.editorialGuidelineResult.guideline?.payload ?? null) as Record<string, unknown> | null,
      timezone,
    })
    return resolveBrandAudience(routine, inferred)
  } catch (error) {
    console.error('[morning-pack] brand audience read failed; falling back to the time zone', {
      workspaceId: routine.client_workspace_id,
      error: error instanceof Error ? error.message : String(error),
    })
    return resolveBrandAudience(
      routine,
      inferBrandAudience({ lensPayload: null, guidelinePayload: null, timezone }),
    )
  }
}

/** ENG-1824 — at most this many topic lessons reach the morning, strongest first (the read's order). */
export const MORNING_TOPIC_LESSONS_MAX = 8

/**
 * ENG-1824 — the client's active `topic` lessons, as the morning chooses by them. Never throws: a
 * failed read plans without them (logged), exactly as before this existed.
 */
export async function readTopicLessons(client: SupabaseClient, workspaceId: string): Promise<string[]> {
  const loaded = await loadWorkspaceLessons(client, workspaceId)
  if (!loaded.ok) {
    console.error('[morning-pack] lessons read failed; planning without topic lessons', { workspaceId, error: loaded.error })
    return []
  }
  return loaded.lessons
    .filter((lesson) => lesson.targets.includes('topic'))
    .slice(0, MORNING_TOPIC_LESSONS_MAX)
    .map((lesson) => lesson.text)
}

export async function readGuidelineGuardrails(
  client: SupabaseClient,
  workspaceId: string,
): Promise<Pick<MorningGuardrails, 'bannedBeats' | 'redLines' | 'thingsWeNeverDo'>> {
  const empty = { bannedBeats: [], redLines: [], thingsWeNeverDo: [] }
  try {
    const loaded = await loadApprovedEditorialGuideline(workspaceId, client, {
      alertNeverApproved: false,
    })
    if (loaded.outcome !== 'resolved') return empty
    const payload = loaded.guideline.payload
    return {
      bannedBeats: guidelineLines(payload, 'section_3.banned_beats'),
      redLines: guidelineLines(payload, 'section_15.red_lines'),
      thingsWeNeverDo: guidelineLines(payload, 'section_15.things_we_never_do'),
    }
  } catch (error) {
    console.error('[morning-pack] guideline read failed; planning without its rules', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return empty
  }
}

/** One guideline field as a line list. Handles both the list and the free-text controls. */
function guidelineLines(payload: unknown, key: string): string[] {
  if (!payload || typeof payload !== 'object') return []
  const sections = (payload as { sections?: unknown }).sections
  if (!sections || typeof sections !== 'object') return []
  const sectionId = key.split('.')[0]
  const section = (sections as Record<string, { fields?: Record<string, { value?: unknown }> }>)[
    sectionId
  ]
  const value = section?.fields?.[key]?.value

  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split('\n')
      : []

  return raw
    .map((entry) => (typeof entry === 'string' ? entry : String((entry as { value?: unknown })?.value ?? '')))
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 30)
}
