/**
 * Burns the plan_ad caption lines onto a stored ad.
 *
 * The wording comes from `adPlanCaptions` in `plan-ad.ts`: the plan's on-screen
 * lines and timings, word for word. This module does not invent a second caption
 * rule. Empty beats are left out. The encode runs after the clip is in A47 storage.
 * A failed encode leaves the original file in place.
 *
 * The binary this repo ships (`ffmpeg-static`, the same file staged for the logo
 * worker) has libass and does not have `drawtext`. A binary that has `drawtext`
 * uses that filter. The shipped binary burns the same lines with a timed ASS
 * script. The reupload cron cannot carry the 78MB binary (it is already near the
 * function size limit), so production burns in `/api/internal/ad-captions`, which
 * ships the staged copy.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'

import { adPlanCaptions, type AdPlanBeat } from '@/lib/ads/plan-ad'
import { REEL_FRAME, REEL_SAFE_RECT } from '@/lib/clip-reel/reel-safe-zone'
import {
  claimIsFresh,
  claimOwnedBy,
  openClaim,
  REUPLOAD_CLAIM_STALE_MS,
  REUPLOAD_COMPLETED,
} from '@/lib/storage/reupload-claim'
import { AI_VIDEO_BUCKET } from '@/lib/storage/studio-signed-playback'
import { buildTosPublicUrl } from '@/lib/storage/tos-client'
import { deleteVideoFromStorage, uploadVideoToStorage } from '@/lib/storage/upload-video'

const execFileAsync = promisify(execFile)

/**
 * Same value as the reel compositor's FFMPEG_TIMEOUT_MS. Kept here because importing that
 * module loads `ffmpeg-static`, which `/api/internal/ad-captions` excludes from its bundle
 * (ENG-2032: the route crashed on load in production).
 */
const CAPTION_FFMPEG_TIMEOUT_MS = 120_000

export const AD_CAPTIONS_KEY = 'adCaptions'
export const CAPTIONS_PENDING_NOTE = 'Captions are still being added.'
export const CAPTIONS_FAILED_NOTE = 'Captions could not be added. This is the video without them.'

/**
 * How long a caption burn may stay `burning`.
 * The caption route runs for 300s, so this is the shared copy window, which sits
 * one minute past that. A stale burn is failed and is not started again.
 */
export const CAPTION_CLAIM_STALE_MS = REUPLOAD_CLAIM_STALE_MS

/** A source larger than this is failed instead of copied into the function. */
export const CAPTION_SOURCE_MAX_BYTES = 200 * 1024 * 1024

/**
 * `AD_CAPTION_BURN_STYLE`: the only burn look.
 * White type, a black stroke, and a semi-opaque box, in the upper third of the
 * frame (below the 14% top UI strip, clear of a product centred in the shot).
 */
export const AD_CAPTION_BURN_STYLE = {
  fontName: 'Inter',
  fontSize: 68,
  fontColor: 'white',
  outlinePx: 4,
  outlineColor: 'black',
  boxColor: 'black@0.62',
  boxPadPx: 16,
  /** Top of the caption, as a fraction of frame height. Upper third, inside the safe area. */
  yFraction: 0.18,
} as const

/** Top margin in the 1080×1920 play space. Same fraction as `AD_CAPTION_BURN_STYLE.yFraction`. */
export const CAPTION_TOP_PX = Math.round(REEL_FRAME.height * AD_CAPTION_BURN_STYLE.yFraction)

/** drawtext y. The top of the line, not the centre of the frame. Upper third. */
export const CAPTION_Y_EXPR = `h*${AD_CAPTION_BURN_STYLE.yFraction}`

/**
 * `lower` is the top of the caption in the lower third.
 * On a 1920-tall frame the box (type plus its pad) then sits between 68% and 80% of the height,
 * below the face and above the bottom UI. `upper` is the product default.
 */
export const AD_CAPTION_Y_FRACTION = { upper: AD_CAPTION_BURN_STYLE.yFraction, lower: 0.72 } as const
export type CaptionPlacement = keyof typeof AD_CAPTION_Y_FRACTION
export type CaptionBurnStyle = 'headline' | 'word-by-word'

export type SpeechWord = { text: string; startSec: number; endSec: number }

export type CaptionBurnOptions = {
  placement?: CaptionPlacement
  style?: CaptionBurnStyle
  hookStyle?: CaptionBurnStyle
  /** Word times from a transcription. Empty or a poor match keeps the planned beat times. */
  words?: readonly SpeechWord[] | null
}

export type CaptionBurnMeta = {
  captionStyle: CaptionBurnStyle
  hookCaptionStyle: CaptionBurnStyle
  placement: CaptionPlacement
}

function captionYFraction(placement: CaptionPlacement): number {
  return AD_CAPTION_Y_FRACTION[placement]
}

function normalizeCaptionWord(text: string): string {
  return text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

function roundCaptionTime(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * Move each caption onto the words that were actually spoken.
 * The caption text stays the planned words. A transcript that does not match falls back to the beats.
 */
export function timeCaptionsToSpeech(beats: readonly AdCaptionBeat[], words?: readonly SpeechWord[] | null): AdCaptionBeat[] {
  const copy = () => beats.map((beat) => ({ ...beat }))
  if (!words || words.length === 0) return copy()
  const speech = words.filter((word) => word.text.trim() && word.endSec > word.startSec)
  if (speech.length === 0) return copy()
  let cursor = 0
  let matched = 0
  let total = 0
  const next = beats.map((beat) => {
    const tokens = beat.text.split(/\s+/).filter(Boolean)
    total += tokens.length
    const hits: SpeechWord[] = []
    for (const token of tokens) {
      const want = normalizeCaptionWord(token)
      if (!want) continue
      let found = -1
      for (let index = cursor; index < speech.length; index += 1) {
        if (normalizeCaptionWord(speech[index].text) === want) {
          found = index
          break
        }
      }
      if (found === -1) continue
      hits.push(speech[found])
      cursor = found + 1
      matched += 1
    }
    if (hits.length === 0) return { ...beat }
    return { ...beat, startSec: hits[0].startSec, endSec: hits[hits.length - 1].endSec }
  })
  if (total === 0 || matched * 2 < total) return copy()
  return next
}

function alignedWordTimes(tokens: readonly string[], words: readonly SpeechWord[] | null | undefined): { text: string; startSec: number; endSec: number }[] | null {
  if (!words || words.length === 0) return null
  const speech = words.filter((word) => word.text.trim() && word.endSec > word.startSec)
  let cursor = 0
  let matched = 0
  const hits: { text: string; startSec: number; endSec: number }[] = []
  for (const token of tokens) {
    const want = normalizeCaptionWord(token)
    let found = -1
    for (let index = cursor; index < speech.length; index += 1) {
      if (want && normalizeCaptionWord(speech[index].text) === want) {
        found = index
        break
      }
    }
    if (found === -1) {
      hits.push({ text: token, startSec: -1, endSec: -1 })
      continue
    }
    hits.push({ text: token, startSec: speech[found].startSec, endSec: speech[found].endSec })
    cursor = found + 1
    matched += 1
  }
  if (matched * 2 < tokens.length) return null
  // An unmatched word takes the gap before the next matched word, still showing the planned word.
  for (let index = 0; index < hits.length; index += 1) {
    if (hits[index].startSec >= 0) continue
    const previous = hits.slice(0, index).reverse().find((hit) => hit.endSec >= 0)
    const following = hits.slice(index + 1).find((hit) => hit.startSec >= 0)
    const startSec = previous ? previous.endSec : (following ? Math.max(0, following.startSec - 0.2) : 0)
    const endSec = following ? following.startSec : startSec + 0.2
    hits[index] = { text: hits[index].text, startSec, endSec: Math.max(startSec + 0.05, endSec) }
  }
  return hits
}

function splitCaptionWords(beat: AdCaptionBeat, words?: readonly SpeechWord[] | null): AdCaptionBeat[] {
  const tokens = beat.text.split(/\s+/).filter(Boolean)
  if (tokens.length <= 1) return [{ ...beat, text: tokens[0] ?? beat.text }]
  const aligned = alignedWordTimes(tokens, words)
  if (aligned) {
    return aligned
      .filter((item) => item.endSec > item.startSec)
      .map((item) => ({ role: beat.role, startSec: item.startSec, endSec: item.endSec, text: item.text }))
  }
  const span = beat.endSec - beat.startSec
  const slice = span / tokens.length
  return tokens.map((text, index) => ({
    role: beat.role,
    startSec: roundCaptionTime(beat.startSec + index * slice),
    endSec: index === tokens.length - 1 ? beat.endSec : roundCaptionTime(beat.startSec + (index + 1) * slice),
    text,
  })).filter((item) => item.endSec > item.startSec)
}

/** Planned captions, timed to speech when the words match, then one cue per word when the style says so. */
export function captionCuesForBurn(beats: readonly AdCaptionBeat[], options: CaptionBurnOptions = {}): AdCaptionBeat[] {
  const timed = timeCaptionsToSpeech(beats, options.words)
  return timed.flatMap((beat) => {
    const style = beat.role === 'hook' ? (options.hookStyle ?? options.style) : options.style
    if (style !== 'word-by-word') return [beat]
    return splitCaptionWords(beat, options.words)
  })
}

export function captionBurnFromPlan(plan: {
  beats: readonly AdPlanBeat[]
  captionStyle: CaptionBurnStyle
  hookCaptionStyle: CaptionBurnStyle
  captionAnchor: CaptionPlacement
}): { beats: AdCaptionBeat[]; meta: CaptionBurnMeta } {
  return {
    beats: captionBeatsFromPlan(plan),
    meta: {
      captionStyle: plan.captionStyle,
      hookCaptionStyle: plan.hookCaptionStyle,
      placement: plan.captionAnchor,
    },
  }
}

const CAPTION_STATUSES = ['pending', 'burning', 'ready', 'failed'] as const
export type AdCaptionStatus = (typeof CAPTION_STATUSES)[number]

export type AdCaptionBeat = {
  role: string
  startSec: number
  endSec: number
  text: string
}

export type AdCaptionRecord = {
  status: AdCaptionStatus
  beats: AdCaptionBeat[]
  /** From the plan. Missing on older rows: headline boxes in the upper third. */
  captionStyle?: CaptionBurnStyle
  hookCaptionStyle?: CaptionBurnStyle
  placement?: CaptionPlacement
  claimedAt?: string
  /** Run that holds status burning. Compared on every later write. */
  token?: string
  originalStoragePath?: string
  originalVideoUrl?: string
  captionedStoragePath?: string
  captionedVideoUrl?: string
  failure?: string
}

export type CaptionDecision =
  | { action: 'skip' }
  | { action: 'done' }
  | { action: 'wait' }
  | { action: 'failed' }
  | { action: 'expire' }
  | { action: 'burn' }

export type BurnResult = {
  state: 'skipped' | 'ready' | 'pending' | 'failed' | 'busy'
  videoUrl?: string
}

type CaptionRow = {
  id: string
  publisher_id: string
  video_url: string | null
  storage_path: string | null
  storage_provider: string | null
  reupload_status: string | null
  options: unknown
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** On-screen beats only, from `adPlanCaptions`. Spoken lines are not captions. */
export function captionBeatsFromPlan(plan: { beats: readonly AdPlanBeat[] }): AdCaptionBeat[] {
  const beats: AdCaptionBeat[] = []
  for (const caption of adPlanCaptions(plan.beats)) {
    const last = beats[beats.length - 1]
    // ENG-2132: the same line on back-to-back shots is one caption, not one that blinks off and on.
    if (last && last.text === caption.text && last.endSec === caption.startSec) {
      last.endSec = caption.endSec
      continue
    }
    beats.push({ role: caption.job, startSec: caption.startSec, endSec: caption.endSec, text: caption.text })
  }
  return beats
}

export function readCaptionRecord(options: unknown): AdCaptionRecord | null {
  const root = asRecord(options)
  const raw = asRecord(root?.[AD_CAPTIONS_KEY])
  if (!raw) return null
  const status = raw.status
  if (typeof status !== 'string' || !CAPTION_STATUSES.includes(status as AdCaptionStatus)) return null
  const beatsRaw = Array.isArray(raw.beats) ? raw.beats : []
  const beats: AdCaptionBeat[] = []
  for (const item of beatsRaw) {
    const beat = asRecord(item)
    if (!beat) continue
    const text = typeof beat.text === 'string' ? beat.text.replace(/\s+/g, ' ').trim() : ''
    const startSec = finite(beat.startSec)
    const endSec = finite(beat.endSec)
    const role = typeof beat.role === 'string' ? beat.role : ''
    if (!text || !role || startSec == null || endSec == null || endSec <= startSec) continue
    beats.push({ role, startSec, endSec, text: text.slice(0, 180) })
  }
  if (beats.length === 0) return null
  const textField = (key: string) => (typeof raw[key] === 'string' && raw[key] ? raw[key] as string : undefined)
  const styleField = (key: string): CaptionBurnStyle | undefined => {
    const value = raw[key]
    return value === 'headline' || value === 'word-by-word' ? value : undefined
  }
  const placement = raw.placement === 'upper' || raw.placement === 'lower' ? raw.placement : undefined
  return {
    status: status as AdCaptionStatus,
    beats,
    captionStyle: styleField('captionStyle'),
    hookCaptionStyle: styleField('hookCaptionStyle'),
    placement,
    claimedAt: textField('claimedAt'),
    token: textField('token'),
    originalStoragePath: textField('originalStoragePath'),
    originalVideoUrl: textField('originalVideoUrl'),
    captionedStoragePath: textField('captionedStoragePath'),
    captionedVideoUrl: textField('captionedVideoUrl'),
    failure: textField('failure'),
  }
}

export function captionDecision(record: AdCaptionRecord | null, nowMs: number, hasFile: boolean): CaptionDecision {
  if (!record) return { action: 'skip' }
  switch (record.status) {
    case 'ready':
      return record.captionedStoragePath ? { action: 'done' } : { action: 'burn' }
    case 'failed':
      return { action: 'failed' }
    case 'burning':
      return claimIsFresh(record.claimedAt, nowMs) ? { action: 'wait' } : { action: 'expire' }
    case 'pending':
      return hasFile ? { action: 'burn' } : { action: 'wait' }
    default: {
      const unreachable: never = record.status
      return unreachable
    }
  }
}

/** What get_generation_link should say, and the captioned file once it is the primary. */
export function captionLink(options: unknown): { url: string | null; note: string | null } {
  const record = readCaptionRecord(options)
  if (!record) return { url: null, note: null }
  switch (record.status) {
    case 'ready':
      return { url: record.captionedVideoUrl ?? null, note: null }
    case 'pending':
    case 'burning':
      return { url: null, note: CAPTIONS_PENDING_NOTE }
    case 'failed':
      return { url: null, note: CAPTIONS_FAILED_NOTE }
    default: {
      const unreachable: never = record.status
      return unreachable
    }
  }
}

export type CaptionStorageTarget =
  | { kind: 'none' }
  | { kind: 'retry' }
  | { kind: 'file'; path: string; note: string | null }

function ownedCaptionPath(path: string | null | undefined): string | null {
  const trimmed = path?.trim() ?? ''
  if (!trimmed || trimmed.includes('..') || trimmed.startsWith('/') || trimmed.includes('\\')) return null
  return trimmed
}

/**
 * Stored object for a caption row.
 * Pending, burning, and failed rows use the stored original, never video_url.
 * `storagePath` is the row's current object, used when the original path was not saved yet.
 */
export function captionStorageTarget(options: unknown, storagePath?: string | null): CaptionStorageTarget {
  const record = readCaptionRecord(options)
  if (!record) return { kind: 'none' }
  if (record.status === 'ready') {
    const path = ownedCaptionPath(record.captionedStoragePath)
    return path ? { kind: 'file', path, note: null } : { kind: 'retry' }
  }
  const note = record.status === 'failed' ? CAPTIONS_FAILED_NOTE : CAPTIONS_PENDING_NOTE
  const path = ownedCaptionPath(record.originalStoragePath) ?? ownedCaptionPath(storagePath)
  return path ? { kind: 'file', path, note } : { kind: 'retry' }
}

export function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/'/g, '\u2019')
    .replace(/%/g, '\\%')
    .replace(/:/g, '\\:')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

/** Two short lines so a long caption stays inside the side margins. */
export function wrapCaption(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= 32) return clean
  const mid = Math.floor(clean.length / 2)
  const space = clean.lastIndexOf(' ', mid + 8)
  const split = space > 8 ? space : mid
  return `${clean.slice(0, split).trim()}\n${clean.slice(split).trim()}`
}

export function buildCaptionDrawtextFilter(beats: readonly AdCaptionBeat[], options: CaptionBurnOptions = {}): string {
  const y = `h*${captionYFraction(options.placement ?? 'upper')}`
  return captionCuesForBurn(beats, options)
    .filter((beat) => beat.text.trim() && beat.endSec > beat.startSec)
    .map((beat) => {
      const text = escapeDrawtext(wrapCaption(beat.text))
      const start = beat.startSec.toFixed(2)
      const end = beat.endSec.toFixed(2)
      return [
        `drawtext=text='${text}'`,
        `fontsize=${AD_CAPTION_BURN_STYLE.fontSize}`,
        `fontcolor=${AD_CAPTION_BURN_STYLE.fontColor}`,
        `borderw=${AD_CAPTION_BURN_STYLE.outlinePx}`,
        `bordercolor=${AD_CAPTION_BURN_STYLE.outlineColor}`,
        'box=1',
        `boxcolor=${AD_CAPTION_BURN_STYLE.boxColor}`,
        `boxborderw=${AD_CAPTION_BURN_STYLE.boxPadPx}`,
        'x=(w-text_w)/2',
        `y=${y}`,
        `enable='between(t\\,${start}\\,${end})'`,
      ].join(':')
    })
    .join(',')
}

/** Top margin for libass alignment 8. Same band as `CAPTION_Y_EXPR`. */
export const CAPTION_MARGIN_V = CAPTION_TOP_PX

function assClock(seconds: number): string {
  const centiseconds = Math.max(0, Math.round(seconds * 100))
  const cs = centiseconds % 100
  const total = Math.floor(centiseconds / 100)
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

function assText(text: string): string {
  return wrapCaption(text)
    .replace(/\\/g, '\\\\')
    .replace(/[{}]/g, '')
    .replace(/\r?\n/g, '\\N')
}

/**
 * Timed captions for the bundled ffmpeg, which burns text with libass.
 * Same look as drawtext: `AD_CAPTION_BURN_STYLE`.
 */
export function buildCaptionAss(beats: readonly AdCaptionBeat[], options: CaptionBurnOptions = {}): string {
  const margin = Math.round(REEL_FRAME.height * captionYFraction(options.placement ?? 'upper'))
  const lines = captionCuesForBurn(beats, options)
    .filter((beat) => beat.text.trim() && beat.endSec > beat.startSec)
    .map((beat) => `Dialogue: 0,${assClock(beat.startSec)},${assClock(beat.endSec)},Caption,,0,0,0,,${assText(beat.text)}`)
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${REEL_FRAME.width}`,
    `PlayResY: ${REEL_FRAME.height}`,
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Caption,${AD_CAPTION_BURN_STYLE.fontName},${AD_CAPTION_BURN_STYLE.fontSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H8C000000,-1,0,0,0,100,100,0,0,3,${AD_CAPTION_BURN_STYLE.boxPadPx},0,8,${REEL_SAFE_RECT.x},${REEL_SAFE_RECT.x},${margin},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...lines,
    '',
  ].join('\n')
}

const CAPTION_FONT = join(process.cwd(), 'public/fonts/catalog-static/inter-700.ttf')

function filterPath(path: string): string {
  return path.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, '\\\'')
}

async function usableBinary(explicit?: string | null): Promise<string | null> {
  if (typeof explicit === 'string') return existsSync(explicit) ? explicit : null
  // Loaded only when no binary was handed in. A static import crashes the caption route (ENG-2032).
  const { ffmpegBinaryPath } = await import('@/lib/clip-reel/compose-seventy-thirty')
  return ffmpegBinaryPath()
}

function withRecord(options: unknown, record: AdCaptionRecord): Record<string, unknown> {
  const root = asRecord(options) ?? {}
  return { ...root, [AD_CAPTIONS_KEY]: record }
}

async function loadRow(client: SupabaseClient, id: string): Promise<CaptionRow | null> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, video_url, storage_path, storage_provider, reupload_status, options')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) return null
  return data as CaptionRow
}

async function writeRecord(
  client: SupabaseClient,
  id: string,
  options: unknown,
  record: AdCaptionRecord,
  fromStatus: AdCaptionStatus,
  owner?: { token?: string; claimedAt?: string },
  reuploadStatus?: string,
): Promise<boolean> {
  let query = client
    .from('ai_video_generations')
    .update({ options: withRecord(options, record) })
    .eq('id', id)
    .filter('options->adCaptions->>status', 'eq', fromStatus)
  if (owner?.token) {
    query = query.filter('options->adCaptions->>token', 'eq', owner.token)
  } else if (owner) {
    if (owner.claimedAt) query = query.filter('options->adCaptions->>claimedAt', 'eq', owner.claimedAt)
    query = query.filter('options->adCaptions->>token', 'is', null)
  }
  if (reuploadStatus) query = query.eq('reupload_status', reuploadStatus)
  const { data } = await query.select('id').maybeSingle()
  return Boolean(data)
}

/** ENG-2066: why a failed video's caption plan was closed. */
export const CAPTIONS_VIDEO_FAILED = 'the video failed, so there is nothing to caption'

/**
 * ENG-2066: a video that failed or was cancelled will never have a file, so a caption plan still
 * `pending` on it would stay pending for ever. Close it as failed. Only a `pending` plan is touched
 * (the write is conditional on that status), so a burn in progress or a finished one is left alone.
 * Returns whether this call closed it.
 */
export async function closeCaptionsForFailedVideo(client: SupabaseClient, generationId: string): Promise<boolean> {
  const row = await loadRow(client, generationId)
  if (!row) return false
  const record = readCaptionRecord(row.options)
  if (!record || record.status !== 'pending') return false
  const closed: AdCaptionRecord = {
    ...record,
    status: 'failed',
    claimedAt: undefined,
    token: undefined,
    failure: CAPTIONS_VIDEO_FAILED,
  }
  return writeRecord(client, row.id, row.options, closed, 'pending')
}

export async function saveAdCaptionPlan(
  client: SupabaseClient,
  publisherId: string,
  generationId: string,
  beats: readonly AdCaptionBeat[],
  meta?: CaptionBurnMeta,
): Promise<void> {
  if (beats.length === 0) return
  const row = await loadRow(client, generationId)
  if (!row || row.publisher_id !== publisherId) return
  const existing = readCaptionRecord(row.options)
  if (existing?.status === 'ready' || existing?.status === 'burning') return
  const record: AdCaptionRecord = {
    status: 'pending',
    beats: [...beats],
    ...(meta
      ? { captionStyle: meta.captionStyle, hookCaptionStyle: meta.hookCaptionStyle, placement: meta.placement }
      : {}),
  }
  await client
    .from('ai_video_generations')
    .update({ options: withRecord(row.options, record) })
    .eq('id', generationId)
    .eq('publisher_id', publisherId)
}

async function writeBoundedBody(
  body: ReadableStream<Uint8Array> | null,
  dest: string,
  sizeHint?: number,
): Promise<void> {
  if (typeof sizeHint === 'number' && sizeHint > CAPTION_SOURCE_MAX_BYTES) {
    throw new Error('stored file is too large')
  }
  if (!body) throw new Error('stored file download failed')
  const handle = await open(dest, 'w')
  const reader = body.getReader()
  let seen = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      seen += value.byteLength
      if (seen > CAPTION_SOURCE_MAX_BYTES) throw new Error('stored file is too large')
      await handle.write(value)
    }
  } finally {
    await handle.close()
  }
}

async function writeSourceFile(client: SupabaseClient, row: CaptionRow, dest: string): Promise<void> {
  const path = row.storage_path?.trim() ?? ''
  if (!path.startsWith(`${row.publisher_id}/`) || path.includes('..')) {
    throw new Error('stored file is not in this account')
  }
  if (row.storage_provider === 'tos') {
    const response = await fetch(buildTosPublicUrl(path), { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`stored file download failed (${response.status})`)
    const length = Number(response.headers.get('content-length'))
    await writeBoundedBody(response.body, dest, Number.isFinite(length) ? length : undefined)
    return
  }
  const { data, error } = await client.storage.from(AI_VIDEO_BUCKET).download(path)
  if (error || !data) throw new Error(error?.message ?? 'stored file download failed')
  const file = data as Blob
  if (file.size > CAPTION_SOURCE_MAX_BYTES) throw new Error('stored file is too large')
  await writeBoundedBody(file.stream(), dest, file.size)
}

function commandText(result: unknown): string {
  if (typeof result === 'string') return result
  if (result && typeof result === 'object' && 'stdout' in result) {
    const stdout = (result as { stdout?: unknown }).stdout
    return typeof stdout === 'string' ? stdout : ''
  }
  return ''
}

async function binaryHasDrawtext(binary: string): Promise<boolean> {
  try {
    const result = await execFileAsync(binary, ['-hide_banner', '-filters'], {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    })
    return /\bdrawtext\b/.test(commandText(result))
  } catch {
    return false
  }
}

function burnOptionsFromRecord(record: AdCaptionRecord): CaptionBurnOptions {
  return {
    ...(record.captionStyle ? { style: record.captionStyle } : {}),
    ...(record.hookCaptionStyle ? { hookStyle: record.hookCaptionStyle } : {}),
    ...(record.placement ? { placement: record.placement } : {}),
  }
}

/**
 * Word times from a local whisper binary, when one is configured.
 * No binary means the burn keeps the planned beat times. This never calls a paid transcription API.
 */
export async function localSpeechWords(mediaPath: string): Promise<SpeechWord[] | null> {
  const binary = process.env.AD_CAPTION_WHISPER_BIN?.trim()
  if (!binary || !existsSync(binary) || !existsSync(mediaPath)) return null
  const jsonPath = `${mediaPath}.json`
  try {
    await execFileAsync(binary, ['-oj', '-of', mediaPath, mediaPath], { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
    if (!existsSync(jsonPath)) return null
    const parsed = JSON.parse(await readFile(jsonPath, 'utf8')) as {
      transcription?: { tokens?: { text?: string; offsets?: { from?: number; to?: number } }[] }[]
    }
    const words: SpeechWord[] = []
    for (const part of parsed.transcription ?? []) {
      for (const token of part.tokens ?? []) {
        const text = token.text?.trim() ?? ''
        const from = token.offsets?.from
        const to = token.offsets?.to
        if (!text || typeof from !== 'number' || typeof to !== 'number' || to <= from) continue
        words.push({ text, startSec: from / 1000, endSec: to / 1000 })
      }
    }
    return words.length > 0 ? words : null
  } catch {
    return null
  }
}

async function captionFilter(binary: string, beats: readonly AdCaptionBeat[], dir: string, options: CaptionBurnOptions = {}): Promise<string> {
  if (await binaryHasDrawtext(binary)) {
    const filter = buildCaptionDrawtextFilter(beats, options)
    if (!filter) throw new Error('no caption text')
    return filter
  }
  const script = buildCaptionAss(beats, options)
  if (!script.includes('Dialogue:')) throw new Error('no caption text')
  const assPath = join(dir, 'captions.ass')
  await writeFile(assPath, script)
  let fonts = ''
  if (existsSync(CAPTION_FONT)) {
    const fontsDir = join(dir, 'fonts')
    await mkdir(fontsDir)
    await copyFile(CAPTION_FONT, join(fontsDir, 'Inter.ttf'))
    fonts = `:fontsdir=${filterPath(fontsDir)}`
  }
  return `subtitles=${filterPath(assPath)}${fonts}`
}

async function drawCaptions(
  binary: string,
  client: SupabaseClient,
  row: CaptionRow,
  beats: readonly AdCaptionBeat[],
  options: CaptionBurnOptions = {},
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'ad-captions-'))
  const source = join(dir, 'in.mp4')
  const dest = join(dir, 'out.mp4')
  try {
    await writeSourceFile(client, row, source)
    const words = await localSpeechWords(source)
    const filter = await captionFilter(binary, beats, dir, words ? { ...options, words } : options)
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', source,
      '-vf', filter,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
    ]
    const tail = ['-movflags', '+faststart', dest]
    try {
      await execFileAsync(binary, [...args, '-c:a', 'aac', '-b:a', '128k', ...tail], { timeout: CAPTION_FFMPEG_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 })
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (!/audio|stream map|matches no streams/i.test(message)) throw error
      await execFileAsync(binary, [...args, '-an', ...tail], { timeout: CAPTION_FFMPEG_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 })
    }
    return await readFile(dest)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function publishCaption(
  client: SupabaseClient,
  row: CaptionRow,
  record: AdCaptionRecord,
  file: Buffer,
): Promise<AdCaptionRecord> {
  if (!record.token) throw new Error('caption claim has no token')
  const uploaded = await uploadVideoToStorage(
    file,
    row.publisher_id,
    row.id,
    client,
    true,
    'mp4',
    `${row.id}-captions-${record.token}`,
  )
  const originalStoragePath = record.originalStoragePath ?? row.storage_path ?? undefined
  const originalVideoUrl = record.originalVideoUrl ?? row.video_url ?? undefined
  const next: AdCaptionRecord = {
    ...record,
    status: 'ready',
    claimedAt: undefined,
    token: undefined,
    failure: undefined,
    originalStoragePath,
    originalVideoUrl,
    captionedStoragePath: uploaded.storagePath,
    captionedVideoUrl: uploaded.videoUrl,
  }
  const { data } = await client
    .from('ai_video_generations')
    .update({
      video_url: uploaded.videoUrl,
      storage_path: uploaded.storagePath,
      storage_provider: uploaded.storageProvider,
      options: withRecord(row.options, next),
    })
    .eq('id', row.id)
    .eq('reupload_status', REUPLOAD_COMPLETED)
    .filter('options->adCaptions->>status', 'eq', 'burning')
    .filter('options->adCaptions->>token', 'eq', record.token)
    .select('id')
    .maybeSingle()
  if (!data) {
    await deleteVideoFromStorage(uploaded.storagePath, uploaded.storageProvider, client).catch((error) => {
      console.error('[ad-captions] caption file not removed', row.id, error instanceof Error ? error.message : error)
    })
    throw new Error('lost caption claim')
  }
  return next
}

async function markFailed(
  client: SupabaseClient,
  row: CaptionRow,
  record: AdCaptionRecord,
  failure: string,
): Promise<void> {
  const next: AdCaptionRecord = {
    ...record,
    status: 'failed',
    claimedAt: undefined,
    token: undefined,
    originalStoragePath: record.originalStoragePath ?? row.storage_path ?? undefined,
    failure: failure.slice(0, 180),
  }
  await writeRecord(client, row.id, row.options, next, 'burning', {
    token: record.token,
    claimedAt: record.claimedAt,
  })
}

/**
 * Encode captions onto the stored file when a plan is waiting.
 * Ready rows are left alone. A fresh claim is left alone.
 * A stale claim is failed and is not burned again. Encode errors keep the uncaptioned file.
 */
export async function burnStoredAdCaptions(
  client: SupabaseClient,
  generationId: string,
  nowMs: number = Date.now(),
  binary?: string | null,
): Promise<BurnResult> {
  const row = await loadRow(client, generationId)
  if (!row) return { state: 'skipped' }
  const record = readCaptionRecord(row.options)
  const hasFile = Boolean(row.storage_path?.trim())
  const decision = captionDecision(record, nowMs, hasFile)
  if (decision.action === 'expire' && record) {
    const expired: AdCaptionRecord = {
      ...record,
      status: 'failed',
      claimedAt: undefined,
      token: undefined,
      originalStoragePath: record.originalStoragePath ?? row.storage_path ?? undefined,
      failure: 'caption burn did not finish',
    }
    const marked = await writeRecord(client, row.id, row.options, expired, 'burning', {
      token: record.token,
      claimedAt: record.claimedAt,
    })
    return marked ? { state: 'failed' } : { state: 'busy' }
  }
  switch (decision.action) {
    case 'skip':
      return { state: 'skipped' }
    case 'done':
      return { state: 'ready', videoUrl: record?.captionedVideoUrl }
    case 'wait':
      return { state: 'pending' }
    case 'failed':
      return { state: 'failed' }
    case 'expire':
      return { state: 'busy' }
    case 'burn':
      break
    default: {
      const unreachable: never = decision
      return unreachable
    }
  }
  if (!record) return { state: 'skipped' }
  if (row.reupload_status !== REUPLOAD_COMPLETED) return { state: 'pending' }
  const ffmpeg = await usableBinary(binary)
  if (!ffmpeg) {
    console.warn('[ad-captions] ffmpeg is not in this function', generationId)
    return { state: 'pending' }
  }
  const claim = openClaim(nowMs)
  const burning: AdCaptionRecord = {
    ...record,
    status: 'burning',
    claimedAt: claim.claimedAt,
    token: claim.token,
    failure: undefined,
  }
  const from: AdCaptionStatus = record.status === 'ready' ? 'ready' : 'pending'
  const won = await writeRecord(client, row.id, row.options, burning, from, {}, REUPLOAD_COMPLETED)
  if (!won) return { state: 'busy' }
  const held = { ...row, options: withRecord(row.options, burning) }
  try {
    const burned = await drawCaptions(ffmpeg, client, held, burning.beats, burnOptionsFromRecord(burning))
    const ready = await publishCaption(client, held, burning, burned)
    return { state: 'ready', videoUrl: ready.captionedVideoUrl }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'caption encode failed'
    if (message === 'lost caption claim') {
      const current = await loadRow(client, generationId)
      const stillOurs = current
        ? claimOwnedBy(readCaptionRecord(current.options)?.token, claim.token)
        : false
      if (stillOurs && current?.reupload_status !== REUPLOAD_COMPLETED) {
        const released: AdCaptionRecord = { ...burning, status: 'pending', claimedAt: undefined, token: undefined }
        await writeRecord(client, generationId, held.options, released, 'burning', { token: claim.token })
        return { state: 'pending' }
      }
      if (!stillOurs) return { state: 'busy' }
    }
    console.error('[ad-captions] encode failed', generationId, message)
    await markFailed(client, held, burning, message)
    return { state: 'failed' }
  }
}

/** One stored ad whose captions are still pending or stuck burning. Used by the reupload cron. */
export async function burnNextPendingAdCaption(client: SupabaseClient, binary?: string | null): Promise<boolean> {
  for (const status of ['pending', 'burning'] as const) {
    const { data } = await client
      .from('ai_video_generations')
      .select('id')
      .eq('reupload_status', 'completed')
      .not('storage_path', 'is', null)
      .filter('options->adCaptions->>status', 'eq', status)
      .limit(1)
      .maybeSingle()
    const id = (data as { id?: string } | null)?.id
    if (!id) continue
    const result = await burnStoredAdCaptions(client, id, Date.now(), binary)
    return result.state === 'ready' || result.state === 'failed'
  }
  return false
}
