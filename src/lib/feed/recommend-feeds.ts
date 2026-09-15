/**
 * ENG-610 (U3) — step 2 recommends what to read from the brand and the beat.
 *
 * ── Why this exists ──
 *
 * Step 2 was one fixed list of UAE papers, tier-1 ticked for everyone. THR (a Hollywood trade)
 * read eleven Gulf dailies for a week and its Deadline scoops could never be matched to a feed;
 * Andre saw Khaleej Times offered to a UK fintech title and asked why. Nothing read the beat, the
 * brand book or the region to choose.
 *
 * Now the list is BUILT: from the publications the brand book names (Q2's `tier1Publications`),
 * the beat (the chips the client typed plus the lens's own topics), and the brand's region (U2),
 * all drawn from the verified catalogue (U1). 8–12 recommended and ticked, one plain reason each;
 * the UAE set appears only for a UAE brand. The screen stays — tick, untick, add your own — which
 * is the guardrail ENG-594 wrote down: the card's receipt names the publications read, so the
 * client must be able to see and change that list.
 *
 * ── The pool is the allowlist ──
 *
 * The save path adds a ticked suggestion by looking its URL up in a shipped list — never from the
 * request body. {@link ALL_FEED_SUGGESTIONS} is that list now: the hand-written UAE entries (their
 * notes, tiers and pool tags kept) plus every live feed in the catalogue, each already verified
 * with the ingest User-Agent. A URL not in it cannot be saved from this screen.
 *
 * PURE. No I/O, and it runs in two places on purpose: the server, for the saved state, and the
 * setup screen, over the draft — so a beat typed on step 1 changes step 2 before any save
 * (`draftSuggestions` in `routine-draft.ts`).
 */

import type { AudienceRegion } from '@/lib/editorial/brand-audience'

import {
  KNOWN_PUBLISHERS,
  knownFeedTitle,
  type KnownFeed,
  type KnownPublisher,
  type PublisherRegion,
  type PublisherTopic,
} from './known-publishers'
import { ROUTINE_FEED_SUGGESTIONS, type RoutineFeedSuggestion } from './routine-feed-suggestions'
import { FEED_JURISDICTION_GLOBAL, FEED_JURISDICTION_UAE, type FeedTier } from './sources'

/** How many the screen opens with ticked. Enough to cover a beat, few enough to read the reasons. */
export const RECOMMENDED_MIN = 8
export const RECOMMENDED_MAX = 12
/** How many more the screen lists unticked under the recommended ones. */
export const AVAILABLE_MAX = 12

export type RecommendationWhy = 'brand_book' | 'beat' | 'region' | 'wire' | 'available'

export interface RecommendedFeed extends RoutineFeedSuggestion {
  /** Ticked by default, and the reason shown on its card. */
  recommended: boolean
  reason: string
  why: RecommendationWhy
}

export interface RecommendFeedsInput {
  region: AudienceRegion
  /** The resolved beat sentence (lens topics · readers), or null. */
  beat: string | null
  primaryBeats: readonly string[]
  /** The publications the brand book names, as Q2 extracts them. */
  tier1Publications: readonly string[]
}

// ─── The pool ────────────────────────────────────────────────────────────────────────────────────

const LIFESTYLE_TOPICS: ReadonlySet<PublisherTopic> = new Set(['lifestyle', 'listings', 'property'])

/** The tier a catalogue feed is saved with — the G2 source gate's weight. Wires are `global`. */
function tierFor(feed: KnownFeed): FeedTier {
  if (feed.topics.some((topic) => LIFESTYLE_TOPICS.has(topic))) return 'tier2'
  const onlyWorld = feed.topics.every((topic) => topic === 'world' || topic === 'politics')
  return onlyWorld && feed.regions.includes('global') ? 'global' : 'tier1'
}

/**
 * ENG-643 (Andre, 2026-09-15) — the tier a catalogue PUBLISHER carries when one of its articles
 * confirms a watch-list story and the client does not read it: the best tier any of its feeds
 * would be saved with, which is what the client would have got by ticking it on step 2. A
 * publisher listed without a live feed (The Wall Street Journal, frozen since 2025) is still a
 * tier-1 outlet — the catalogue lists only real publications, and the article is real.
 */
export function knownPublisherTier(publisher: KnownPublisher): FeedTier {
  const tiers = publisher.feeds.map(tierFor)
  if (tiers.length === 0 || tiers.includes('tier1')) return 'tier1'
  return tiers.includes('global') ? 'global' : 'tier2'
}

/**
 * A catalogue feed as a suggestion. The pool tag is a boundary, not a label: only a UAE feed's
 * articles may enter the UAE idea-card pool, so everything else is `GLOBAL` (the routine reads by
 * slug and is unaffected).
 */
function suggestionFor(publisher: KnownPublisher, feed: KnownFeed): RoutineFeedSuggestion {
  return {
    name: knownFeedTitle(publisher, feed),
    feedUrl: feed.url,
    homepageUrl: publisher.homepage,
    tier: tierFor(feed),
    jurisdiction: feed.regions.includes('UAE') ? FEED_JURISDICTION_UAE : FEED_JURISDICTION_GLOBAL,
    note: `${publisher.name}${feed.section ? ` — ${feed.section}` : ''}. Verified ${feed.verified.on}, ${feed.verified.items} items.`,
  }
}

interface PoolEntry {
  suggestion: RoutineFeedSuggestion
  publisher: KnownPublisher | null
  topics: readonly PublisherTopic[]
  regions: readonly PublisherRegion[]
}

/**
 * Topics for the hand-written entries the catalogue does not hold (it excludes feeds with no
 * parseable dates — Wamda writes "EEST"). Everything else takes its topics from the catalogue.
 */
const SHIPPED_TOPICS: Readonly<Record<string, { topics: PublisherTopic[]; regions: PublisherRegion[] }>> = {
  'https://www.wamda.com/feed': { topics: ['startups', 'business', 'mena', 'gcc'], regions: ['GCC', 'UAE'] },
}

/** Every URL the screen may offer and the save may add. Hand-written UAE entries keep their words. */
function buildPool(): PoolEntry[] {
  const pool: PoolEntry[] = []
  const seen = new Set<string>()
  for (const suggestion of ROUTINE_FEED_SUGGESTIONS) {
    seen.add(suggestion.feedUrl)
    const match = catalogueEntryForUrl(suggestion.feedUrl)
    const shipped = SHIPPED_TOPICS[suggestion.feedUrl]
    pool.push({
      suggestion,
      publisher: match?.publisher ?? null,
      topics: match?.feed.topics ?? shipped?.topics ?? (suggestion.tier === 'tier2' ? ['lifestyle', 'uae'] : suggestion.tier === 'global' ? ['world'] : ['uae', 'gcc']),
      regions: match?.feed.regions ?? shipped?.regions ?? (suggestion.jurisdiction === FEED_JURISDICTION_UAE ? ['UAE'] : ['GCC', 'global']),
    })
  }
  for (const publisher of KNOWN_PUBLISHERS) {
    for (const feed of publisher.feeds) {
      if (seen.has(feed.url)) continue
      seen.add(feed.url)
      pool.push({ suggestion: suggestionFor(publisher, feed), publisher, topics: feed.topics, regions: feed.regions })
    }
  }
  return pool
}

function catalogueEntryForUrl(url: string): { publisher: KnownPublisher; feed: KnownFeed } | null {
  for (const publisher of KNOWN_PUBLISHERS) {
    const feed = publisher.feeds.find((candidate) => candidate.url === url)
    if (feed) return { publisher, feed }
  }
  return null
}

const POOL = buildPool()

/** The allowlist the save path reads: every suggestion the screen can ever show. */
export const ALL_FEED_SUGGESTIONS: readonly RoutineFeedSuggestion[] = POOL.map((entry) => entry.suggestion)

// ─── Reading the beat ────────────────────────────────────────────────────────────────────────────

/** Words in a beat, and the catalogue topics they argue for. Order matters only for the reason text. */
const BEAT_TOPICS: ReadonlyArray<readonly [RegExp, PublisherTopic[], string]> = [
  [/\b(?:fintech|payments?|banking|banks?|lending|neobank|open banking|BNPL|buy-now-pay-later|stablecoins?|licen[cs]e|remittances?)\b/i, ['fintech', 'banking', 'business', 'markets'], 'fintech and banking'],
  [/\b(?:markets?|stocks?|equities|forex|FX|trading|traders?|investors?|bonds?|commodit(?:y|ies)|gold|oil|macro)\b/i, ['markets'], 'markets'],
  [/\b(?:business|econom(?:y|ic|ics)|corporate|compan(?:y|ies)|startups?|founders?|venture|VC|IPOs?|capital markets?)\b/i, ['business', 'startups', 'economics'], 'business'],
  [/\b(?:crypto|blockchain|bitcoin|digital assets?|web3|tokeni[sz]ed)\b/i, ['crypto'], 'crypto'],
  [/\b(?:tech|technology|AI|software)\b/, ['tech'], 'technology'],
  [/\b(?:football|premier league|soccer|EPL|la liga|champions league)\b/i, ['football', 'sport'], 'football'],
  [/\b(?:cricket|IPL|PSL|test match|T20)\b/i, ['cricket', 'sport'], 'cricket'],
  [/\b(?:sports?|athletes?|match(?:es)?|UFC|combat|MMA|tennis|golf|F1|formula)\b/i, ['sport'], 'sport'],
  [/\b(?:film|films|TV|television|entertainment|hollywood|streaming|box office|casting|celebrit(?:y|ies)|cinema|trades?)\b/i, ['entertainment', 'film', 'tv'], 'film and TV'],
  [/\b(?:property|rents?|real estate|housing|landlords?)\b/i, ['property'], 'property'],
  [/\b(?:lifestyle|dining|restaurants?|events?|weekend|things to do|listings|culture|fashion)\b/i, ['lifestyle', 'listings'], 'lifestyle and listings'],
  [/\b(?:politics|elections?|government|policy|geopolit\w*|diplomacy|world news|international)\b/i, ['world', 'politics'], 'world and politics'],
  [/\b(?:expats?|visas?|commute|commuting|residents?)\b/i, ['uae', 'gcc'], 'daily life'],
]

interface BeatReading {
  topics: Set<PublisherTopic>
  /** The rows that matched, in order — each names its topics and the word the reason uses. */
  matched: Array<{ topics: readonly PublisherTopic[]; word: string }>
}

export function readBeat(beat: string | null, primaryBeats: readonly string[]): BeatReading {
  const text = [beat ?? '', ...primaryBeats].join(' · ')
  const topics = new Set<PublisherTopic>()
  const matched: BeatReading['matched'] = []
  for (const [pattern, rowTopics, word] of BEAT_TOPICS) {
    if (!pattern.test(text)) continue
    for (const topic of rowTopics) topics.add(topic)
    matched.push({ topics: rowTopics, word })
  }
  return { topics, matched }
}

/**
 * "cricket" for ESPNcricinfo on a cricket-and-football beat — the matched row that names the
 * feed's FIRST topic (its subject) wins over one that merely shares "sport".
 */
function beatWordFor(entry: PoolEntry, beat: BeatReading): string {
  const subject = entry.topics[0]
  return (
    beat.matched.find((row) => row.topics.includes(subject))?.word
    ?? beat.matched.find((row) => row.topics.some((topic) => entry.topics.includes(topic)))?.word
    ?? 'your beat'
  )
}

// ─── Region ──────────────────────────────────────────────────────────────────────────────────────

/** Which catalogue regions read as "home" for a brand's region. */
const HOME_REGIONS: Readonly<Record<AudienceRegion, PublisherRegion[]>> = {
  UAE: ['UAE', 'GCC'],
  GCC: ['GCC', 'UAE'],
  MENA: ['GCC', 'UAE'],
  UK: ['UK'],
  US: ['US'],
  AU: ['AU'],
  MY: ['MY', 'SG'],
  SG: ['SG', 'MY'],
  IN: ['IN'],
  PK: ['PK'],
  SOUTH_ASIA: ['IN', 'PK'],
  HK: ['HK'],
  GLOBAL: [],
}

/** The topic that names a region's own general news. */
const REGION_TOPIC: Readonly<Partial<Record<AudienceRegion, PublisherTopic>>> = {
  UAE: 'uae',
  GCC: 'gcc',
  MENA: 'mena',
  UK: 'uk',
  US: 'us',
  AU: 'australia',
  MY: 'malaysia',
  SG: 'singapore',
  IN: 'india',
  PK: 'pakistan',
  SOUTH_ASIA: 'asia',
  HK: 'hong-kong',
}

const REGION_NAME: Readonly<Record<AudienceRegion, string>> = {
  UAE: 'UAE', GCC: 'Gulf', MENA: 'Middle East', UK: 'UK', US: 'US', AU: 'Australian', MY: 'Malaysian',
  SG: 'Singapore', IN: 'Indian', PK: 'Pakistani', SOUTH_ASIA: 'South Asian', HK: 'Hong Kong', GLOBAL: 'global',
}

function isHome(entry: PoolEntry, region: AudienceRegion): boolean {
  return HOME_REGIONS[region].some((home) => entry.regions.includes(home))
}

function isGlobal(entry: PoolEntry): boolean {
  return entry.regions.includes('global')
}

// ─── Matching a brand-book name to a publisher ───────────────────────────────────────────────────

function words(name: string): string[] {
  return name.toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
}

/** Whole words, in sequence: "national" is not inside "international". */
function containsWords(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  return haystack.some((_, i) => needle.every((word, j) => haystack[i + j] === word))
}

/** "Deadline Hollywood" ↔ Deadline; "The Guardian (sport)" ↔ The Guardian; "WSJ" ↔ nothing (no live feed). */
function publisherNamed(name: string): KnownPublisher | null {
  const wanted = words(name)
  if (wanted.length === 0) return null
  return (
    KNOWN_PUBLISHERS.find((publisher) => {
      const have = words(publisher.name)
      return containsWords(wanted, have) || containsWords(have, wanted)
    }) ?? null
  )
}

// ─── The recommendation ──────────────────────────────────────────────────────────────────────────

/**
 * The list step 2 opens with, in the order it should read: the brand book's own publications,
 * then the beat's, then the region's main news, then one global wire; every other pool entry that
 * fits the region follows unticked. A UAE brand keeps its whole hand-written list; nobody else sees
 * a Gulf daily unless their beat asks.
 */
export function recommendFeeds(input: RecommendFeedsInput): RecommendedFeed[] {
  const beat = readBeat(input.beat, input.primaryBeats)
  const picked = new Map<string, RecommendedFeed>()
  /**
   * Each group has its own ceiling so none can crowd the others out: a brand book that names
   * fifteen papers still leaves room for the beat, the region's own paper and a wire.
   */
  const BUDGET: Record<RecommendationWhy, number> = { region: 6, brand_book: 6, beat: RECOMMENDED_MAX, wire: 1, available: 0 }
  const used: Record<RecommendationWhy, number> = { region: 0, brand_book: 0, beat: 0, wire: 0, available: 0 }
  const perPublisher = new Map<string, number>()
  const add = (entry: PoolEntry, why: RecommendationWhy, reason: string) => {
    if (picked.has(entry.suggestion.feedUrl) || picked.size >= RECOMMENDED_MAX || used[why] >= BUDGET[why]) return
    // Two sections of one paper is plenty; three fills the cap with one masthead.
    const publisherKey = entry.publisher?.name ?? entry.suggestion.name
    if (why === 'beat' && (perPublisher.get(publisherKey) ?? 0) >= 2) return
    perPublisher.set(publisherKey, (perPublisher.get(publisherKey) ?? 0) + 1)
    used[why] += 1
    picked.set(entry.suggestion.feedUrl, { ...entry.suggestion, recommended: true, reason, why })
  }

  // 0. A UAE brand keeps its hand-written papers of record first and ticked, exactly as A47 News
  //    has always seen them; the rest of that list follows unticked below.
  if (input.region === 'UAE' || input.region === 'GCC' || input.region === 'MENA') {
    for (const suggestion of ROUTINE_FEED_SUGGESTIONS) {
      const entry = POOL.find((candidate) => candidate.suggestion.feedUrl === suggestion.feedUrl)
      if (entry && suggestion.tier === 'tier1') add(entry, 'region', 'One of the UAE dailies your readers already read.')
    }
  }

  // 1. The brand book's own publications — the section that fits the beat when there is one.
  for (const name of input.tier1Publications) {
    const publisher = publisherNamed(name)
    if (!publisher || publisher.feeds.length === 0) continue
    const entries = POOL.filter((entry) => entry.publisher === publisher)
    const fitting = entries.find((entry) => entry.topics.some((topic) => beat.topics.has(topic)))
    const entry = fitting ?? entries.find((candidate) => candidate.suggestion.feedUrl === publisher.feeds[0]?.url) ?? entries[0]
    if (entry) add(entry, 'brand_book', 'Named in your brand book as a source you trust.')
  }

  // 2. The region's main news and one wire are RESERVED before the beat fills the list: two
  //    slots for the papers of record where the readers are, one for the global slot.
  const regionTopic = REGION_TOPIC[input.region]
  const staples = regionTopic
    ? POOL.filter((entry) => isHome(entry, input.region) && entry.topics[0] === regionTopic && entry.suggestion.tier === 'tier1' && !picked.has(entry.suggestion.feedUrl)).slice(0, 2)
    : []
  const wire = POOL.find((entry) => entry.suggestion.tier === 'global' && isGlobal(entry) && !picked.has(entry.suggestion.feedUrl)) ?? null
  BUDGET.beat = Math.max(0, RECOMMENDED_MAX - picked.size - staples.length - (wire ? 1 : 0))

  // 3. The beat: feeds about what the client covers, home region first, most topics in common first.
  const onBeat = POOL.filter((entry) => entry.topics.some((topic) => beat.topics.has(topic)))
    .map((entry) => ({ entry, hits: entry.topics.filter((topic) => beat.topics.has(topic)).length, home: isHome(entry, input.region) }))
    .filter(({ entry, home }) => home || isGlobal(entry))
    .sort((a, b) => Number(b.home) - Number(a.home) || b.hits - a.hits)
  for (const { entry } of onBeat) add(entry, 'beat', `Covers ${beatWordFor(entry, beat)} — your beat.`)

  // 4. Now the reserved ones.
  for (const entry of staples) add(entry, 'region', `Main news for ${REGION_NAME[input.region]} readers.`)
  if (wire) add(wire, 'wire', 'A world wire, for the global slot.')

  // 5. Everything else that fits — the region's other papers, the global feeds on this beat, and
  //    the wires — unticked, so the screen still lets a client add with one tap.
  const rest: RecommendedFeed[] = POOL.filter(
    (entry) =>
      !picked.has(entry.suggestion.feedUrl)
      && (isHome(entry, input.region)
        || (isGlobal(entry) && (input.region === 'GLOBAL' || entry.suggestion.tier === 'global' || entry.topics.some((topic) => beat.topics.has(topic))))),
  ).map((entry) => ({ ...entry.suggestion, recommended: false, reason: entry.suggestion.note, why: 'available' as const }))

  // A screen, not a catalogue: a dozen more is a choice, forty is a search. Anything beyond is one
  // pasted homepage away (ENG-640).
  return [...picked.values(), ...rest.slice(0, AVAILABLE_MAX)]
}
