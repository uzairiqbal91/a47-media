import { z } from 'zod'
import { callOpenRouterWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import { subjectIsWriting } from '@/lib/content/no-photo-picture-subject'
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
 * Production 22–24 Nov (14 of 37 new carousels held): decks of drawn pictures and closing slides had no plan
 * (the closing slide copied the cover), one plan call timed out, and plans gave two slides the same main thing
 * ("a gold bar on a scale" beside a photo of gold ingots; two smartphones). So every slide that paints its own
 * picture is planned, in its own register; a call that is slow or fails is asked once more; and each subject
 * names its main thing, so a clash is seen here and re-planned once. The repeat check's redraws use the same
 * planner for a slide the check had no usable new subject for (`tried`).
 *
 * Fails open: no key, or no readable reply in time, plans nothing, and the slides paint as before.
 */

export const CAROUSEL_PICTURE_PLAN_TAG = 'carousel.picture-plan'
const TIMEOUT_MS = 12_000
/** A plan takes 1–3 s (5.5 s at worst measured): past this a second ask starts beside the first, and the first back is used. */
const SECOND_ASK_AFTER_MS = 4_000
/** The least time worth re-planning clashing subjects with. */
const REPLAN_MIN_MS = 3_000
const MAX_SUBJECT_CHARS = 140

const SYSTEM = `You plan the pictures of one social carousel so that no two slides show the same thing.
ALREADY SHOWN says what some slides already show. For each slide under TO PLAN, name ONE thing its picture shows: a real product, vehicle, object, building, place, interior, material or scene that the slide's own words name or plainly point to, shown as it really looks.
- Every picture has one MAIN THING. No two slides, planned or ALREADY SHOWN, share it: not the same building, product, garment, bowl, phone, train or view, not from another angle, in another colour or state (folded, open, in use), closer up, or beside other things. Two kinds of one thing are the same main thing (two pairs of trousers, two phones, gold bars on a scale and gold ingots, a building and its entrance).
- Slide 1 is the cover. Unless ALREADY SHOWN lists it, assume its picture shows the whole of the main thing its words name, and plan the other slides away from that.
- When several slides are about the same product, place or company, only one picture shows the whole of it (the cover's, if it does). Each other slide shows something else its own words lead to: one part or material so close up that it fills the picture, the inside, an ingredient or tool, what it is used with, worn with or kept in, or where it is used or made. Name only that, and never put the whole thing in the picture too.
- Give each picture its own setting: never the cover's background, or the same table, room or view twice.
- A CLOSING SLIDE (follow, save, share, a question to the reader) names nothing: choose one quiet thing from where this story happens or the product is used, that no other slide shows.
- When a slide's words name nothing that can be pictured (a date, a figure, a rule), choose a concrete object or setting that fits them, still different from the rest.
- Never a person, face, hand, crowd or body, except that a DRAWN SLIDE may show anonymous hands or a figure doing what its words say. Never a person's name; never words, signs, screens, maps, calendars, charts or documents.
Each subject is 4 to 12 words, concrete enough to paint. "main" is the plainest everyday name of its main thing in one or two words, the same name for two kinds of one thing ("phone" for a smartphone, "gold bar" for an ingot, "court" for a tennis court and its net). Give "main" for every ALREADY SHOWN slide too.
Before you answer, compare every "main" with every other one, ALREADY SHOWN included, and replace each planned subject that shares one.
Return ONLY one JSON object: {"shown":[{"position":1,"main":"..."}],"slides":[{"position":2,"subject":"...","main":"..."}]}`

const replySchema = z.object({
  slides: z.array(z.object({
    position: z.number().int().positive(),
    subject: z.string().nullable().optional(),
    main: z.string().nullable().optional().catch(undefined),
  }).passthrough()),
  // Read on its own: a slip here never costs the plan.
  shown: z.array(z.object({ position: z.number().int(), main: z.string() }).passthrough()).optional().catch(undefined),
}).passthrough()

type PlanReply = z.infer<typeof replySchema>

const mainWords = (value: string | null | undefined) => (value ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
  .filter(Boolean).map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))

/** Two main things are the same one: equal, or one names the other ("shoe" and "walking shoe"). */
export function sameMainThing(a: string | null | undefined, b: string | null | undefined): boolean {
  const [left, right] = [mainWords(a), mainWords(b)]
  if (left.length === 0 || right.length === 0) return false
  return left.every((word) => right.includes(word)) || right.every((word) => left.includes(word))
}

export interface CarouselPicturePlan {
  status: 'planned' | 'failed' | 'skipped'
  /** Slide position → the one subject its picture shows. */
  bySlide: Map<number, string>
  ms?: number
  /** Subjects that shared another slide's main thing (or were mostly writing), and how many the second ask cleared. */
  clashed?: number
  replanned?: number
  error?: string
}

export async function planCarouselPictures(params: {
  articleTitle: string
  slides: Array<{ position: number; headline: string; body?: string }>
  /** The slides that paint a picture of their own (no real photo). */
  plan: number[]
  /** What the slides with a picture already show (the photo desk's own words, or the repeat check's). */
  shown: Array<{ position: number; shows: string }>
  /** Slides whose picture was made before the plan, unread: each shows what its own words name. */
  made?: number[]
  /** Planned slides that close the deck (a follow, save or share line). */
  closing?: number[]
  /** Planned slides whose picture is drawn, not photographic. */
  drawn?: number[]
  /** On a redraw: what a slide to plan showed before, which must not come back. */
  tried?: Array<{ position: number; showed: string }>
  timeoutMs?: number
  attribution?: CostAttribution
}): Promise<CarouselPicturePlan> {
  const wanted = new Set(params.plan)
  if (wanted.size === 0) return { status: 'skipped', bySlide: new Map() }
  if (!process.env.OPENROUTER_API_KEY?.trim()) return { status: 'skipped', bySlide: new Map(), error: 'OPENROUTER_API_KEY is unset' }
  const startedAt = Date.now()
  const deadlineAt = startedAt + (params.timeoutMs ?? TIMEOUT_MS)
  const listed = (label: string, positions: number[] | undefined) => {
    const asked = (positions ?? []).filter((position) => wanted.has(position))
    return asked.length ? [`${label}: ${asked.join(', ')}`] : []
  }
  const promptFor = (plan: number[], shown: Array<{ position: number; shows: string }>) => [
    `Story: ${params.articleTitle}`,
    '',
    'Slides:',
    JSON.stringify(params.slides.map((slide) => ({ position: slide.position, headline: slide.headline, body: slide.body ?? '' }))),
    '',
    `ALREADY SHOWN: ${shown.length ? JSON.stringify(shown.map((entry) => ({ position: entry.position, shows: entry.shows }))) : 'nothing'}`,
    ...(params.made?.length ? [`ALSO ALREADY MADE: slides ${params.made.join(', ')} each show the main thing their own words name.`] : []),
    ...(params.tried?.length ? [`TRIED AND REPEATED (never again, or a version of it): ${JSON.stringify(params.tried)}`] : []),
    ...listed('CLOSING SLIDES', params.closing),
    ...listed('DRAWN SLIDES', params.drawn),
    `TO PLAN: slides ${plan.join(', ')}`,
  ].join('\n')
  const ask = async (prompt: string): Promise<PlanReply> => {
    const completion = await callOpenRouterWithFinishReason(SYSTEM, prompt, {
      model: GEMINI_FLASH_MODEL,
      temperature: 0.2,
      maxTokens: 2048,
      timeout: Math.max(1_000, deadlineAt - Date.now()),
      maxRetries: 0,
      responseFormat: { type: 'json_object' },
      reasoning: { effort: 'low', exclude: true },
      tag: CAROUSEL_PICTURE_PLAN_TAG,
      ...(params.attribution ? { attribution: params.attribution } : {}),
    })
    if (completion.finishReason !== 'stop') throw new Error(`plan reply unfinished (finish_reason=${completion.finishReason ?? 'missing'})`)
    const parsed = replySchema.safeParse(parseAIResponse(completion.content))
    if (!parsed.success) throw new Error('plan reply was not the expected JSON')
    return parsed.data
  }
  /** Asked once more when the first ask fails, or beside it when it is slow (613dc514: one call hung for 9 s). */
  const askTwice = (prompt: string): Promise<PlanReply> => new Promise((resolve, reject) => {
    let second: Promise<PlanReply> | undefined
    const startSecond = () => {
      if (second) return second
      second = ask(prompt)
      second.then(resolve, () => {})
      return second
    }
    const timer = setTimeout(startSecond, SECOND_ASK_AFTER_MS)
    ask(prompt).then((reply) => {
      clearTimeout(timer)
      resolve(reply)
    }, (error) => {
      clearTimeout(timer)
      startSecond().catch(() => reject(error))
    })
  })
  try {
    const reply = await askTwice(promptFor([...wanted].sort((a, b) => a - b), params.shown))
    const planned = new Map<number, { subject: string; main: string }>()
    for (const row of reply.slides) {
      const subject = row.subject?.replace(/\s+/g, ' ').trim()
      if (!wanted.has(row.position) || planned.has(row.position) || !subject || subject.length > MAX_SUBJECT_CHARS) continue
      planned.set(row.position, { subject, main: row.main?.trim() ?? '' })
    }
    const shownMains = (reply.shown ?? []).filter((entry) => params.shown.some((shown) => shown.position === entry.position)).map((entry) => entry.main)
    const clashes = (position: number, entry: { subject: string; main: string }) => subjectIsWriting(entry.subject) || shownMains.some((main) => sameMainThing(main, entry.main))
      || [...planned].some(([other, taken]) => other < position && (taken.subject.toLowerCase() === entry.subject.toLowerCase() || sameMainThing(taken.main, entry.main)))
    const clashing = [...planned].filter(([position, entry]) => clashes(position, entry)).map(([position]) => position).sort((a, b) => a - b)
    let replanned = 0
    if (clashing.length > 0 && deadlineAt - Date.now() >= REPLAN_MIN_MS) {
      const keep = [...planned].filter(([position]) => !clashing.includes(position)).map(([position, entry]) => ({ position, shows: entry.subject }))
      const tried = clashing.map((position) => `slide ${position}: ${planned.get(position)!.subject}`).join('; ')
      const again = await ask(`${promptFor(clashing, [...params.shown, ...keep])}\nThese share another slide's main thing, or are mostly writing, so give each a different one: ${tried}`).catch(() => null)
      for (const row of again?.slides ?? []) {
        const subject = row.subject?.replace(/\s+/g, ' ').trim()
        if (!clashing.includes(row.position) || !subject || subject.length > MAX_SUBJECT_CHARS) continue
        const entry = { subject, main: row.main?.trim() ?? '' }
        const others = [...planned].filter(([position]) => position !== row.position).map(([, other]) => other)
        // Kept only when it clears the clash it was asked to clear.
        if (subjectIsWriting(subject) || shownMains.some((main) => sameMainThing(main, entry.main))
          || others.some((other) => other.subject.toLowerCase() === subject.toLowerCase() || sameMainThing(other.main, entry.main))) continue
        planned.set(row.position, entry)
        replanned += 1
      }
    }
    const bySlide = new Map<number, string>()
    const taken = new Set<string>()
    for (const [position, { subject }] of planned) {
      // The same words twice is the repeat this plan exists to prevent: the later slide gets none.
      const key = subject.toLowerCase()
      if (taken.has(key)) continue
      taken.add(key)
      bySlide.set(position, subject)
    }
    return { status: 'planned', bySlide, ms: Date.now() - startedAt, ...(clashing.length ? { clashed: clashing.length, replanned } : {}) }
  } catch (error) {
    return { status: 'failed', bySlide: new Map(), ms: Date.now() - startedAt, error: (error instanceof Error ? error.message : String(error)).slice(0, 200) }
  }
}
