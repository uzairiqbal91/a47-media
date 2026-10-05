import { tavilySearchWithStatus, type TavilySearchOutcome, type WebSource } from '@/lib/ai/research-topic'
import { unreadableArticlePublisher } from '@/lib/feed/known-publishers'

import { judgeOutlets, outletHost, outletKey, type JudgeOutletsDeps, type OutletBasis } from './outlet-reputability'
import { buildWordWeights, sameStory } from './story-clusters'

/**
 * ENG-1025 — find the reputable outlets that had reported a story by the morning.
 *
 * The rule the social-first morning rests on (softened 5 Oct, see `qualifies`): a story is pickable
 * with one MAJOR outlet, or with two different reputable newsrooms — or, for a POPULAR watch-list
 * post (6 Oct, {@link isPopularWatchStory}), with one reputable newsroom of any kind. "Different" is the registrable domain (`edition.cnn.com` and
 * `cnn.com` are one outlet), "reputable" is `outlet-reputability.ts`, and "by the morning" is the
 * caller's `now`: a result dated after it is dropped, and a replay (`requireDatedBefore`) also drops
 * a result with no date at all, because it cannot prove the article existed at that morning's card
 * time. That is the replay's most important no-hindsight rule.
 *
 * One search per story, every outlet judged in ONE batch afterwards, so a morning of ten stories
 * costs ten searches and one small-model call — not ten of each.
 */

export type SourceSearch = (
  query: string,
  topic: 'general' | 'news',
  options: { maxResults?: number; startDate?: string | null; endDate?: string | null; scoreFloor?: number },
) => Promise<TavilySearchOutcome>

export interface StoryToSource {
  key: string
  /** What is searched. */
  query: string
  /** What a result must be the same story as (a caption, or a title and summary). */
  matchText: string
  /** Reports already in hand — a feed article the story matched counts as its first outlet. */
  known?: readonly { url: string; title: string; publishedAt: string | null }[]
  /** ENG-1025 follow-up — a popular watch-list post qualifies on ONE reputable outlet. */
  popular?: boolean
}

export interface SourcedReport {
  url: string
  title: string
  summary: string
  publisher: string
  publishedAt: string | null
  outlet: string
  basis: OutletBasis
}

export type TwoSourceStatus = 'two' | 'one' | 'none' | 'failed'

export interface TwoSourceResult {
  status: TwoSourceStatus
  /** The chosen reputable reports, at most two, different outlets. */
  reports: SourcedReport[]
  /** The first same-story report that did NOT qualify, for "Reported by …" on the card. */
  otherReport: { url: string; publisher: string; publishedAt: string | null } | null
  /** The search itself did not answer — an outage, whatever `status` the known reports reached. */
  searchFailed: boolean
  /**
   * Andre, 5 Oct (after the round-2 blind vote went 9–4 against the strict rule): a story is
   * pickable with ONE MAJOR outlet — a publication the client reads, or the hand-verified catalogue
   * (Gulf News, Khaleej Times, The National, Reuters…) — or with TWO separate reputable outlets of any
   * other kind.
   *
   * Andre, 6 Oct (after A47 News's first social-first morning took nothing from its watch list): a
   * POPULAR watch-list post ({@link isPopularWatchStory}) is pickable with ONE outlet the AI judges
   * reputable, of any kind. Every other story still needs one major outlet or two reputable ones.
   */
  qualifies: boolean
}

/** A major outlet carries a story on its own: the client's own feeds and the verified catalogue. */
export function isMajorOutlet(basis: OutletBasis): boolean {
  return basis === 'client_feed' || basis === 'catalogue'
}

/** ENG-1025 follow-up — posted by at least this many watched accounts makes a post popular… */
export const POPULAR_MIN_ACCOUNTS = 2
/** …or at least this many likes and comments on its best post. */
export const POPULAR_MIN_ENGAGEMENT = 1_000

/**
 * ENG-1025 follow-up (Andre, 6 Oct) — a watch-list story popular enough to be picked on ONE reputable
 * outlet: posted by {@link POPULAR_MIN_ACCOUNTS}+ watched accounts, or {@link POPULAR_MIN_ENGAGEMENT}+
 * likes and comments on one post. The ONE definition both the pre-model check
 * (`findTwoReputableSources`) and the post-model gate (`two-source-gate.ts`) ask, so they cannot drift.
 */
export function isPopularWatchStory(accountCount: number, topEngagement: number | null | undefined): boolean {
  return accountCount >= POPULAR_MIN_ACCOUNTS || (topEngagement ?? 0) >= POPULAR_MIN_ENGAGEMENT
}

export interface TwoSourceDeps {
  now: Date
  outlets: JudgeOutletsDeps
  search?: SourceSearch
  /** Replay: a result with no `published_date` cannot prove it predates `now`, so it is dropped. */
  requireDatedBefore?: boolean
  windowDays?: number
  pool?: number
}

export const TWO_SOURCE_RESULTS_PER_SEARCH = 8
export const TWO_SOURCE_WINDOW_DAYS = 2
const SCORE_FLOOR = 0.3

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Every report in `sources` that is the same story as `text`, in the order given. */
export function sameStoryReports<T extends { title: string; summary?: string }>(text: string, sources: readonly T[]): T[] {
  if (sources.length === 0) return []
  const texts = sources.map((source) => `${source.title} ${source.summary ?? ''}`)
  const weights = buildWordWeights([text, ...texts])
  const post = asPost(text)
  return sources.filter((_, index) => sameStory(post, asPost(texts[index]), weights))
}

function asPost(caption: string) {
  return {
    account: '@web',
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

function datedBefore(publishedAt: string | undefined | null, now: Date, required: boolean): boolean {
  if (!publishedAt) return !required
  const at = Date.parse(publishedAt)
  if (!Number.isFinite(at)) return !required
  return at < now.getTime()
}

async function mapPool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker))
  return results
}

export async function findTwoReputableSources(
  stories: readonly StoryToSource[],
  deps: TwoSourceDeps,
): Promise<{ results: Map<string, TwoSourceResult>; searched: number; failed: number }> {
  const search = deps.search ?? tavilySearchWithStatus
  const startDate = isoDay(new Date(deps.now.getTime() - (deps.windowDays ?? TWO_SOURCE_WINDOW_DAYS) * 86_400_000))
  const endDate = isoDay(deps.now)
  const required = deps.requireDatedBefore ?? false

  const found = await mapPool(stories, deps.pool ?? 3, async (story) => {
    const outcome = await search(story.query, 'news', {
      maxResults: TWO_SOURCE_RESULTS_PER_SEARCH,
      startDate,
      endDate,
      scoreFloor: SCORE_FLOOR,
    })
    if (outcome.status === 'unavailable') return { story, failed: true, matches: [] as WebSource[] }
    const usable = (outcome.sources ?? []).filter(
      (source) => source.url && source.title?.trim() && datedBefore(source.published_date, deps.now, required),
    )
    return { story, failed: false, matches: sameStoryReports(story.matchText, usable) }
  })

  const everyReport = [
    ...stories.flatMap((story) => (story.known ?? []).map((k) => ({ url: k.url, title: k.title }))),
    ...found.flatMap((f) => f.matches.map((m) => ({ url: m.url, title: m.title }))),
  ]
  const judged = await judgeOutlets(everyReport, deps.outlets)

  const results = new Map<string, TwoSourceResult>()
  let failed = 0
  for (const { story, failed: searchFailed, matches } of found) {
    const candidates = [
      ...(story.known ?? []).map((k) => ({ url: k.url, title: k.title, summary: '', publishedAt: k.publishedAt })),
      ...matches.map((m) => ({ url: m.url, title: m.title, summary: m.summary ?? '', publishedAt: m.published_date ?? null })),
    ]
    const chosen: SourcedReport[] = []
    const outletsTaken = new Set<string>()
    let otherReport: TwoSourceResult['otherReport'] = null
    // Outlets we already know we can open (the client's feeds, the catalogue) first: the maker pins
    // every source, and one unreadable pinned URL ends the piece. Stable within each rank.
    const rank = (url: string) => {
      const basis = judged.get(outletHost(url) ?? '')?.basis
      return basis === 'client_feed' ? 0 : basis === 'catalogue' ? 1 : basis === 'remembered' ? 2 : 3
    }
    candidates.sort((a, b) => rank(a.url) - rank(b.url))
    for (const report of candidates) {
      const host = outletHost(report.url)
      const outlet = outletKey(report.url)
      const verdict = host ? judged.get(host) : undefined
      const qualifies = Boolean(outlet && verdict?.verdict === 'reputable' && !unreadableArticlePublisher(report.url))
      if (!qualifies) {
        otherReport ??= { url: report.url, publisher: verdict?.publisher ?? host ?? 'the press', publishedAt: report.publishedAt }
        continue
      }
      if (outletsTaken.has(outlet!) || chosen.length >= 2) continue
      // Round-3 spot check (5 Oct): beside a major paper, a second source is only worth showing if it
      // is major too — "I'd prefer the major UAE publications where available".
      if (chosen.length === 1 && isMajorOutlet(chosen[0].basis) && !isMajorOutlet(verdict!.basis)) continue
      // The two outlets must report the SAME story as EACH OTHER, not merely each overlap the post: a
      // roundup caption ("Today: Airtel Money eyes the UAE… and a 42-year record falls") matches two
      // different stories, and pairing them is two outlets backing two halves of nothing (replay, 5 Oct).
      if (chosen.length === 1 && sameStoryReports(`${chosen[0].title} ${chosen[0].summary}`, [{ title: report.title, summary: report.summary }]).length === 0) {
        continue
      }
      outletsTaken.add(outlet!)
      chosen.push({
        url: report.url,
        title: report.title.trim(),
        summary: report.summary,
        publisher: verdict!.publisher,
        publishedAt: report.publishedAt,
        outlet: outlet!,
        basis: verdict!.basis,
      })
    }
    if (searchFailed) failed += 1
    const status: TwoSourceStatus =
      chosen.length >= 2 ? 'two' : chosen.length === 1 ? 'one' : searchFailed ? 'failed' : 'none'
    const qualifies =
      chosen.length >= 2
      || chosen.some((report) => isMajorOutlet(report.basis))
      || (story.popular === true && chosen.length === 1)
    results.set(story.key, { status, reports: chosen, otherReport, searchFailed, qualifies })
  }
  return { results, searched: stories.length, failed }
}
