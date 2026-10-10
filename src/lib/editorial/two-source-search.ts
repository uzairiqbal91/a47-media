import { tavilySearchWithStatus, type TavilySearchOutcome, type WebSource } from '@/lib/ai/research-topic'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { unreadableArticlePublisher } from '@/lib/feed/known-publishers'

import {
  isSubjectsOwnSite,
  judgeOutlets,
  outletHost,
  outletKey,
  sameOwner,
  type JudgeOutletsDeps,
  type OutletBasis,
} from './outlet-reputability'
import { SAME_STORY_RESULTS_PER_STORY, distinctiveWords, worthAsking, type SameStoryJudge } from './same-story-judge'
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
  options: { maxResults?: number; startDate?: string | null; endDate?: string | null; scoreFloor?: number; attribution?: CostAttribution },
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
  /**
   * ENG-1070 — also search the open web, and let TWO independent websites carry the story when no
   * news outlet does (Andre, 6 Oct). Social-first watch-list stories only; the post-model gate's
   * searches for feed picks leave it off.
   */
  web?: boolean
  /** The accounts that posted it: a site of theirs is not independent coverage (ENG-1070). */
  posters?: readonly string[]
}

/** A website behind a two-website story that the workspace owner has not yet said they trust. */
export interface PendingOutlet {
  host: string
  publisher: string
  url: string
}

/**
 * ENG-1071 — where a source came from: the client's own feed (a report already in hand), the first
 * search engine (Tavily in production), or the second (Exa). A page both engines returned is both.
 * Kept on the plan item's sources as `found_by`, so a morning's card can be counted by engine.
 */
export type SourceEngine = 'feed' | 'tavily' | 'exa'

export interface SourcedReport {
  url: string
  title: string
  summary: string
  publisher: string
  publishedAt: string | null
  outlet: string
  basis: OutletBasis
  foundBy: SourceEngine[]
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
   *
   * ENG-1070 (6 Oct): a `web` story no news outlet carries also qualifies on TWO INDEPENDENT
   * WEBSITES, each reputable, trusted by the workspace, or `unsure` — see {@link viaWeb}.
   */
  qualifies: boolean
  /** ENG-1070 — qualified by the two-website rule rather than a news rule. */
  viaWeb: boolean
  /** ENG-1070 — the `unsure` sites among the two, which the owner is asked about on the card. */
  pending: PendingOutlet[]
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
  /** ENG-1070 — the AI same-event check for results the word matcher turned down. */
  sameStory?: SameStoryJudge
  search?: SourceSearch
  /**
   * A second engine searched beside `search` for every story (`second-search.ts`). A page only it
   * found counts only once the same-story judge confirms it — never on words alone, because it
   * carries no publish date — so it does nothing without `sameStory`.
   */
  secondSearch?: SourceSearch
  /** Replay: a result with no `published_date` cannot prove it predates `now`, so it is dropped. */
  requireDatedBefore?: boolean
  windowDays?: number
  pool?: number
  /** ENG-1141 — the morning run every search here is charged to. */
  attribution?: CostAttribution
}

export const TWO_SOURCE_RESULTS_PER_SEARCH = 8
/** Pages only the second engine found that are put to the same-story judge, beside the first engine's. */
export const SECOND_SEARCH_RESULTS_ASKED = 6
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

/** One page under two spellings (`www.`, a trailing slash, a tracking query) is one page. */
function pageKey(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.hostname.replace(/^www\./, '').toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`
  } catch {
    return url
  }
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

/**
 * ENG-1070 — a paid page is not coverage: sponsored, partner and advertorial paths, or a title that
 * says so. Lovin's "Snoopy Beats is turning Fujairah into Milkshake Ranch" sits under /sponsored/.
 */
const SPONSORED_PATH = /\/(sponsored|sponsored-content|partner-content|partnercontent|advertorial|advertorials|promoted|paid-post|brandvoice|brand-voice)(\/|$)/i
const SPONSORED_TITLE = /^\s*(sponsored|advertorial|paid partnership|promoted)\b|\((sponsored|advertorial)\)|\|\s*sponsored\b/i

export function isSponsoredReport(url: string, title: string): boolean {
  try {
    if (SPONSORED_PATH.test(new URL(url).pathname)) return true
  } catch {
    // An unparseable URL is judged on its title alone.
  }
  return SPONSORED_TITLE.test(title)
}

/**
 * ENG-1070 — the poster's own website is not independent coverage: lovin.co for @lovindubai,
 * whatson.ae for @whatsondubai, timeout.com for @timeoutdubai. Compared as the outlet's first label
 * against the start of each posting handle, four letters or more, so "lovin" matches "lovindubai"
 * and a short label like "the" never matches anything.
 */
export function isPostersOwnSite(url: string, posters: readonly string[]): boolean {
  const label = outletKey(url)?.split('.')[0]?.replace(/[^a-z0-9]/g, '')
  if (!label || label.length < 4) return false
  return posters.some((handle) => {
    const bare = handle.replace(/^@/, '').toLowerCase().replace(/[^a-z0-9]/g, '')
    return bare.length >= 4 && (bare.startsWith(label) || label.startsWith(bare))
  })
}

/**
 * ENG-1216 — the two-website rule's subject check, ONE definition for the pre-model search and the
 * post-model gate (`two-source-gate.ts`). A major outlet (the client's own feeds, the verified
 * catalogue) is a newsroom whatever the story names; anything else named after the story's subject
 * (`isSubjectsOwnSite`) is that subject's own publicity, never an independent website.
 */
export function isSubjectsOwnWebsite(url: string, basis: OutletBasis, storyText: string): boolean {
  return !isMajorOutlet(basis) && isSubjectsOwnSite(url, storyText)
}

/**
 * Two pages report the same story as each other: both confirmed by the judge, or the word matcher
 * says so, or — for the two-website rule only — they share three or more DISTINCTIVE words. The
 * last is needed because the matcher, weighting words across just these two texts, gives the very
 * words they share almost no weight.
 */
function reportSameAsEachOther(
  a: { url: string; title: string; summary: string },
  b: { url: string; title: string; summary: string },
  aiConfirmed: ReadonlySet<string>,
  /** The two-website rule only: also accept three shared distinctive words. News rules never do. */
  sharedWords = false,
): boolean {
  if (aiConfirmed.has(a.url) && aiConfirmed.has(b.url)) return true
  if (sameStoryReports(`${a.title} ${a.summary}`, [{ title: b.title, summary: b.summary }]).length > 0) return true
  if (!sharedWords) return false
  // THREE, not two: a full name alone ("Sheikh Mohammed") must not pair two different events
  // (review round 2). "Snoopy Beats … back" pairs; the two halves of a roundup share none.
  const left = distinctiveWords(`${a.title} ${a.summary}`)
  let shared = 0
  for (const word of distinctiveWords(`${b.title} ${b.summary}`)) if (left.has(word)) shared += 1
  return shared >= 3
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
    const options = {
      maxResults: TWO_SOURCE_RESULTS_PER_SEARCH,
      startDate,
      endDate,
      scoreFloor: SCORE_FLOOR,
      ...(deps.attribution ? { attribution: deps.attribution } : {}),
    }
    // ENG-1070 — the news search and the open-web search run AT ONCE, so a web story costs the
    // morning no extra round.
    // The second engine runs in the same round too: it finds pages the first never indexed.
    const [news, web, second] = await Promise.all([
      search(story.query, 'news', options),
      story.web ? search(story.query, 'general', options) : Promise.resolve(null),
      deps.secondSearch && deps.sameStory ? deps.secondSearch(story.query, 'general', options) : Promise.resolve(null),
    ])
    // A failed search is still the FIRST engine's outage, as before: the second engine answering must
    // not hide it, or a feed story the gate would have re-searched is marked as searched (review, 6 Oct).
    const failed = news.status === 'unavailable' && (!story.web || web?.status === 'unavailable')
    // Every page each engine returned, before any is filtered: a page both returned is both's find.
    const engines = new Map<string, Set<SourceEngine>>()
    const note = (sources: readonly WebSource[] | null | undefined, engine: SourceEngine) => {
      for (const source of sources ?? []) {
        if (!source.url) continue
        const key = pageKey(source.url)
        engines.set(key, (engines.get(key) ?? new Set<SourceEngine>()).add(engine))
      }
    }
    note(news.sources, 'tavily')
    note(web?.sources, 'tavily')
    note(second?.sources, 'exa')
    const seen = new Set<string>()
    const fresh = (source: WebSource) => {
      if (!source.url || !source.title?.trim()) return false
      // Seen BEFORE the date check: a page the first engine dated after `now` must not come back as
      // the second engine's undated copy.
      const key = pageKey(source.url)
      if (seen.has(key)) return false
      seen.add(key)
      return datedBefore(source.published_date, deps.now, required)
    }
    const usable = [...(news.sources ?? []), ...(web?.sources ?? [])].filter(fresh)
    const secondOnly = (second?.sources ?? []).filter(fresh)
    const wordMatched = sameStoryReports(story.matchText, usable)
    const firstRest = deps.sameStory
      ? usable
        .filter((source) => !wordMatched.includes(source) && worthAsking(story.matchText, source))
        .slice(0, SAME_STORY_RESULTS_PER_STORY)
      : []
    // Undated, so asked even when the words match: the judge sees each page's date or "date
    // unknown", the word matcher sees neither.
    const secondRest = deps.sameStory
      ? secondOnly.filter((source) => worthAsking(story.matchText, source)).slice(0, SECOND_SEARCH_RESULTS_ASKED)
      : []
    return { story, failed, wordMatched, firstRest, secondRest, rest: [...firstRest, ...secondRest], engines }
  })

  // Judged and asked AT ONCE: the outlet judge sees every host (word matches first, so the host cap
  // never drops one of them), the same-story judge sees the results the word matcher turned down.
  const toReport = (source: { url: string; title: string }) => ({ url: source.url, title: source.title })
  const everyReport = [
    ...stories.flatMap((story) => (story.known ?? []).map(toReport)),
    ...found.flatMap((f) => f.wordMatched.map(toReport)),
    ...found.flatMap((f) => f.firstRest.map(toReport)),
    // The second engine's pages LAST: the outlet judge caps how many hosts it is shown, and its many
    // unfamiliar sites must not push out a later story's first-engine pages (review, 6 Oct).
    ...found.flatMap((f) => f.secondRest.map(toReport)),
  ]
  const toAsk = found.filter((f) => f.rest.length > 0)
  const [judged, aiSame] = await Promise.all([
    judgeOutlets(everyReport, deps.outlets),
    deps.sameStory && toAsk.length > 0
      ? deps.sameStory(
        toAsk.map((f) => ({
          key: f.story.key,
          text: f.story.matchText,
          results: f.rest.map((r) => ({ title: r.title, summary: r.summary ?? null, url: r.url, publishedAt: r.published_date ?? null })),
        })),
        { today: endDate },
      )
      : Promise.resolve(new Map<string, Set<number>>()),
  ])

  const results = new Map<string, TwoSourceResult>()
  let failed = 0
  for (const { story, failed: searchFailed, wordMatched, rest, engines } of found) {
    const knownPages = new Set((story.known ?? []).map((k) => pageKey(k.url)))
    const foundBy = (url: string): SourceEngine[] => {
      const key = pageKey(url)
      const searched = engines.get(key) ?? new Set<SourceEngine>()
      return (['feed', 'tavily', 'exa'] as const).filter((engine) => (engine === 'feed' ? knownPages.has(key) : searched.has(engine)))
    }
    const confirmed = aiSame.get(story.key) ?? new Set<number>()
    const aiMatched = rest.filter((_, index) => confirmed.has(index))
    const aiUrls = new Set(aiMatched.map((m) => m.url))
    const candidates = [
      ...(story.known ?? []).map((k) => ({ url: k.url, title: k.title, summary: '', publishedAt: k.publishedAt })),
      ...[...wordMatched, ...aiMatched].map((m) => ({ url: m.url, title: m.title, summary: m.summary ?? '', publishedAt: m.published_date ?? null })),
    ].filter((report) => !isSponsoredReport(report.url, report.title))
    const chosen: SourcedReport[] = []
    const outletsTaken = new Set<string>()
    let otherReport: TwoSourceResult['otherReport'] = null
    // Outlets we already know we can open (the client's feeds, the catalogue) first: the maker pins
    // every source, and one unreadable pinned URL ends the piece. Stable within each rank.
    const rank = (url: string) => {
      const basis = judged.get(outletHost(url) ?? '')?.basis
      return basis === 'client_feed' ? 0 : basis === 'catalogue' ? 1 : basis === 'workspace' ? 2 : basis === 'remembered' ? 3 : 4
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
      if ([...outletsTaken].some((taken) => sameOwner(taken, outlet!)) || chosen.length >= 2) continue
      // Round-3 spot check (5 Oct): beside a major paper, a second source is only worth showing if it
      // is major too — "I'd prefer the major UAE publications where available".
      if (chosen.length === 1 && isMajorOutlet(chosen[0].basis) && !isMajorOutlet(verdict!.basis)) continue
      // The two outlets must report the SAME story as EACH OTHER, not merely each overlap the post: a
      // roundup caption ("Today: Airtel Money eyes the UAE… and a 42-year record falls") matches two
      // different stories, and pairing them is two outlets backing two halves of nothing (replay, 5 Oct).
      // ENG-1070: when BOTH pages were confirmed by the same-story judge — which is told to confirm
      // nothing for a roundup post — the judge's answer stands in for the word check. One confirmed
      // page beside a word-matched one still needs the words (review, 6 Oct).
      if (chosen.length === 1 && !reportSameAsEachOther(chosen[0], report, aiUrls)) continue
      outletsTaken.add(outlet!)
      chosen.push({
        url: report.url,
        title: report.title.trim(),
        summary: report.summary,
        publisher: verdict!.publisher,
        publishedAt: report.publishedAt,
        outlet: outlet!,
        basis: verdict!.basis,
        foundBy: foundBy(report.url),
      })
    }
    if (searchFailed) failed += 1
    const status: TwoSourceStatus =
      chosen.length >= 2 ? 'two' : chosen.length === 1 ? 'one' : searchFailed ? 'failed' : 'none'
    const qualifies =
      chosen.length >= 2
      || chosen.some((report) => isMajorOutlet(report.basis))
      || (story.popular === true && chosen.length === 1)
    if (qualifies || !story.web) {
      results.set(story.key, { status, reports: chosen, otherReport, searchFailed, qualifies, viaWeb: false, pending: [] })
      continue
    }

    // ENG-1070 — no news rule carried it: TWO INDEPENDENT WEBSITES may. Each reputable, trusted by
    // this workspace, or `unsure` (asked about on the card); never the poster's own site, never a
    // paid page (filtered above), never a host the judge refused.
    const sites: { report: (typeof candidates)[number]; verdict: NonNullable<ReturnType<typeof judged.get>>; outlet: string }[] = []
    const sitesTaken = new Set<string>()
    const byTrust = [...candidates].sort((a, b) => {
      const v = (url: string) => (judged.get(outletHost(url) ?? '')?.verdict === 'reputable' ? 0 : 1)
      return v(a.url) - v(b.url)
    })
    for (const report of byTrust) {
      const host = outletHost(report.url)
      const outlet = outletKey(report.url)
      const verdict = host ? judged.get(host) : undefined
      if (!host || !outlet || !verdict) continue
      if (verdict.verdict !== 'reputable' && verdict.verdict !== 'unsure') continue
      if (unreadableArticlePublisher(report.url) || isPostersOwnSite(report.url, story.posters ?? [])) continue
      // ENG-1216 — nor the subject's or organiser's own site (vae.ahk.de for "AHK Oktoberfest").
      if (isSubjectsOwnWebsite(report.url, verdict.basis, story.matchText)) continue
      // ENG-1078 — never two sites of one owner (newsroom.porsche.com + iconsofporsche.com).
      if ([...sitesTaken].some((taken) => sameOwner(taken, outlet))) continue
      // The two sites must report the SAME story as each other, exactly as the news rule demands —
      // a roundup caption matched on its two halves is two sites backing two stories (review, 6 Oct).
      if (sites.length === 1 && !reportSameAsEachOther(sites[0].report, report, aiUrls, true)) continue
      sitesTaken.add(outlet)
      sites.push({ report, verdict, outlet })
      if (sites.length === 2) break
    }
    if (sites.length < 2) {
      results.set(story.key, { status, reports: chosen, otherReport, searchFailed, qualifies: false, viaWeb: false, pending: [] })
      continue
    }
    results.set(story.key, {
      status: 'two',
      reports: sites.map(({ report, verdict, outlet }) => ({
        url: report.url,
        title: report.title.trim(),
        summary: report.summary,
        publisher: verdict.publisher,
        publishedAt: report.publishedAt,
        outlet,
        basis: verdict.basis,
        foundBy: foundBy(report.url),
      })),
      otherReport,
      searchFailed,
      qualifies: true,
      viaWeb: true,
      pending: sites
        .filter(({ verdict }) => verdict.verdict === 'unsure')
        .map(({ report, verdict }) => ({ host: verdict.host, publisher: verdict.publisher, url: report.url })),
    })
  }
  return { results, searched: stories.length, failed }
}
