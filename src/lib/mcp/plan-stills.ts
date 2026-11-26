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
import { imageCreditsPerImage, STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import type { AdPlan } from '@/lib/ads/plan-ad'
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
/** A second wave starts only this soon after the first, so the call ends inside the route's 300 s. */
export const STILLS_NEXT_WAVE_BEFORE_MS = 90_000
const NINE_BY_SIXTEEN = 9 / 16
const SHAPE_TOLERANCE = 0.01

export const STILLS_REEL_ONLY = 'stills are for a Reel only (mode reel). Leave stills out to plan an ad. Nothing was planned or charged.'
export const STILLS_NEED_PHOTO =
  'Stills need this brand\'s product photo, and it has none saved yet, so nothing was quoted or charged. Run make_ad with its product link once, or plan without stills.'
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

function stillPrompt(header: string, row: string, shot: number, total: number, note?: string): string {
  return [
    `One photographic still, vertical 9:16: the frame of shot ${shot} of ${total} of a short video.`,
    header,
    `This frame: ${row}`,
    'The product is exactly the one in the reference photo: the same shape and colours, and any label or logo the right way round, never mirrored.',
    'No captions, subtitles or added text in the picture.',
    note ? `Change from the last try: ${note}` : '',
  ].filter(Boolean).join(' ').slice(0, 4000)
}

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

/** How one start_image reply lands on a still. A start that was refused made nothing and charged nothing. */
function stillFrom(shot: StillShot, reply: MediaLinkResult, note: string | undefined): { still: PlanStill; problem: string | null } {
  const id = reply.item?.id ?? null
  const base = { shot: shot.shot, startSec: shot.startSec, endSec: shot.endSec, prompt: shot.prompt, ...(note ? { note } : {}) }
  if (!id) return { still: { ...base, imageId: null, status: 'not_made' }, problem: reply.text.split('\n')[0] ?? null }
  const status = reply.item?.status === 'completed' ? 'made' : reply.item?.status === 'failed' ? 'failed' : 'processing'
  return { still: { ...base, imageId: id, status }, problem: status === 'failed' ? 'The still failed and its usage comes back.' : null }
}

/**
 * Makes the stills through start_image, up to {@link STILLS_AT_ONCE} at a time. A second wave starts only
 * when the first ended within {@link STILLS_NEXT_WAVE_BEFORE_MS}; the rest stay `not_made`, uncharged.
 * Each still has its own retry key, so a repeated yes replays it and never charges twice.
 */
export async function makeStills(
  publisherId: string,
  photoId: string,
  shots: readonly StillShot[],
  keyFor: (shot: number) => string,
  deps: { start?: StartImage; now?: () => number; notes?: ReadonlyMap<number, string> } = {},
): Promise<{ stills: PlanStill[]; problems: string[] }> {
  const start = deps.start ?? startImage
  const now = deps.now ?? Date.now
  const began = now()
  const stills: PlanStill[] = []
  const problems: string[] = []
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
        return await start(publisherId, {
          prompt: shot.prompt,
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
      const { still, problem } = stillFrom(shot, replies[at], deps.notes?.get(shot.shot))
      stills.push(still)
      if (problem) problems.push(`Shot ${shot.shot}: ${problem}`)
    })
  }
  return { stills, problems }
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

/** The video prompt with its @Image 1 product reference pointed at the opening still, and the stills' steer. */
export function framesPrompt(prompt: string, stills: PlanStills): string {
  const pointed = prompt
    .replace(/ ?Uses @Image 1\./g, '')
    .replace(/@Image 1 \(([^)]*)\) supplies the product\./g, 'The product ($1) is the one in the first frame.')
    .replace(/@Image 1/g, 'the first frame')
  const notes = stills.items.filter((still) => still.note).map((still) => `Shot ${still.shot} (${still.startSec}-${still.endSec}s): ${still.note}`)
  return [
    pointed,
    'The video opens on the first-frame picture and ends on that same picture, so the end runs straight back into the start. In between, each shot looks like its approved still, as the timeline above describes.',
    notes.length ? `As approved: ${notes.join(' ')}` : '',
  ].filter(Boolean).join(' ')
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
  return { kind: 'render', video: { ...video, prompt: framesPrompt(video.prompt, stills), references: frames } }
}

// ── plan_ad ──────────────────────────────────────────────────────────────

export type PreparedPlanStills = { shots: StillShot[]; photoId: string; quote: StillsQuote }

/** plan_ad with stills: the shots and the quote, or why there can be none. Nothing is charged here. */
export function preparePlanStills(
  publisherId: string,
  plan: AdPlan,
  brief: { mode?: string; productPhotoId?: string },
): { ok: true; prepared: PreparedPlanStills } | { ok: false; text: string } {
  if (brief.mode !== 'reel' || plan.mode !== 'reel') return { ok: false, text: STILLS_REEL_ONLY }
  if (!brief.productPhotoId) return { ok: false, text: STILLS_NEED_PHOTO }
  const shots = stillShotsFromPlan(plan)
  if (!shots) return { ok: false, text: STILLS_UNREADABLE_PLAN }
  return { ok: true, prepared: { shots, photoId: brief.productPhotoId, quote: quotePlanStills(publisherId, plan, brief.productPhotoId, shots) } }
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
  deps: { start?: StartImage; now?: () => number } = {},
): Promise<{ stills: PlanStills; problems: string[] }> {
  const made = await makeStills(publisherId, prepared.photoId, prepared.shots, (shot) => `reel-still-${prepared.quote.ref}-${shot}`, deps)
  return { stills: { status: 'waiting', round: 1, photoId: prepared.photoId, items: made.stills }, problems: made.problems }
}

export const PLAN_STILLS_NOT_KEPT =
  'The stills were made, but the plan could not be kept just now, so they cannot be approved yet. Call plan_ad again with the same arguments: the stills come back with no new charge.'

export function planStillsMadeView(made: { stills: PlanStills; problems: string[] }, kept: boolean): Record<string, unknown> {
  return {
    ...stillsSummary(made.stills),
    ...(made.problems.length ? { problems: made.problems } : {}),
    note: kept ? STILLS_SHOW_LINE : PLAN_STILLS_NOT_KEPT,
  }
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

type ImageRow = { id: string; status: string | null; deleted_at: string | null; storage_path: string | null }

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

function isNineBySixteen(size: { width: number; height: number }): boolean {
  return Math.abs(size.width / size.height - NINE_BY_SIXTEEN) <= SHAPE_TOLERANCE
}

/** Why each still cannot be approved yet, or an empty list. Fails closed: a still that cannot be read is not ready. */
async function notReady(stills: PlanStills, deps: Required<Pick<ReviewStillsDeps, 'readImages' | 'sizeOf'>>): Promise<string[] | null> {
  const ids = stills.items.flatMap((still) => (still.imageId ? [still.imageId] : []))
  const rows = ids.length ? await deps.readImages(ids) : []
  if (!rows) return null
  const byId = new Map(rows.map((row) => [row.id.toLowerCase(), row]))
  const problems: string[] = []
  for (const still of stills.items) {
    const row = still.imageId ? byId.get(still.imageId.toLowerCase()) : undefined
    if (!row || row.deleted_at) problems.push(`Shot ${still.shot}: there is no still. Redo it.`)
    else if (row.status === 'processing' || row.status === 'pending') problems.push(`Shot ${still.shot}: still being made. Try again in a minute.`)
    else if (row.status !== 'completed') problems.push(`Shot ${still.shot}: the still failed. Redo it.`)
    else {
      const size = await deps.sizeOf(row)
      if (!size) problems.push(`Shot ${still.shot}: the still could not be read just now. Try again in a minute.`)
      else if (!isNineBySixteen(size)) problems.push(`Shot ${still.shot}: the still is ${size.width}×${size.height}, not 9:16, so it would change the Reel's shape. Redo it.`)
    }
  }
  return problems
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
    return reply(stills.status === 'approved' ? `${lead}\nreferences: ${JSON.stringify(stillFrames(stills))}` : lead, stills)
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
    const problems = await notReady(stills, {
      readImages: deps.readImages ?? ((ids) => readImageRows(service, publisherId, ids)),
      sizeOf: deps.sizeOf ?? ((row) => storedSize(service, publisherId, row)),
    })
    if (problems === null) return reply('The stills could not be checked just now. Nothing was approved or charged. Try again.', undefined, true)
    if (problems.length) return reply(`Not approved yet:\n${problems.join('\n')}`, stills, true)
    const approved: PlanStills = { ...stills, status: 'approved' }
    if (!(await update(service, publisherId, saved.id, stills.round, approved))) {
      return reply('The approval could not be saved just now. Nothing was charged. Try again.', undefined, true)
    }
    return reply(
      `Approved. Pass the plan's prompt and startVideo, the planId and these references to estimate_video_cost, then to start_video with confirmedUsageCents. The video opens and ends on still 1.\nreferences: ${JSON.stringify(stillFrames(approved))}`,
      approved,
    )
  }

  // redo
  const shots = redoShots(stills, input.shots)
  if (typeof shots === 'string') return reply(shots, undefined, true)
  const note = input.note?.trim() || undefined
  const chosen = stills.items.filter((still) => shots.includes(still.shot)).map((still) => withNote(still, note))
  const quote = quoteStills([publisherId, saved.id, String(stills.round), shots.join(','), note ?? ''], chosen.length)
  const again = `call review_stills again with action redo, the same shots and note, stillsQuoteRef ${quote.ref} and confirmedUsageCents ${quote.holdCents}.`
  if (input.stillsQuoteRef !== quote.ref || input.confirmedUsageCents !== quote.holdCents) {
    const changed = input.confirmedUsageCents !== undefined ? 'That yes was for another quote, so nothing was charged. ' : ''
    return { text: `${changed}Redo: ${stillsQuoteLine(quote, again)}\nstillsQuoteRef: ${quote.ref}\nconfirmedUsageCents: ${quote.holdCents}` }
  }
  const made = await makeStills(publisherId, stills.photoId, chosen, (shot) => `reel-still-${quote.ref}-${shot}`, {
    start: deps.start,
    now: deps.now,
    notes: note ? new Map(chosen.map((still) => [still.shot, note])) : undefined,
  })
  const remade = new Map(made.stills.map((still) => [still.shot, still]))
  const next: PlanStills = { ...stills, round: stills.round + 1, items: stills.items.map((still) => remade.get(still.shot) ?? still) }
  const problems = made.problems.length ? `\n${made.problems.join('\n')}` : ''
  if (!(await update(service, publisherId, saved.id, stills.round, next))) {
    return reply(
      `The new stills were made, but this plan's stills changed meanwhile, so they were not put on the plan. Call review_stills with action show to see the plan's stills.${problems}`,
      next,
      true,
    )
  }
  return reply(`New stills for shot ${shots.join(', ')}.${problems}\n${STILLS_SHOW_LINE}`, next)
}
