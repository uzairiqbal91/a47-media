import { z } from 'zod'
import { callOpenRouterWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'

/**
 * ENG-2443 (ENG-2441 phase 1, Andre 27 Nov) — a picture brief for every slide, written BEFORE any photo search.
 *
 * Asad's hand-made GTA 6 carousel and his Dhoni edit prompts start from one question per slide: what specific thing
 * does this slide talk about? ("the real Disco Jazz cover", "young MS Dhoni batting in India kit, from the Bangladesh
 * tour, else an early-career batting image labelled File photo"). The desk instead searched with each slide's raw
 * words, and the subject reader turned a near-miss into a stand-in: Dhoni slide 2 read as "Sourav Ganguly" with an
 * exact-tour photo required (a compass), slides 3–5 read as "generic" (a notebook, an envelope); GTA slide 4's
 * "Worldwide FM" became a phone mast and slide 5 a game controller.
 *
 * One small model call reads the whole carousel and its sources and names, per slide: the subject, its kind, the
 * people it shows (only people the story names), the occasion it would ideally come from (a preference unless the
 * slide's point IS that moment), and 2–3 Google Images searches. Fails open: no key, a timeout or an unreadable reply
 * give no briefs, and the desk searches as before.
 */

export const CAROUSEL_PICTURE_BRIEF_TAG = 'carousel.picture-brief'
const TIMEOUT_MS = 25_000
const MAX_QUERIES = 3
const MAX_QUERY_WORDS = 8

export const PICTURE_BRIEF_KINDS = ['person', 'work', 'object', 'place', 'event', 'scene', 'abstract', 'none'] as const
export type PictureBriefKind = (typeof PICTURE_BRIEF_KINDS)[number]

export interface PictureBrief {
  position: number
  kind: PictureBriefKind
  /** The one specific, photographable thing, as a picture editor would name it. Empty for `none`. */
  subject: string
  /** Named people the picture should show: only people the slides or sources name. */
  people: string[]
  /** A work's own title (album, film, game, book) when the subject is that work or its cover. */
  work?: string
  /** The slide words the subject matches. */
  because: string
  /** The occasion a photo would ideally come from ("India's 2004 tour of Bangladesh"), or null for any date. */
  occasion: string | null
  /** True only when a photo from another occasion would mislead (the slide's point is that moment). */
  occasionRequired: boolean
  /** Google Images searches, most specific first. */
  queries: string[]
  /** Another slide's position when the model gave two slides the same subject. */
  repeatOf?: number
}

export interface PictureBriefSlide {
  position: number
  headline: string
  body?: string
}

export interface PictureBriefSource {
  title?: string | null
  url?: string | null
}

export interface PictureBriefResult {
  status: 'completed' | 'failed' | 'skipped'
  briefs: PictureBrief[]
  error?: string
}

const SYSTEM = `You are the picture editor of a news brand. For each slide of a social-media carousel, decide the ONE specific thing its picture should show, as a picture editor would brief a photo researcher. A real photo of it will be searched for on Google Images.

Rules:
- Read the whole carousel and the sources first. A slide's subject is what ITS words are about, in the story's context: "Its new home: Worldwide FM" in a story about a song inside GTA 6 is a GTA 6 in-game scene, not a radio tower; "Players spotted the track" is GTA 6 gameplay, not a game controller.
- The first slide (the cover) shows the story's main named person when the story has one: the person it is about (the singer whose song is in the game, the official who ordered the payment), not the brand, product or game around them. Only a story with no named person gets a cover of its place, work or thing.
- A logo, a title card or key art is a last choice: prefer the real person, place or scene.
- A slide about the players, viewers, listeners or fans of a named game, film, show, song or product shows that thing itself (its gameplay, a scene from it, the product), never a generic person holding a controller, remote, phone or headphones.
- Be specific: name the real person, work, place, building, product or event. Never a generic stand-in or a metaphor (no compass for a tour, no envelope for a message, no notebook for praise, no phone mast for a radio station).
- kind: "person" (one or more named people are the point), "work" (an album, song, film, game, book or its cover), "object", "place" (a named building, road, city), "event" (a specific moment), "scene" (an unnamed activity or setting, e.g. a musician playing a sarod), "abstract" (a figure, a rule, a transfer: nothing specific to photograph), "none" (an end card, a call to action, a "follow us" or "share this" slide).
- people: full names, only people the slides or sources name. A person mentioned only in passing ("told Sourav Ganguly") is not the subject when the sentence is about someone else (Dhoni's batting).
- When several slides are about the same person, give each a different picture of them: a portrait, them at work (batting, singing, speaking), with another named person, a moment the story mentions.
- occasion: the occasion a photo would ideally come from, or null when any date is fine. occasionRequired is true ONLY when a photo from another time would mislead the reader (the slide's point is that moment, e.g. "at today's signing"). An album cover, a portrait, a building or a game is any date. A memory from years ago ("watching Dhoni bat on the Bangladesh tour") is a preference, not a requirement: an older photo of the same person, labelled File photo, is fine.
- "abstract": the subject says what a stock photo could honestly show instead (e.g. "a person using a mobile banking app").
- queries: 2 or 3 Google Images searches, 2 to 8 words each, most specific first, English, the person's or thing's full name included ("MS Dhoni batting India", "Rupa Biswas Sen Disco Jazz album cover", "GTA 6 gameplay screenshot"). No dates unless the occasion needs one.
- Never give two slides the same subject.
Return ONLY JSON: {"slides":[{"position":1,"kind":"person","subject":"...","people":["..."],"work":null,"because":"...","occasion":null,"occasionRequired":false,"queries":["...","..."]}]}`

const replySchema = z.object({
  slides: z.array(z.object({
    position: z.number().int().positive(),
    kind: z.string(),
    subject: z.string().nullish(),
    people: z.array(z.string()).nullish(),
    work: z.string().nullish(),
    because: z.string().nullish(),
    occasion: z.string().nullish(),
    occasionRequired: z.boolean().nullish(),
    queries: z.array(z.string()).nullish(),
  })),
})

const words = (value: string): string[] => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * A name the story really uses: the whole name in the slides or sources, or its last word (4+ letters) when that
 * stands alone there ("Sen", "Dhoni"). A person the model brings in from outside the story ("Aashish Khan" on the
 * sarod slide) is dropped: who a news picture shows is the story's to say.
 */
export function nameInStory(name: string, storyText: string): boolean {
  const story = ` ${words(storyText).join(' ')} `
  const parts = words(name)
  if (parts.length === 0) return false
  if (story.includes(` ${parts.join(' ')} `)) return true
  const last = parts.at(-1)!
  return parts.length > 1 && last.length >= 4 && story.includes(` ${last} `)
}

/** A search a search engine can take: letters, digits, spaces, apostrophes, hyphens and & ; 2–8 words. */
export function cleanBriefQuery(query: string): string | null {
  const cleaned = query.replace(/[^\p{L}\p{N}\s'&-]/gu, ' ').replace(/\s+/g, ' ').trim()
  const count = cleaned.split(' ').filter(Boolean).length
  return count >= 2 && count <= MAX_QUERY_WORDS ? cleaned : null
}

const normalKind = (kind: string): PictureBriefKind => {
  const lower = kind.trim().toLowerCase()
  return (PICTURE_BRIEF_KINDS as readonly string[]).includes(lower) ? lower as PictureBriefKind : 'scene'
}

const subjectKey = (brief: Pick<PictureBrief, 'subject'>): string => words(brief.subject).join(' ')

/** The model's reply, checked against the story: unknown slides dropped, names grounded, queries cleaned, repeats marked. PURE. */
export function readPictureBriefs(reply: unknown, slides: readonly PictureBriefSlide[], storyText: string): PictureBrief[] {
  // Gemini sometimes answers with the bare slide list instead of {"slides": [...]}.
  const parsed = replySchema.safeParse(Array.isArray(reply) ? { slides: reply } : reply)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(`brief reply was not the expected JSON (${issue ? `${issue.path.join('.')}: ${issue.message}` : 'unreadable'})`)
  }
  const wanted = new Set(slides.map((slide) => slide.position))
  const seen = new Map<string, number>()
  const briefs: PictureBrief[] = []
  for (const row of [...parsed.data.slides].sort((a, b) => a.position - b.position)) {
    if (!wanted.has(row.position) || briefs.some((brief) => brief.position === row.position)) continue
    let kind = normalKind(row.kind)
    const people = [...new Set((row.people ?? []).map((name) => name.trim()).filter((name) => name && nameInStory(name, storyText)))]
    if (kind === 'person' && people.length === 0) kind = 'scene'
    const occasion = row.occasion?.trim() || null
    const brief: PictureBrief = {
      position: row.position,
      kind,
      subject: kind === 'none' ? '' : (row.subject ?? '').trim(),
      people: kind === 'none' ? [] : people,
      ...(row.work?.trim() && kind !== 'none' ? { work: row.work.trim() } : {}),
      because: row.because?.trim() ?? '',
      occasion: kind === 'none' ? null : occasion,
      occasionRequired: kind !== 'none' && occasion !== null && row.occasionRequired === true,
      queries: kind === 'none'
        ? []
        : [...new Set((row.queries ?? []).map(cleanBriefQuery).filter((query): query is string => query !== null))].slice(0, MAX_QUERIES),
    }
    const key = subjectKey(brief)
    if (key && seen.has(key)) brief.repeatOf = seen.get(key)
    else if (key) seen.set(key, brief.position)
    briefs.push(brief)
  }
  return briefs
}

export function pictureBriefPrompt(params: { articleTitle: string; slides: readonly PictureBriefSlide[]; sources?: readonly PictureBriefSource[] }): string {
  const sources = (params.sources ?? []).filter((source) => source.title || source.url)
  return [
    `Story: ${params.articleTitle}`,
    ...(sources.length > 0 ? ['', 'Sources:', ...sources.map((source) => `- ${source.title ?? ''}${source.url ? ` (${source.url})` : ''}`)] : []),
    '',
    'Slides:',
    JSON.stringify(params.slides.map((slide) => ({ position: slide.position, headline: slide.headline, body: slide.body ?? '' }))),
  ].join('\n')
}

export async function planCarouselPictureBriefs(params: {
  articleTitle: string
  slides: readonly PictureBriefSlide[]
  sources?: readonly PictureBriefSource[]
}): Promise<PictureBriefResult> {
  if (params.slides.length === 0) return { status: 'skipped', briefs: [] }
  if (!process.env.OPENROUTER_API_KEY) return { status: 'skipped', briefs: [], error: 'OPENROUTER_API_KEY is unset' }
  const storyText = [
    params.articleTitle,
    ...(params.sources ?? []).map((source) => source.title ?? ''),
    ...params.slides.flatMap((slide) => [slide.headline, slide.body ?? '']),
  ].join(' ')
  try {
    const completion = await callOpenRouterWithFinishReason(SYSTEM, pictureBriefPrompt(params), {
      model: GEMINI_FLASH_MODEL,
      temperature: 0.2,
      maxTokens: 4096,
      timeout: TIMEOUT_MS,
      maxRetries: 1,
      responseFormat: { type: 'json_object' },
      reasoning: { effort: 'low', exclude: true },
      tag: CAROUSEL_PICTURE_BRIEF_TAG,
    })
    if (completion.finishReason === 'length') throw new Error('brief reply hit the token cap')
    return { status: 'completed', briefs: readPictureBriefs(parseAIResponse(completion.content), params.slides, storyText) }
  } catch (error) {
    return { status: 'failed', briefs: [], error: (error instanceof Error ? error.message : String(error)).slice(0, 200) }
  }
}
