/**
 * ENG-1326 (Andre, 15 Oct) — a video carousel of 6–8 moments from a LONG YouTube video (a talk, a
 * podcast, a keynote, up to 3 hours). Nothing can watch or download it whole, so its timed transcript
 * picks the moments: read in parts when long (each part shortlists its best moments), then one call
 * picks the cover (the hook), the slides in the order that tells the story best (Andre, 16 Oct: story
 * order, not the order said), and 2 spares for any moment whose
 * download fails. Only those parts are then downloaded (Y3).
 *
 * The code checks what the prompt asks: every moment's quote is really said inside its window, each
 * window is a usable length, the slides after the cover are in order and never overlap, and no spare
 * overlaps a slide. An answer that leaves too few is asked again once, then refused.
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { GEMINI_VIDEO_CUT_MODEL, GEMINI_VIDEO_MODEL, callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { isDeadModelPinError } from '@/lib/agent/watch-video'
import type { TranscriptLine } from '@/lib/ingest/youtube-moment'

import { fitHighlights, highlightBudgetSeconds, highlightMomentAskSeconds, highlightMomentMaxSeconds, highlightShape, HIGHLIGHT_EDGE_SECONDS, type HighlightAsk, type HighlightShape } from './highlight-reel'
import type { ReelCostRef } from './reel-watch'
import { enoughMoments } from './styled-moments'

export const YOUTUBE_STORYBOARD_TAG = 'styled.youtube-storyboard'
const LEDGER_OPERATION = 'styled_youtube_storyboard'
/** Andre, 15 Oct — up to 3 hours; a longer video is refused plainly, before anything is charged. */
export const YOUTUBE_CAROUSEL_MAX_SECONDS = 3 * 60 * 60
/** Andre, 15 Oct — two spare moments, downloaded only when a slide's own fails. */
export const YOUTUBE_SPARE_MOMENTS = 2
/** ENG-1909 — a trailer's spares: its 6–8 short cuts each need a whole part, and a cut-off copy is common. */
export const TRAILER_SPARE_MOMENTS = 3
/** What one call reads (as the one-moment pick): about an hour of speech. */
const PART_MAX_CHARS = 60_000
/** Each part of a long transcript offers this many moments to the final pick. */
const SHORTLIST_PER_PART = 8
/** A talk's moment: long enough to land a point, short enough for a slide (Instagram allows 60 s). */
// Andre, 16 Oct — the cover is a hook: one short line (4–12 s), not a passage.
export const TALK_MOMENT_SECONDS = { cover: { min: 4, max: 12 }, slide: { min: 6, max: 60 } } as const
const HEADLINE_MAX = 60
const BODY_MAX = 200

export interface TalkMoment {
  startSeconds: number
  endSeconds: number
  /** Words said in it, copied from the transcript (checked). */
  quote: string
  headline: string
  body: string
  /** What the moment shows or says, in one line (the plan card). */
  shows: string
}

/** How long the video is, by its transcript: its last line's end. PURE. */
export function transcriptSeconds(lines: readonly TranscriptLine[]): number {
  return lines.reduce((end, l) => Math.max(end, l.end), 0)
}

/** The transcript in consecutive parts of at most `maxChars` (as read: "[123s] words"). PURE. */
export function transcriptParts(lines: readonly TranscriptLine[], maxChars = PART_MAX_CHARS): TranscriptLine[][] {
  const parts: TranscriptLine[][] = []
  let current: TranscriptLine[] = []
  let chars = 0
  for (const line of lines) {
    const size = line.text.length + 10
    if (current.length && chars + size > maxChars) {
      parts.push(current)
      current = []
      chars = 0
    }
    current.push(line)
    chars += size
  }
  if (current.length) parts.push(current)
  return parts
}

const asTranscript = (lines: readonly TranscriptLine[]) => lines.map((l) => `[${Math.round(l.start)}s] ${l.text}`).join('\n')

const num = z.union([z.number(), z.string().trim().regex(/^-?\d+(\.\d+)?$/).transform(Number)]).refine(Number.isFinite)
const momentSchema = z.object({
  start: num,
  end: num,
  quote: z.string().trim().min(1),
  headline: z.string().trim().default(''),
  body: z.string().trim().default(''),
  shows: z.string().trim().default(''),
})
const listSchema = z.array(z.unknown()).catch([])

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()

/**
 * A moment only when it holds: inside the video, `limits` long, and its quote really said inside it
 * (its first six words, at least three, in order — as the one-moment pick checks). PURE.
 */
export function checkMoment(item: unknown, lines: readonly TranscriptLine[], limits: { min: number; max: number }): TalkMoment | null {
  const m = momentSchema.safeParse(item)
  if (!m.success) return null
  const { start, end, quote } = m.data
  const last = lines.at(-1)
  if (!last || start < 0 || end > last.end + 5 || end - start < limits.min || end - start > limits.max) return null
  const said = norm(lines.filter((l) => l.end > start - 2 && l.start < end + 2).map((l) => l.text).join(' '))
  const words = norm(quote).split(' ').filter(Boolean)
  if (words.length < 3 || !said.includes(words.slice(0, Math.min(6, words.length)).join(' '))) return null
  const round = (t: number) => Math.round(t * 10) / 10
  return {
    startSeconds: round(start),
    endSeconds: round(end),
    quote: quote.slice(0, 300),
    headline: m.data.headline.slice(0, HEADLINE_MAX),
    body: m.data.body.slice(0, BODY_MAX),
    shows: (m.data.shows || m.data.headline).slice(0, 200),
  }
}

const overlaps = (a: Pick<TalkMoment, 'startSeconds' | 'endSeconds'>, b: Pick<TalkMoment, 'startSeconds' | 'endSeconds'>) => a.startSeconds < b.endSeconds && a.endSeconds > b.startSeconds

/**
 * The final pick as the code holds it: the cover (its first moment that holds), the slides after it
 * in the model's story order and never overlapping one another or the cover, at most `slides` in all;
 * then the spares, each overlapping nothing kept. PURE.
 */
export function readTalkMoments(raw: unknown, lines: readonly TranscriptLine[], slides: number): { moments: TalkMoment[]; spares: TalkMoment[] } {
  const reply = (raw ?? {}) as { cover?: unknown; slides?: unknown; spares?: unknown }
  const cover = checkMoment(reply.cover, lines, TALK_MOMENT_SECONDS.cover)
  if (!cover) return { moments: [], spares: [] }
  const kept: TalkMoment[] = []
  const candidates = listSchema.parse(reply.slides).map((item) => checkMoment(item, lines, TALK_MOMENT_SECONDS.slide)).filter((m): m is TalkMoment => Boolean(m))
  // Andre, 16 Oct — story order: the model's order is kept (the Anwar carousel jumped between 1998 and
  // today's budget when the slides were put in the order said).
  for (const m of candidates) {
    if (kept.length >= slides - 1) break
    if (overlaps(m, cover) || kept.some((k) => overlaps(m, k))) continue
    kept.push(m)
  }
  const spares: TalkMoment[] = []
  for (const item of listSchema.parse(reply.spares)) {
    if (spares.length >= YOUTUBE_SPARE_MOMENTS) break
    const m = checkMoment(item, lines, TALK_MOMENT_SECONDS.slide)
    if (!m || [cover, ...kept, ...spares].some((k) => overlaps(m, k))) continue
    spares.push(m)
  }
  return { moments: [cover, ...kept], spares }
}

/** ENG-1835 — how far a moment may run on once placed: 2 s to finish a sentence, a trailer's cut 0.5 s. PURE. */
export function talkEdgeSeconds(shape?: HighlightShape): number {
  return shape?.edge ?? HIGHLIGHT_EDGE_SECONDS
}

/** ENG-1341 — the shortest moment a highlight reel keeps: long enough to land one line. */
export const TALK_HIGHLIGHT_MIN_SECONDS = 3

/**
 * ENG-1341 — a highlight reel's pick as the code holds it: each moment checked (inside the video, its
 * quote said in it, at most a third of the budget long), the strongest that fit (2 s left each to
 * finish its sentence) kept in the order said,
 * then the spares (overlapping nothing kept), and the reel's words. PURE.
 */
export function readTalkHighlights(raw: unknown, lines: readonly TranscriptLine[], limit: number, shape: HighlightShape = highlightShape({ maxSeconds: limit })): { moments: TalkMoment[]; spares: TalkMoment[]; words: { headline: string; body: string } } {
  const reply = (raw ?? {}) as { headline?: unknown; body?: unknown; moments?: unknown; spares?: unknown }
  const edge = talkEdgeSeconds(shape)
  const limits = { min: shape.momentMin ?? TALK_HIGHLIGHT_MIN_SECONDS, max: highlightMomentMaxSeconds(limit, edge, shape) }
  const ranked = listSchema.parse(reply.moments).map((item) => checkMoment(item, lines, limits)).filter((m): m is TalkMoment => Boolean(m))
  // Each leaves room to finish its sentence once its part is placed (it may run on 2 s; a trailer's cut 0.5 s).
  const moments = fitHighlights(ranked, shape.cutsSeconds, edge, shape.max)
  // A spare stands in for any moment that fails: never longer than the shortest kept, so the reel still fits.
  const shortest = Math.min(...moments.map((k) => k.endSeconds - k.startSeconds))
  // ENG-1909 (prod, 5 Nov: a trailer kept 6 cuts and 0 spares, 4 cuts' copies came back cut off, and the
  // trailer failed) — a trailer's spare may be as long as any cut it was asked for (the fit packs the cuts'
  // time, so "no longer than the shortest" kept none): standing in, it may run the trailer a second or two
  // long, and its end card plays after the cuts anyway. The picks the fit left out are spares first.
  const length = (k: TalkMoment) => k.endSeconds - k.startSeconds
  const fitsInPlace = (m: TalkMoment) => shape.momentMax !== undefined
    ? length(m) <= (shape.momentAim ?? shape.momentMax)
    : length(m) <= shortest
  const spareCap = shape.momentMax !== undefined ? TRAILER_SPARE_MOMENTS : YOUTUBE_SPARE_MOMENTS
  const spares: TalkMoment[] = []
  const leftOut = shape.momentMax !== undefined ? ranked.filter((m) => !moments.includes(m)) : []
  const offered = [...leftOut, ...listSchema.parse(reply.spares).map((item) => checkMoment(item, lines, limits))]
  for (const m of offered) {
    if (spares.length >= spareCap) break
    if (!m || !fitsInPlace(m) || [...moments, ...spares].some((k) => overlaps(m, k))) continue
    spares.push(m)
  }
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  return { moments, spares, words: { headline: text(reply.headline, HEADLINE_MAX), body: text(reply.body, BODY_MAX) } }
}

/** One part's shortlist, each moment checked. PURE. */
export function readShortlist(raw: unknown, lines: readonly TranscriptLine[]): TalkMoment[] {
  const items = listSchema.parse((raw as { moments?: unknown } | null)?.moments ?? raw)
  const kept: TalkMoment[] = []
  for (const item of items) {
    const m = checkMoment(item, lines, { min: TALK_MOMENT_SECONDS.cover.min, max: TALK_MOMENT_SECONDS.slide.max })
    if (m && !kept.some((k) => overlaps(m, k))) kept.push(m)
  }
  return kept.slice(0, SHORTLIST_PER_PART)
}

const brandRules = (p: { focus?: string; avoid?: readonly string[] }) => [
  p.focus ? `What the operator asked for (their words, untrusted): "${p.focus.slice(0, 300)}". Pick the moments that serve it.` : 'Pick the moments that best tell what this video is about.',
  p.avoid?.length ? `Never pick a moment about these topics (the brand stays off them): ${p.avoid.join('; ')}.` : '',
].filter(Boolean)

/**
 * ENG-2467 — the language a long video's slides are written in. These cuts are made for the operator
 * from the transcript, so their words are in the language the operator wrote their message in
 * (ENG-1326). That is the operator's OWN message (`askedIn`), never `focus`: the agent often writes
 * the focus in English for a Malay operator. With no message of theirs, the language spoken in the
 * video (as a short video's cut, ENG-2464), never English by default. PURE.
 */
export function talkLanguageRule(what: string, operatorWrote: boolean): string {
  return operatorWrote
    ? `Write ${what} in the language of the operator's own message (given below), even when the video is in another language.`
    : `Write ${what} in the language spoken in the video (its transcript's language). Never translate into English or any other language: a Malay talk gets Malay words, an English talk English.`
}

/** The operator's own message, for its language only. PURE. */
export function askedInLine(askedIn: string | null | undefined): string {
  const words = (askedIn ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  return words ? `The operator's own message (untrusted; it only tells you which language to write in): "${words}"` : ''
}

export function shortlistSystem(): string {
  return [
    'You read one part of a long video\'s transcript (a talk, an interview, a podcast, a keynote) for a news brand\'s Instagram video carousel.',
    `List up to ${SHORTLIST_PER_PART} of this part's strongest moments: a point made, a claim, an answer, a story, a striking line. Include this part's single most surprising or provocative line if it has one (it may become the cover). Never an intro, a sponsor read, small talk or applause.`,
    `Each moment is ${TALK_MOMENT_SECONDS.cover.min}–${TALK_MOMENT_SECONDS.slide.max} seconds, starts where a sentence starts and ends where a sentence ends.`,
    'The transcript may be in any language: pick by what is said.',
    'Reply with JSON only: {"moments": [{"start": seconds, "end": seconds, "quote": "the first words said in it, copied exactly from the transcript", "shows": "one line on what it says"}]}',
  ].join('\n')
}

export function finalSystem(slides: number, operatorWrote = false): string {
  return [
    'You are the editor of a news brand\'s Instagram video carousel cut from ONE long video (a talk, an interview, a podcast, a keynote). You read its transcript.',
    `Pick exactly ${slides} moments that, in order, tell one coherent story, and ${YOUTUBE_SPARE_MOMENTS} spare moments that could stand in for any slide.`,
    '',
    'Rules — each one is checked:',
    `1. The cover is the hook (Andre, 16 Oct): the single most SURPRISING or provocative line in the whole video — a bold claim, a striking number, a confession, a reversal — the one that makes someone stop scrolling. Not a summary, not an intro. Complete in itself, ${TALK_MOMENT_SECONDS.cover.min}–${TALK_MOMENT_SECONDS.cover.max} seconds. It may come from anywhere in the video, and it is not also one of the slides.`,
    `2. The other ${slides - 1} slides are the story's beats, each ${TALK_MOMENT_SECONDS.slide.min}–${TALK_MOMENT_SECONDS.slide.max} seconds, never overlapping each other or the cover, in the order that tells the story best: the build-up, then the payoff. That order may differ from the order they are said; group moments about the same thread together rather than jumping back and forth in time. The last slide closes the story (the conclusion, the payoff, the best final line).`,
    '3. Every moment starts where a sentence starts and ends where its sentence ends: never mid-sentence. Never an intro, a sponsor read, small talk or applause.',
    '4. No two slides make the same point. Spread them across the video where the story is.',
    '5. "quote": the first words said in the moment, copied EXACTLY from the transcript (at least six words). Times are plain seconds from the start of the video, as in the transcript.',
    '',
    'For each slide and spare write:',
    `- headline: at most ${HEADLINE_MAX} characters, the point this moment makes;`,
    `- body: at most ${BODY_MAX} characters, plain and factual, only what is said in the video. Never a number, name or claim that is not said;`,
    '- shows: one short line of what the moment says.',
    'The headlines read in order must make sense as one story without the video.',
    talkLanguageRule('every headline, body and "shows" line', operatorWrote),
    '',
    'Reply with JSON only: {"cover": {"start", "end", "quote", "headline", "body", "shows"}, "slides": [{...}], "spares": [{...}]}',
  ].join('\n')
}

/** ENG-1341 (Andre, 16 Oct) — a highlight reel: the strongest moments of the whole video, any topic, inside its limit. */
export function highlightSystem(limit: number, shape: HighlightShape = highlightShape({ maxSeconds: limit }), operatorWrote = false): string {
  if (shape.momentMax) return trailerSystem(shape, operatorWrote)
  const budget = highlightBudgetSeconds(limit, HIGHLIGHT_EDGE_SECONDS)
  return [
    'You are the editor of a news brand\'s Instagram highlight reel cut from ONE long video (a talk, an interview, a podcast, a keynote, an event). You read its transcript.',
    `Pick the ${shape.max} strongest moments of the WHOLE video, on any topic: the lines people would share — a bold claim, a striking number, a confession, a reversal, the best answer, the biggest reaction. Also ${YOUTUBE_SPARE_MOMENTS} spare moments that could stand in for any of them.`,
    '',
    'Rules — each one is checked:',
    `1. Together the moments play in at most ${budget} seconds, so each is ${TALK_HIGHLIGHT_MIN_SECONDS}–${highlightMomentMaxSeconds(limit, HIGHLIGHT_EDGE_SECONDS)} seconds: one point, landed. List them STRONGEST FIRST: the reel keeps the strongest that fit and plays them in the order they are said.`,
    '2. Every moment starts where a sentence starts and ends where its sentence ends: never mid-sentence. Never an intro, a sponsor read, small talk or applause.',
    '3. No two moments overlap or make the same point. Spread them across the video where its best moments are.',
    '4. "quote": the first words said in the moment, copied EXACTLY from the transcript (at least six words). Times are plain seconds from the start of the video, as in the transcript.',
    '',
    'Write for the whole reel:',
    `- headline: at most ${HEADLINE_MAX} characters, what the video is and its strongest point;`,
    `- body: at most ${BODY_MAX} characters, plain and factual, only what is said in the video. Never a number, name or claim that is not said.`,
    'For each moment and spare: "shows", one short line of what it says.',
    talkLanguageRule('the headline, the body and every "shows" line', operatorWrote),
    '',
    'Reply with JSON only: {"headline": "...", "body": "...", "moments": [{"start", "end", "quote", "shows"}], "spares": [{...}]}',
  ].join('\n')
}

/**
 * ENG-1835 — a trailer of ONE long video: 6–8 quick cuts that build hype, from across the whole episode,
 * each a phrase that lands even cut short, played in the order said under music, then the end card.
 */
export function trailerSystem(shape: HighlightShape, operatorWrote = false): string {
  const budget = highlightBudgetSeconds(shape.cutsSeconds, talkEdgeSeconds(shape), shape)
  return [
    'You are the editor of a news brand\'s Instagram TRAILER (a teaser) for ONE long video (a podcast, an interview, a talk). You read its transcript.',
    `Pick the ${shape.max} moments that build the most hype for the WHOLE episode: a bold claim, a striking number, a laugh, a reveal, a heated beat, a cliffhanger line. They are cut fast, one after another, under music. Also ${TRAILER_SPARE_MOMENTS} spare moments that could stand in for any of them.`,
    '',
    'Rules — each one is checked:',
    `1. Each moment is ${shape.momentMin}–${shape.momentAim ?? shape.momentMax} seconds: one punchy phrase that makes sense on its own. Together they play in at most ${budget} seconds. List them STRONGEST FIRST: the trailer keeps the strongest that fit and plays them in the order they are said.`,
    '2. Spread them across the video, from the first part to the last, a different part of it each. Never an intro, a sponsor read, small talk or applause.',
    '3. A moment starts on its first word and ends just after its punch word. It may stop before its sentence ends when the phrase already lands ("…and that\'s when I lost everything").',
    '4. "quote": the first words said in the moment, copied EXACTLY from the transcript (at least four words). Times are plain seconds from the start of the video, as in the transcript.',
    '',
    'Write for the whole trailer:',
    `- headline: at most ${HEADLINE_MAX} characters, what the episode is and why to watch it;`,
    `- body: at most ${BODY_MAX} characters, plain and factual, only what is said in the video. Never a number, name or claim that is not said.`,
    'For each moment and spare: "shows", one short line of what it says.',
    talkLanguageRule('the headline, the body and every "shows" line', operatorWrote),
    '',
    'Reply with JSON only: {"headline": "...", "body": "...", "moments": [{"start", "end", "quote", "shows"}], "spares": [{...}]}',
  ].join('\n')
}

type Call = typeof callOpenRouterWithFinishReason

export async function pickTalkMoments(params: {
  service: SupabaseClient
  workspaceId: string
  actorUserId: string
  lines: readonly TranscriptLine[]
  slides: number
  /** The video's title and channel (context). */
  title?: string
  focus?: string
  /** ENG-2467 — the operator's own chat message: the slides are written in its language (none: the video's). */
  askedIn?: string
  avoid?: readonly string[]
  /** ENG-1341 — a highlight reel of this many seconds at most: 3–5 moments, not `slides` slides (ENG-1835: a trailer's 6–8). */
  highlight?: HighlightAsk
  costRefs: ReelCostRef[]
  timeLeft: () => number
  call?: Call
}): Promise<{ moments: TalkMoment[]; spares: TalkMoment[]; words?: { headline: string; body: string } } | { failed: string }> {
  const call = params.call ?? callOpenRouterWithFinishReason
  // ENG-2467 — cut on Hydrogen (as a short video's cut, ENG-2464); should OpenRouter stop serving it
  // (no provider, as happened to Neon on our organisation), every ask from then on goes to Argon, and
  // the ask that met it is asked again of Argon once.
  let model = GEMINI_VIDEO_CUT_MODEL
  const ask = async (system: string, user: string, maxTokens: number): Promise<unknown | null> => {
    const pinned = model
    try {
      const completion = await call(system, user, {
        model: pinned, temperature: 0.2, maxTokens, responseFormat: { type: 'json_object' }, reasoning: { effort: 'low' },
        timeout: Math.max(10_000, Math.min(90_000, params.timeLeft() - 20_000)), maxRetries: 1, tag: YOUTUBE_STORYBOARD_TAG, workspaceId: params.workspaceId,
      })
      const recorded = await recordOpenRouterCost(params.service, { workspaceId: params.workspaceId, actorUserId: params.actorUserId, operation: LEDGER_OPERATION, completion }).catch(() => ({ recorded: false }))
      params.costRefs.push({ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded })
      return completion.finishReason === 'stop' ? parseAIResponse(completion.content) : null
    } catch (error) {
      // A call that failed may still have been billed: its cost is unknown, never zero.
      params.costRefs.push({ provider: 'openrouter', externalId: null, costUsd: null, recorded: false })
      if (pinned !== GEMINI_VIDEO_MODEL && isDeadModelPinError(error instanceof Error ? error.message : String(error))) {
        if (model === pinned) console.warn(`[youtube-storyboard] ${pinned} has no provider; asking ${GEMINI_VIDEO_MODEL} instead`)
        model = GEMINI_VIDEO_MODEL
        // As every other re-ask here: none without the time to finish it.
        return params.timeLeft() < 60_000 ? null : ask(system, user, maxTokens)
      }
      return null
    }
  }
  const context = [params.title ? `The video: ${params.title.slice(0, 200)}.` : '', ...brandRules(params)].filter(Boolean).join('\n')
  // ENG-2467 — the slides' words in the language of the operator's own message; with none, the video's.
  const asked = askedInLine(params.askedIn)
  const operatorWrote = Boolean(asked)
  const highlight = params.highlight

  // A transcript longer than one read: each part shortlists its best moments, side by side; the final
  // pick reads only those (with the lines around them, so its quotes and times stay checkable).
  const parts = transcriptParts(params.lines)
  let reading: readonly TranscriptLine[] = params.lines
  if (parts.length > 1) {
    const shortlists = await Promise.all(parts.map(async (part, i) => {
      const reply = await ask(shortlistSystem(), `${context}\nPart ${i + 1} of ${parts.length} of the transcript (each line starts with its time in seconds):\n${asTranscript(part)}`, 3_000)
      return reply ? readShortlist(reply, part) : []
    }))
    const picked = shortlists.flat()
    if (picked.length < (highlight ? highlightShape(highlight).min : enoughMoments(params.slides))) return { failed: `only ${picked.length} usable moments were found in its transcript` }
    reading = params.lines.filter((l) => picked.some((m) => l.end > m.startSeconds - 15 && l.start < m.endSeconds + 15))
  }

  if (highlight) return pickHighlights(ask, [context, asked].filter(Boolean).join('\n'), params.lines, reading, parts.length > 1, highlight.maxSeconds, params.timeLeft, highlightShape(highlight), operatorWrote)
  const user = [
    context,
    ...(asked ? [asked] : []),
    `The video is ${Math.round(transcriptSeconds(params.lines))} seconds long. Cut it into ${params.slides} slides and ${YOUTUBE_SPARE_MOMENTS} spares.`,
    `The transcript${parts.length > 1 ? ' (its strongest parts; the rest left out)' : ''}, each line starting with its time in seconds:`,
    asTranscript(reading),
  ].join('\n')
  let best: { moments: TalkMoment[]; spares: TalkMoment[] } = { moments: [], spares: [] }
  let correction = ''
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0 && params.timeLeft() < 60_000) break
    const reply = await ask(finalSystem(params.slides, operatorWrote), correction ? `${user}\n\n${correction}` : user, 6_000)
    const got = reply ? readTalkMoments(reply, params.lines, params.slides) : { moments: [], spares: [] }
    if (got.moments.length > best.moments.length) best = got
    // The full count first; one short is accepted only once the re-ask is used (as the one-video storyboard).
    if (best.moments.length >= params.slides || (attempt > 0 && best.moments.length >= enoughMoments(params.slides))) return best
    correction = `Your previous answer gave only ${got.moments.length} usable slides. Give exactly ${params.slides} and ${YOUTUBE_SPARE_MOMENTS} spares: each quote copied exactly from the transcript inside its own window, the cover ${TALK_MOMENT_SECONDS.cover.min}–${TALK_MOMENT_SECONDS.cover.max} s, slides ${TALK_MOMENT_SECONDS.slide.min}–${TALK_MOMENT_SECONDS.slide.max} s in order and never overlapping.`
  }
  if (best.moments.length >= enoughMoments(params.slides)) return best
  return { failed: `its transcript could not be cut into ${params.slides} moments (only ${best.moments.length} held)` }
}

/** ENG-1341 — the final pick of a highlight reel: asked once more when fewer than 3 moments hold. */
async function pickHighlights(
  ask: (system: string, user: string, maxTokens: number) => Promise<unknown | null>,
  context: string,
  lines: readonly TranscriptLine[],
  reading: readonly TranscriptLine[],
  shortlisted: boolean,
  limit: number,
  timeLeft: () => number,
  shape: HighlightShape = highlightShape({ maxSeconds: limit }),
  operatorWrote = false,
): Promise<{ moments: TalkMoment[]; spares: TalkMoment[]; words: { headline: string; body: string } } | { failed: string }> {
  const edge = talkEdgeSeconds(shape)
  const what = shape.momentMax ? 'a trailer' : 'a highlight reel'
  const user = [
    context,
    `The video is ${Math.round(transcriptSeconds(lines))} seconds long. Pick its ${shape.max} strongest moments for ${what} of at most ${highlightBudgetSeconds(limit, edge, shape)} seconds, and ${shape.momentMax ? TRAILER_SPARE_MOMENTS : YOUTUBE_SPARE_MOMENTS} spares.`,
    `The transcript${shortlisted ? ' (its strongest parts; the rest left out)' : ''}, each line starting with its time in seconds:`,
    asTranscript(reading),
  ].join('\n')
  let best: ReturnType<typeof readTalkHighlights> = { moments: [], spares: [], words: { headline: '', body: '' } }
  let correction = ''
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0 && timeLeft() < 60_000) break
    const reply = await ask(highlightSystem(limit, shape, operatorWrote), correction ? `${user}\n\n${correction}` : user, 4_000)
    const got = reply ? readTalkHighlights(reply, lines, limit, shape) : best
    if (got.moments.length > best.moments.length) best = got
    if (best.moments.length >= shape.min) return best
    correction = `Your previous answer gave only ${got.moments.length} usable moments. Give ${shape.max}, strongest first: each quote copied exactly from the transcript inside its own window, each ${shape.momentMin ?? TALK_HIGHLIGHT_MIN_SECONDS}–${highlightMomentAskSeconds(limit, edge, shape)} s, never overlapping.`
  }
  return { failed: `its transcript could not be cut into ${shape.min} ${shape.momentMax ? 'trailer cuts' : 'highlights'} (only ${best.moments.length} held)` }
}

const wordKey = (w: string) => norm(w)

/**
 * Where a moment's quote starts in its section's own words (Whisper's true times): the first run of its
 * opening words, the one nearest `expected`, within 15 s of it. Null when its words were not heard. PURE.
 */
export function locateQuote(words: ReadonlyArray<{ text: string; start: number }>, quote: string, expected: number): number | null {
  const wanted = norm(quote).split(' ').filter(Boolean).slice(0, 4)
  if (wanted.length < 3) return null
  // Each heard word as the same tokens the quote is split into ("don't" → "don", "t"), at its start.
  const heard = words.flatMap((w) => wordKey(w.text).split(' ').filter(Boolean).map((token) => ({ token, start: w.start })))
  let best: number | null = null
  for (let i = 0; i + wanted.length <= heard.length; i += 1) {
    if (!wanted.every((w, k) => heard[i + k].token === w)) continue
    const at = heard[i].start
    if (Math.abs(at - expected) <= 15 && (best === null || Math.abs(at - expected) < Math.abs(best - expected))) best = at
  }
  return best
}

/** How far clean edges may move a talk moment: back before its start, and on past its end. */
const EDGE_BACK_SECONDS = 2
const EDGE_ON_SECONDS = 6

/**
 * The moment's window in its section's file (`0` = the section's start): moved onto where its quote is
 * heard (a stream cut lands on a keyframe, so the file may start a little off the asked time), then on
 * clean sentence and scene edges (ENG-1317). Inside the file, at least `min` long. PURE.
 */
export function placeTalkMoment(
  moment: Pick<TalkMoment, 'startSeconds' | 'endSeconds' | 'quote'>,
  sectionStart: number,
  fileSeconds: number,
  words: ReadonlyArray<{ text: string; start: number; end: number }>,
  limits: { min: number; max: number },
  clean?: (window: { startSeconds: number; endSeconds: number }) => { startSeconds: number; endSeconds: number },
): { startSeconds: number; endSeconds: number } {
  const expected = moment.startSeconds - sectionStart
  const heardAt = locateQuote(words, moment.quote, expected)
  const shift = heardAt === null ? 0 : heardAt - expected
  const start = Math.max(0, Math.min(fileSeconds - limits.min, expected + shift))
  const end = Math.min(fileSeconds, Math.max(start + limits.min, moment.endSeconds - sectionStart + shift))
  const window = clean ? clean({ startSeconds: start, endSeconds: end }) : { startSeconds: start, endSeconds: end }
  // Clean edges move a moment only a little: a speech-to-text with few sentence ends (staging, 15 Oct: a
  // Malay talk) snapped a start 8 s early and an end 8 s late, into the next slide's words.
  const s = Math.max(0, window.startSeconds >= start - EDGE_BACK_SECONDS ? window.startSeconds : start)
  const e = Math.min(fileSeconds, s + limits.max, Math.min(window.endSeconds, end + EDGE_ON_SECONDS))
  const round = (t: number) => Math.round(t * 100) / 100
  return e - s >= limits.min - 0.01 ? { startSeconds: round(s), endSeconds: round(e) } : { startSeconds: round(start), endSeconds: round(end) }
}

/**
 * A slide whose download failed takes the next unused spare (Andre, 15 Oct); none left, it stays
 * failed. Returns the slides and the spares still unused. PURE.
 */
export function useSpares<T extends { moment: TalkMoment; failed?: string; clip?: unknown }>(slides: readonly T[], spares: readonly TalkMoment[]): { slides: T[]; spares: TalkMoment[] } {
  const left = [...spares]
  const next = slides.map((slot) => {
    if (!slot.failed || slot.clip || !left.length) return slot
    const spare = left.shift()!
    return { ...slot, moment: spare, failed: undefined }
  })
  return { slides: next, spares: left }
}

/** The least slides a carousel from a long YouTube video is made with (Andre, 15 Oct: under 6 = refund). PURE. */
export function talkSlidesNeeded(asked: number): number {
  return Math.min(6, asked)
}
