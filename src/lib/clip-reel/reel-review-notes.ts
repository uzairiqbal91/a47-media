/**
 * ENG-1601 (production, 22 Oct) — a chat reel of a pasted @CPL clip went out with the writer's own
 * evidence hedge on screen and in its Instagram caption: "Navin Bidaisee took a stunning catch to
 * dismiss Quinton de Kock after he reached a hundred in the CPL. The available report does not confirm
 * the venue or how the catch was taken." The second sentence is for the person approving the plan,
 * never for the public. And the words came from a 2 Sep report about a catch the clip's own 21 Oct post
 * may not show: nobody was told the two could not be tied.
 *
 * - `publicWordsAndNote`: a page's body keeps only what it states; a sentence about what OUR research
 *   does not confirm is taken out of it and kept as the page's review note (with the writer's own note).
 *   A public caveat ("could not be independently verified") is news, and stays.
 * - `clipDateNote`: a clip posted more than a week from every source its page's words come from is
 *   named on the plan, for the person to check it shows the same story.
 *
 * PURE.
 */
import { carouselSentences, caveatClauses, carouselSourceNames, headlineHasFiniteVerb, talksAboutOurSources, type CarouselSourceNameInput } from '@/lib/content/carousel-copy-meaning'

import type { StyledClip, StyledPage, StyledRequest } from './styled-request'

/** The most a review note keeps (it is a line on the plan card, not a report). */
export const REVIEW_NOTE_MAX_CHARS = 600
/** A clip posted further than this from every dated source of its page is flagged for a person. */
export const CLIP_SOURCE_GAP_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Someone is named saying it: reporting, never a note about our research ("Officials say…", "…, police
 * said", "…, the ministry stated", "…verified by investigators").
 */
// Never after "not": "Available reports do not say…" is the gap, not someone saying it.
const ATTRIBUTED = /(?<!\b(?:not|never)\s+)(?<!n['’]t\s+)\b(?:say|says|said|told|according\s+to|announced|reported|claimed|claims|stated|states)\b|\b(?:verified|confirmed|reported|stated)\s+by\b/i

/**
 * Review of #1973 — ONLY a hedge about OUR evidence (the research, the report or the sources we used)
 * leaves the posted words. A public caveat is news and stays where it is: "The claim could not be
 * independently verified", "It is unclear when the ban ends", "The cause has not been confirmed".
 * The carousel check (`talksAboutOurSources`: "the available / supplied / cited report…", "the
 * research…", a present-tense "The report does not specify…", one of our sources by name), plus the
 * shapes a reel writer used that it does not read:
 */
const OUR_EVIDENCE_HEDGES: readonly RegExp[] = [
  // "Available reports do not say…", "Available information does not confirm…"
  /\bavailable\s+(?:reports?|sources?|information|coverage|details|accounts?)\s+(?:does|do|did)\s*(?:not|n['’]t)\b/i,
  // "The source does not establish…", "This coverage does not confirm…" (present tense: ours, as ENG-890 measured)
  /^(?:the|this|that)\s+(?:source|report|article|coverage|account)\s+(?:does|do)\s*(?:not|n['’]t)\s+(?:confirm|establish|say|state|specify|identify|show|verify|describe|mention|detail|make\s+clear)\b/i,
  // "No available source confirms…"
  /\bno\s+available\s+(?:source|report|coverage|account)\s+(?:confirms?|says|states|establishes|verifies|shows)\b/i,
]

function isEvidenceHedge(text: string, sourceNames: readonly string[]): boolean {
  const clause = text.trim()
  if (!clause) return false
  // One of our sources by name is the attribution itself, so it never excuses its own gap.
  if (talksAboutOurSources(clause, sourceNames)) return true
  return !ATTRIBUTED.test(clause) && OUR_EVIDENCE_HEDGES.some((pattern) => pattern.test(clause))
}

/** The claim before a hedging clause, only when it is a whole statement on its own (never "The footage."). */
function standingLead(sentence: string, sourceNames: readonly string[]): string | null {
  const clauses = caveatClauses(sentence)
  const first = clauses.findIndex((clause) => isEvidenceHedge(clause, sourceNames))
  if (first <= 0) return null
  const start = sentence.indexOf(clauses[first])
  if (start <= 0) return null
  const lead = sentence.slice(0, start).replace(/[\s,;:—–-]+$/u, '').trim()
  if (lead.split(/\s+/).length < 3 || !headlineHasFiniteVerb(lead) || isEvidenceHedge(lead, sourceNames)) return null
  return /[.!?]$/.test(lead) ? lead : `${lead}.`
}

/** One line with each hedge sentence taken out, or the line exactly as it was when it has none. */
function stripLine(line: string, sourceNames: readonly string[], hedges: string[]): string {
  const sentences = carouselSentences(line)
  if (!sentences.some((sentence) => isEvidenceHedge(sentence, sourceNames))) return line
  const kept: string[] = []
  for (const sentence of sentences) {
    if (!isEvidenceHedge(sentence, sourceNames)) { kept.push(sentence); continue }
    hedges.push(sentence)
    // A hedge in a later clause: the claim before it stays when it stands alone; otherwise the sentence
    // stays whole (a public sentence is never cut to a fragment), and its copy is the note.
    if (!isEvidenceHedge(caveatClauses(sentence)[0] ?? '', sourceNames)) kept.push(standingLead(sentence, sourceNames) ?? sentence)
  }
  return kept.join(' ')
}

/**
 * Text with every hedge about our evidence taken out, and the hedges themselves. Read line by line, so
 * a caption's hook line, paragraphs and hashtag line keep their own lines; a line left empty goes with
 * its break. Text with no hedge comes back exactly as it was. PURE.
 */
export function splitEvidenceHedges(text: string, sourceNames: readonly string[] = []): { text: string; hedges: string[] } {
  if (!text.trim()) return { text, hedges: [] }
  const hedges: string[] = []
  const parts = text.split(/(\n+)/)
  const out: string[] = []
  let gap = ''
  for (let i = 0; i < parts.length; i += 2) {
    const line = stripLine(parts[i], sourceNames, hedges)
    const after = parts[i + 1] ?? ''
    if (!line.trim()) { if (after.length > gap.length) gap = after; continue }
    if (out.length) out.push(gap)
    out.push(line)
    gap = after
  }
  return hedges.length ? { text: out.join(''), hedges } : { text, hedges: [] }
}

/** One note from its parts, once each, held to the plan card's length. PURE. */
export function joinReviewNote(parts: readonly (string | null | undefined)[]): string | undefined {
  const seen = new Set<string>()
  const kept: string[] = []
  for (const part of parts) {
    const note = (part ?? '').replace(/\s+/g, ' ').trim()
    if (!note || seen.has(note.toLowerCase())) continue
    seen.add(note.toLowerCase())
    kept.push(/[.!?]$/.test(note) ? note : `${note}.`)
  }
  const joined = kept.join(' ')
  return joined ? joined.slice(0, REVIEW_NOTE_MAX_CHARS) : undefined
}

/**
 * The words a page shows and posts, and the note its reviewer reads: the writer's own review note,
 * then every hedge taken out of the body. Our sources are named as the caveat check reads them (a
 * name the story itself carries is a party, never our source). PURE.
 */
export function publicWordsAndNote(
  words: { body: string; reviewNote?: string | null },
  sources: readonly CarouselSourceNameInput[],
  storyTexts: readonly (string | null | undefined)[] = [],
): { body: string; reviewNote?: string } {
  const split = splitEvidenceHedges(words.body, carouselSourceNames(sources, { storyTexts }))
  const reviewNote = joinReviewNote([words.reviewNote, ...split.hedges])
  return { body: split.text.trim(), ...(reviewNote ? { reviewNote } : {}) }
}

/**
 * When a clip was posted: its stored post time, else the time an X or TikTok post id carries (both
 * ids hold the moment they were made). Null when unknown. PURE.
 */
export function clipPostedAt(clip: Pick<StyledClip, 'postUrl' | 'postedAt'>): Date | null {
  const stored = clip.postedAt ? Date.parse(clip.postedAt) : Number.NaN
  if (Number.isFinite(stored)) return new Date(stored)
  return postedAtOfUrl(clip.postUrl)
}

/** The moment an X status or TikTok video id was made, read from the id itself. PURE. */
export function postedAtOfUrl(url: string): Date | null {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^(?:www\.|mobile\.)/, '')
    if (host === 'x.com' || host === 'twitter.com') {
      const id = parsed.pathname.match(/\/status(?:es)?\/(\d{10,20})/)?.[1]
      // X ids: milliseconds since 4 Nov 2010 in the bits above the lowest 22.
      return id ? validDate(Number((BigInt(id) >> BigInt(22)) + BigInt(1288834974657))) : null
    }
    if (host.endsWith('tiktok.com')) {
      const id = parsed.pathname.match(/\/video\/(\d{15,20})/)?.[1]
      // TikTok ids: seconds since 1970 in the bits above the lowest 32.
      return id ? validDate(Number(BigInt(id) >> BigInt(32)) * 1000) : null
    }
  } catch {
    return null
  }
  return null
}

function validDate(ms: number): Date | null {
  // Never a date before X existed or after now plus a day: an id that is not one of theirs.
  return ms > Date.UTC(2010, 10, 1) && ms < Date.now() + DAY_MS ? new Date(ms) : null
}

const dayOf = (date: Date, withYear: boolean) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' })

/**
 * The plan's note when its clip cannot be tied to the research by date: the clip was posted more than
 * {@link CLIP_SOURCE_GAP_DAYS} days from every dated source its page's words come from. Null when the
 * page has no researched words, no clip, or no dates to compare. PURE.
 */
export function clipDateNote(page: Pick<StyledPage, 'clip' | 'newsId' | 'sources'>): string | null {
  if (!page.clip || !page.newsId) return null
  const posted = clipPostedAt(page.clip)
  if (!posted) return null
  const dated = page.sources
    .map((source) => (source.published_date ? Date.parse(source.published_date) : Number.NaN))
    .filter((ms) => Number.isFinite(ms))
  if (!dated.length) return null
  const nearest = dated.reduce((best, ms) => (Math.abs(ms - posted.getTime()) < Math.abs(best - posted.getTime()) ? ms : best))
  if (Math.abs(nearest - posted.getTime()) <= CLIP_SOURCE_GAP_DAYS * DAY_MS) return null
  const source = new Date(nearest)
  const withYear = source.getUTCFullYear() !== posted.getUTCFullYear()
  return `The clip was posted on ${dayOf(posted, withYear)}, but the closest source its words come from is dated ${dayOf(source, withYear)}: check the clip shows this same story before approving.`
}

/**
 * Everything a person should check on a page before approving it (shown on the plan card and with
 * the finished video, never on it or its caption). Slides cut from one video share that video and
 * its research, so its date is not compared there. PURE.
 */
export function pageReviewNotes(request: Pick<StyledRequest, 'moments'>, page: Pick<StyledPage, 'reviewNote' | 'clip' | 'newsId' | 'sources'>): string[] {
  // ENG-1617 — where the clip came from, when a clean copy replaced a cluttered one.
  return [page.reviewNote, request.moments ? null : clipDateNote(page), page.clip?.sourceNote].filter((note): note is string => Boolean(note?.trim()))
}
