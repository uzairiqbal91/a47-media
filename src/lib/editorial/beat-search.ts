import type { SupabaseClient } from '@supabase/supabase-js'

import { tavilySearchWithStatus, type WebSource } from '@/lib/ai/research-topic'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { unreadableArticlePublisher } from '@/lib/feed/known-publishers'

import { CANDIDATE_SUMMARY_CHARS, type MorningCandidate, type MorningLead } from './morning-pack'
import { judgeOutlets, outletHost, type JudgeOutletsDeps } from './outlet-reputability'
import type { OriginatedCandidate } from './social-origin'
import {
  TWO_SOURCE_WINDOW_DAYS,
  isMajorOutlet,
  isSponsoredReport,
  sameStoryReports,
  type SourceSearch,
} from './two-source-search'
import type { PlanScanSummary } from './types'

/**
 * ENG-1353 — the beat news search: the morning's fallback for a client whose feeds keep missing
 * their beat.
 *
 * Aurum (Malaysian IPOs on Bursa Malaysia) came back empty on 10 of 11 mornings. Their feeds were
 * healthy, but none of them covered Bursa listings, so the planner kept saying the only on-beat
 * stories ("Big Caring Group IPO", "EcoSys ACE debut") existed as X chatter rather than as
 * articles it could cite. A trending lead can never be a source (`MorningLead`), so the stories
 * were seen and could not be used.
 *
 * So for a workspace whose recent mornings were thin, the morning also searches the NEWS for its
 * beat: one search on the beat itself plus one per trending X/Reddit/Instagram/TikTok topic. Every result is a real
 * article from an outlet `outlet-reputability.ts` judges reputable. Each one goes into the pack as an
 * ordinary candidate, exactly like a feed article. Nothing about the source rules changes: the
 * post-model two-source gate (G2) still needs a major outlet or two reputable ones behind every
 * pick, and searches for the second one itself. The search only finds the articles the feeds
 * missed. A trending topic still never becomes a source; it only decides what is searched for.
 *
 * Off on a refresh (which offers only new watch-list posts) and on a replay (the search cannot be
 * held to what existed that morning).
 */

/**
 * How many recent mornings are looked at, and how many of them must have been thin. Once the search
 * has run, it keeps running while any of those mornings ran it: a client whose feeds miss their beat
 * still misses it the week the search starts working, and switching it off then would bring the
 * empty mornings back (review).
 */
export const THIN_STREAK_LOOKBACK = 7
export const THIN_STREAK_MIN = 2
/** Trending topics searched beside the beat itself (each is one more news search). */
export const BEAT_SEARCH_LEAD_QUERIES = 3
export const BEAT_SEARCH_RESULTS_PER_QUERY = 8
/** The most articles one morning's beat search adds to the pack. */
export const BEAT_SEARCH_MAX_CANDIDATES = 8
/** The receipt's label, and how a later morning knows the search ran. */
export const BEAT_SEARCH_LABEL = 'Beat news search'
/** Tavily refuses a query over 400 characters; a beat is often a paragraph. */
export const BEAT_QUERY_MAX_CHARS = 300
const SCORE_FLOOR = 0.3

// ENG-1369 — Instagram and TikTok trending topics are searched for as X and Reddit ones are.
const LEAD_PLATFORM_LABELS: Record<string, string> = { x: 'X', reddit: 'Reddit', instagram: 'Instagram', tiktok: 'TikTok' }

/**
 * True when at least {@link THIN_STREAK_MIN} of this routine's last {@link THIN_STREAK_LOOKBACK}
 * morning plans (before `planDate`) were thin, or when any of them ran the beat search. Read per
 * ROUTINE, the key a plan is unique on. Never throws: a failed read means no beat search, which is
 * the morning every client had before this.
 */
export async function recentMorningsThin(
  client: SupabaseClient,
  routineId: string,
  planDate: string,
): Promise<boolean> {
  try {
    const { data, error } = await client
      .from('daily_plans')
      .select('thin_day, scan_summaries:context->scan_summaries')
      .eq('routine_id', routineId)
      .lt('plan_date', planDate)
      .order('plan_date', { ascending: false })
      .limit(THIN_STREAK_LOOKBACK)
    if (error || !Array.isArray(data)) return false
    const rows = data as { thin_day?: boolean | null; scan_summaries?: unknown }[]
    const ranBefore = rows.some((row) =>
      Array.isArray(row.scan_summaries)
      && row.scan_summaries.some((entry) => (entry as { platform_label?: unknown } | null)?.platform_label === BEAT_SEARCH_LABEL))
    return ranBefore || rows.filter((row) => row.thin_day === true).length >= THIN_STREAK_MIN
  } catch {
    return false
  }
}

export interface BeatQuery {
  query: string
  /** Set for a trending topic's query: the platform label a found article is "also trending on". */
  trendingOn?: string
}

/** The beat itself, then the top trending X/Reddit topics. Empty when there is no beat and no topic. */
export function beatSearchQueries(beat: string | null, leads: readonly MorningLead[]): BeatQuery[] {
  const queries: BeatQuery[] = []
  const beatText = (beat ?? '').replace(/\s+/g, ' ').trim()
  if (beatText) queries.push({ query: cutAtWord(`Latest news: ${beatText}`, BEAT_QUERY_MAX_CHARS) })
  const topics = leads
    .filter((lead) => LEAD_PLATFORM_LABELS[lead.platform] && lead.topic.trim())
    .sort((a, b) => a.rank - b.rank)
  const seen = new Set<string>()
  for (const lead of topics) {
    if (queries.length >= BEAT_SEARCH_LEAD_QUERIES + (beatText ? 1 : 0)) break
    const query = lead.topic.replace(/\s+/g, ' ').trim().slice(0, 120)
    const key = query.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    queries.push({ query, trendingOn: LEAD_PLATFORM_LABELS[lead.platform] })
  }
  return queries
}

function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return space > max / 2 ? cut.slice(0, space) : cut
}

export interface BeatSearchInput {
  queries: readonly BeatQuery[]
  /** What the pack already holds: a result that is the same page or the same story is left out. */
  existing: readonly MorningCandidate[]
  now: Date
  outlets: JudgeOutletsDeps
  search?: SourceSearch
  attribution?: CostAttribution
}

/** A found article, before the pack numbers it. */
export type BeatCandidate = Omit<OriginatedCandidate, 'id'>

export interface BeatSearchResult {
  candidates: BeatCandidate[]
  searched: number
  failed: number
  summary: PlanScanSummary
}

/** One page under two spellings (`www.`, a trailing slash, a tracking query) is one page. */
export function pageKey(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.hostname.replace(/^www\./, '').toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`
  } catch {
    return url
  }
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Dated, and before the morning. An undated page cannot show it is today's news. */
function datedBefore(publishedAt: string | undefined, now: Date): boolean {
  if (!publishedAt) return false
  const at = Date.parse(publishedAt)
  return Number.isFinite(at) && at < now.getTime()
}

export async function searchTheBeat(input: BeatSearchInput): Promise<BeatSearchResult> {
  const search = input.search ?? tavilySearchWithStatus
  const options = {
    maxResults: BEAT_SEARCH_RESULTS_PER_QUERY,
    startDate: isoDay(new Date(input.now.getTime() - TWO_SOURCE_WINDOW_DAYS * 86_400_000)),
    endDate: isoDay(input.now),
    scoreFloor: SCORE_FLOOR,
    ...(input.attribution ? { attribution: input.attribution } : {}),
  }
  const outcomes = await Promise.all(input.queries.map((q) => search(q.query, 'news', options)))
  const failed = outcomes.filter((outcome) => outcome.status === 'unavailable').length

  const existingPages = new Set(input.existing.flatMap((c) => [c.url, ...(c.sources ?? []).map((s) => s.url)]).map(pageKey))
  const existingTexts = input.existing.map((c) => ({ title: c.title, summary: c.summary }))
  const seen = new Set<string>()
  const found: { source: WebSource; trendingOn?: string }[] = []
  outcomes.forEach((outcome, index) => {
    for (const source of outcome.sources ?? []) {
      if (!source.url || !source.title?.trim()) continue
      const key = pageKey(source.url)
      if (seen.has(key) || existingPages.has(key)) continue
      seen.add(key)
      if (!datedBefore(source.published_date, input.now)) continue
      if (isSponsoredReport(source.url, source.title) || unreadableArticlePublisher(source.url)) continue
      // The feeds already carry this story: the feed copy stays the candidate.
      if (sameStoryReports(`${source.title} ${source.summary ?? ''}`, existingTexts).length > 0) continue
      // "Also trending on X" only when the article IS the trending story, not merely what its search returned.
      const { query, trendingOn } = input.queries[index]
      const sameAsTrend = trendingOn && sameStoryReports(query, [{ title: source.title, summary: source.summary ?? '' }]).length > 0
      found.push({ source, ...(sameAsTrend ? { trendingOn } : {}) })
    }
  })

  const judged = found.length > 0
    ? await judgeOutlets(found.map(({ source }) => ({ url: source.url, title: source.title })), input.outlets)
    : new Map()

  const candidates: BeatCandidate[] = []
  const kept: { title: string; summary: string }[] = []
  for (const { source, trendingOn } of found) {
    if (candidates.length >= BEAT_SEARCH_MAX_CANDIDATES) break
    const verdict = judged.get(outletHost(source.url) ?? '')
    if (verdict?.verdict !== 'reputable') continue
    const summary = (source.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, CANDIDATE_SUMMARY_CHARS)
    // Two results about one story: the first (the beat query's, then by rank) is the candidate.
    if (sameStoryReports(`${source.title} ${summary}`, kept).length > 0) continue
    kept.push({ title: source.title, summary })
    const publishedAt = source.published_date ?? null
    candidates.push({
      title: source.title.trim(),
      summary,
      publisher: verdict.publisher,
      url: source.url,
      tier: isMajorOutlet(verdict.basis) ? 'major outlet, found by a news search on the beat' : 'reputable outlet, found by a news search on the beat',
      publishedAt,
      feedArticleId: null,
      origin: 'feed',
      sources: [{ url: source.url, title: source.title.trim(), publisher: verdict.publisher, publishedAt, foundBy: ['tavily'] }],
      ...(trendingOn ? { alsoTrending: [trendingOn] } : {}),
    })
  }

  const searched = input.queries.length
  return {
    candidates,
    searched,
    failed,
    summary: {
      platform: 'web',
      platform_label: BEAT_SEARCH_LABEL,
      status: searched > 0 && failed === searched ? 'error: the search was unavailable' : 'ok',
      topics_found: candidates.length,
      note: failed === searched
        ? 'the news search was unavailable'
        : [
          `recent mornings were thin, so the news was searched for your beat${searched > 1 ? ` and ${searched - 1} trending topic(s)` : ''}`,
          `${candidates.length} article(s) from reputable outlets added`,
          ...(failed > 0 ? [`${failed} search(es) failed`] : []),
        ].join('; '),
    },
  }
}
