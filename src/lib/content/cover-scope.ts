/**
 * ENG-988 — the cover never says more than the facts.
 *
 * Asad's Air Canada deck (A47 social posts, 1 Oct 2026) said on its cover "Air Canada won't fly to
 * Dubai until after March 2027" while slide 2 said the cut was its Toronto–Dubai flights. A reader of
 * the cover alone (Amna, on the call) took it to mean every Air Canada flight to Dubai.
 *
 * Three deterministic signals, read on the cover HEADLINE against the deck's other slides (and, for a
 * quantifier, the article):
 *
 * - **route**: a travel headline ("won't fly to Dubai") names a place the slides limit to ONE route
 *   ("Toronto–Dubai flights", "flights from Toronto to Dubai") without the other end. Two or more
 *   routes or pairings through the same place make the broader cover a fair summary.
 * - **universal**: the headline says "all", "every", "entire", "nationwide"… of something the slides
 *   and the article never quantify that way.
 * - **count** (ENG-1277): the headline promises a list ("10 tips") and the slides number a different
 *   count of items ("1." … "8."). DHA's mental-health deck (A47 social posts, 11 Oct) promised 10 and
 *   showed 8: a 10-slide deck holds the cover, eight items and the closer.
 *
 * No model judges this: a judge asked "is the cover broader than the story?" accepts fluent wording.
 * A cover that names what its slides name passes untouched. Replayed on 800 production decks with
 * their articles (2 Oct 2026): the Air Canada deck and one borderline "all Israel flights" flagged.
 */
import { isFunctionWord } from '@/lib/content/carousel-copy-meaning'

export interface CoverScopeGap {
  kind: 'route' | 'universal' | 'count'
  /** What the rewrite note names and the piece records: "Toronto–Dubai", "all Dubai flights", "10 tips". */
  detail: string
  /** A route's two ends: a narrowed headline must name both. */
  ends?: readonly [string, string]
  /** A count gap's numbered item slides: the headline's count must become this one. */
  shown?: number
}

/** What the deck pass recorded about the cover's scope (`copy_policy.cover_scope`). */
export interface CoverScopeRecord {
  /** `narrowed`: the cover names the limiting detail. `unresolved`: the cover stands, with a note. */
  status: 'narrowed' | 'unresolved'
  gaps: string[]
  /** The routes among the gaps, as their two ends: a later rewrite of the cover must keep both. */
  routes?: Array<[string, string]>
  /** The cover headline the deck pass judged and shipped: a render that keeps it changes nothing. */
  headline?: string
  /** The cover headline before the deck pass's rewrite, when one was kept. */
  before?: string
}

/** The record for a set of gaps, with each route's ends kept for the render's re-read. */
export function coverScopeRecord(
  status: CoverScopeRecord['status'],
  gaps: readonly CoverScopeGap[],
  headline: string,
  before?: string,
): CoverScopeRecord {
  const routes = gaps.flatMap((gap): Array<[string, string]> => (gap.ends ? [[gap.ends[0], gap.ends[1]]] : []))
  return {
    status,
    gaps: gaps.map((gap) => gap.detail),
    ...(routes.length > 0 ? { routes } : {}),
    headline,
    ...(before ? { before } : {}),
  }
}

/** A noun that makes "X–Y" a route: "Toronto–Dubai flights", "the Dubai–Muscat bus". */
const TRANSPORT_NOUNS = new Set([
  'route', 'routes', 'flight', 'flights', 'service', 'services', 'connection', 'connections', 'link',
  'links', 'corridor', 'line', 'rail', 'train', 'trains', 'ferry', 'ferries', 'bus', 'buses', 'sailing',
  'sailings', 'leg', 'nonstop', 'non-stop', 'direct', 'departures', 'frequencies', 'operations',
])
const FLY_VERBS = ['fly', 'flies', 'flying', 'flew', 'flown']
/** A word before "from X to Y" / "between X and Y" that makes it a route rather than a range. */
const TRAVEL_CONTEXT = new Set([...TRANSPORT_NOUNS, ...FLY_VERBS, 'operate', 'operates', 'operating', 'operated'])
/**
 * A headline about travel to a place: only then can a route on a slide be its missing scope. "Dubai
 * airport hits record traffic" over a slide about "the Dubai–London corridor" is about the airport.
 */
const HEADLINE_TRAVEL_WORDS = new Set([
  ...FLY_VERBS, 'flight', 'flights', 'route', 'routes', 'connection', 'connections', 'rail', 'train', 'trains',
  'ferry', 'ferries', 'bus', 'buses', 'sailing', 'sailings', 'nonstop', 'non-stop', 'departures',
])
/** First words of two-word place names: "New York", "Abu Dhabi", "Kuala Lumpur", "São Paulo". */
const PLACE_PREFIXES = [
  'New', 'San', 'Santa', 'Los', 'Las', 'Abu', 'Kuala', 'Hong', 'Ho', 'Sao', 'São', 'Saint', 'St\\.?', 'Rio',
  'Buenos', 'Tel', 'Cape', 'Port', 'Ras', 'Al', 'El', 'Kota', 'Phnom', 'Addis', 'Sri', 'Hamad', 'Salt',
]
/** Capitalised words that are never a place: a range of months or days is not a route. */
const NOT_PLACES = new Set([
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'the', 'a', 'an', 'this', 'that',
])

const CAP_WORD = String.raw`\p{Lu}[\p{L}\p{M}]*`
const PLACE = String.raw`(?:(?:${PLACE_PREFIXES.join('|')})\s+)?${CAP_WORD}`
const START = String.raw`(?<![\p{L}\p{N}])`
const DASH = String.raw`\s*[–—‑-]\s*`

/** "Toronto–Dubai flights", "Toronto to Dubai flights": the noun after it decides. */
const NOUN_ROUTE = new RegExp(String.raw`${START}(${PLACE})(?:${DASH}|\s+to\s+)(${PLACE})(?=\s+([\p{L}-]+))`, 'gu')
/** "from Toronto to Dubai", "between Toronto and Dubai": a travel word before it decides. */
const SPAN_ROUTE = new RegExp(String.raw`${START}(?:[Ff]rom\s+(${PLACE})\s+to|[Bb]etween\s+(${PLACE})\s+and)\s+(${PLACE})`, 'gu')
/** Any "X to Y" / "X–Y" pairing of two places, with or without a transport word. */
const PAIRED_PLACES = new RegExp(String.raw`${START}(${PLACE})(?:${DASH}|\s+to\s+)(${PLACE})`, 'gu')
/** Any "X–Y" dash pairing: "Toronto–Dubai, Montreal–Dubai flights" lists two routes, one noun. */
const DASH_PAIR = new RegExp(String.raw`${START}(${PLACE})${DASH}(${PLACE})`, 'gu')

interface Route { from: string; to: string; label: string }

const isPlace = (value: string): boolean => {
  const last = value.split(/\s+/).at(-1) ?? ''
  return !NOT_PLACES.has(last.toLocaleLowerCase()) && !NOT_PLACES.has(value.toLocaleLowerCase())
}
const pairsIn = (text: string, pattern: RegExp): Array<[string, string]> => [...text.matchAll(pattern)]
  .filter((match) => isPlace(match[1]) && isPlace(match[2]) && match[1].toLocaleLowerCase() !== match[2].toLocaleLowerCase())
  .map((match) => [match[1], match[2]])

function lastWordsBefore(text: string, index: number, count: number): string[] {
  return (text.slice(0, index).toLocaleLowerCase().match(/[\p{L}-]+/gu) ?? []).slice(-count)
}

/** The routes a passage names, in the order and spelling it gives them. */
export function routesIn(text: string): Route[] {
  const routes: Route[] = []
  const add = (from: string, to: string) => {
    if (!isPlace(from) || !isPlace(to) || from.toLocaleLowerCase() === to.toLocaleLowerCase()) return
    routes.push({ from, to, label: `${from}–${to}` })
  }
  for (const match of text.matchAll(NOUN_ROUTE)) {
    // "Toronto to Dubai flights" reads as a route; "Toronto to Dubai" alone may be a direction.
    if (TRANSPORT_NOUNS.has(match[3].toLocaleLowerCase())) add(match[1], match[2])
  }
  for (const match of text.matchAll(SPAN_ROUTE)) {
    const from = match[1] ?? match[2]
    if (lastWordsBefore(text, match.index ?? 0, 5).some((word) => TRAVEL_CONTEXT.has(word))) add(from, match[3])
  }
  return routes
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const names = (text: string, place: string): boolean =>
  new RegExp(`${START}${escapeRegExp(place).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'iu').test(text)

/**
 * The route the slides limit a place in a travel headline to, when the headline names the place and
 * not the route. One gap per place; none when the slides pair the place with two or more others, or
 * the headline already pairs it itself ("Dubai to Abu Dhabi by train", production 31b87862).
 */
function routeGaps(headline: string, bodyTexts: readonly string[]): CoverScopeGap[] {
  const travel = (headline.toLocaleLowerCase().match(/[\p{L}-]+/gu) ?? []).some((word) => HEADLINE_TRAVEL_WORDS.has(word))
  if (!travel) return []
  const pairedOnCover = new Set(pairsIn(headline, PAIRED_PLACES).flat().map((place) => place.toLocaleLowerCase()))
  const looseOnSlides = bodyTexts.flatMap((text) => pairsIn(text, DASH_PAIR))
  const byPlace = new Map<string, { counterparts: Set<string>; route: Route; scoped: boolean }>()
  for (const route of bodyTexts.flatMap(routesIn)) {
    for (const [place, other] of [[route.from, route.to], [route.to, route.from]] as const) {
      if (!names(headline, place) || pairedOnCover.has(place.toLocaleLowerCase())) continue
      const key = place.toLocaleLowerCase()
      const entry = byPlace.get(key) ?? { counterparts: new Set<string>(), route, scoped: false }
      entry.counterparts.add(other.toLocaleLowerCase())
      if (names(headline, other)) entry.scoped = true
      byPlace.set(key, entry)
    }
  }
  for (const [left, right] of looseOnSlides) {
    byPlace.get(left.toLocaleLowerCase())?.counterparts.add(right.toLocaleLowerCase())
    byPlace.get(right.toLocaleLowerCase())?.counterparts.add(left.toLocaleLowerCase())
  }
  const gaps: CoverScopeGap[] = []
  for (const { route, counterparts, scoped } of byPlace.values()) {
    if (scoped || counterparts.size !== 1) continue
    if (!gaps.some((gap) => gap.detail === route.label)) gaps.push({ kind: 'route', detail: route.label, ends: [route.from, route.to] })
  }
  return gaps
}

/**
 * A quantifier over a THING ("all Dubai flights", "every branch", "the whole fleet", "nationwide
 * outages"). Not the pronouns ("everyone's talking about…", "everything changed"): on 800 production
 * decks (2 Oct 2026) those were rhetoric, never a claim about how much of something was affected.
 */
const UNIVERSAL = /(?<![\p{L}\p{N}-])(all|every|entire|whole|nationwide|countrywide)(?![\p{L}\p{N}-])/giu
/**
 * Idioms that use a quantifier word without claiming scope: "at all", "after all", "all but",
 * "whole new", "of all time", "first of all", and a NEGATED one ("not the whole fleet" is the cover
 * scoping itself). "suspension of all Dubai flights" is NOT an idiom. A hyphenated compound
 * ("all-time", "all-rounder") never matches `UNIVERSAL` in the first place.
 */
const IDIOMS = [
  /\b(?:at|after|above|once and for|first of|most of|best of|worst of|biggest of) all$/u,
  /\b(?:not|never|nor|isn[’']t|aren[’']t|wasn[’']t|won[’']t)(?: \S+){0,2} (?:all|every|entire|whole)$/u,
  /^all (?:but|in all|eyes|set|over again|the more|the same|you need|time)\b/u,
  /^whole new\b/u,
]
/** "every day", "all week", "all three", "every 10 minutes": a time or a count, not a scope. */
const NOT_SCOPE = /^(?:\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|dozen|hundred)$|(?:day|days|night|nights|morning|mornings|evening|evenings|week|weeks|weekend|weekends|month|months|year|years|time|times|season|seasons|summer|winter|spring|autumn|hour|hours|minute|minutes|january|february|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|single)$)/u
/** Words in the slides or article that quantify a thing as fully as the cover's quantifier does. */
const SUPPORTING_WORDS = new Set(['all', 'every', 'entire', 'whole', 'nationwide', 'countrywide', 'each', 'none', 'everyone', 'everybody'])

const PHRASE_STOPS = new Set(['until', 'till', 'since', 'during', 'because', 'while'])
/** "all of its flights": the words between a quantifier and what it quantifies. */
const LEAD_INS = new Set(['of', 'the', 'its', 'their', 'his', 'her', 'our', 'your', 'this', 'these', 'those'])

interface Quantifier { phrase: string; heads: string[] }

const wordsOf = (text: string): Array<{ word: string; index: number }> =>
  [...text.toLocaleLowerCase().matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}]+)?/gu)].map((match) => ({ word: match[0], index: match.index ?? 0 }))
/** One form for singular and plural: "routes"/"route", "buses"/"bus", "classes"/"class". */
const stem = (word: string): string => {
  const base = word.replace(/[’']s$/u, '')
  if (base.length <= 3) return base
  return base.replace(/([^s])s$/u, '$1').replace(/e$/u, '')
}

/**
 * Round 3 — the names in the evidence: words the slides or article write only capitalised ("Air",
 * "Canada"), never in lower case. Decided from the evidence, not from the headline's casing: a Title
 * Case or ALL-CAPS cover capitalises every word.
 */
function namesIn(evidence: string): Set<string> {
  const stems = (pattern: RegExp) => new Set([...evidence.matchAll(pattern)].map((match) => stem(match[0].toLocaleLowerCase())))
  const lower = stems(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}\p{N}]*/gu)
  return new Set([...stems(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*/gu)].filter((word) => !lower.has(word)))
}

function quantifiersIn(text: string, evidenceNames: ReadonlySet<string>): Quantifier[] {
  const lower = text.toLocaleLowerCase()
  const words = wordsOf(text)
  const found: Quantifier[] = []
  for (const match of lower.matchAll(UNIVERSAL)) {
    const index = match.index ?? 0
    const before = lower.slice(Math.max(0, index - 20), index + match[0].length).replace(/\s+/g, ' ')
    const after = lower.slice(index, index + 40).replace(/\s+/g, ' ')
    if (IDIOMS.some((idiom) => idiom.test(before) || idiom.test(after))) continue
    const position = words.findIndex((word) => word.index === index)
    if (position === -1) continue
    // What it quantifies: "all Dubai flights", "all of its Dubai flights" — never "… until April".
    const following = words.slice(position + 1, position + 7)
    let start = 0
    while (start < following.length && start < 3 && LEAD_INS.has(following[start].word)) start++
    const rest = following.slice(start)
    const stop = rest.findIndex(({ word }) => isFunctionWord(word) || PHRASE_STOPS.has(word))
    const span = rest.slice(0, stop === -1 ? rest.length : stop)
    const quantified = span.slice(0, 3)
    // Nothing named after it ("for all"), or a time or count: no scope claimed.
    if (quantified.length === 0 || NOT_SCOPE.test(quantified[0].word)) continue
    const last = quantified[quantified.length - 1]
    // As written, when lower-casing kept every position (it does for the scripts these checks run on).
    const source = text.length === lower.length ? text : lower
    // What it is about: the common words after it ("flights" in "all Dubai flights suspended", read
    // past the names in "every Air Canada Dubai flight"), so a verb after the noun never decides alone;
    // a name only when nothing else is there — a name sits near any quantifier in a story about it.
    const commonHeads = span.map(({ word }) => stem(word)).filter((word) => !evidenceNames.has(word)).slice(0, 3)
    found.push({
      phrase: source.slice(index, last.index + last.word.length).replace(/\s+/g, ' ').trim(),
      heads: commonHeads.length > 0 ? commonHeads : quantified.map(({ word }) => stem(word)),
    })
  }
  return found
}

/**
 * Do the slides or article quantify the SAME thing as fully ("all of its flights to Dubai" supports
 * "all Dubai flights")? The cover's head noun must sit within five words of such a quantifier.
 */
function quantifierSupported(quantifier: Quantifier, evidence: string): boolean {
  const words = wordsOf(evidence).map(({ word }) => word)
  return words.some((word, index) => SUPPORTING_WORDS.has(word) && words
    .slice(Math.max(0, index - 5), index + 6)
    .some((near) => quantifier.heads.includes(stem(near))))
}

/**
 * ENG-988 — what the cover HEADLINE claims that its slides do not: a place the slides limit to one
 * route, or a quantifier ("all", "every") the slides and article never apply to the same thing.
 * Empty when the headline is no broader than the deck.
 *
 * `bodyTexts` are the other slides' copy (the route signal reads these alone: an article that also
 * mentions an unrelated route must not narrow the cover to it); `article` widens only the support a
 * quantifier may find.
 */
export function coverScopeGaps(headline: string, bodyTexts: readonly string[], article = ''): CoverScopeGap[] {
  const text = headline.replace(/\s+/g, ' ').trim()
  if (!text || bodyTexts.every((body) => !body.trim())) return []
  const evidence = [...bodyTexts, article].join('\n')
  const universal = quantifiersIn(text, namesIn(evidence))
    .filter((quantifier) => !quantifierSupported(quantifier, evidence))
    .map((quantifier): CoverScopeGap => ({ kind: 'universal', detail: quantifier.phrase }))
  const count = countGap(text, bodyTexts)
  return [...routeGaps(text, bodyTexts), ...universal, ...(count ? [count] : [])]
}

const LIST_NUMBER = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)`
const LIST_NOUN = String.raw`(tips|things|ways|reasons|steps|signs|rules|facts|lessons|ideas|habits|mistakes|questions|myths|secrets|tricks|hacks|places|spots|picks|changes|takeaways)`
const LIST_NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
}

/**
 * The list count a headline promises: "10 tips", "five mental health tips", or the shown share of a
 * longer list, "8 of DHA's 10 tips" (8). Null when the headline promises no list.
 */
export function promisedListCount(headline: string): number | null {
  const share = headline.match(new RegExp(String.raw`\b${LIST_NUMBER}\s+of\s+(?:[\p{L}'’.-]+\s+){0,5}?${LIST_NUMBER}\s+(?:[\p{L}-]+\s+){0,2}?${LIST_NOUN}\b`, 'iu'))
  const list = share ?? headline.match(new RegExp(String.raw`\b${LIST_NUMBER}\s+(?:[\p{L}-]+\s+){0,2}?${LIST_NOUN}\b`, 'iu'))
  if (!list) return null
  const token = list[1].toLowerCase()
  return /^\d+$/.test(token) ? Number(token) : LIST_NUMBER_WORDS[token] ?? null
}

/** How many of the slides open on a list number ("1. Check in with yourself", "2) …"). */
export function numberedItemSlides(bodyTexts: readonly string[]): number {
  return bodyTexts.filter((body) => /^\s*\d{1,2}\s*[.)]\s/u.test(body)).length
}

/**
 * ENG-1277 — the headline promises a list the slides do not show in full. Read only when the slides
 * number their items: a deck that tells "5 things" without numbering them gives no count to compare.
 */
function countGap(headline: string, bodyTexts: readonly string[]): CoverScopeGap | null {
  const promised = promisedListCount(headline)
  const shown = numberedItemSlides(bodyTexts)
  if (promised === null || shown === 0 || promised === shown) return null
  const detail = headline.match(new RegExp(String.raw`\b${LIST_NUMBER}\s+(?:[\p{L}-]+\s+){0,2}?${LIST_NOUN}\b`, 'iu'))?.[0] ?? String(promised)
  return { kind: 'count', detail, shown }
}

/**
 * Does a rewritten headline close every gap? A route gap is closed only by naming BOTH its ends: a
 * headline that drops the place ("Air Canada suspends flights") is broader, not narrower, and one that
 * pairs the place with another end ("Vancouver–Dubai") names the wrong route.
 */
export function coverScopeClosed(headline: string, gaps: readonly CoverScopeGap[], bodyTexts: readonly string[], article = ''): boolean {
  if (coverScopeGaps(headline, bodyTexts, article).length > 0) return false
  return gaps.every((gap) => !gap.ends || gap.ends.every((end) => names(headline, end)))
}

const NUMBER_WORDS = new Set([
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'twenty',
  'thirty', 'forty', 'fifty', 'hundred', 'thousand', 'million', 'billion', 'half', 'dozen', 'double', 'triple',
])

/**
 * Names and numbers a cover rewrite brought that the old cover, the slides and the article never had:
 * a figure, a number word, or a capitalised word. The rewrite may move a fact from a slide onto the
 * cover; it may not add one (a model told not to invent still invents). Case-blind, singular or plural.
 */
export function coverScopeInventions(candidate: string, evidence: string): string[] {
  const known = new Set(wordsOf(evidence).map(({ word }) => stem(word)))
  const knownNumbers = new Set((evidence.match(/\d[\d,.]*/g) ?? []).map((token) => token.replace(/[,.]+$/u, '').replace(/,/g, '')))
  const invented = new Set<string>()
  for (const token of candidate.match(/\d[\d,.]*/g) ?? []) {
    const number = token.replace(/[,.]+$/u, '').replace(/,/g, '')
    if (!knownNumbers.has(number)) invented.add(token)
  }
  for (const { word } of wordsOf(candidate)) {
    if (NUMBER_WORDS.has(word) && !known.has(stem(word))) invented.add(word)
  }
  for (const match of candidate.matchAll(/\p{Lu}[\p{L}\p{M}]*/gu)) {
    if (!known.has(stem(match[0].toLocaleLowerCase()))) invented.add(match[0])
  }
  return [...invented]
}

function mergedRoutes(stored: ReadonlyArray<[string, string]>, gaps: readonly CoverScopeGap[]): { routes?: Array<[string, string]> } {
  const routes: Array<[string, string]> = [...stored]
  for (const gap of gaps) {
    if (!gap.ends) continue
    const key = gap.ends.join('–').toLocaleLowerCase()
    if (!routes.some((route) => route.join('–').toLocaleLowerCase() === key)) routes.push([gap.ends[0], gap.ends[1]])
  }
  return routes.length > 0 ? { routes } : {}
}

/**
 * ENG-988 review — the layered render may rewrite the cover again to fit its real box (a shorter
 * headline, the shortener, the leading-words fallback), and any of them can drop "Toronto–". The deck
 * pass's record is re-read on the cover the render ships, against the slides the deck pass read (the
 * writer's copy), so the piece never says "narrowed" over a broad cover, nor keeps a note a rewrite
 * here made untrue. A cover the render did not change keeps its record as it was. Null when the deck
 * pass recorded nothing (the check did not apply to this deck).
 */
export function coverScopeAfterRender(
  stored: unknown,
  headline: string,
  bodyTexts: readonly string[],
  article: string,
): { record: CoverScopeRecord; broad: boolean } | null {
  if (!stored || typeof stored !== 'object') return null
  const record = stored as Partial<CoverScopeRecord>
  if (record.status !== 'narrowed' && record.status !== 'unresolved') return null
  const storedGaps = Array.isArray(record.gaps) ? record.gaps.filter((gap): gap is string => typeof gap === 'string') : []
  const routes = Array.isArray(record.routes)
    ? record.routes.filter((route): route is [string, string] => Array.isArray(route) && route.length === 2 && route.every((end) => typeof end === 'string'))
    : []
  const kept: CoverScopeRecord = {
    status: record.status,
    gaps: storedGaps,
    ...(routes.length > 0 ? { routes } : {}),
    ...(typeof record.headline === 'string' ? { headline: record.headline } : {}),
    ...(typeof record.before === 'string' ? { before: record.before } : {}),
  }
  if (typeof record.headline === 'string' && record.headline.trim() === headline.trim()) {
    return { record: kept, broad: record.status === 'unresolved' }
  }
  const gaps = coverScopeGaps(headline, bodyTexts, article)
  // A route the deck pass named must keep both ends: "Air Canada pauses flights" names no place, so
  // no gap is found in it, and it is broader than "…Toronto–Dubai flights".
  const lostRoute = routes.some((ends) => !ends.every((end) => names(headline, end)))
  const broad = gaps.length > 0 || lostRoute
  return {
    record: {
      ...kept,
      status: broad ? 'unresolved' : 'narrowed',
      gaps: gaps.length > 0 ? gaps.map((gap) => gap.detail) : storedGaps,
      // Round 3, finding 2 — the routes a later re-read must keep: the deck pass's and any found now.
      ...mergedRoutes(routes, gaps),
      headline,
    },
    broad,
  }
}
