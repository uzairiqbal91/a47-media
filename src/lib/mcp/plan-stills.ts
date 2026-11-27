/**
 * ENG-2390 — a Reel's stills before its video (staff only, off unless plan_ad gets `stills: true`).
 *
 * plan_ad quotes, then makes one 9:16 Flare still per shot from the brand's product photo, through
 * start_image's own path (`startImage`: the same price, hold, give-back and failed-image refund). The
 * stills are kept on the saved plan as `waiting`. review_stills approves them, redoes some or all of them
 * (quoted first) or stops. start_video renders a stills plan only once it is approved: it opens on still 1
 * and ends on still 1 again, so the Reel still loops (Andre, 26 Nov); the stills in between steer it
 * through the words. No billing table is touched here.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { imageCreditsPerImage, MAX_PROMPT_LENGTH, STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { shortenPrompt } from '@/lib/ai/condense-prompt'
import { lookupMediaIdempotency } from '@/lib/ai/media-request-claim'
import { createServiceClient } from '@/lib/supabase/server'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { AD_VIDEO_MODEL, type AdPlan } from '@/lib/ads/plan-ad'
import {
  loadAdPlan,
  PLAN_NOT_FOUND,
  updatePlanStills,
  type PlanStill,
  type PlanStills,
  type SavedAdPlan,
} from '@/lib/ads/saved-ad-plan'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import { ownedImagePath } from '@/lib/mcp/image-references'
import { startImage } from '@/lib/mcp/start-media'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { FLARE_TYPICAL_COST_USD, formatUsageDollars, usageCents } from '@/lib/usage/prices'

export const STILL_MODEL = 'gpt-image-2.5-flare'
export const STILL_SHAPE = '9:16'
export const STILL_QUALITY = 'medium'
/** What start_image holds for one Flare still; the unused part comes back. */
export const STILL_HOLD_CENTS = imageCreditsPerImage(STILL_MODEL, STILL_QUALITY)
export const STILL_TYPICAL_CENTS = usageCents(FLARE_TYPICAL_COST_USD)
/** The image route lets a person have 4 pictures in progress at once. */
export const STILLS_AT_ONCE = 4
/**
 * A second wave starts only this soon after the request began, so the call ends well inside the route's
 * 300 s (a Flare still takes about 17 s on staging, 23 s at most). A row cut off anyway is refunded by
 * the stranded-task reaper.
 */
export const STILLS_NEXT_WAVE_BEFORE_MS = 60_000
const NINE_BY_SIXTEEN = 9 / 16
const SHAPE_TOLERANCE = 0.01

export const STILLS_REEL_ONLY = 'stills are for a Reel only (mode reel). Leave stills out to plan an ad. Nothing was planned or charged.'
export const STILLS_NEED_BRAND =
  'Stills are made from a brand\'s saved product photo, so pass that brand\'s workspaceId. Nothing was quoted or charged.'
export const STILLS_OWN_IMAGES =
  'Stills are made from the brand\'s saved product photo, so leave personImage and productImage out when stills is on. Nothing was quoted or charged.'
export const STILLS_NEED_PHOTO =
  'Stills need this brand\'s product photo, and it has none saved yet, so nothing was quoted or charged. Run make_ad with its product link once, or plan without stills.'
export const STILLS_PLANS_UNREAD =
  'This Reel\'s earlier stills could not be read just now, so nothing was quoted or charged. Try again in a moment.'
export const STILLS_UNREADABLE_PLAN =
  'This plan\'s shots could not be read for stills, so nothing was quoted or charged. Plan it again, or plan without stills.'
export const STILLS_NOT_APPROVED =
  'This plan\'s stills are waiting for approval, so nothing was started or charged. Show the stills, then call review_stills with this planId: approve, redo or stop.'
export const STILLS_STOPPED =
  'This plan\'s stills were stopped, so it is never rendered. Nothing was started or charged. Run plan_ad again to start over.'
export const STILLS_UNREADABLE =
  'This plan\'s stills could not be read, so nothing was started or charged. Run plan_ad again with stills.'
export const STILLS_FRAMES_ONLY =
  'This plan renders from its approved stills, so leave out references, photo, photoToken and referenceChoice (or pass the references review_stills gave). Nothing was started or charged.'
export const STILLS_STILL_STARTING =
  'Some of these stills are still being made by an earlier call, so this plan was not kept yet. Nothing new was charged. Call again with the same arguments in a minute: the stills come back with no new charge.'
export const STILLS_RENDER_LINE =
  'Stills: the video opens on still 1 and ends on still 1 again, and the stills in between steer it through the words.'

export type StillShot = Pick<PlanStill, 'shot' | 'startSec' | 'endSec' | 'prompt'>

type ShotRow = { shot: number; startSec: number; endSec: number; row: string }

/** The plan's shot rows, one per beat before the loop, read from its own prompt. Null when one is missing. */
function shotRows(plan: AdPlan): { header: string; rows: ShotRow[] } | null {
  const marks = plan.beats.map((beat) => `${beat.startSec}-${beat.endSec}s: `)
  const starts: number[] = []
  let from = 0
  for (const mark of marks) {
    const at = plan.prompt.indexOf(mark, from)
    if (at < 0) return null
    starts.push(at)
    from = at + mark.length
  }
  const rows: ShotRow[] = []
  plan.beats.forEach((beat, index) => {
    if (beat.job === 'loop' || index === plan.beats.length - 1) return
    const row = plan.prompt.slice(starts[index] + marks[index].length, starts[index + 1]).trim()
    rows.push({ shot: rows.length + 1, startSec: beat.startSec, endSec: beat.endSec, row })
  })
  return rows.length > 0 ? { header: plan.prompt.slice(0, starts[0]).trim(), rows } : null
}

/** The prompt's video-only words, and its @Image 1 product reference, said for one still. */
function forStill(text: string): string {
  return text
    .replace(/,? exactly \d+(?:\.\d+)? seconds\./, '.')
    .replace(/Something changes every 2 to 3 seconds: a new shot, a zoom or a sound\./, '')
    .replace(/ They say: "[\s\S]*$/, '')
    .replace(/ ?Uses @Image 1\./g, '')
    .replace(/@Image 1 \(([^)]*)\) supplies the product\./g, 'The product ($1) is the one in the reference photo.')
    .replace(/@Image 1/g, 'the reference photo')
    .replace(/\s+/g, ' ')
    .trim()
}

/** One still prompt per shot of a Reel plan, or null when the plan is not a Reel or its shots cannot be read. */
export function stillShotsFromPlan(plan: AdPlan): StillShot[] | null {
  if (plan.medium !== 'video' || plan.mode !== 'reel') return null
  const read = shotRows(plan)
  if (!read) return null
  const header = forStill(read.header)
  return read.rows.map(({ shot, startSec, endSec, row }) => ({
    shot,
    startSec,
    endSec,
    prompt: stillPrompt(header, forStill(row), shot, read.rows.length),
  }))
}

const STILL_PRODUCT_RULE = 'The product is exactly the one in the reference photo: the same shape and colours, and any label or logo the right way round, never mirrored.'
const STILL_NO_TEXT_RULE = 'No captions, subtitles or added text in the picture.'

function stillPrompt(header: string, row: string, shot: number, total: number, note?: string): string {
  return [
    `One photographic still, vertical 9:16: the frame of shot ${shot} of ${total} of a short video.`,
    header,
    `This frame: ${row}`,
    STILL_PRODUCT_RULE,
    STILL_NO_TEXT_RULE,
    note ? `Change from the last try: ${note}` : '',
  ].filter(Boolean).join(' ').slice(0, 4000)
}

/**
 * ENG-2435 (production, 27 Nov: shot 6 got no still, "Prompt must be 1000 characters or fewer") — a still's prompt as
 * sent: within the image route's limit. One over it is rewritten shorter by the small-job model (Andre: never a plain
 * cut); its opening and the product and no-text rules stay whole. Null when it could not be shortened. The plan keeps the
 * prompt as written, so a redo's note is added to the whole one.
 */
export async function fitStillPrompt(prompt: string, shorten: typeof shortenPrompt = shortenPrompt): Promise<string | null> {
  if (prompt.length <= MAX_PROMPT_LENGTH) return prompt
  const rules = `${STILL_PRODUCT_RULE} ${STILL_NO_TEXT_RULE}`
  // Review — the frame's opening (one photographic still, 9:16, which shot) is kept whole too: approve checks the shape.
  const opening = /^One photographic still[^:]*:[^.]*\./u.exec(prompt)?.[0] ?? ''
  const rest = prompt.replace(opening, '').replace(STILL_PRODUCT_RULE, '').replace(STILL_NO_TEXT_RULE, '').replace(/\s+/g, ' ').trim()
  const short = await shorten(rest, MAX_PROMPT_LENGTH - rules.length - opening.length - 2)
  return short ? [opening, short, rules].filter(Boolean).join(' ') : null
}

/** ENG-2435 review — a retry key the image route already holds a request for, this person's own. */
function stillKeyUsed(publisherId: string): (key: string) => Promise<boolean> {
  return async (key) => (await lookupMediaIdempotency(await createServiceClient(), 'image', publisherId, key)) !== null
}

/** ENG-2435 — what a still whose prompt could not be shortened says: nothing was started, so nothing was charged. */
export const STILL_PROMPT_TOO_LONG = 'Its description was too long for the still maker and could not be shortened, so nothing was made or charged. Redo it with review_stills.'

function withNote(still: StillShot, note: string | undefined): StillShot {
  if (!note) return still
  return { ...still, prompt: `${still.prompt.replace(/ Change from the last try: [\s\S]*$/, '')} Change from the last try: ${note}`.slice(0, 4000) }
}

/** A short fixed reference for a quote, bound to what it covers. The same inputs always give the same one. */
export function stillsQuoteRef(parts: readonly string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16)
}

export type StillsQuote = { count: number; holdCents: number; typicalCents: number; ref: string }

export function quoteStills(parts: readonly string[], count: number): StillsQuote {
  return { count, holdCents: count * STILL_HOLD_CENTS, typicalCents: count * STILL_TYPICAL_CENTS, ref: stillsQuoteRef(parts) }
}

/** plan_ad's stills quote: bound to the person, the plan's prompt, the photo and every still prompt. */
export function quotePlanStills(publisherId: string, plan: AdPlan, photoId: string, shots: readonly StillShot[]): StillsQuote {
  return quoteStills([publisherId, plan.prompt, photoId, ...shots.map((shot) => shot.prompt)], shots.length)
}

export function stillsQuoteLine(quote: StillsQuote, again: string): string {
  return `${quote.count} ${quote.count === 1 ? 'still' : 'stills'}, one per shot, 9:16, made from the product photo with GPT Image 2.5 Flare: about ${formatUsageDollars(STILL_TYPICAL_CENTS)} each, about ${formatUsageDollars(quote.typicalCents)} in all. It holds up to ${formatUsageDollars(quote.holdCents)} and what the stills do not use comes back; a still that fails is refunded. Nothing is made until they say yes: ${again}`
}

type StartImage = typeof startImage

/** The image route's answer while the same retry key is still being made by an earlier call (409). */
const ALREADY_STARTING = /already starting/i

/**
 * How one start_image reply lands on a still. A start that was refused made nothing and charged nothing.
 * One still being made under the same key by an earlier call is `busy`: it was charged there, not here.
 */
function stillFrom(shot: StillShot, reply: MediaLinkResult, note: string | undefined): { still: PlanStill; problem: string | null; busy: boolean } {
  const id = reply.item?.id ?? null
  const base = { shot: shot.shot, startSec: shot.startSec, endSec: shot.endSec, prompt: shot.prompt, ...(note ? { note } : {}) }
  if (!id && ALREADY_STARTING.test(reply.text)) return { still: { ...base, imageId: null, status: 'processing' }, problem: null, busy: true }
  if (!id) return { still: { ...base, imageId: null, status: 'not_made' }, problem: reply.text.split('\n')[0] ?? null, busy: false }
  const status = reply.item?.status === 'completed' ? 'made' : reply.item?.status === 'failed' ? 'failed' : 'processing'
  return { still: { ...base, imageId: id, status }, problem: status === 'failed' ? 'The still failed and its usage comes back.' : null, busy: false }
}

/**
 * Makes the stills through start_image, up to {@link STILLS_AT_ONCE} at a time. A second wave starts only
 * within {@link STILLS_NEXT_WAVE_BEFORE_MS} of `startedAt` (the request's own start, so the planning and
 * Enhance count too); the rest stay `not_made`, uncharged.
 * Each still has its own retry key, so a repeated yes replays it and never charges twice.
 */
export async function makeStills(
  publisherId: string,
  photoId: string,
  shots: readonly StillShot[],
  keyFor: (shot: number) => string,
  deps: {
    start?: StartImage
    now?: () => number
    startedAt?: number
    notes?: ReadonlyMap<number, string>
    fit?: typeof fitStillPrompt
    /** ENG-2435 review — whether a still's retry key was already used (an earlier call made it, or is making it). */
    keyUsed?: (key: string) => Promise<boolean>
  } = {},
): Promise<{ stills: PlanStill[]; problems: string[]; busy: boolean }> {
  const start = deps.start ?? startImage
  const now = deps.now ?? Date.now
  const began = deps.startedAt ?? now()
  const stills: PlanStill[] = []
  const problems: string[] = []
  let busy = false
  for (let index = 0; index < shots.length; index += STILLS_AT_ONCE) {
    const wave = shots.slice(index, index + STILLS_AT_ONCE)
    if (index > 0 && now() - began > STILLS_NEXT_WAVE_BEFORE_MS) {
      for (const shot of wave) {
        const note = deps.notes?.get(shot.shot)
        stills.push({ shot: shot.shot, startSec: shot.startSec, endSec: shot.endSec, prompt: shot.prompt, imageId: null, status: 'not_made', ...(note ? { note } : {}) })
        problems.push(`Shot ${shot.shot}: not made in time, so nothing was charged for it. Redo it with review_stills.`)
      }
      continue
    }
    const replies = await Promise.all(wave.map(async (shot) => {
      try {
        // ENG-2435 review — a repeated yes replays its key: the route answers it with the still the first call made (or is
        // making), whatever the prompt, once the prompt passes its length check. So a key already used is never rewritten
        // again (no model call, and a failed rewrite never hides a still that was made and charged).
        const replay = shot.prompt.length > MAX_PROMPT_LENGTH && await (deps.keyUsed ?? stillKeyUsed(publisherId))(keyFor(shot.shot)).catch(() => false)
        const prompt = replay ? shot.prompt.slice(0, MAX_PROMPT_LENGTH) : await (deps.fit ?? fitStillPrompt)(shot.prompt)
        if (!prompt) return { text: STILL_PROMPT_TOO_LONG } satisfies MediaLinkResult
        return await start(publisherId, {
          prompt,
          model: STILL_MODEL,
          shape: STILL_SHAPE,
          quality: STILL_QUALITY,
          count: 1,
          references: [{ id: photoId }],
          idempotencyKey: keyFor(shot.shot),
        })
      } catch (error) {
        console.error('[mcp/plan-stills] still did not start', { shot: shot.shot, message: error instanceof Error ? error.message : 'unknown' })
        return { text: 'The still did not start.', error: true } satisfies MediaLinkResult
      }
    }))
    wave.forEach((shot, at) => {
      const landed = stillFrom(shot, replies[at], deps.notes?.get(shot.shot))
      stills.push(landed.still)
      busy ||= landed.busy
      if (landed.problem) problems.push(`Shot ${shot.shot}: ${landed.problem}`)
    })
  }
  return { stills, problems, busy }
}

/** The stills as the person sees them: shot, time, status and the library id to show it with. */
export function stillsSummary(stills: PlanStills): Record<string, unknown> {
  return {
    status: stills.status,
    round: stills.round,
    items: stills.items.map((still) => ({
      shot: still.shot,
      time: `${still.startSec}-${still.endSec}s`,
      status: still.status,
      ...(still.imageId ? { id: still.imageId } : {}),
      ...(still.note ? { note: still.note } : {}),
    })),
  }
}

export const STILLS_SHOW_LINE =
  'Show each still with get_generation_link (kind image, its id), then ask: approve, redo (all or some, with what to change) or stop. Call review_stills with the planId and their answer. Do not start the video before they approve.'

/** The references start_video sends for an approved stills plan: still 1 opens it and closes it. */
export function stillFrames(stills: PlanStills): McpVideoStartInput['references'] {
  const first = stills.items[0]?.imageId
  return first ? [{ id: first, role: 'first_frame' }, { id: first, role: 'last_frame' }] : []
}

function sameFrames(given: McpVideoStartInput['references'], frames: McpVideoStartInput['references']): boolean {
  const key = (list: McpVideoStartInput['references']) =>
    (list ?? []).map((ref) => `${ref.role}:${ref.id.toLowerCase()}`).sort().join(',')
  return key(given) === key(frames)
}

export const STILLS_FRAMES_STEER =
  'The video opens on the first-frame picture and ends on that same picture, so the end runs straight back into the start. In between, each shot follows the timeline above.'

/**
 * The video prompt with its @Image 1 product reference pointed at the opening still, the frames' steer and
 * the redo notes (only still 1 is sent; the others steer through these words). What is added never takes the
 * prompt past `maxChars`: notes go first, then the steer.
 */
export function framesPrompt(prompt: string, stills: PlanStills, maxChars = Number.POSITIVE_INFINITY): string {
  const pointed = prompt
    .replace(/ ?Uses @Image 1\./g, '')
    .replace(/@Image 1 \(([^)]*)\) supplies the product\./g, 'The product ($1) is the one in the first frame.')
    .replace(/@Image 1/g, 'the first frame')
  const notes = stills.items.filter((still) => still.note).map((still) => `Shot ${still.shot} (${still.startSec}-${still.endSec}s): ${still.note}`)
  const build = (kept: string[], steer: boolean) => [pointed, steer ? STILLS_FRAMES_STEER : '', kept.length ? `Change from the plan: ${kept.join(' ')}` : '']
    .filter(Boolean).join(' ')
  for (let count = notes.length; count >= 0; count -= 1) {
    const text = build(notes.slice(0, count), true)
    if (text.length <= maxChars) return text
  }
  const bare = build([], false)
  return bare.length <= maxChars ? bare : pointed
}

export type StillsStart =
  | { kind: 'none' }
  | { kind: 'refuse'; text: string }
  | { kind: 'render'; video: McpVideoStartInput }

/**
 * start_video with a saved plan: a plan with stills renders only once they are approved, and then from
 * them. Decided before any quote or charge.
 */
export function stillsForStart(saved: SavedAdPlan, video: McpVideoStartInput): StillsStart {
  const stills = saved.stills
  if (stills == null) return { kind: 'none' }
  if (stills === 'unreadable') return { kind: 'refuse', text: STILLS_UNREADABLE }
  if (stills.status === 'stopped') return { kind: 'refuse', text: STILLS_STOPPED }
  if (stills.status !== 'approved') return { kind: 'refuse', text: STILLS_NOT_APPROVED }
  const frames = stillFrames(stills)
  if (!frames?.length) return { kind: 'refuse', text: STILLS_UNREADABLE }
  const attached = Boolean(video.photo || video.photoToken || video.referenceChoice != null)
  if (attached || ((video.references?.length ?? 0) > 0 && !sameFrames(video.references, frames))) {
    return { kind: 'refuse', text: STILLS_FRAMES_ONLY }
  }
  const model = (video.model?.trim() || AD_VIDEO_MODEL) as keyof typeof AI_VIDEO_MODELS
  const maxChars = AI_VIDEO_MODELS[model]?.maxPromptChars ?? Number.POSITIVE_INFINITY
  return { kind: 'render', video: { ...video, prompt: framesPrompt(video.prompt, stills, maxChars), references: frames } }
}

// ── plan_ad ──────────────────────────────────────────────────────────────

/** `quote.ref` is this yes's reference; `baseRef` is the brief's, shared by every plan of the same brief. */
export type PreparedPlanStills = { shots: StillShot[]; photoId: string; quote: StillsQuote; baseRef: string }

/** plan_ad with stills: the shots and the quote, or why there can be none. Nothing is charged here. */
export function preparePlanStills(
  publisherId: string,
  plan: AdPlan,
  brief: { mode?: string; productPhotoId?: string; personImage?: boolean; productImage?: boolean },
  workspaceId?: string,
  asked: { personImage?: boolean; productImage?: boolean } = {},
): { ok: true; prepared: PreparedPlanStills } | { ok: false; text: string } {
  if (brief.mode !== 'reel' || plan.mode !== 'reel') return { ok: false, text: STILLS_REEL_ONLY }
  if (asked.personImage || asked.productImage) return { ok: false, text: STILLS_OWN_IMAGES }
  if (!workspaceId) return { ok: false, text: STILLS_NEED_BRAND }
  if (!brief.productPhotoId) return { ok: false, text: STILLS_NEED_PHOTO }
  const shots = stillShotsFromPlan(plan)
  if (!shots) return { ok: false, text: STILLS_UNREADABLE_PLAN }
  const quote = quotePlanStills(publisherId, plan, brief.productPhotoId, shots)
  return { ok: true, prepared: { shots, photoId: brief.productPhotoId, quote, baseRef: quote.ref } }
}

/**
 * The quote for this yes, given the newest plan already kept for the same brief. A waiting or approved one
 * keeps its reference, so the yes returns it. After a stop, the reference is new (salted with the stopped
 * plan's id), so starting over makes new stills under new retry keys instead of replaying the old ones.
 */
export function stillsQuoteFor(prepared: PreparedPlanStills, newest: { id: string; stills: PlanStills } | null): PreparedPlanStills {
  if (!newest) return prepared
  const ref = newest.stills.status === 'stopped'
    ? stillsQuoteRef([prepared.baseRef, newest.id])
    : newest.stills.quoteRef ?? prepared.baseRef
  return { ...prepared, quote: { ...prepared.quote, ref } }
}

export function planStillsConfirmed(prepared: PreparedPlanStills, ask: { stillsQuoteRef?: string; confirmedStillsCents?: number }): boolean {
  return ask.stillsQuoteRef === prepared.quote.ref && ask.confirmedStillsCents === prepared.quote.holdCents
}

/** plan_ad's `stills` field before the yes: the quote. The plan is not kept, so there is no planId to render. */
export function planStillsQuoteView(prepared: PreparedPlanStills, ask: { confirmedStillsCents?: number }): Record<string, unknown> {
  const { quote } = prepared
  const changed = ask.confirmedStillsCents !== undefined ? 'That yes was for another stills quote, so nothing was charged. ' : ''
  return {
    status: 'quote',
    count: quote.count,
    usageCents: quote.holdCents,
    stillsQuoteRef: quote.ref,
    note: `${changed}${stillsQuoteLine(quote, `call plan_ad again with the same arguments, stillsQuoteRef ${quote.ref} and confirmedStillsCents ${quote.holdCents}. No planId is given until the stills are made, so the video cannot start before they are approved.`)}`,
  }
}

/** plan_ad after the yes: makes the stills. The plan is kept with them as `waiting`. */
export async function makePlanStills(
  publisherId: string,
  prepared: PreparedPlanStills,
  deps: { start?: StartImage; now?: () => number; startedAt?: number } = {},
): Promise<{ stills: PlanStills; problems: string[]; busy: boolean }> {
  const made = await makeStills(publisherId, prepared.photoId, prepared.shots, (shot) => `reel-still-${prepared.quote.ref}-${shot}`, deps)
  return {
    stills: { status: 'waiting', round: 1, photoId: prepared.photoId, quoteRef: prepared.quote.ref, baseRef: prepared.baseRef, items: made.stills },
    problems: made.problems,
    busy: made.busy,
  }
}

export const PLAN_STILLS_NOT_KEPT =
  'The stills were made, but the plan could not be kept just now, so they cannot be approved yet. Call plan_ad again with the same arguments: the stills come back with no new charge.'

export function planStillsMadeView(made: { stills: PlanStills; problems: string[]; busy?: boolean }, kept: boolean): Record<string, unknown> {
  return {
    ...stillsSummary(made.stills),
    ...(made.problems.length ? { problems: made.problems } : {}),
    note: made.busy ? STILLS_STILL_STARTING : kept ? STILLS_SHOW_LINE : PLAN_STILLS_NOT_KEPT,
  }
}

/** A yes already kept: the same quote's plan comes back as it now stands, and nothing is made again. */
export function planStillsReplayView(stills: PlanStills): Record<string, unknown> {
  return { ...stillsSummary(stills), note: `${stills.status === 'waiting' ? STILLS_SHOW_LINE : stills.status === 'approved' ? 'These stills are already approved.' : STILLS_STOPPED} No new charge.` }
}

// ── review_stills ──────────────────────────────────────────────────────────

export const REVIEW_STILL_ACTIONS = ['show', 'approve', 'redo', 'stop'] as const
export type ReviewStillsAction = (typeof REVIEW_STILL_ACTIONS)[number]

export type ReviewStillsInput = {
  planId: string
  action: ReviewStillsAction
  /** redo: the shot numbers to make again. Left out, every still. */
  shots?: number[]
  /** redo: what to change, in a few words. It goes on each redone still and steers the video. */
  note?: string
  stillsQuoteRef?: string
  confirmedUsageCents?: number
}

export type ImageRow = { id: string; status: string | null; deleted_at: string | null; storage_path: string | null }

export type ReviewStillsDeps = {
  load?: typeof loadAdPlan
  update?: typeof updatePlanStills
  start?: StartImage
  now?: () => number
  /** The still's picture rows, this person's only. */
  readImages?: (ids: string[]) => Promise<ImageRow[] | null>
  /** Width and height of one stored still, or null when it cannot be read. */
  sizeOf?: (row: ImageRow) => Promise<{ width: number; height: number } | null>
}

function reply(text: string, stills?: PlanStills, error = false): MediaLinkResult {
  const body = stills ? `${text}\n${JSON.stringify(stillsSummary(stills))}` : text
  return error ? { text: body, error: true } : { text: body }
}

async function readImageRows(service: SupabaseClient, publisherId: string, ids: string[]): Promise<ImageRow[] | null> {
  const { data, error } = await service
    .from('ai_image_generations')
    .select('id, status, deleted_at, storage_path')
    .eq('publisher_id', publisherId)
    .in('id', ids)
  return error || !Array.isArray(data) ? null : (data as ImageRow[])
}

async function storedSize(service: SupabaseClient, publisherId: string, row: ImageRow): Promise<{ width: number; height: number } | null> {
  const path = ownedImagePath(publisherId, row.storage_path)
  if (!path) return null
  try {
    const { data, error } = await service.storage.from(STORAGE_BUCKET).download(path)
    if (error || !data) return null
    const meta = await sharp(Buffer.from(await data.arrayBuffer())).metadata()
    return meta.width && meta.height ? { width: meta.width, height: meta.height } : null
  } catch {
    return null
  }
}

/**
 * ENG-2435 — the stills with each one's status read from its image row: made, still being made, or failed (deleted or
 * gone too). A still with no image keeps its own status. PURE.
 */
export function withLiveStatus(stills: PlanStills, rows: readonly ImageRow[]): PlanStills {
  const byId = new Map(rows.map((row) => [row.id.toLowerCase(), row]))
  return {
    ...stills,
    items: stills.items.map((still) => {
      if (!still.imageId) return still
      const row = byId.get(still.imageId.toLowerCase())
      const status: PlanStill['status'] = !row || row.deleted_at ? 'failed'
        : row.status === 'completed' ? 'made'
          : row.status === 'processing' || row.status === 'pending' ? 'processing'
            : 'failed'
      return { ...still, status }
    }),
  }
}

function isNineBySixteen(size: { width: number; height: number }): boolean {
  return Math.abs(size.width / size.height - NINE_BY_SIXTEEN) <= SHAPE_TOLERANCE
}

type StillCheck = { blocking: string[]; notes: string[]; made: Set<number> }

/**
 * What stands in the way of approving. Still 1 is the video's first and last frame, so it must be made,
 * kept and 9:16 (fails closed: a still 1 that cannot be read is not ready). The other stills only steer
 * through the words: one still being made blocks (the person has not seen it), a missing or failed one
 * is named and does not block.
 */
async function checkStills(stills: PlanStills, deps: Required<Pick<ReviewStillsDeps, 'readImages' | 'sizeOf'>>): Promise<StillCheck | null> {
  const ids = stills.items.flatMap((still) => (still.imageId ? [still.imageId] : []))
  const rows = ids.length ? await deps.readImages(ids) : []
  if (!rows) return null
  const byId = new Map(rows.map((row) => [row.id.toLowerCase(), row]))
  const check: StillCheck = { blocking: [], notes: [], made: new Set() }
  for (const [index, still] of stills.items.entries()) {
    const first = index === 0
    const row = still.imageId ? byId.get(still.imageId.toLowerCase()) : undefined
    const gone = !row || row.deleted_at ? 'there is no still' : row.status === 'completed' || row.status === 'processing' || row.status === 'pending' ? null : 'the still failed'
    if (row && !row.deleted_at && (row.status === 'processing' || row.status === 'pending')) {
      check.blocking.push(`Shot ${still.shot}: still being made. Try again in a minute.`)
    } else if (gone) {
      if (first) check.blocking.push(`Shot ${still.shot}: ${gone}. It is the video's first and last frame, so redo it.`)
      else check.notes.push(`Shot ${still.shot}: ${gone}, so the video follows its words alone.`)
    } else if (first && row) {
      const size = await deps.sizeOf(row)
      if (!size) check.blocking.push(`Shot ${still.shot}: the still could not be read just now. Try again in a minute.`)
      else if (!isNineBySixteen(size)) check.blocking.push(`Shot ${still.shot}: the still is ${size.width}×${size.height}, not 9:16, so it would change the Reel's shape. Redo it.`)
      else check.made.add(still.shot)
    } else {
      check.made.add(still.shot)
    }
  }
  return check
}

function redoShots(stills: PlanStills, asked: number[] | undefined): number[] | string {
  const all = stills.items.map((still) => still.shot)
  if (!asked?.length) return all
  const unique = [...new Set(asked)].sort((a, b) => a - b)
  const unknown = unique.filter((shot) => !all.includes(shot))
  if (unknown.length) return `This plan has shots 1 to ${all.length}; there is no shot ${unknown.join(', ')}. Nothing was quoted or charged.`
  return unique
}

/**
 * review_stills: show, approve, redo (quoted first) or stop a stills plan. Only this person's own plan.
 * Approving checks every still is made, kept and 9:16. A redo makes new stills through start_image with
 * their own retry keys, and is saved only while the stills are still on the round it was quoted for.
 */
export async function reviewStills(
  service: SupabaseClient,
  publisherId: string,
  input: ReviewStillsInput,
  deps: ReviewStillsDeps = {},
): Promise<MediaLinkResult> {
  const saved = await (deps.load ?? loadAdPlan)(service, publisherId, input.planId).catch(() => null)
  if (!saved) return reply(PLAN_NOT_FOUND, undefined, true)
  const stills = saved.stills
  if (stills == null) return reply('This plan has no stills. Plan the Reel with stills: true to make them first.', undefined, true)
  if (stills === 'unreadable') return reply(STILLS_UNREADABLE, undefined, true)
  const update = deps.update ?? updatePlanStills

  if (input.action === 'show') {
    const lead = stills.status === 'approved'
      ? 'Approved. Pass the plan\'s prompt and startVideo, the planId and these references to estimate_video_cost, then to start_video.'
      : stills.status === 'stopped' ? STILLS_STOPPED : STILLS_SHOW_LINE
    // ENG-2435 — each still as it is now, as approve reads it: the plan keeps the status it had when it was started.
    const ids = stills.items.flatMap((still) => (still.imageId ? [still.imageId] : []))
    const rows = ids.length ? await (deps.readImages ?? ((wanted: string[]) => readImageRows(service, publisherId, wanted)))(ids).catch(() => null) : []
    const shown = rows ? withLiveStatus(stills, rows) : stills
    return reply(stills.status === 'approved' ? `${lead}\nreferences: ${JSON.stringify(stillFrames(stills))}` : lead, shown)
  }
  if (stills.status === 'stopped') return reply(STILLS_STOPPED, stills, input.action !== 'stop')
  if (stills.status === 'approved') {
    if (input.action === 'approve') {
      return reply(`Already approved. No new charge.\nreferences: ${JSON.stringify(stillFrames(stills))}`, stills)
    }
    return reply('These stills are already approved, so they cannot be changed. Nothing was charged. Run plan_ad again with stills to start over.', stills, true)
  }

  if (input.action === 'stop') {
    const stopped: PlanStills = { ...stills, status: 'stopped' }
    if (!(await update(service, publisherId, saved.id, stills.round, stopped))) {
      return reply('The stills could not be stopped just now. Nothing was charged. Try again.', undefined, true)
    }
    return reply('Stopped. No video will be made from this plan, and only the stills were charged.', stopped)
  }

  if (input.action === 'approve') {
    const check = await checkStills(stills, {
      readImages: deps.readImages ?? ((ids) => readImageRows(service, publisherId, ids)),
      sizeOf: deps.sizeOf ?? ((row) => storedSize(service, publisherId, row)),
    })
    if (check === null) return reply('The stills could not be checked just now. Nothing was approved or charged. Try again.', undefined, true)
    if (check.blocking.length) return reply(`Not approved yet:\n${check.blocking.join('\n')}`, stills, true)
    const approved: PlanStills = {
      ...stills,
      status: 'approved',
      items: stills.items.map((still) => (check.made.has(still.shot) ? { ...still, status: 'made' } : still)),
    }
    if (!(await update(service, publisherId, saved.id, stills.round, approved))) {
      return reply('The approval could not be saved just now. Nothing was charged. Try again.', undefined, true)
    }
    return reply(
      `Approved. Pass the plan's prompt and startVideo, the planId and these references to estimate_video_cost, then to start_video with confirmedUsageCents. The video opens and ends on still 1.${check.notes.length ? `\n${check.notes.join('\n')}` : ''}\nreferences: ${JSON.stringify(stillFrames(approved))}`,
      approved,
    )
  }

  // redo
  const shots = redoShots(stills, input.shots)
  if (typeof shots === 'string') return reply(shots, undefined, true)
  const note = input.note?.trim() || undefined
  // A redo with no new note keeps each still's last one, as its prompt does.
  const chosen = stills.items.filter((still) => shots.includes(still.shot)).map((still) => withNote(still, note ?? still.note))
  const notes = new Map(chosen.flatMap((still) => {
    const kept = note ?? stills.items.find((item) => item.shot === still.shot)?.note
    return kept ? [[still.shot, kept] as const] : []
  }))
  const quote = quoteStills([publisherId, saved.id, String(stills.round), shots.join(','), note ?? ''], chosen.length)
  const again = `call review_stills again with action redo, the same shots and note, stillsQuoteRef ${quote.ref} and confirmedUsageCents ${quote.holdCents}.`
  if (input.stillsQuoteRef !== quote.ref || input.confirmedUsageCents !== quote.holdCents) {
    const changed = input.confirmedUsageCents !== undefined ? 'That yes was for another quote, so nothing was charged. ' : ''
    return { text: `${changed}Redo: ${stillsQuoteLine(quote, again)}\nstillsQuoteRef: ${quote.ref}\nconfirmedUsageCents: ${quote.holdCents}` }
  }
  const made = await makeStills(publisherId, stills.photoId, chosen, (shot) => `reel-still-${quote.ref}-${shot}`, {
    start: deps.start,
    now: deps.now,
    notes,
  })
  if (made.busy) return reply(STILLS_STILL_STARTING.replace('this plan was not kept yet', 'they were not put on the plan yet'), undefined, true)
  // Only a new picture replaces a still: one refused (never charged) or failed (refunded) keeps the one before.
  const remade = new Map(made.stills.filter((still) => still.imageId && still.status !== 'failed').map((still) => [still.shot, still]))
  const problems = made.problems.length ? `\n${made.problems.join('\n')}` : ''
  if (remade.size === 0) return reply(`No new stills were made, so the plan keeps the ones it had.${problems}`, stills, true)
  const next: PlanStills = { ...stills, round: stills.round + 1, items: stills.items.map((still) => remade.get(still.shot) ?? still) }
  if (!(await update(service, publisherId, saved.id, stills.round, next))) {
    return reply(
      `The new stills were made, but this plan's stills changed meanwhile, so they were not put on the plan. Call review_stills with action show to see the plan's stills.${problems}`,
      next,
      true,
    )
  }
  return reply(`New stills for shot ${[...remade.keys()].join(', ')}.${problems}\n${STILLS_SHOW_LINE}`, next)
}
