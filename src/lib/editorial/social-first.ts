import type { MorningLead } from './morning-pack'
import type { OriginatedCandidate, UnreportedStory } from './social-origin'
import { buildWordWeights, sameStory } from './story-clusters'
import {
  findTwoReputableSources,
  isMajorOutlet,
  sameStoryReports,
  isPopularWatchStory,
  type SourcedReport,
  type TwoSourceDeps,
  type TwoSourceResult,
} from './two-source-search'
import { corroborationQuery } from './watch-list-corroboration'
import { headStartHours, type HeadStart } from './watched-story-leads'
import { CANDIDATE_SUMMARY_CHARS } from './morning-pack'
import type { PlanScanSummary } from './types'

/**
 * ENG-1025 — the watch list decides the day.
 *
 * Takes the morning's watch-list stories (already beat-filtered and news-screened) plus the feed
 * articles the watch list agreed with, ranks them, and asks `two-source-search.ts` for two separate
 * reputable outlets behind each of the top {@link SOCIAL_FIRST_STORY_CAP}. A story with two becomes
 * a `watch_list` candidate carrying BOTH sources; one with fewer stays where it was — an unreported
 * story under "Breaking on your watch list", or an ordinary feed candidate.
 *
 * RANKING. Production ranks by distinct watched accounts × engagement, raised when the same story is
 * also trending on X or Reddit (a boost only — a scan never starts a story). The replay ranks by
 * accounts FIRST (`accounts_first`): engagement fetched days later is inflated, and past trending
 * cannot be rebuilt, so neither may decide a replayed morning.
 */

/**
 * Sixteen stories, eight searches at a time: still two rounds of Tavily's 8 s timeout (see
 * `morning-pack-loader`). Sixteen, not eight, because the replay showed only three to five of eight
 * clear the two-outlet bar — and the watch list is meant to bring the day's VARIETY, not two stories.
 */
export const SOCIAL_FIRST_STORY_CAP = 16
export const SOCIAL_FIRST_SEARCH_POOL = 8
export const TRENDING_BOOST = 1.5

export type SocialRankMode = 'engagement_boost' | 'accounts_first'

export interface WatchStory {
  key: string
  /** The story as the watch list tells it. */
  story: UnreportedStory
  /** Set when the watch list agreed with a feed article: that article is the first outlet. */
  feedCandidate?: OriginatedCandidate
  /** Platform labels of the trending scans that also carried it ("X", "Reddit", "TikTok"). */
  alsoTrending: string[]
}

// ENG-1369 — the trending scans' platform keys (a watched account's lead is `instagram_watch`, never these).
const SCAN_LABELS: Record<string, string> = { x: 'X', reddit: 'Reddit', instagram: 'Instagram', tiktok: 'TikTok' }

/** Which trending scans also carried this story — the boost, and the card's "Also trending on". */
export function alsoTrendingOn(title: string, leads: readonly MorningLead[]): string[] {
  const scanLeads = leads.filter((lead) => SCAN_LABELS[lead.platform])
  if (scanLeads.length === 0) return []
  const weights = buildWordWeights([title, ...scanLeads.map((lead) => lead.topic)])
  const post = asPost(title)
  const platforms = new Set<string>()
  for (const lead of scanLeads) {
    if (sameStory(post, asPost(`${lead.topic} ${lead.whyTrending ?? ''}`), weights)) platforms.add(SCAN_LABELS[lead.platform])
  }
  return [...platforms]
}

function asPost(caption: string) {
  return {
    account: '@scan',
    ownerConfirmed: false,
    caption,
    postUrl: '',
    postedAt: null,
    postType: null,
    engagement: null,
    likes: null,
    comments: null,
    views: null,
  }
}

export function watchStoryScore(story: WatchStory): number {
  const accounts = story.story.accounts.length
  const engagement = Math.max(0, story.story.topEngagement ?? 0)
  return accounts * Math.log10(10 + engagement) * (story.alsoTrending.length > 0 ? TRENDING_BOOST : 1)
}

export function rankWatchStories(stories: readonly WatchStory[], mode: SocialRankMode): WatchStory[] {
  return [...stories].sort((a, b) => {
    if (mode === 'accounts_first') {
      const byAccounts = b.story.accounts.length - a.story.accounts.length
      if (byAccounts !== 0) return byAccounts
      return (b.story.topEngagement ?? -1) - (a.story.topEngagement ?? -1)
    }
    return watchStoryScore(b) - watchStoryScore(a)
  })
}

export interface SocialFirstInput {
  /** Watch-list stories no feed article matched (beat-filtered, news-screened, not dismissed). */
  stories: readonly UnreportedStory[]
  /** Feed candidates, some carrying the watch list's agreement. */
  feedCandidates: readonly OriginatedCandidate[]
  leads: readonly MorningLead[]
  now: Date
  nextCandidateNumber: number
  two: TwoSourceDeps
  rankMode: SocialRankMode
  cap?: number
}

export interface SocialFirstResult {
  /** New candidates built from watch-list stories, both sources attached. */
  watchCandidates: OriginatedCandidate[]
  /** Feed candidates, the watch-backed ones upgraded to `watch_list` where a second outlet was found. */
  feedCandidates: OriginatedCandidate[]
  /** Stories that did not reach two outlets, with "reported by" where one outlet had it. */
  stillUnreported: UnreportedStory[]
  searched: number
  summary: PlanScanSummary | null
}

function reportToSource(report: SourcedReport) {
  return { url: report.url, title: report.title, publisher: report.publisher, publishedAt: report.publishedAt, foundBy: report.foundBy }
}

export async function sourceTheWatchList(input: SocialFirstInput): Promise<SocialFirstResult> {
  const watchBacked = input.feedCandidates.filter((candidate) => candidate.agreement)
  const pool: WatchStory[] = [
    ...input.stories.map((story, index) => ({
      key: `s${index}`,
      story,
      alsoTrending: alsoTrendingOn(story.title, input.leads),
    })),
    ...watchBacked.map((candidate) => ({
      key: `f:${candidate.id}`,
      story: {
        title: `${candidate.title} ${candidate.summary}`.trim(),
        accounts: candidate.agreement!.accounts,
        ...(candidate.agreement!.foundThrough ? { foundThrough: candidate.agreement!.foundThrough } : {}),
        firstBy: candidate.agreement!.firstBy,
        topEngagement: candidate.agreement!.topEngagement,
        postUrl: candidate.agreement!.postUrl,
        firstPostedAt: null,
      },
      feedCandidate: candidate,
      alsoTrending: alsoTrendingOn(candidate.title, input.leads),
    })),
  ]
  const ranked = rankWatchStories(pool, input.rankMode).slice(0, input.cap ?? SOCIAL_FIRST_STORY_CAP)
  if (ranked.length === 0) {
    return {
      watchCandidates: [],
      feedCandidates: [...input.feedCandidates],
      stillUnreported: [...input.stories],
      searched: 0,
      summary: null,
    }
  }

  const { results, searched, failed } = await findTwoReputableSources(
    ranked.map((item) => ({
      key: item.key,
      query: item.feedCandidate ? item.feedCandidate.title.slice(0, 120) : corroborationQuery(item.story),
      matchText: item.story.title,
      known: item.feedCandidate
        ? [{ url: item.feedCandidate.url, title: item.feedCandidate.title, publishedAt: item.feedCandidate.publishedAt }]
        : [],
      popular: isPopularWatchStory(item.story.accounts.length, item.story.topEngagement),
      // ENG-1070 — a story only the watch list has may be carried by two independent websites.
      web: !item.feedCandidate,
      posters: item.story.accounts,
    })),
    { pool: SOCIAL_FIRST_SEARCH_POOL, ...input.two },
  )

  const byKey = new Map(ranked.map((item) => [item.key, item]))
  const watchCandidates: OriginatedCandidate[] = []
  const upgraded = new Map<string, OriginatedCandidate>()
  const confirmedStories = new Set<UnreportedStory>()
  const reportedBy = new Map<UnreportedStory, UnreportedStory['reportedBy']>()
  let number = input.nextCandidateNumber

  for (const [key, result] of results) {
    const item = byKey.get(key)!
    if (!result.qualifies) {
      const shown = result.reports[0] ?? result.otherReport
      if (!item.feedCandidate && shown) {
        reportedBy.set(item.story, { publisher: shown.publisher, url: shown.url, publishedAt: shown.publishedAt })
      }
      continue
    }
    const sources = result.reports.map(reportToSource)
    if (item.feedCandidate) {
      upgraded.set(item.feedCandidate.id, {
        ...item.feedCandidate,
        origin: 'watch_list',
        // The feed row's id points at ITS url; when an unreputable feed article was replaced by two
        // other outlets, the id must not ride along onto a different outlet's link.
        feedArticleId: sources.some((source) => source.url === item.feedCandidate!.url) ? item.feedCandidate.feedArticleId : null,
        sources,
        ...(item.alsoTrending.length > 0 ? { alsoTrending: item.alsoTrending } : {}),
      })
      continue
    }
    watchCandidates.push(buildWatchCandidate(`c${number++}`, item, result, input.now))
    confirmedStories.add(item.story)
  }

  const feedCandidates = input.feedCandidates.map((candidate) => {
    const up = upgraded.get(candidate.id)
    if (up) return up
    // Searched and short of a second outlet: recorded so the post-model gate does not search again.
    // NOT after a failed search — that one the gate tries again, and reports as an outage if it fails.
    return results.get(`f:${candidate.id}`) && !results.get(`f:${candidate.id}`)!.searchFailed
      ? { ...candidate, secondSourceSearched: true }
      : candidate
  })
  const stillUnreported = input.stories
    .filter((story) => !confirmedStories.has(story))
    .map((story) => {
      const by = reportedBy.get(story)
      return by && !story.reportedBy ? { ...story, reportedBy: by } : story
    })

  const confirmed = watchCandidates.length + upgraded.size
  return {
    watchCandidates,
    feedCandidates,
    stillUnreported,
    searched,
    summary: {
      platform: 'web',
      platform_label: 'Two-source check',
      status: failed === searched ? 'error: the search was unavailable' : 'ok',
      topics_found: confirmed,
      note: failed === searched
        ? `${searched} watch-list ${searched === 1 ? 'story' : 'stories'} could not be searched`
        : [
          `searched ${searched} watch-list ${searched === 1 ? 'story' : 'stories'}`,
          `${confirmed} reported by a major outlet, two reputable ones, one for a popular post, or two independent websites`,
          ...(failed > 0 ? [`${failed} ${failed === 1 ? 'search' : 'searches'} failed`] : []),
        ].join('; '),
    },
  }
}

function buildWatchCandidate(id: string, item: WatchStory, result: TwoSourceResult, now: Date): OriginatedCandidate {
  const [first] = result.reports
  const story = item.story
  const hours = first.publishedAt && story.firstPostedAt
    ? headStartHours({ firstPostedAt: story.firstPostedAt, firstSeenAt: now.toISOString() }, first.publishedAt, now)
    : null
  const headStart: HeadStart | undefined = hours
    ? { accounts: [...(story.foundThrough ?? story.accounts)], firstBy: story.firstBy, hours, publisher: first.publisher }
    : undefined
  return {
    id,
    title: first.title,
    summary: first.summary.replace(/\s+/g, ' ').trim().slice(0, CANDIDATE_SUMMARY_CHARS),
    publisher: first.publisher,
    url: first.url,
    // What actually backs it, said to the model: two outlets, one major one, one reputable outlet
    // behind a popular post (6 Oct), or two independent websites (ENG-1070).
    tier: result.viaWeb
      ? 'two_independent_websites'
      : result.reports.length >= 2
        ? 'two_reputable_outlets'
        : isMajorOutlet(first.basis) ? 'major_outlet' : 'one_reputable_outlet_popular_post',
    publishedAt: first.publishedAt,
    feedArticleId: null,
    origin: 'watch_list',
    agreement: {
      accounts: story.accounts,
      ...(story.foundThrough ? { foundThrough: story.foundThrough } : {}),
      firstBy: story.firstBy,
      topEngagement: story.topEngagement,
      postUrl: story.postUrl,
    },
    sources: result.reports.map(reportToSource),
    ...(item.alsoTrending.length > 0 ? { alsoTrending: item.alsoTrending } : {}),
    ...(headStart ? { headStart } : {}),
    ...(result.viaWeb ? { viaWeb: true, pendingOutlets: result.pending } : {}),
  }
}

/**
 * ENG-1025 follow-up (6 Oct) — the feed candidates that are NOT the same story as any watch-list
 * candidate, in order. A feed copy of a watch-list story is left out so the watch-list copy is the
 * only one the model can keep: on A47 News's first social-first morning it rejected the watch-list
 * "Golden Visas for teachers" as a duplicate of the Khaleej Times feed copy, and kept the feed copy.
 */
export function withoutWatchListDuplicates<T extends { title: string; summary?: string | null }>(
  feedCandidates: readonly T[],
  watchCandidates: readonly { title: string; summary?: string | null }[],
): T[] {
  if (watchCandidates.length === 0) return [...feedCandidates]
  const watchTexts = watchCandidates.map((c) => ({ title: c.title, summary: c.summary ?? '' }))
  return feedCandidates.filter((c) => sameStoryReports(`${c.title} ${c.summary ?? ''}`, watchTexts).length === 0)
}
