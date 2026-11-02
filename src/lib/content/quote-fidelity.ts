/**
 * ENG-1820 (3/4) — quotation marks on a carousel mean "these are their exact words".
 *
 * Aurum, 2 Nov: a podcast carousel put a paraphrase of Gary Ting in quotation marks, and Amna rejected
 * it. This module is the code half of the writer's rule: every span the deck sets in quotation marks
 * must be found word for word in the EVIDENCE — the article, and the sources' own excerpts (what the
 * claim gate judges; most real quotes reach the deck from a source through the storyboard, measured
 * on prod: 56 of 60 misses against the article alone were in a source). A pasted video's excerpt
 * counts only up to its summary: the video model's paraphrase is never somebody's exact words. A miss
 * on the writer's first answer is asked once more; anything still missing loses its quotation marks
 * (the words stay, as reported speech) rather than shipping as somebody's words. PURE.
 */
import { quotedSpans as quotedSpansAnyMarks } from '@/lib/content/carousel-copy-meaning'
import type { Source } from '@/lib/content/sources'
import { VIDEO_SUMMARY_LABEL } from '@/lib/ingest/youtube-quote-bank-format'

/** Shorter than this is a term or a title in quotes ("smart money"), not somebody's words. */
const MIN_QUOTE_WORDS = 4
/** A part of a quote either side of an ellipsis that is checked on its own. */
const MIN_PART_WORDS = 3

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
const words = (s: string) => norm(s).split(' ').filter(Boolean)

/** Every span in quotation marks (“…”, "…", «…», ‘…’) of at least {@link MIN_QUOTE_WORDS} words, as written. */
export function quotedSpans(text: string): string[] {
  return quotedSpansAnyMarks(text).filter((span) => words(span).length >= MIN_QUOTE_WORDS)
}

/** What a deck's quotes are checked against: the article, then every source excerpt (a video's up to its summary). */
export function quoteEvidence(news: { title?: string | null; deep_research_article?: string | null; summary?: string | null; sources?: readonly Source[] }): string {
  const excerpts = (news.sources ?? []).map((s) => {
    const excerpt = s.excerpt ?? ''
    const summaryAt = s.source_class === 'video' ? excerpt.indexOf(VIDEO_SUMMARY_LABEL) : -1
    return summaryAt >= 0 ? excerpt.slice(0, summaryAt) : excerpt
  })
  return [news.title ?? '', news.deep_research_article || news.summary || '', ...excerpts].join('\n')
}

/**
 * An EXAMPLE in quotation marks, not somebody's words: a question ("“What do you earn now?”") or a line
 * set after a label ("Before: “Draft an update email…”", "Try: …", "e.g. …"). Measured on prod after the
 * evidence fix: every remaining miss (12 of 80 quotes) was one of these, none was speech. PURE.
 */
function isIllustration(text: string, span: string): boolean {
  if (/\?\s*$/.test(span)) return true
  const at = text.indexOf(span)
  const before = at > 0 ? text.slice(Math.max(0, at - 16), at - 1) : ''
  return /(?:^|[\s(])(?:before|after|try|ask|ask it|prompt|example|e\.g\.|say|instead|not|type|write)\s*[:：]?\s*$/i.test(before)
}

/** Quoted spans in `texts` the evidence does not hold word for word (each part either side of an ellipsis on its own). */
export function quotesNotInEvidence(texts: readonly string[], evidence: string): string[] {
  const haystack = ` ${norm(evidence)} `
  const holds = (part: string) => haystack.includes(` ${words(part).join(' ')} `)
  return texts.flatMap((text) => quotedSpans(text).filter((span) => !isIllustration(text, span))).filter((span) => {
    const parts = span.split(/…|\.\.\./).filter((part) => words(part).length >= MIN_PART_WORDS)
    return parts.length === 0 ? !holds(span) : !parts.every(holds)
  })
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `text` with the quotation marks (any kind, mixed or spaced) around each of `spans` removed; the words stay. */
export function unquoteSpans(text: string, spans: readonly string[]): string {
  let out = text
  for (const span of spans) {
    out = out.replace(new RegExp(`[“"«‘]\\s*${escape(span.trim())}\\s*[”"»’]`, 'g'), span.trim())
  }
  return out
}

/** The text fields of a carousel copy answer that a reader sees. */
export function carouselCopyTexts(value: { slides?: unknown; caption?: unknown }): string[] {
  const slides = Array.isArray(value.slides) ? value.slides : []
  const fields = slides.flatMap((slide) => {
    const s = (slide ?? {}) as Record<string, unknown>
    return [s.headline, s.body, s.secondary_body, s.eyebrow]
  })
  return [...fields, value.caption].filter((t): t is string => typeof t === 'string' && t.length > 0)
}

/** The same answer with the quotation marks around `spans` removed in every field. */
export function unquoteCarouselCopy<T extends { slides?: unknown; caption?: unknown }>(value: T, spans: readonly string[]): T {
  if (spans.length === 0) return value
  const fix = (t: unknown) => (typeof t === 'string' ? unquoteSpans(t, spans) : t)
  const slides = Array.isArray(value.slides)
    ? value.slides.map((slide) => {
        const s = { ...((slide ?? {}) as Record<string, unknown>) }
        for (const key of ['headline', 'body', 'secondary_body', 'eyebrow']) if (key in s) s[key] = fix(s[key])
        return s
      })
    : value.slides
  return { ...value, slides, caption: fix(value.caption) }
}
