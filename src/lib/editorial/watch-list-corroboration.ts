/**
 * ENG-643 (U5, step 2) — social breaks it, the web proves it.
 *
 * ── What this is for ──
 *
 * A watch-list story that no ticked publication carries stays "Breaking on your watch list": visible,
 * and not makeable, because a social post is never a source (ENG-482) and gate G2 refuses one with
 * no exception — the exception was tried and reverted the same day (PR #876/#877). THR's first week
 * was eight Deadline exclusives and a blank card. Andre's call of 2026-09-14: not a beat-wide news
 * search on quiet days (ENG-602 stays cancelled) but ONE web search per such story, and when the
 * press has it, the article is the source. The gate passes it on its own terms; nothing is added
 * to the gate.
 *
 * ── ⚠ A false confirmation is worse than none ──
 *
 * A two-day news search for a five-word caption returns a RELATED article from the same outlet —
 * its top story of the day, not this one. Promoted, that article becomes a pick with the wrong
 * source, and it carries the cluster's "8 watched accounts had this 5 hours before Bloomberg" —
 * the sentence `headStartHours`' docblock calls the worst thing this feature could say. So:
 *
 *   • a result counts only when `sameStory` says the caption and the article are the same story —
 *     the matcher scales its floor to the shorter text, so a Bloomberg-style caption matches its
 *     own headline and a "the moment that won the derby" caption honestly does not;
 *   • a caption with fewer than {@link MIN_STORY_TOKENS} story words is never searched — too short
 *     to be a query is too short for any match to be believed;
 *   • the head start uses the article's own date and is dropped when the search returns none — the
 *     usual fallback to "now" would inflate the credit for every undated result.
 *
 * ── An outlet the client reads, or one the catalogue knows, becomes a pick ──
 *
 * An article from a host that matches one of the workspace's own feeds takes THAT feed's tier —
 * the client ticked it — and becomes a candidate. Andre's decision (2026-09-15): an article from a
 * publisher in the verified catalogue (`known-publishers.ts` — Reuters, Bloomberg, BBC…) that the
 * client does NOT read also becomes a candidate, with the tier the client would have got by ticking
 * it (`knownPublisherTier`); the receipt counts those separately. Any other outlet — a blog, a site
 * nobody verified — is shown ON the watch-list story ("Reported by …") and the story stays where it
 * was, still recorded as a lead: `research-ranking-config.ts` refuses an inferred tier list, and a
 * guessed tier that G2 refused would leave the story neither in the watch list nor a pick — lost
 * in both directions, the outcome `closeResolvedLeads` orders its writes around.
 *
 * ── The search is a vendor call inside a budget ──
 *
 * At most {@link CORROBORATION_CAP} stories, the most-agreed first; {@link CORROBORATION_POOL} at a
 * time (six at once invites a 429 the client would read as our outage); each call has Tavily's own
 * 8 s timeout and never throws. `nothing_found` and `failed` are different claims and stay apart
 * on the receipt. Searches are counted into the run's vendor calls; Tavily bills a monthly plan and
 * a made-up per-call price would be a number nobody measured.
 */
import { tavilySearchWithStatus, type TavilySearchOutcome, type WebSource } from '@/lib/ai/research-topic'
import {
  AGGREGATOR_HOSTS,
  AGGREGATOR_PATH_HINTS,
  PRESS_RELEASE_HOSTS,
  PRESS_RELEASE_PATH_HINTS,
} from '@/lib/ai/research-ranking-config'
import { knownPublisherForUrl, unreadableArticlePublisher } from '@/lib/feed/known-publishers'
import { knownPublisherTier } from '@/lib/feed/recommend-feeds'
import { hostMatchesSuffixes, isSocialHost } from '@/lib/net/social-hosts'
import type { WorkspaceFeedSource } from '@/lib/feed/workspace-feeds'

import { CANDIDATE_SUMMARY_CHARS } from './morning-pack'
import type { OriginatedCandidate, SocialAgreement, UnreportedStory } from './social-origin'
import { buildWordWeights, sameStory, storyTokens } from './story-clusters'
import { headStartHours, type HeadStart } from './watched-story-leads'
import type { PlanScanSummary } from './types'

/** Stories searched per morning. Start low; the receipt says how many were searched and confirmed. */
export const CORROBORATION_CAP = 6
/** Concurrent searches. */
export const CORROBORATION_POOL = 3
/** How far back the press may have reported it. The watched read itself covers 24 hours. */
export const CORROBORATION_WINDOW_DAYS = 2
/** Below this many story words a caption is not a query. */
export const MIN_STORY_TOKENS = 3
/** Tavily's own relevance floor, the one the research tool uses. */
const SCORE_FLOOR = 0.3
const RESULTS_PER_SEARCH = 5

/**
 * Video hosts. `isVideoSourceClass` takes a class the operator's own video reader assigns — it is
 * not derivable from a URL — and `SOCIAL_HOST_SUFFIXES` leaves youtube.com off on purpose, so a
 * YouTube result would otherwise walk straight through to a citable candidate.
 */
const VIDEO_HOST_SUFFIXES = ['youtube.com', 'youtu.be', 'vimeo.com', 'dailymotion.com'] as const

/** What the press said, shown on a story that stays in the watch list. */
export interface ReportedBy {
  publisher: string
  url: string
  publishedAt: string | null
}

export type CorroborationOutcome = 'confirmed' | 'reported' | 'nothing_found' | 'failed'

export interface CorroborationResult {
  /** Articles from the client's own feeds, as candidates. Prepend them: the prompt truncates from the end. */
  candidates: OriginatedCandidate[]
  /** Stories another outlet reported, annotated; still unreported for every other purpose. */
  reportedBy: Map<UnreportedStory, ReportedBy>
  /** Stories that became candidates and so leave the watch list. */
  confirmed: Set<UnreportedStory>
  /** Of the confirmed, how many came from a catalogue publisher the client does not read. */
  confirmedByKnownPublisher: number
  searched: number
  failed: number
  /** The receipt line, or null when nothing was searched. */
  summary: PlanScanSummary | null
}

export type CorroborationSearch = (
  query: string,
  topic: 'general' | 'news',
  options: { maxResults?: number; startDate?: string | null; scoreFloor?: number },
) => Promise<TavilySearchOutcome>

export interface CorroborateInput {
  stories: readonly UnreportedStory[]
  feeds: readonly Pick<WorkspaceFeedSource, 'name' | 'feed_url' | 'homepage_url' | 'tier' | 'enabled'>[]
  now: Date
  /** The next free `cN` — the feed candidates own `c1…cN`. */
  nextCandidateNumber: number
  search?: CorroborationSearch
}

/**
 * The query: the caption's first line, cleaned for a NEWS search.
 *
 * 6 Oct 2026 (A47 News's "SALMAN KHAN IS COMING TO DUBAI TOMORROW! 🚨⁠", which Khaleej Times had
 * reported): the query was the account's name + the raw caption. Measured on Tavily's news search:
 *   - "gulfbuzz SALMAN KHAN IS COMING TO DUBAI TOMORROW! ⁠" → Instagram and Facebook pages only;
 *   - "gulfbuzz Salman Khan is coming to Dubai tomorrow"     → nothing;
 *   - "Salman Khan is coming to Dubai tomorrow"               → Gulf News, Tribune India.
 * The handle pulls the account's own social pages, which can never back a story, so it is used only
 * when the caption leaves nothing to search. Invisible format characters (the U+2060 word joiner
 * Instagram captions carry) and shouting are removed too.
 */
export function corroborationQuery(story: UnreportedStory): string {
  let caption = story.title
    .split('\n')[0]
    .replace(/#\w+/g, ' ')
    .replace(/[\p{Extended_Pictographic}️]/gu, ' ')
    .replace(/\p{Cf}/gu, '')
    .replace(/[!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const letters = caption.replace(/[^\p{L}]/gu, '')
  if (letters.length >= 8 && letters === letters.toUpperCase()) {
    // ALL CAPS reads as one shouted token to a search engine; sentence case reads as words.
    caption = caption.charAt(0) + caption.slice(1).toLowerCase()
  }
  if (caption.length >= 12) return caption.slice(0, 120).trim()
  const account = story.firstBy.replace(/^@/, '')
  return `${account} ${caption}`.slice(0, 120).trim()
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

/** The client's own feed whose host the article lives on, if any. Enabled feeds only. */
function feedForUrl(
  url: string,
  feeds: CorroborateInput['feeds'],
): CorroborateInput['feeds'][number] | null {
  const host = hostOf(url)
  if (!host) return null
  for (const feed of feeds) {
    if (!feed.enabled) continue
    const feedHost = hostOf(feed.feed_url)
    const homeHost = feed.homepage_url ? hostOf(feed.homepage_url) : null
    for (const candidate of [feedHost, homeHost]) {
      if (!candidate) continue
      const bare = candidate.replace(/^(feeds?|rss)\./, '')
      if (host === bare || host.endsWith(`.${bare}`)) return feed
    }
  }
  return null
}

/**
 * A result that could be a report: a real article on a non-social, non-video host that is neither
 * a press-release wire nor an aggregator. The same host and path lists the research ranking scores
 * against (`research-ranking-config.ts`), read directly — `source-quality.ts` wraps them behind the
 * grounded judge and its imports, which a morning read has no use for.
 */
function isReport(source: WebSource): boolean {
  if (!source.url || !source.title?.trim()) return false
  if (isSocialHost(source.url) || hostMatchesSuffixes(source.url, VIDEO_HOST_SUFFIXES)) return false
  if (hostMatchesSuffixes(source.url, PRESS_RELEASE_HOSTS) || hostMatchesSuffixes(source.url, AGGREGATOR_HOSTS)) return false
  let path: string
  try {
    path = new URL(source.url).pathname.toLowerCase()
  } catch {
    return false
  }
  return ![...PRESS_RELEASE_PATH_HINTS, ...AGGREGATOR_PATH_HINTS].some((hint) => path.includes(hint))
}

/** The article that is THE SAME STORY as the caption, or null. Tavily's order is relevance order. */
export function sameStoryResult(story: UnreportedStory, sources: readonly WebSource[]): WebSource | null {
  const reports = sources.filter(isReport)
  if (reports.length === 0) return null
  const texts = reports.map((source) => `${source.title} ${source.summary ?? ''}`)
  const weights = buildWordWeights([story.title, ...texts])
  const post = asPost(story.title)
  const index = texts.findIndex((text) => sameStory(post, asPost(text), weights))
  return index === -1 ? null : reports[index]
}

/** The shape `sameStory` compares. Only the caption matters to it. */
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

function agreementOf(story: UnreportedStory): SocialAgreement {
  return {
    accounts: story.accounts,
    ...(story.foundThrough ? { foundThrough: story.foundThrough } : {}),
    firstBy: story.firstBy,
    topEngagement: story.topEngagement,
    postUrl: story.postUrl,
  }
}

function isoDaysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10)
}

/** Run `work` over `items` with at most `size` in flight. Order of results follows `items`. */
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

export async function corroborateWatchList(input: CorroborateInput): Promise<CorroborationResult> {
  const search = input.search ?? tavilySearchWithStatus
  const empty: CorroborationResult = {
    candidates: [],
    reportedBy: new Map(),
    confirmed: new Set(),
    confirmedByKnownPublisher: 0,
    searched: 0,
    failed: 0,
    summary: null,
  }

  const eligible = input.stories
    .filter((story) => storyTokens(story.title).size >= MIN_STORY_TOKENS)
    .slice(0, CORROBORATION_CAP)
  if (eligible.length === 0) return empty

  const startDate = isoDaysAgo(input.now, CORROBORATION_WINDOW_DAYS)
  const outcomes = await mapPool(eligible, CORROBORATION_POOL, async (story) => {
    const found = await search(corroborationQuery(story), 'news', {
      maxResults: RESULTS_PER_SEARCH,
      startDate,
      scoreFloor: SCORE_FLOOR,
    })
    if (found.status === 'unavailable') return { story, outcome: 'failed' as const, source: null }
    // ENG-999 — a readable report further down the list beats a paywalled one at the top: only a
    // readable one can become a pick. The paywalled one still counts as "reported by".
    const source = found.sources
      ? sameStoryResult(story, found.sources.filter((s) => !unreadableArticlePublisher(s.url)))
        ?? sameStoryResult(story, found.sources)
      : null
    return source
      ? { story, outcome: 'found' as const, source }
      : { story, outcome: 'nothing_found' as const, source: null }
  })

  const result: CorroborationResult = { ...empty, searched: eligible.length }
  let number = input.nextCandidateNumber

  for (const { story, outcome, source } of outcomes) {
    if (outcome === 'failed') {
      result.failed += 1
      continue
    }
    if (outcome === 'nothing_found' || !source) continue

    const publishedAt = source.published_date ?? null
    const feed = feedForUrl(source.url, input.feeds)
    const known = feed ? null : knownPublisherForUrl(source.url)
    // ENG-999 — a paper whose articles we cannot open (FT, NYT…) confirms the story was REPORTED,
    // and is said on the card as such, but never becomes a pick: a scheduled piece researches
    // exactly its source URL and could only die on it. Checked for the client's own feeds too.
    const unopenable = unreadableArticlePublisher(source.url)
    if ((!feed && !known) || unopenable) {
      result.reportedBy.set(story, {
        publisher: unopenable?.name ?? source.source_name ?? hostOf(source.url) ?? 'the press',
        url: source.url,
        publishedAt,
      })
      continue
    }
    const publisher = feed ? feed.name : known!.name
    const tier = feed ? feed.tier : knownPublisherTier(known!)
    if (!feed) result.confirmedByKnownPublisher += 1

    // Only a dated article can be said to have come AFTER the post. Undated: no credit, no lie.
    const hours = publishedAt && story.firstPostedAt
      ? headStartHours({ firstPostedAt: story.firstPostedAt, firstSeenAt: input.now.toISOString() }, publishedAt, input.now)
      : null
    const headStart: HeadStart | undefined = hours
      ? { accounts: [...(story.foundThrough ?? story.accounts)], firstBy: story.firstBy, hours, publisher }
      : undefined

    result.candidates.push({
      id: `c${number++}`,
      title: source.title.trim(),
      summary: (source.summary ?? '').slice(0, CANDIDATE_SUMMARY_CHARS),
      publisher,
      url: source.url,
      tier,
      publishedAt,
      feedArticleId: null,
      origin: 'corroborated',
      agreement: agreementOf(story),
      ...(headStart ? { headStart } : {}),
    })
    result.confirmed.add(story)
  }

  const confirmed = result.candidates.length
  const byOwn = confirmed - result.confirmedByKnownPublisher
  const byKnown = result.confirmedByKnownPublisher
  const reported = result.reportedBy.size
  const everyFailed = result.failed === result.searched
  result.summary = {
    platform: 'web',
    platform_label: 'The web',
    status: everyFailed ? 'error: the search was unavailable' : 'ok',
    topics_found: confirmed + reported,
    note: everyFailed
      ? `${result.searched} watch-list ${plural(result.searched, 'story', 'stories')} could not be searched`
      : [
        `searched ${result.searched} watch-list ${plural(result.searched, 'story', 'stories')}`,
        `${byOwn} confirmed by a publication you read`,
        ...(byKnown > 0 ? [`${byKnown} by a known publisher you don’t read`] : []),
        ...(reported > 0 ? [`${reported} reported elsewhere`] : []),
        ...(result.failed > 0 ? [`${result.failed} ${plural(result.failed, 'search', 'searches')} failed`] : []),
      ].join('; '),
  }
  return result
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}
