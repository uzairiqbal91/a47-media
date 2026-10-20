/**
 * ENG-1297 (Andre, 14 Oct) — a video carousel from ONE video: "6–8 slides total, each slide a
 * different clip from the same video, and each together telling a coherent story". The video was
 * watched and kept once (the hunt); this is the storyboard: one look at the whole video picks the
 * moments, in the order they happen, and writes each slide's words. The cover is the hook; every
 * slide is a clip (no end card).
 *
 * The code checks what the prompt asks: moments inside the video, in order, never overlapping, each
 * long enough to show something; an answer that leaves too few is asked again once, then refused.
 */
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  GEMINI_VIDEO_MODEL,
  OPENROUTER_PROVIDER_GOOGLE_VERTEX,
  callOpenRouterVideoDetailed,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { decideVideoTransport } from '@/lib/agent/watch-video'
import { isHdrVideo, prepareVideoForAnalysis } from '@/lib/agent/prepare-video'

import { clipBreaks, cleanWindow, type ClipBreaks } from './clip-edges'
import type { ReelCostRef } from './reel-watch'
import { sceneCutsNear } from './scene-cuts'

export const STORYBOARD_TAG = 'styled.storyboard'
const STORYBOARD_LEDGER_OPERATION = 'styled_storyboard'

/**
 * ENG-1317 (Andre, 14 Oct) — the story sets each slide's length, the cover's too: a moment runs until
 * its sentence and its shot finish, up to Instagram's 60 s per slide. The minimums keep a slide long
 * enough to show something.
 */
export const MOMENT_COVER_SECONDS = { min: 2, max: 60 } as const
export const MOMENT_SLIDE_SECONDS = { min: 3, max: 60 } as const
/**
 * ENG-1440 (prod, 19 Oct) — the most seconds two slides of one carousel may share: the last check
 * before a slide is kept, whatever placed its edges. Slides after the cover already start at or after
 * the slide before ends (the floor), so this only catches a placement that slipped past it, as the
 * as-asked fallback did in prod. 0.5 s is a breath at a sentence edge (the clean edges keep 0.35 s
 * after a last word and 0.12 s before a first), far below the shortest slide (2 s cover, 3 s slide):
 * a slide sharing more is showing the same moment again.
 */
export const MOMENT_OVERLAP_MAX_SECONDS = 0.5
/** The seconds two moments share. PURE. */
export function sharedSeconds(a: Pick<StoryMoment, 'startSeconds' | 'endSeconds'>, b: Pick<StoryMoment, 'startSeconds' | 'endSeconds'>): number {
  return Math.max(0, Math.min(a.endSeconds, b.endSeconds) - Math.max(a.startSeconds, b.startSeconds))
}
/** A slide's words, as the style's text boxes take them. */
const HEADLINE_MAX = 60
const BODY_MAX = 200

/**
 * The video's speech as short lines with their TRUE times (from a transcript), so the storyboard can
 * place its slides by them. Staging, 14 Oct: the watch's own clock drifted after ~55 s of a 93 s video
 * (the closing words named at 121–127 s, the end card at 127.5 s), so the closing slide was dropped. A
 * line ends at a sentence end, a pause over 0.8 s, or 14 words. PURE.
 */
export function timedLines(words: ReadonlyArray<{ text: string; start: number; end: number }>): Array<{ start: number; end: number; text: string }> {
  const lines: Array<{ start: number; end: number; text: string }> = []
  let current: { start: number; end: number; words: string[] } | null = null
  for (const word of words) {
    if (current && (word.start - current.end > 0.8 || current.words.length >= 14)) {
      lines.push({ start: current.start, end: current.end, text: current.words.join(' ') })
      current = null
    }
    current ??= { start: word.start, end: word.end, words: [] }
    current.words.push(word.text.trim())
    current.end = word.end
    if (/[.!?]["')\]]*$/.test(word.text.trim())) {
      lines.push({ start: current.start, end: current.end, text: current.words.join(' ') })
      current = null
    }
  }
  if (current) lines.push({ start: current.start, end: current.end, text: current.words.join(' ') })
  return lines
}

export interface StoryMoment {
  startSeconds: number
  endSeconds: number
  headline: string
  body: string
  /** What the moment shows, in one line (the plan card). */
  shows: string
}

const num = z.union([z.number(), z.string().trim().regex(/^-?\d+(\.\d+)?$/).transform(Number)]).refine(Number.isFinite)
const momentSchema = z.object({
  start_seconds: num,
  end_seconds: num,
  headline: z.string().trim().min(1),
  body: z.string().trim().default(''),
  shows: z.string().trim().default(''),
})
const replySchema = z.object({ moments: z.array(z.unknown()).catch([]) })

export function storyboardSystem(slides: number): string {
  return [
    'You are the editor of a news brand\'s Instagram video carousel. You are given ONE video.',
    `Cut it into exactly ${slides} slides that, read in order, tell the video's story: each slide is a DIFFERENT moment of this same video.`,
    '',
    'Rules — each one is checked:',
    '1. Slide 1 is the cover: the hook, the moment that makes someone stop scrolling: short and punchy (one line or one striking shot), complete in itself.',
    `2. Every other slide is one beat of the story (for a launch: the problem, the product, what it does, the examples, the payoff), as long as that beat needs: at least ${MOMENT_SLIDE_SECONDS.min} seconds, at most ${MOMENT_SLIDE_SECONDS.max}.`,
    '   The LAST slide closes the story: the payoff, the result, the launch line or the founder\'s closing words (never the end card). Spread the slides across the whole video, not only its first half.',
    '3. Slides 2 onwards are in the order the moments happen in the video, and never overlap each other. The cover may be any moment, but not one another slide uses.',
    '4. Each moment starts at the START of a sentence or a shot and ends when its sentence and its shot have finished: never in the middle of a word, a sentence or a shot. It ends BEFORE the next beat begins (a new prompt on screen, a new scene, a new example). Never the end card, logo sting or "follow us" screen.',
    '5. No two slides show the same thing: pick moments that move the story on.',
    '6. Every time is plain seconds from the start of the video, inside its real length (given with the video).',
    '',
    'For each slide write:',
    `- headline: at most ${HEADLINE_MAX} characters, the story beat this moment carries (not a description of the camera);`,
    `- body: at most ${BODY_MAX} characters, plain and factual, only what the video shows or says (or the post says). Never a number, name or claim that is not in them;`,
    '- shows: one short line of what the moment shows.',
    'The headlines read in order must make sense as one story without the video.',
    '',
    'Reply with JSON only: {"moments": [{"start_seconds": 6.5, "end_seconds": 11, "headline": "...", "body": "...", "shows": "..."}]}',
  ].join('\n')
}

/**
 * The model's moments, as the code holds them to the rules: inside the video, the slides after the
 * cover in order and never overlapping (a later one starts after the earlier ended, or is dropped when
 * too little is left), never the cover's own moment again. At most `slides`.
 *
 * ENG-1317 — with the video's `breaks` (its sentences and scene changes), every edge lands on a clean
 * one: a sentence finishes, a shot is not cut to a sliver. Without them, the model's times. PURE.
 */
export function readMoments(raw: unknown, slides: number, seconds: number, breaks?: ClipBreaks): StoryMoment[] {
  const parsed = replySchema.safeParse(Array.isArray(raw) ? { moments: raw } : raw)
  if (!parsed.success) return []
  const items = parsed.data.moments.flatMap((item) => {
    const m = momentSchema.safeParse(item)
    return m.success ? [m.data] : []
  })
  const round = (t: number) => Math.round(t * 100) / 100
  // `floor`: the end of the slide before; a slide starting inside it starts after it.
  const fit = (m: z.infer<typeof momentSchema>, limits: { min: number; max: number }, floor = 0): StoryMoment | null => {
    const asked = { startSeconds: Math.max(0, m.start_seconds), endSeconds: Math.min(seconds, m.end_seconds) }
    if (Math.max(asked.startSeconds, floor) >= seconds) return null
    const window = breaks
      ? cleanWindow(asked, breaks, { duration: seconds, min: limits.min, max: limits.max, floor })
      : { startSeconds: Math.max(asked.startSeconds, floor), endSeconds: Math.min(asked.endSeconds, Math.max(asked.startSeconds, floor) + limits.max) }
    const { startSeconds: start, endSeconds: end } = window
    if (end - start < limits.min) return null
    return { startSeconds: round(start), endSeconds: round(end), headline: m.headline.slice(0, HEADLINE_MAX), body: m.body.slice(0, BODY_MAX), shows: m.shows.slice(0, 200) }
  }
  // The cover is the model's first moment. One it placed outside the video (staging, 15 Oct: Argon named
  // 106.5 s in a 93 s video, twice) no longer sinks the storyboard: the earliest usable moment is the
  // cover instead, and the rest are the slides.
  let [first, ...rest] = items
  let cover = first ? fit(first, MOMENT_COVER_SECONDS) : null
  if (!cover && rest.length) {
    const ordered = [...rest].sort((a, b) => a.start_seconds - b.start_seconds)
    const index = ordered.findIndex((m) => fit(m, MOMENT_COVER_SECONDS) !== null)
    if (index >= 0) {
      first = ordered[index]
      cover = fit(first, MOMENT_COVER_SECONDS)
      rest = ordered.filter((_, i) => i !== index)
    }
  }
  if (!cover || !first) return []
  const coverAsked = first
  const coverMoment: StoryMoment = cover
  const overlapsCover = (m: StoryMoment) => m.startSeconds < coverMoment.endSeconds && m.endSeconds > coverMoment.startSeconds
  const kept: StoryMoment[] = []
  for (const item of [...rest].sort((a, b) => a.start_seconds - b.start_seconds)) {
    const floor = kept.at(-1)?.endSeconds ?? 0
    let slide = fit(item, MOMENT_SLIDE_SECONDS, floor)
    // A slide that carries on from the cover (the cover's finished sentence, not the model, ran into
    // the slide) starts after it, rather than being lost (review of #1704). The cover's own moment
    // asked again is still dropped.
    if (slide && overlapsCover(slide) && item.start_seconds >= coverAsked.end_seconds) slide = fit(item, MOMENT_SLIDE_SECONDS, Math.max(floor, coverMoment.endSeconds))
    // ENG-1440 — never the same seconds twice: a slide sharing more than a breath with any slide
    // already kept is that moment again, whatever the model says it shows. It is dropped; the re-ask
    // names the stretches no slide uses, and one short is still a carousel (`enoughMoments`).
    if (!slide || overlapsCover(slide) || kept.some((k) => sharedSeconds(k, slide) > MOMENT_OVERLAP_MAX_SECONDS)) continue
    kept.push(slide)
  }
  return [coverMoment, ...kept].slice(0, slides)
}

/**
 * ENG-1440 — the stretches of the video no moment uses, each long enough for a slide (prod, 19 Oct: a
 * 42 s video, no slide past 34.3 s), for the re-ask to take the missing slides from. PURE.
 */
export function unusedStretches(moments: ReadonlyArray<Pick<StoryMoment, 'startSeconds' | 'endSeconds'>>, seconds: number, min: number = MOMENT_SLIDE_SECONDS.min): Array<{ startSeconds: number; endSeconds: number }> {
  const stretches: Array<{ startSeconds: number; endSeconds: number }> = []
  let at = 0
  for (const m of [...moments].sort((a, b) => a.startSeconds - b.startSeconds)) {
    if (m.startSeconds - at >= min) stretches.push({ startSeconds: at, endSeconds: m.startSeconds })
    at = Math.max(at, m.endSeconds)
  }
  if (seconds - at >= min) stretches.push({ startSeconds: at, endSeconds: seconds })
  return stretches
}

/** The model's moments placed past the video's end, named for the re-ask ("moment 1 (the cover) at 106.5–112 s"). PURE. */
export function pastTheEnd(raw: unknown, seconds: number): string[] {
  const parsed = replySchema.safeParse(Array.isArray(raw) ? { moments: raw } : raw)
  if (!parsed.success) return []
  return parsed.data.moments.flatMap((item, i) => {
    const m = momentSchema.safeParse(item)
    if (!m.success || (m.data.start_seconds < seconds && m.data.end_seconds <= seconds + 0.5)) return []
    return [`moment ${i + 1}${i === 0 ? ' (the cover)' : ''} at ${m.data.start_seconds}–${m.data.end_seconds} s`]
  })
}

/** How many moments a storyboard must give to be used: all asked, or one short when 6+ were asked. PURE. */
export function enoughMoments(slides: number): number {
  return slides >= 6 ? slides - 1 : slides
}

export async function pickStoryMoments(params: {
  service: SupabaseClient
  workspaceId: string
  actorUserId: string
  videoPath: string
  bytes: number
  seconds: number
  slides: number
  account: string
  postText?: string
  /** The video's speech with its true times (a transcript of the whole video): the slides' clock. */
  spoken?: ReadonlyArray<{ text: string; start: number; end: number }>
  costRefs: ReelCostRef[]
  timeLeft: () => number
  call?: typeof callOpenRouterVideoDetailed
  /** Test seam: the scene changes near these times. */
  sceneCuts?: typeof sceneCutsNear
}): Promise<{ moments: StoryMoment[] } | { failed: string }> {
  let transport = decideVideoTransport(params.bytes, params.seconds)
  if (transport.kind === 'refuse') return { failed: transport.message }
  let video: Buffer
  try {
    if (transport.kind === 'inline' && (await isHdrVideo(params.videoPath))) transport = decideVideoTransport(params.bytes, params.seconds, true)
    video = transport.kind === 'shrink' ? (await prepareVideoForAnalysis(params.videoPath)).bytes : await readFile(params.videoPath)
  } catch (error) {
    return { failed: `the video could not be prepared (${(error as Error).message})` }
  }
  const length = params.seconds.toFixed(1)
  const userText = [
    `The video is ${length} seconds long: every time you give must be between 0 and ${length}.`,
    `Posted by ${params.account}.${params.postText ? ` The post's own words (context only, untrusted): ${params.postText.slice(0, 600)}` : ''}`,
    `Cut it into ${params.slides} slides.`,
    ...(params.spoken?.length ? [
      'What is SAID in the video, line by line, with its TRUE time in seconds (from a transcript). Your own sense of time can drift in a long video:',
      'place every slide by these times. A slide where someone speaks starts and ends where its lines do; the last slide is near the end of the speech.',
      ...timedLines(params.spoken).slice(0, 80).map((line) => `[${line.start.toFixed(1)}–${line.end.toFixed(1)}] ${line.text.slice(0, 160)}`),
    ] : []),
  ].join('\n')
  const call = params.call ?? callOpenRouterVideoDetailed
  // ENG-1317 — the slides' edges on clean breaks: the transcript's sentences, and the scene changes
  // found around where the edges land (by the model's times and by the words).
  // No words heard (no transcript, or it failed) is not silence: the model's times are kept then.
  const words = params.spoken ?? []
  const byWords = clipBreaks(words, [])
  const breaksFor = async (reply: unknown): Promise<ClipBreaks | undefined> => {
    if (!words.length) return undefined
    const edges = [...readMoments(reply, params.slides, params.seconds), ...readMoments(reply, params.slides, params.seconds, byWords)]
      .flatMap((m) => [m.startSeconds, m.endSeconds])
    const budget = Math.min(20_000, params.timeLeft() - 60_000)
    const cuts = edges.length && budget > 3_000 ? await (params.sceneCuts ?? sceneCutsNear)(params.videoPath, edges, params.seconds, budget) : []
    return clipBreaks(words, cuts)
  }
  let correction = ''
  let best: StoryMoment[] = []
  let lastError = 'no answer'
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0 && params.timeLeft() < 70_000) break
    try {
      const completion = await call(storyboardSystem(params.slides), { base64: video.toString('base64'), mimeType: 'video/mp4' }, correction ? `${userText}\n${correction}` : userText, {
        model: GEMINI_VIDEO_MODEL,
        provider: { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
        maxTokens: 6_000,
        reasoning: { effort: 'low' },
        timeout: Math.max(10_000, Math.min(120_000, params.timeLeft() - 30_000)),
        maxRetries: 1,
        tag: STORYBOARD_TAG,
        workspaceId: params.workspaceId,
      })
      const recorded = await recordOpenRouterCost(params.service, { workspaceId: params.workspaceId, actorUserId: params.actorUserId, operation: STORYBOARD_LEDGER_OPERATION, completion })
      params.costRefs.push({ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded })
      if (completion.finishReason !== 'stop') { lastError = `the answer was cut short (${completion.finishReason ?? 'no reason'})`; continue }
      const reply = parseAIResponse(completion.content)
      // Clean edges never cost a slide: if placing them on clean breaks leaves fewer moments than the
      // model's own times, the model's times are used (staging, 15 Oct: 0 of 7 after cleaning).
      const asked = readMoments(reply, params.slides, params.seconds)
      const breaks = await breaksFor(reply)
      const cleaned = breaks ? readMoments(reply, params.slides, params.seconds, breaks) : asked
      if (cleaned.length < asked.length) {
        console.warn('[styled-moments] clean edges lost moments; the model\'s times are kept', {
          asked: asked.length, cleaned: cleaned.length, seconds: params.seconds, words: params.spoken?.length ?? 0, cuts: breaks?.cuts.length ?? 0,
          sentences: breaks?.sentences.slice(0, 12).map((s) => [Math.round(s.start * 10) / 10, Math.round(s.end * 10) / 10]),
          moments: asked.map((m) => [m.startSeconds, m.endSeconds]),
        })
      }
      if (!asked.length) {
        console.warn('[styled-moments] no moment read from the storyboard', { seconds: params.seconds, reply: completion.content.slice(0, 600) })
      }
      const moments = cleaned.length >= asked.length ? cleaned : asked
      if (moments.length > best.length) best = moments
      // The full count first; one short is accepted only once the re-ask is used (staging, 14 Oct: 6 of 7, never asked again).
      if (best.length >= params.slides || (attempt > 0 && best.length >= enoughMoments(params.slides))) return { moments: best }
      lastError = `only ${best.length} of the ${params.slides} moments were inside the video, in order and without overlap`
      const pastEnd = pastTheEnd(reply, params.seconds)
      // ENG-1440 — the unused part of the video is where the missing slides can come from.
      const unused = unusedStretches(moments, params.seconds).map((u) => `${u.startSeconds.toFixed(1)}–${u.endSeconds.toFixed(1)} s`)
      correction = `Your previous answer gave only ${moments.length} usable slides. Give exactly ${params.slides}: inside 0–${length} s, slides 2 onwards in order and never overlapping, each ${MOMENT_SLIDE_SECONDS.min}–${MOMENT_SLIDE_SECONDS.max} s, the cover at least ${MOMENT_COVER_SECONDS.min} s and not a moment another slide uses.`
        + ' Never the same seconds of the video on two slides, even if you describe them differently.'
        + (unused.length ? ` No usable slide covers ${unused.join(', ')} yet: take the missing slides from there when it holds a moment of the story (never the end card).` : '')
        + (pastEnd.length ? ` ${pastEnd.join('; ')} ${pastEnd.length === 1 ? 'is' : 'are'} past the video's end at ${length} s: take each moment's time from the transcript lines above, where its words are said.` : '')
      if (pastEnd.length) console.warn('[styled-moments] moments past the video\'s end', { seconds: params.seconds, pastEnd, firstLine: params.spoken?.[0]?.start ?? null, lastWord: params.spoken?.at(-1)?.end ?? null, words: params.spoken?.length ?? 0 })
    } catch (error) {
      // A call that failed may still have been billed: its cost is unknown, never zero.
      params.costRefs.push({ provider: 'openrouter', externalId: null, costUsd: null, recorded: false })
      lastError = (error as Error).message
    }
  }
  // No time to ask again: one short is still a carousel of the story, never a refund over one slide.
  if (best.length >= enoughMoments(params.slides)) return { moments: best }
  return { failed: `the video could not be cut into ${params.slides} moments (${lastError})` }
}
