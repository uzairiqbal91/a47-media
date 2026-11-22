import { z } from 'zod'
import { callOpenRouterWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'

/**
 * ENG-2241 (Andre, 22 Nov: "Fix the repeated pictures first") — what each AI picture of a carousel shows,
 * planned once before the slides paint so no two show the same thing.
 *
 * Since ENG-2233 a slide with no real photo pictures the real thing its words name. On a carousel about one
 * company most slides name the same company, and they paint side by side, so each drew its headquarters
 * (staging Nvidia test, Design 9: slides 2 and 3, and slide 4's real photo, all the Nvidia building). The
 * repeat check redraws only under a painted cover (`not_anchored` otherwise: 8 of production's 12 repeat
 * decks, week to 21 Nov). One small text call gives each slide its own subject from its own words, clear
 * of every other slide's and of what the real photos already show.
 *
 * Fails open: no key, a timeout or an unreadable reply plans nothing, and the slides paint as before.
 */

export const CAROUSEL_PICTURE_PLAN_TAG = 'carousel.picture-plan'
const TIMEOUT_MS = 12_000
const MAX_SUBJECT_CHARS = 140

const SYSTEM = `You plan the pictures of one social news carousel so that no two slides show the same thing.
Some slides already carry a real photo: ALREADY SHOWN says what each one shows. For each slide under TO PLAN, name ONE thing its picture shows: a real product, vehicle, object, building, place, interior or scene that the slide's own words name or plainly point to, shown as it really looks.
- Every planned subject is clearly different from every other planned subject and from everything ALREADY SHOWN: never the same building, product, place or scene again, not even from another angle or closer up.
- When several slides are about the same company, product or place, give each a DIFFERENT part of it, whichever fits that slide's words best: its headquarters, a product it makes, an interior where its work happens, a close-up of one part, where its product is used.
- Slide 1 is the cover. Unless ALREADY SHOWN lists it, assume its picture shows the main thing its words name, and plan the other slides away from that.
- When a slide's words name nothing that can be pictured (a figure, a percentage, a rule), choose a concrete object or setting that fits them, still different from the rest.
- Never a person, face, hand, crowd or body; never a person's name; never words, signs, screens, charts or documents.
Each subject is 4 to 12 words, concrete enough to paint.
Return ONLY JSON: {"slides":[{"position":2,"subject":"..."}]}`

const replySchema = z.object({
  slides: z.array(z.object({
    position: z.number().int().positive(),
    subject: z.string().nullable().optional(),
  }).passthrough()),
}).passthrough()

export interface CarouselPicturePlan {
  status: 'planned' | 'failed' | 'skipped'
  /** Slide position → the one subject its picture shows. */
  bySlide: Map<number, string>
  ms?: number
  error?: string
}

export async function planCarouselPictures(params: {
  articleTitle: string
  slides: Array<{ position: number; headline: string; body?: string }>
  /** The slides that paint a picture of their own (no real photo). */
  plan: number[]
  /** What the slides with a real photo show (the photo desk's own words about each photo). */
  shown: Array<{ position: number; shows: string }>
  timeoutMs?: number
  attribution?: CostAttribution
}): Promise<CarouselPicturePlan> {
  const wanted = new Set(params.plan)
  if (wanted.size === 0) return { status: 'skipped', bySlide: new Map() }
  if (!process.env.OPENROUTER_API_KEY?.trim()) return { status: 'skipped', bySlide: new Map(), error: 'OPENROUTER_API_KEY is unset' }
  const startedAt = Date.now()
  const prompt = [
    `Story: ${params.articleTitle}`,
    '',
    'Slides:',
    JSON.stringify(params.slides.map((slide) => ({ position: slide.position, headline: slide.headline, body: slide.body ?? '' }))),
    '',
    `ALREADY SHOWN: ${params.shown.length ? JSON.stringify(params.shown.map((entry) => ({ position: entry.position, shows: entry.shows }))) : 'nothing'}`,
    `TO PLAN: slides ${[...wanted].sort((a, b) => a - b).join(', ')}`,
  ].join('\n')
  try {
    const completion = await callOpenRouterWithFinishReason(SYSTEM, prompt, {
      model: GEMINI_FLASH_MODEL,
      temperature: 0.2,
      maxTokens: 2048,
      timeout: params.timeoutMs ?? TIMEOUT_MS,
      maxRetries: 0,
      responseFormat: { type: 'json_object' },
      reasoning: { effort: 'low', exclude: true },
      tag: CAROUSEL_PICTURE_PLAN_TAG,
      ...(params.attribution ? { attribution: params.attribution } : {}),
    })
    if (completion.finishReason !== 'stop') throw new Error(`plan reply unfinished (finish_reason=${completion.finishReason ?? 'missing'})`)
    const parsed = replySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) throw new Error('plan reply was not the expected JSON')
    const bySlide = new Map<number, string>()
    const taken = new Set<string>()
    for (const row of parsed.data.slides) {
      const subject = row.subject?.replace(/\s+/g, ' ').trim()
      if (!wanted.has(row.position) || bySlide.has(row.position) || !subject || subject.length > MAX_SUBJECT_CHARS) continue
      // The same words twice is the repeat this plan exists to prevent: the later slide gets none.
      const key = subject.toLowerCase()
      if (taken.has(key)) continue
      taken.add(key)
      bySlide.set(row.position, subject)
    }
    return { status: 'planned', bySlide, ms: Date.now() - startedAt }
  } catch (error) {
    return { status: 'failed', bySlide: new Map(), ms: Date.now() - startedAt, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) }
  }
}
