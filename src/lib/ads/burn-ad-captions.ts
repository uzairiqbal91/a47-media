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
 *
 * ENG-2007: the clip is scaled to 1080×1920 (anything not 9:16 is refused and keeps its original),
 * the captions use the brand's font and colours (`ad-caption-look.ts`), and the ad closes on an end
 * card with the logo, the call to action and the brand's handle.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import { pointFeedCardAtFile } from '@/lib/agent/media-bridge'

import {
  assColour,
  CAPTION_BOX_PAD,
  CAPTION_FONT_SIZE,
  captionFontSize,
  DEFAULT_AD_CAPTION_LOOK,
  END_CARD_MAX_AD_SECONDS,
  END_CARD_SECONDS,
  NOT_PHONE_SHAPE_LEAD,
  phoneShapeRefusal,
  stripCaptionEmoji,
  type AdCaptionLook,
} from '@/lib/ads/ad-caption-look'
import { cleanEdgeScale, writeLogoOutline } from '@/lib/ads/ad-logo-outline'
import { adPlanCaptions, type AdPlanBeat } from '@/lib/ads/plan-ad'
import { probeMediaWith } from '@/lib/clip-reel/probe-media'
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
import { ownedStoragePath, plainStoragePath } from '@/lib/storage/owned-storage-path'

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
 * `AD_CAPTION_BURN_STYLE`: the burn look with no brand, and where every caption sits.
 * White type, a black stroke, and a semi-opaque box, in the upper third of the
 * frame (below the 14% top UI strip, clear of a product centred in the shot).
 * The libass path keeps this size and place and swaps in the brand's font and colours (ENG-2007).
 */
export const AD_CAPTION_BURN_STYLE = {
  fontName: 'Inter',
  fontSize: CAPTION_FONT_SIZE,
  fontColor: 'white',
  outlinePx: 4,
  outlineColor: 'black',
  boxColor: 'black@0.62',
  boxPadPx: CAPTION_BOX_PAD,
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

/**
 * What the end card shows besides the logo. make_ad saves the product and offer when the ad starts
 * (ENG-2007 part 2). With no saved cta, the call to action comes from the cta beat.
 */
export type AdEndCard = {
  product?: string
  offer?: string
  cta?: string
}

export type AdCaptionRecord = {
  status: AdCaptionStatus
  beats: AdCaptionBeat[]
  /**
   * ENG-2267: the plan's spoken lines, kept so a re-burn after a captions fail can caption the speech
   * that had no on-screen line. Not burned on the first pass. Missing on older rows.
   */
  spoken?: AdCaptionBeat[]
  /** ENG-2267: how many times the auto check asked for these captions to be burned again. */
  reburns?: number
  /**
   * ENG-2267: the captioned file a re-burn replaces. Served while the re-burn runs, put back if it fails,
   * and the brand card is moved off it once the new file is ready.
   */
  replacedCaptionedStoragePath?: string
  replacedCaptionedVideoUrl?: string
  /** ENG-2354: how many times this burn was put back to wait after a network error. */
  networkRetries?: number
  /** ENG-2354: not burned again before this time, so people opening the video can't use the tries up in a second. */
  retryAt?: string
  /** ENG-2267: why the last re-burn failed. The record went back to the file it replaced. */
  reburnFailure?: string
  endCard?: AdEndCard
  /**
   * ENG-2007 part 2: a Reel ends on its send line and loops back to its first frame, so it never gets
   * the held end card, even with a brand logo. Missing on older rows: the end card is planned as before.
   */
  noEndCard?: true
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
  client_workspace_id: string | null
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

/** ENG-2267: the role of a caption added from the speech on a re-burn. Never `hook` or `cta`. */
export const SPEECH_CAPTION_ROLE = 'speech'
/** A stretch of speech shorter than this, once the existing captions are taken out, gets no caption. */
const SPEECH_GAP_MIN_SEC = 0.8

/** ENG-2267: the plan's spoken lines with their beat times, kept on the record for a re-burn. */
export function spokenBeatsFromPlan(plan: { beats: readonly AdPlanBeat[] }): AdCaptionBeat[] {
  const spoken: AdCaptionBeat[] = []
  for (const beat of plan.beats) {
    const text = beat.line?.replace(/\s+/g, ' ').trim().slice(0, 180) ?? ''
    if (!text || beat.endSec <= beat.startSec) continue
    spoken.push({ role: SPEECH_CAPTION_ROLE, startSec: beat.startSec, endSec: beat.endSec, text })
  }
  return spoken
}

/**
 * ENG-2267: the fix written into the caption step before a re-burn. Each spoken line gets a caption
 * over the longest stretch of its time that no on-screen caption covers (the 12 Nov fail: text at
 * 0:00–0:03 and on the end card, nothing during the spoken problem and demo). Existing captions are
 * kept as they are, so nothing overlaps.
 */
export function captionBeatsWithSpeech(beats: readonly AdCaptionBeat[], spoken: readonly AdCaptionBeat[]): AdCaptionBeat[] {
  const shown = [...beats].sort((a, b) => a.startSec - b.startSec)
  const added: AdCaptionBeat[] = []
  for (const line of spoken) {
    let best: { startSec: number; endSec: number } | null = null
    let cursor = line.startSec
    for (const caption of [...shown, ...added].sort((a, b) => a.startSec - b.startSec)) {
      if (caption.endSec <= cursor || caption.startSec >= line.endSec) continue
      if (caption.startSec > cursor && (!best || caption.startSec - cursor > best.endSec - best.startSec)) {
        best = { startSec: cursor, endSec: caption.startSec }
      }
      cursor = Math.max(cursor, caption.endSec)
    }
    if (cursor < line.endSec && (!best || line.endSec - cursor > best.endSec - best.startSec)) {
      best = { startSec: cursor, endSec: line.endSec }
    }
    if (!best || best.endSec - best.startSec < SPEECH_GAP_MIN_SEC) continue
    added.push({ role: SPEECH_CAPTION_ROLE, startSec: best.startSec, endSec: best.endSec, text: line.text })
  }
  return [...shown, ...added].sort((a, b) => a.startSec - b.startSec)
}

/** The longest product, offer or call to action the end card keeps (make_ad's `offer` input uses it too). */
export const END_CARD_TEXT_MAX = 90

function readEndCard(value: unknown): AdEndCard | null {
  const raw = asRecord(value)
  if (!raw) return null
  const card: AdEndCard = {}
  for (const key of ['product', 'offer', 'cta'] as const) {
    const text = typeof raw[key] === 'string' ? (raw[key] as string).replace(/\s+/g, ' ').trim().slice(0, END_CARD_TEXT_MAX) : ''
    if (text) card[key] = text
  }
  return Object.keys(card).length > 0 ? card : null
}

function readBeats(value: unknown): AdCaptionBeat[] {
  const beats: AdCaptionBeat[] = []
  for (const item of Array.isArray(value) ? value : []) {
    const beat = asRecord(item)
    if (!beat) continue
    const text = typeof beat.text === 'string' ? beat.text.replace(/\s+/g, ' ').trim() : ''
    const startSec = finite(beat.startSec)
    const endSec = finite(beat.endSec)
    const role = typeof beat.role === 'string' ? beat.role : ''
    if (!text || !role || startSec == null || endSec == null || endSec <= startSec) continue
    beats.push({ role, startSec, endSec, text: text.slice(0, 180) })
  }
  return beats
}

export function readCaptionRecord(options: unknown): AdCaptionRecord | null {
  const root = asRecord(options)
  const raw = asRecord(root?.[AD_CAPTIONS_KEY])
  if (!raw) return null
  const status = raw.status
  if (typeof status !== 'string' || !CAPTION_STATUSES.includes(status as AdCaptionStatus)) return null
  const beats = readBeats(raw.beats)
  if (beats.length === 0) return null
  const spoken = readBeats(raw.spoken)
  const reburns = finite(raw.reburns)
  const networkRetries = finite(raw.networkRetries)
  const textField = (key: string) => (typeof raw[key] === 'string' && raw[key] ? raw[key] as string : undefined)
  const endCard = readEndCard(raw.endCard)
  const styleField = (key: string): CaptionBurnStyle | undefined => {
    const value = raw[key]
    return value === 'headline' || value === 'word-by-word' ? value : undefined
  }
  const placement = raw.placement === 'upper' || raw.placement === 'lower' ? raw.placement : undefined
  return {
    status: status as AdCaptionStatus,
    beats,
    ...(endCard ? { endCard } : {}),
    ...(raw.noEndCard === true ? { noEndCard: true as const } : {}),
    ...(spoken.length > 0 ? { spoken } : {}),
    ...(reburns != null && reburns > 0 ? { reburns: Math.floor(reburns) } : {}),
    ...(networkRetries != null && networkRetries > 0 ? { networkRetries: Math.floor(networkRetries) } : {}),
    ...(textField('replacedCaptionedStoragePath') ? { replacedCaptionedStoragePath: textField('replacedCaptionedStoragePath') } : {}),
    ...(textField('replacedCaptionedVideoUrl') ? { replacedCaptionedVideoUrl: textField('replacedCaptionedVideoUrl') } : {}),
    ...(textField('retryAt') ? { retryAt: textField('retryAt') } : {}),
    ...(textField('reburnFailure') ? { reburnFailure: textField('reburnFailure') } : {}),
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
      if (record.retryAt && Date.parse(record.retryAt) > nowMs) return { action: 'wait' }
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
      // ENG-2267: a re-burn keeps the first captioned file playing until the new one is ready.
      if (record.replacedCaptionedVideoUrl) return { url: record.replacedCaptionedVideoUrl, note: null }
      return { url: null, note: CAPTIONS_PENDING_NOTE }
    case 'failed':
      return { url: null, note: record.failure?.startsWith(NOT_PHONE_SHAPE_LEAD) ? record.failure : CAPTIONS_FAILED_NOTE }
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
  if (!trimmed || trimmed.startsWith('/')) return null
  // ENG-2367: also an encoded `%2e%2e`, which a signed or downloaded path turns back into `..`.
  return plainStoragePath(trimmed)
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
  // ENG-2267: while a re-burn runs, the first captioned file is still the one to play and post.
  const replaced = record.status !== 'failed' ? ownedCaptionPath(record.replacedCaptionedStoragePath) : null
  if (replaced) return { kind: 'file', path: replaced, note: null }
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
    .filter((beat) => stripCaptionEmoji(beat.text) && beat.endSec > beat.startSec)
    .map((beat) => {
      const text = escapeDrawtext(wrapCaption(stripCaptionEmoji(beat.text)))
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

function assEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/[{}]/g, '')
    .replace(/\r?\n/g, '\\N')
}

/** Two lines at most: a long caption gets a smaller size instead of a third line (Q17). */
function assText(text: string): string {
  const wrapped = wrapCaption(stripCaptionEmoji(text))
  const size = captionFontSize(wrapped.split('\n'))
  const escaped = assEscape(wrapped)
  return size < CAPTION_SIZE ? `{\\fs${size}}${escaped}` : escaped
}

const CAPTION_SIZE = CAPTION_FONT_SIZE
const STYLE_FORMAT = 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding'

/** `whole`: one box behind every line (BorderStyle 4); otherwise a box per line (BorderStyle 3). */
type AssBox = { hex: string; alpha: number; pad: number; whole?: boolean }

/**
 * One ASS style. libass pads the box by Outline. With Outline 0 there is no box at all, which is how
 * the first 2410 captions shipped (white text, no box). A see-through box is drawn once behind both
 * lines: per-line boxes overlap and show a darker band between the lines.
 */
function assStyle(name: string, look: AdCaptionLook, size: number, ink: string, box: AssBox | null, marginV: number = CAPTION_MARGIN_V): string {
  const text = assColour(ink)
  const fill = box ? assColour(box.hex, box.alpha) : '&H00000000'
  const border = box ? `${box.whole ? 4 : 3},${box.pad},0` : '1,0,0'
  return `Style: ${name},${look.fontName},${size},${text},${text},${fill},${fill},-1,0,0,0,100,100,0,0,${border},8,${REEL_SAFE_RECT.x},${REEL_SAFE_RECT.x},${marginV},1`
}

/** Where the end card starts and what it says. ffmpeg lays the logo over END_CARD_LOGO_BOX. */
export type EndCardPlan = {
  startSec: number
  product?: string
  offer?: string
  cta?: string
  handle?: string | null
  hasLogo: boolean
}

/** The logo's box on the end card, in the 1080×1920 play space, inside the safe rect. */
export const END_CARD_LOGO_BOX = { width: 440, height: 200, top: 420 } as const

function endCardEvents(card: EndCardPlan): string[] {
  const start = assClock(card.startSec)
  // Past the padded end on purpose: the encode stops at the video's end.
  const end = assClock(card.startSec + END_CARD_SECONDS + 1)
  const line = (style: string, y: number, text: string, size: number, base: number) => {
    const sized = size < base ? `\\fs${size}` : ''
    return `Dialogue: 1,${start},${end},${style},,0,0,0,,{\\an5\\pos(540,${y})${sized}}${assEscape(text)}`
  }
  const { width, height } = REEL_FRAME
  const events = [
    `Dialogue: 0,${start},${end},EndGround,,0,0,0,,{\\an7\\pos(0,0)\\p1}m 0 0 l ${width} 0 ${width} ${height} 0 ${height}{\\p0}`,
  ]
  let y = card.hasLogo ? END_CARD_LOGO_BOX.top + END_CARD_LOGO_BOX.height + 90 : 760
  const blocks: [string, string | undefined, number, number][] = [
    ['EndTitle', card.product, 64, 36],
    ['EndBody', card.offer, 52, 48],
    ['EndCta', card.cta, 60, 56],
  ]
  for (const [style, text, base, gap] of blocks) {
    const clean = stripCaptionEmoji(text ?? '')
    if (!clean) continue
    const wrapped = wrapCaption(clean)
    const size = captionFontSize(wrapped.split('\n'), base)
    const blockHeight = wrapped.split('\n').length * Math.round(size * 1.2)
    events.push(line(style, y + Math.round(blockHeight / 2), wrapped, size, base))
    y += blockHeight + gap
  }
  if (card.handle) events.push(line('EndBody', y + 26, `@${card.handle}`, 44, 44))
  return events
}

/**
 * Timed captions for the bundled ffmpeg, which burns text with libass.
 * The brand's font and colours on one box (white on a dark box when the brand set none), centred in
 * the upper third like drawtext (`AD_CAPTION_BURN_STYLE`). With an end card, the clip's last frame
 * holds under the brand's ground.
 */
export function buildCaptionAss(
  beats: readonly AdCaptionBeat[],
  look: AdCaptionLook = DEFAULT_AD_CAPTION_LOOK,
  endCard?: EndCardPlan | null,
  options: CaptionBurnOptions = {},
): string {
  const margin = Math.round(REEL_FRAME.height * captionYFraction(options.placement ?? 'upper'))
  const lines = captionCuesForBurn(beats, options)
    .filter((beat) => stripCaptionEmoji(beat.text) && beat.endSec > beat.startSec)
    .map((beat) => `Dialogue: 0,${assClock(beat.startSec)},${assClock(beat.endSec)},Caption,,0,0,0,,${assText(beat.text)}`)
  const styles = [assStyle('Caption', look, CAPTION_SIZE, look.textHex, { hex: look.boxHex, alpha: look.boxAlpha, pad: CAPTION_BOX_PAD, whole: true }, margin)]
  if (endCard) {
    const ground = assColour(look.boxHex, 0x30)
    styles.push(
      `Style: EndGround,${look.fontName},10,${ground},${ground},&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
      assStyle('EndTitle', look, 64, look.textHex, null),
      assStyle('EndBody', look, 52, look.textHex, null),
      assStyle('EndCta', look, 60, look.accentTextHex, { hex: look.accentHex, alpha: 0, pad: 22 }),
    )
  }
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${REEL_FRAME.width}`,
    `PlayResY: ${REEL_FRAME.height}`,
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    STYLE_FORMAT,
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...lines,
    ...(endCard ? endCardEvents(endCard) : []),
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
    .select('id, publisher_id, video_url, storage_path, storage_provider, reupload_status, client_workspace_id, options')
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

/** ENG-2267: at most this many re-burns per video. The same plan burned twice gives the same file. */
export const MAX_CAPTION_REBURNS = 1

export type CaptionRequeue =
  | { state: 'queued'; beats: AdCaptionBeat[]; added: number }
  /** Nothing would change: no spoken line is left without a caption. */
  | { state: 'unchanged' }
  /** No caption plan, a burn that did not work, or already burned again: a person looks. */
  | { state: 'not_possible'; reason: string }
  /** A burn holds the record, or the write lost a race. Nothing was changed. */
  | { state: 'busy' }

/**
 * ENG-2267: after the ad check fails on captions, the caption step is fixed and the same video is
 * burned again. The fix is written into the record first (the spoken lines that had no caption are
 * added), then the record goes back to `pending` and the caption job burns it from the stored
 * original. Only a `ready` record with a captioned file moves (a `failed` burn failed for a reason a
 * second burn would meet again), by a write conditional on that status and no claim token, so a burn
 * in progress is never touched. The first captioned file stays the one played until the new one is
 * ready, and comes back if the re-burn fails. No new video, no charge.
 */
export async function requeueAdCaptions(
  client: SupabaseClient,
  publisherId: string,
  generationId: string,
): Promise<CaptionRequeue> {
  const row = await loadRow(client, generationId)
  if (!row || row.publisher_id !== publisherId) return { state: 'not_possible', reason: 'the video was not found' }
  const record = readCaptionRecord(row.options)
  if (!record) return { state: 'not_possible', reason: 'the video has no caption plan' }
  if (record.status === 'pending' || record.status === 'burning') return { state: 'busy' }
  if (record.status === 'failed') {
    return { state: 'not_possible', reason: `the caption burn did not work (${record.failure ?? 'no reason saved'})` }
  }
  if ((record.reburns ?? 0) >= MAX_CAPTION_REBURNS) return { state: 'not_possible', reason: 'the captions were already burned again once' }
  if (row.reupload_status !== REUPLOAD_COMPLETED || !ownedCaptionPath(record.originalStoragePath) || !ownedCaptionPath(record.captionedStoragePath)) {
    return { state: 'not_possible', reason: 'the uncaptioned original is not on record' }
  }
  const beats = captionBeatsWithSpeech(record.beats, record.spoken ?? [])
  const added = beats.length - record.beats.length
  if (added === 0) return { state: 'unchanged' }
  const next: AdCaptionRecord = {
    ...record,
    status: 'pending',
    beats,
    reburns: (record.reburns ?? 0) + 1,
    claimedAt: undefined,
    token: undefined,
    failure: undefined,
    reburnFailure: undefined,
    replacedCaptionedStoragePath: record.captionedStoragePath,
    replacedCaptionedVideoUrl: record.captionedVideoUrl,
    captionedStoragePath: undefined,
    captionedVideoUrl: undefined,
  }
  const moved = await writeRecord(client, row.id, row.options, next, 'ready', {}, REUPLOAD_COMPLETED)
  return moved ? { state: 'queued', beats, added } : { state: 'busy' }
}

/**
 * The record a burn that did not finish leaves. ENG-2267: a failed RE-burn goes back to the captioned
 * file it was replacing (the row's file never moved off it), so the ad keeps its first captions.
 */
function unfinishedRecord(record: AdCaptionRecord, row: Pick<CaptionRow, 'storage_path'>, failure: string): AdCaptionRecord {
  if (record.replacedCaptionedStoragePath && record.replacedCaptionedVideoUrl) {
    return {
      ...record,
      status: 'ready',
      claimedAt: undefined,
      token: undefined,
      failure: undefined,
      networkRetries: undefined,
      retryAt: undefined,
      reburnFailure: failure.slice(0, 180),
      captionedStoragePath: record.replacedCaptionedStoragePath,
      captionedVideoUrl: record.replacedCaptionedVideoUrl,
      replacedCaptionedStoragePath: undefined,
      replacedCaptionedVideoUrl: undefined,
    }
  }
  return {
    ...record,
    status: 'failed',
    claimedAt: undefined,
    token: undefined,
    originalStoragePath: record.originalStoragePath ?? row.storage_path ?? undefined,
    failure: failure.slice(0, 180),
  }
}

export async function saveAdCaptionPlan(
  client: SupabaseClient,
  publisherId: string,
  generationId: string,
  beats: readonly AdCaptionBeat[],
  meta?: CaptionBurnMeta,
  extra: { endCard?: AdEndCard; adPlanId?: string; noEndCard?: boolean; spoken?: readonly AdCaptionBeat[]; keepPending?: boolean } = {},
): Promise<void> {
  if (beats.length === 0) return
  const card = extra.noEndCard ? null : readEndCard(extra.endCard)
  const row = await loadRow(client, generationId)
  // A read or write that fails throws, so the caller can say the captions were not saved.
  if (!row) throw new Error('video row could not be read')
  if (row.publisher_id !== publisherId) return
  const existing = readCaptionRecord(row.options)
  if (existing?.status === 'ready' || existing?.status === 'burning') return
  // ENG-2341: a replayed start keeps the lines the video was made with (a spoken line is in its sound).
  if (extra.keepPending && existing?.status === 'pending') return
  const record: AdCaptionRecord = {
    status: 'pending',
    beats: [...beats],
    ...(card ? { endCard: card } : {}),
    ...(extra.noEndCard ? { noEndCard: true as const } : {}),
    ...(extra.spoken && extra.spoken.length > 0 ? { spoken: [...extra.spoken] } : {}),
    ...(meta
      ? { captionStyle: meta.captionStyle, hookCaptionStyle: meta.hookCaptionStyle, placement: meta.placement }
      : {}),
  }
  const options = withRecord(row.options, record)
  // ENG-2007 part 2: the plan this video was started from, for Ad review's "How it was made".
  const next = extra.adPlanId ? { ...options, adPlanId: extra.adPlanId } : options
  const { error } = await client
    .from('ai_video_generations')
    .update({ options: next })
    .eq('id', generationId)
    .eq('publisher_id', publisherId)
  if (error) throw new Error(`caption plan was not saved: ${error.message}`)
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
  if (!ownedStoragePath(row.publisher_id, path)) {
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

async function binaryFilters(binary: string): Promise<string> {
  try {
    const result = await execFileAsync(binary, ['-hide_banner', '-filters'], {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    })
    return commandText(result)
  } catch {
    return ''
  }
}

type ClipProbe = { width: number | null; height: number | null; durationSeconds: number | null; hasAudio: boolean }

/**
 * Display size and length of the stored clip, read with the binary handed in. From `probe-media`,
 * never `compose-seventy-thirty`: that module loads `ffmpeg-static`, which this route leaves out, and
 * loading it failed every caption burn on production (ENG-2214).
 */
async function probeClip(binary: string, source: string): Promise<ClipProbe> {
  const probe = await probeMediaWith(binary, source)
  // Nothing read at all: ffmpeg did not run or could not open the file. Not a "not 9:16" refusal.
  if (probe.width == null && probe.height == null && probe.durationSeconds == null) {
    throw new Error('ffmpeg could not read the clip')
  }
  return probe
}

/** Scale a 9:16 clip up (or down) to the 1080×1920 phone frame. */
const PHONE_SCALE = `scale=${REEL_FRAME.width}:${REEL_FRAME.height}:flags=lanczos,setsar=1`

/** Logo bytes as a file ffmpeg reads by its extension. Anything else is not drawn. */
function logoExtension(bytes: Buffer): string | null {
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg'
  if (bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  return null
}

/**
 * The brand look, read late so the caption route bundle stays small (the ENG-2032 rule). Any failure
 * is the default look.
 */
async function captionLook(client: SupabaseClient, row: Pick<CaptionRow, 'publisher_id' | 'client_workspace_id'>): Promise<AdCaptionLook> {
  const publisherId = row.publisher_id
  try {
    const { loadAdCaptionLook } = await import('@/lib/ads/ad-caption-brand')
    return await loadAdCaptionLook(client, publisherId, row.client_workspace_id ?? null)
  } catch (error) {
    console.warn('[ad-captions] brand look not loaded', publisherId, error instanceof Error ? error.message : error)
    return DEFAULT_AD_CAPTION_LOOK
  }
}

/** The offer as a case-insensitive pattern that tolerates any run of spaces. */
function offerPattern(offer: string): string {
  return offer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
}

/**
 * The cta line without the offer, since the offer already has its own line on the end card (ENG-2007).
 * The plan's cta beat often repeats it: "20% off this week. Shop now." becomes "Shop now.".
 * Only an offer that stands as its own sentence or clause is taken out. "Get 20% off this week"
 * keeps it, since taking it out would leave "Get"; `planEndCard` drops the offer line instead.
 */
export function ctaWithoutOffer(cta: string | undefined, offer: string | undefined): string | undefined {
  const offerText = offer?.trim()
  if (!cta || !offerText) return cta
  const clause = new RegExp(`(^|[.!?,:;–—-])\\s*${offerPattern(offerText)}(?=\\s*(?:[.!?,:;–—-]|$))[\\s.!?,:;–—-]*`, 'gi')
  const left = cta
    .replace(clause, '$1 ')
    .replace(/^[\s.!?,:;–—-]+/, '')
    .replace(/[\s,:;–—-]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return left || undefined
}

/**
 * The end card: the record's product and offer, the cta (saved, else the last cta beat, minus the offer), the handle and logo.
 * When the offer sits inside the cta's sentence, the cta carries it and the offer line is left off,
 * so the offer still shows once.
 * Left off when it would take the ad past 30 s, so the file still passes check_ad's length check.
 */
export function planEndCard(
  record: Pick<AdCaptionRecord, 'beats' | 'endCard' | 'noEndCard'>,
  look: AdCaptionLook,
  clipSec: number | null,
): EndCardPlan | null {
  if (record.noEndCard || !clipSec) return null
  if (clipSec + END_CARD_SECONDS > END_CARD_MAX_AD_SECONDS) return null
  const ctaBeat = [...record.beats].reverse().find((beat) => beat.role === 'cta')
  const offer = record.endCard?.offer
  const cta = ctaWithoutOffer(record.endCard?.cta ?? ctaBeat?.text, offer)
  const ctaHasOffer = Boolean(cta && offer?.trim() && new RegExp(offerPattern(offer.trim()), 'i').test(cta))
  const card: EndCardPlan = {
    startSec: clipSec,
    product: record.endCard?.product,
    offer: ctaHasOffer ? undefined : offer,
    cta,
    handle: look.handle,
    hasLogo: Boolean(look.logo && logoExtension(look.logo)),
  }
  return card.product || card.offer || card.cta || card.hasLogo ? card : null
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

/** `untilSec`: the held end card's end, so the sound is padded with silence to it. */
type EncodePlan = {
  filterArgs: string[]
  extraInputs: string[]
  untilSec: number | null
  /** ENG-2322: the same encode without the logo's outline, run when the outlined one fails. */
  plain?: EncodePlan
}

async function assEncodePlan(
  binary: string,
  dir: string,
  record: AdCaptionRecord,
  look: AdCaptionLook,
  probe: ClipProbe,
  options: CaptionBurnOptions,
): Promise<EncodePlan> {
  const endCard = planEndCard(record, look, probe.durationSeconds)
  const script = buildCaptionAss(record.beats, look, endCard, options)
  if (!script.includes('Dialogue:')) throw new Error('no caption text')
  const assPath = join(dir, 'captions.ass')
  await writeFile(assPath, script)
  const fontsDir = join(dir, 'fonts')
  await mkdir(fontsDir)
  if (existsSync(CAPTION_FONT)) await copyFile(CAPTION_FONT, join(fontsDir, 'Inter.ttf'))
  if (look.fontFile) await writeFile(join(fontsDir, look.fontFile.fileName), look.fontFile.bytes)
  const hold = endCard ? `,tpad=stop_mode=clone:stop_duration=${END_CARD_SECONDS}` : ''
  const captions = `${PHONE_SCALE}${hold},subtitles=${filterPath(assPath)}:fontsdir=${filterPath(fontsDir)}`
  const logoType = endCard?.hasLogo && look.logo ? logoExtension(look.logo) : null
  if (!endCard || !logoType || !look.logo) {
    return { filterArgs: ['-vf', captions], extraInputs: [], untilSec: endCard ? endCard.startSec + END_CARD_SECONDS : null }
  }
  const logoPath = join(dir, `logo.${logoType}`)
  await writeFile(logoPath, look.logo)
  const box = END_CARD_LOGO_BOX
  const fit = `scale=w=${box.width}:h=${box.height}:force_original_aspect_ratio=decrease`
  const place = `overlay=x=(W-w)/2:y=${box.top}+(${box.height}-h)/2:enable='gte(t\\,${endCard.startSec.toFixed(2)})'`
  // ENG-2322: a dark logo on a dark card gets a white outline, laid under it.
  const outlinePath = join(dir, 'logo-outline.pam')
  const outlined = await writeLogoOutline(binary, logoPath, fit, look.boxHex, outlinePath)
  const withLogo = (extraInputs: string[], ...steps: string[]): EncodePlan => ({
    filterArgs: ['-filter_complex', [`[0:v]${captions}[cap]`, ...steps].join(';'), '-map', '[out]', '-map', '0:a?'],
    extraInputs,
    untilSec: endCard.startSec + END_CARD_SECONDS,
  })
  const plain = withLogo(['-i', logoPath], `[1:v]${fit}[logo]`, `[cap][logo]${place}[out]`)
  if (!outlined) return plain
  return {
    ...withLogo(
      ['-i', logoPath, '-i', outlinePath],
      `[1:v]${cleanEdgeScale(fit)}[logo]`,
      `[cap][2:v]${place}[lit]`,
      `[lit][logo]${place}[out]`,
    ),
    plain,
  }
}

async function drawCaptions(
  binary: string,
  client: SupabaseClient,
  row: CaptionRow,
  record: AdCaptionRecord,
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'ad-captions-'))
  const source = join(dir, 'in.mp4')
  const dest = join(dir, 'out.mp4')
  try {
    await writeSourceFile(client, row, source)
    await renderCaptionedClip(binary, dir, source, dest, record, () => captionLook(client, row))
    return await readFile(dest)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The encode on local files: probe, refuse a clip that is not 9:16, then burn. `dir` holds the script,
 * fonts and logo. Exported so the look can be checked locally without touching storage.
 */
export async function renderCaptionedClip(
  binary: string,
  dir: string,
  source: string,
  dest: string,
  record: AdCaptionRecord,
  loadLook: () => Promise<AdCaptionLook>,
): Promise<void> {
  const probe = await probeClip(binary, source)
  // A clip that is not 9:16 fails with a message the person reads as is; the original stays the file.
  const refusal = phoneShapeRefusal(probe.width ?? 0, probe.height ?? 0)
  if (refusal) throw new Error(refusal)
  // ENG-2070: the plan's caption style and placement, timed to the spoken words when a local transcript matches.
  const words = await localSpeechWords(source)
  const base = burnOptionsFromRecord(record)
  const options = words ? { ...base, words } : base
  const filters = await binaryFilters(binary)
  let plan: EncodePlan
  if (!/\bsubtitles\b/.test(filters) && /\bdrawtext\b/.test(filters)) {
    // A binary without libass: the plain look, no end card. Logged, so a production binary that lost
    // libass shows up instead of quietly shipping the old look.
    console.warn('[ad-captions] ffmpeg has no libass: plain captions, no box or end card')
    const filter = buildCaptionDrawtextFilter(record.beats, options)
    if (!filter) throw new Error('no caption text')
    plan = { filterArgs: ['-vf', `${PHONE_SCALE},${filter}`], extraInputs: [], untilSec: null }
  } else {
    plan = await assEncodePlan(binary, dir, record, await loadLook(), probe, options)
  }
  try {
    await encodeClip(binary, source, dest, plan, probe.hasAudio)
  } catch (error) {
    // A run out of time is not repeated: two of them do not fit in the caption route.
    const timedOut = error instanceof Error && 'killed' in error && error.killed === true
    if (!plan.plain || timedOut) throw error
    console.warn('[ad-captions] encode failed; run once more without the logo outline', error instanceof Error ? error.message : error)
    await encodeClip(binary, source, dest, plan.plain, probe.hasAudio)
  }
}

async function encodeClip(binary: string, source: string, dest: string, plan: EncodePlan, hasAudio: boolean): Promise<void> {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', source,
    ...plan.extraInputs,
    ...plan.filterArgs,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
  ]
  // The held end card is longer than the sound: pad the sound with silence to the video's end.
  const audio = plan.untilSec && hasAudio ? ['-af', `apad=whole_dur=${plan.untilSec.toFixed(2)}`] : []
  const tail = ['-movflags', '+faststart', dest]
  try {
    await execFileAsync(binary, [...args, ...audio, '-c:a', 'aac', '-b:a', '128k', ...tail], { timeout: CAPTION_FFMPEG_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 })
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (!/audio|stream map|matches no streams/i.test(message)) throw error
    await execFileAsync(binary, [...args, '-an', ...tail], { timeout: CAPTION_FFMPEG_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 })
  }
}

async function publishCaption(
  client: SupabaseClient,
  row: CaptionRow,
  record: AdCaptionRecord,
  file: Buffer,
): Promise<{ record: AdCaptionRecord; workspaceId: string | null }> {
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
    networkRetries: undefined,
    retryAt: undefined,
    originalStoragePath,
    originalVideoUrl,
    captionedStoragePath: uploaded.storagePath,
    captionedVideoUrl: uploaded.videoUrl,
  }
  const { data, error } = await client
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
    .select('id, client_workspace_id')
    .maybeSingle()
  if (!data) {
    // ENG-2354: an update with no answer may have landed, so its file is kept. Only a refused one is removed.
    if (!error) {
      await deleteVideoFromStorage(uploaded.storagePath, uploaded.storageProvider, client).catch((removal) => {
        console.error('[ad-captions] caption file not removed', row.id, removal instanceof Error ? removal.message : removal)
      })
    }
    throw new Error('lost caption claim')
  }
  // The brand as it is now, not as it was before the encode.
  const workspaceId = (data as { client_workspace_id?: string | null }).client_workspace_id ?? null
  return { record: next, workspaceId }
}

/**
 * ENG-2200: a brand ad's Mission Control card copies the file link when the video is first saved,
 * before its captions are burned, and Mission Control posts the card's file. So once the captioned
 * file exists, a card still holding this video's plain file is moved to it. Runs after a burn and on
 * every later call for a ready ad, so an ad captioned before this change is put right too. A card
 * with any other file, or one already published, is left alone. A failed update is logged; the
 * captioned file stays on the video row.
 */
async function pointCardAtCaptions(
  client: SupabaseClient,
  generationId: string,
  workspaceId: string | null,
  record: AdCaptionRecord | null | undefined,
): Promise<void> {
  if (!workspaceId || !record?.originalVideoUrl || !record.captionedVideoUrl) return
  try {
    await pointFeedCardAtFile(client, {
      generationId,
      workspaceId,
      fromUrl: record.originalVideoUrl,
      toUrl: record.captionedVideoUrl,
    })
    // ENG-2267: after a re-burn, a card holding the first captioned file moves to the new one.
    if (record.replacedCaptionedVideoUrl && record.replacedCaptionedVideoUrl !== record.captionedVideoUrl) {
      await pointFeedCardAtFile(client, {
        generationId,
        workspaceId,
        fromUrl: record.replacedCaptionedVideoUrl,
        toUrl: record.captionedVideoUrl,
      })
    }
  } catch (error) {
    console.error('[ad-captions] card still has the uncaptioned file', generationId, error instanceof Error ? error.message : error)
  }
}

/** ENG-2354: a burn stopped by a network error waits for the next run this many times, then fails. */
const MAX_NETWORK_RETRIES = 2
const NETWORK_RETRY_GAP_MS = 90_000

const NETWORK_ERROR = /fetch failed|network|socket hang ?up|connection (?:closed|reset|error)|other side closed|\bterminated\b|\b(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|UND_ERR_\w+)\b|aborted due to timeout|download failed \((?:408|429|5\d\d)\)/i

/** A dropped connection or a slow server, never an encode or a bad file: ffmpeg only reads local files. */
export function isCaptionNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  // An ffmpeg or ffprobe run that failed carries its exit, and its own output in the message.
  if ('killed' in error || 'stderr' in error || error.message.startsWith('Command failed')) return false
  const cause = error.cause instanceof Error ? `${error.cause.message} ${(error.cause as { code?: string }).code ?? ''}` : ''
  return NETWORK_ERROR.test(`${error.message} ${(error as { code?: string }).code ?? ''} ${cause}`)
}

async function markFailed(
  client: SupabaseClient,
  row: CaptionRow,
  record: AdCaptionRecord,
  failure: string,
): Promise<void> {
  const next = unfinishedRecord(record, row, failure)
  await writeRecord(client, row.id, row.options, next, 'burning', {
    token: record.token,
    claimedAt: record.claimedAt,
  })
}

/**
 * Encode captions onto the stored file when a plan is waiting.
 * Ready rows are left alone. A fresh claim is left alone.
 * A stale claim is failed and is not burned again. Encode errors keep the uncaptioned file.
 * ENG-2354: a network error puts the plan back to wait for the next run, at most {@link MAX_NETWORK_RETRIES} times.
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
    const expired = unfinishedRecord(record, row, 'caption burn did not finish')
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
      await pointCardAtCaptions(client, row.id, row.client_workspace_id, record)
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
  const release = (networkRetries?: number) => writeRecord(
    client,
    generationId,
    held.options,
    {
      ...burning,
      status: 'pending',
      claimedAt: undefined,
      token: undefined,
      ...(networkRetries ? { networkRetries, retryAt: new Date(Date.now() + NETWORK_RETRY_GAP_MS).toISOString() } : {}),
    },
    'burning',
    { token: claim.token },
  )
  try {
    // ENG-2267: a re-burn reads the uncaptioned original, never the file that already has captions on it.
    const source = ownedCaptionPath(record.originalStoragePath) ?? row.storage_path
    const burned = await drawCaptions(ffmpeg, client, { ...held, storage_path: source }, burning)
    const ready = await publishCaption(client, held, burning, burned)
    await pointCardAtCaptions(client, row.id, ready.workspaceId, ready.record)
    return { state: 'ready', videoUrl: ready.record.captionedVideoUrl }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'caption encode failed'
    if (message === 'lost caption claim') {
      const current = await loadRow(client, generationId)
      const stillOurs = current
        ? claimOwnedBy(readCaptionRecord(current.options)?.token, claim.token)
        : false
      if (stillOurs && current?.reupload_status !== REUPLOAD_COMPLETED) {
        await release()
        return { state: 'pending' }
      }
      if (!stillOurs) return { state: 'busy' }
    }
    const retries = (record.networkRetries ?? 0) + 1
    // Still ours after "lost caption claim": the save itself got no answer.
    const blip = isCaptionNetworkError(error) || message === 'lost caption claim'
    if (blip && retries <= MAX_NETWORK_RETRIES) {
      console.warn('[ad-captions] network error; the next run tries again', generationId, retries, message)
      // Not written: another run has it, or the database can't be reached and the claim goes stale.
      return { state: await release(retries).catch(() => false) ? 'pending' : 'busy' }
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
      .or(`options->adCaptions->>retryAt.is.null,options->adCaptions->>retryAt.lte."${new Date().toISOString()}"`)
      .limit(1)
      .maybeSingle()
    const id = (data as { id?: string } | null)?.id
    if (!id) continue
    const result = await burnStoredAdCaptions(client, id, Date.now(), binary)
    return result.state === 'ready' || result.state === 'failed'
  }
  return false
}
