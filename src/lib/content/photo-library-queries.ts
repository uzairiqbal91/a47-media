import { z } from 'zod'
import { callOpenRouterWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CarouselImageMatchSlide } from '@/lib/content/carousel-image-matcher'

/**
 * ENG-982 — what to type into a free photo library for each picture slide the cited photos left
 * uncovered.
 *
 * A library (Wikimedia Commons, Openverse) matches words in a file's title and description, so it
 * answers "Dubai Metro train" or "semiconductor wafer" and never "OpenAI Launches Dots Always-On" —
 * the article-title query the desk used to send, which is why everyday subjects (chips, a runway, a
 * petrol pump) came back with nothing (1 Oct audit: 0 of 4 on a "real chip photography" ask). One
 * small model call turns each slide's copy into the concrete, photographable things that would
 * honestly illustrate it: its named place, building, vehicle or product when it has one, otherwise
 * the everyday subject the slide is about.
 *
 * Fails open: no key, a timeout, a truncated or unreadable reply all give no queries, and the desk
 * searches with its entity and title queries as before.
 */

export const PHOTO_LIBRARY_QUERIES_TAG = 'carousel.photo-library-queries'
/** At most this many queries per slide. */
export const PHOTO_LIBRARY_QUERIES_PER_SLIDE = 2
const TIMEOUT_MS = 15_000
const MAX_WORDS = 5

const SYSTEM = `You pick search terms for free photo libraries (Wikimedia Commons, Flickr Creative Commons) for a factual news carousel.
For each slide, give up to ${PHOTO_LIBRARY_QUERIES_PER_SLIDE} short queries (2 to 4 words, English) that each name ONE concrete thing a camera could photograph and that would honestly illustrate that slide:
- the slide's named place, building, vehicle, venue or product when it has one ("Dubai Metro train", "Huawei smartphone", "Etihad Rail train");
- otherwise the everyday subject the slide is about ("semiconductor wafer", "fashion runway", "petrol pump", "trading floor", "robot arm", "data centre servers");
- when the story is set in one city or country and the subject is something a reader would expect to see THERE (streets, traffic, homes, shops, transport, skyline), put the place in the query ("Dubai traffic", "Abu Dhabi skyline"): a photo of somewhere else is refused.
Never abstract words (strategy, growth, impact, future), dates, numbers, headlines or slogans. Never a person's name unless the slide is about that person.
Return ONLY JSON: {"slides":[{"position":1,"queries":["...","..."]}]}`

const replySchema = z.object({
  slides: z.array(z.object({
    position: z.number().int().positive(),
    queries: z.array(z.string()).default([]),
  })),
})

export interface PhotoLibraryQueriesResult {
  status: 'completed' | 'failed' | 'skipped'
  /** Slide position → its queries, most fitting first. */
  bySlide: Map<number, string[]>
  error?: string
}

/** A query a library can answer: letters, digits, spaces, apostrophes and hyphens; 1–5 words. */
export function cleanLibraryQuery(query: string): string | null {
  const cleaned = query.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim()
  const words = cleaned.split(' ').filter(Boolean)
  if (cleaned.length < 3 || words.length === 0 || words.length > MAX_WORDS) return null
  if (words.every((word) => /^\d+$/.test(word))) return null
  return cleaned
}

export async function photoLibraryQueries(params: {
  articleTitle: string
  slides: CarouselImageMatchSlide[]
}): Promise<PhotoLibraryQueriesResult> {
  if (params.slides.length === 0) return { status: 'skipped', bySlide: new Map() }
  if (!process.env.OPENROUTER_API_KEY) return { status: 'skipped', bySlide: new Map(), error: 'OPENROUTER_API_KEY is unset' }
  const prompt = [
    `Story: ${params.articleTitle}`,
    '',
    'Slides:',
    JSON.stringify(params.slides.map((slide) => ({ position: slide.position, headline: slide.headline, body: slide.body ?? '' }))),
  ].join('\n')
  try {
    const completion = await callOpenRouterWithFinishReason(SYSTEM, prompt, {
      model: GEMINI_FLASH_MODEL,
      temperature: 0.2,
      maxTokens: 2048,
      timeout: TIMEOUT_MS,
      maxRetries: 1,
      responseFormat: { type: 'json_object' },
      reasoning: { effort: 'low', exclude: true },
      tag: PHOTO_LIBRARY_QUERIES_TAG,
    })
    if (completion.finishReason === 'length') throw new Error('query reply hit the token cap')
    const parsed = replySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) throw new Error('query reply was not the expected JSON')
    const wanted = new Set(params.slides.map((slide) => slide.position))
    const bySlide = new Map<number, string[]>()
    for (const row of parsed.data.slides) {
      if (!wanted.has(row.position)) continue
      const queries = Array.from(new Set(row.queries.map(cleanLibraryQuery).filter((query): query is string => query !== null)))
        .slice(0, PHOTO_LIBRARY_QUERIES_PER_SLIDE)
      if (queries.length > 0) bySlide.set(row.position, queries)
    }
    return { status: 'completed', bySlide }
  } catch (error) {
    return { status: 'failed', bySlide: new Map(), error: (error instanceof Error ? error.message : String(error)).slice(0, 200) }
  }
}

/**
 * The library queries in the order a search should run them: each slide's best query in slide
 * order, then each slide's second, then the fallbacks (places, a person, the title), without
 * repeats, at most `max`.
 */
export function interleaveLibraryQueries(bySlide: Map<number, string[]>, fallback: string[], max: number): string[] {
  const positions = [...bySlide.keys()].sort((a, b) => a - b)
  const out: string[] = []
  const seen = new Set<string>()
  const add = (query: string | undefined) => {
    if (!query || out.length >= max) return
    const key = query.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(query)
  }
  for (let rank = 0; rank < PHOTO_LIBRARY_QUERIES_PER_SLIDE; rank++) {
    for (const position of positions) add(bySlide.get(position)?.[rank])
  }
  for (const query of fallback) add(query)
  return out
}
