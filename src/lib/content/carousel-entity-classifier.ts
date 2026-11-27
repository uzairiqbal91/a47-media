/**
 * ENG-889 — ONE cheap model call per deck: is each capitalised name in the slides, the title and
 * the summary a person, a place, an organisation, something else, or unsure?
 *
 * A word list cannot answer it both ways at once. Read strictly it missed real people ("Shaheen
 * Afridi takes five wickets", "Recep Tayyip Erdogan"); read loosely it made people of "Abu Dhabi",
 * "WhatsApp Share" and "Passenger Launch Expands" (98% of prod carousels, 20–28 Sep), and each false
 * person banned every figure from its piece's pictures. The two mistakes do not cost the same, so
 * `deriveCarouselSubjectRequirements` reads this answer two ways: the photo identity gate treats
 * `person` OR `unsure` as a face to verify; the painter's figure ban needs a confirmed `person`.
 *
 * Same model and helper pattern as the figure check (`generated-figure-check.ts`). Never throws: no
 * key, a timeout, a truncated or unreadable reply is `unavailable`, and the caller falls back to
 * the word lists — inclusive for the gate, strict for the ban.
 */
import { z } from 'zod'

import { callOpenRouterWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import { carouselEntityKey, type CarouselEntityKind, type CarouselEntityKinds } from '@/lib/content/carousel-subject-requirement'

export const CAROUSEL_ENTITY_CLASSIFIER_MODEL = GEMINI_FLASH_MODEL
/** A short list answered in a few seconds; past this the render goes on with the word lists. */
export const CAROUSEL_ENTITY_CLASSIFIER_TIMEOUT_MS = 10_000
/**
 * ENG-889 round 3 — with less than this left before the caller's deadline the call is not made: the
 * render has no time to wait on it, and the word lists answer instead.
 */
export const CAROUSEL_ENTITY_CLASSIFIER_MIN_LEFT_MS = 90_000
/** Gemini reasons before the JSON (see the figure check); the answer itself is a few hundred tokens. */
const MAX_TOKENS = 4096
/** A deck names a few dozen things at most; the cap keeps a pathological copy from a long call. */
const MAX_PHRASES = 40

export type CarouselEntityClassification =
  /**
   * ENG-2431 — `landmarks`: the places that are a venue, stadium, arena, named building or landmark (never a country,
   * city, district, street or region), by entity key. Absent on answers stored before it.
   */
  | { status: 'classified'; kinds: CarouselEntityKinds; landmarks?: string[] }
  | { status: 'unavailable'; reason: string }

const KINDS = ['person', 'place', 'organization', 'other', 'unsure'] as const
const replySchema = z.object({
  entities: z.array(z.object({
    phrase: z.string(),
    kind: z.string().transform((kind) => kind.trim().toLowerCase().replace('organisation', 'organization')),
    landmark: z.boolean().nullish().catch(null),
  })),
})

const SYSTEM_PROMPT = `You classify capitalised phrases cut from one news story's social carousel.
For each phrase say what it names IN THIS STORY:
- "person": a specific real individual (with or without a title).
- "place": a country, city, district, street, station, venue, building or landmark — including ones named after a person ("Sheikh Zayed Road", "Mohamed Bin Zayed City").
- "organization": a company, government body, team, party, institution, brand or product.
- "other": anything else — an event, a programme, a headline fragment, a website button or label ("WhatsApp Share", "Prayer Times"), a figure of speech.
- "unsure": you cannot tell whether it is a person.
For a "place" also say "landmark": true when it is a venue, stadium, arena, museum, tower, named building or landmark ("Anfield", "Burj Khalifa"); false when it is a country, city, district, street or region.
Answer ONLY valid JSON: {"entities": [{"phrase": "<the phrase exactly as given>", "kind": "person|place|organization|other|unsure", "landmark": true|false}]}`

export async function classifyCarouselEntities(params: {
  phrases: string[]
  articleTitle: string
  articleSummary?: string
  /** The caller's deadline (epoch ms): too close to it and the call is skipped. */
  deadlineAt?: number
  now?: number
  call?: typeof callOpenRouterWithFinishReason
}): Promise<CarouselEntityClassification> {
  if (params.deadlineAt !== undefined && params.deadlineAt - (params.now ?? Date.now()) < CAROUSEL_ENTITY_CLASSIFIER_MIN_LEFT_MS) {
    return { status: 'unavailable', reason: 'too close to the render deadline to ask' }
  }
  const phrases = Array.from(new Set(params.phrases.map((phrase) => phrase.trim()).filter(Boolean))).slice(0, MAX_PHRASES)
  if (phrases.length === 0) return { status: 'classified', kinds: {} }
  if (!params.call && !process.env.OPENROUTER_API_KEY?.trim()) return { status: 'unavailable', reason: 'entity classifier not configured' }
  const call = params.call ?? callOpenRouterWithFinishReason
  try {
    const completion = await call(
      SYSTEM_PROMPT,
      [
        `Story title: ${params.articleTitle}`,
        params.articleSummary ? `Story summary: ${params.articleSummary}` : '',
        'Phrases:',
        ...phrases.map((phrase, index) => `${index + 1}. ${phrase}`),
      ].filter(Boolean).join('\n'),
      {
        model: CAROUSEL_ENTITY_CLASSIFIER_MODEL,
        temperature: 0,
        maxTokens: MAX_TOKENS,
        timeout: CAROUSEL_ENTITY_CLASSIFIER_TIMEOUT_MS,
        maxRetries: 1,
        responseFormat: { type: 'json_object' },
        tag: 'carousel.entity-classifier',
      },
    )
    if (completion.finishReason === 'length') return { status: 'unavailable', reason: `entity classifier hit the token cap (${MAX_TOKENS})` }
    const parsed = replySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) return { status: 'unavailable', reason: 'entity classifier returned invalid JSON' }
    const asked = new Set(phrases.map(carouselEntityKey))
    const kinds: CarouselEntityKinds = {}
    const landmarks: string[] = []
    for (const entity of parsed.data.entities) {
      const key = carouselEntityKey(entity.phrase)
      // Only phrases we asked about, and only kinds we know; anything else stays unclassified and
      // falls to the word lists, never to a guess.
      if (!asked.has(key) || !(KINDS as readonly string[]).includes(entity.kind)) continue
      kinds[key] = entity.kind as CarouselEntityKind
      if (entity.kind === 'place' && entity.landmark === true) landmarks.push(key)
    }
    return { status: 'classified', kinds, ...(landmarks.length > 0 ? { landmarks } : {}) }
  } catch (error) {
    return { status: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }
  }
}
