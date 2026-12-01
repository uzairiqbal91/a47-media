/**
 * ENG-1544 — the style set generator's screens: the flag, the route, and the shape the screens read.
 *
 * The engine (ENG-1543, Uzair) is not on staging yet. The screens build against this contract,
 * proposed on ENG-1543 on 23 Oct, through a provider (`style-set-generator-client.ts`): the sample
 * provider plays a round from fixed pictures; the API provider calls the routes once they exist.
 * The tables and the stored shapes are ENG-1540's (`style-generations.ts`); this file is only what
 * a screen needs to draw a round.
 *
 * Who may use it (ENG-1544, ENG-1553): staff, and the brand's owner when the brand is billed to their
 * own account (`style-generation-role.ts`). The page refuses anyone else, and the Styles tile shows the
 * entry only to them while the flag is on.
 */
import type { StyleRoundStartInfo } from '@/lib/brand/style-generation-contract'
import type { StyleChargeStatus, StyleGenerationKind, StyleGenerationStatus, StyleVariationLetter } from '@/lib/brand/style-generations'
import { STYLE_ROUNDS_PER_BRAND_PER_WEEK, formatUsageDollars, styleRoundHoldCents } from '@/lib/usage/prices'

type GeneratorEnv = { STYLE_SET_GENERATOR_ENABLED?: string; STYLE_SET_GENERATOR_PROVIDER?: string; NODE_ENV?: string }

/** On in `next dev`; off on staging and production until `STYLE_SET_GENERATOR_ENABLED=true`. */
export function isStyleSetGeneratorEnabled(env: GeneratorEnv = process.env as GeneratorEnv): boolean {
  if (env.STYLE_SET_GENERATOR_ENABLED === 'true') return true
  if (env.STYLE_SET_GENERATOR_ENABLED === 'false') return false
  return env.NODE_ENV === 'development'
}

export type StyleSetProviderKind = 'sample' | 'api'

/** `sample` until ENG-1543's routes are on staging; then `STYLE_SET_GENERATOR_PROVIDER=api`. */
export function styleSetProviderKind(env: GeneratorEnv = process.env as GeneratorEnv): StyleSetProviderKind {
  return env.STYLE_SET_GENERATOR_PROVIDER === 'api' ? 'api' : 'sample'
}

export const STYLE_SET_ROUND_PARAM = 'round'

export function styleSetGeneratorHref(workspaceId: string, roundId?: string | null): string {
  const base = `/w/${workspaceId}/brand/style-sets`
  return roundId ? `${base}?${STYLE_SET_ROUND_PARAM}=${encodeURIComponent(roundId)}` : base
}

// ─── What the screens read ───

export type StyleRoundStage = 'reading' | 'awaiting_approval' | 'painting' | 'done'
export type StyleVariationStatus = 'queued' | 'painting' | 'ready' | 'failed'
/** ENG-1550 — `trends` starts from formats in the trend library: no example, no reading step. */
export type StyleRoundMode = 'make_it_mine' | 'use_as_is' | 'trends'
export type StyleReferenceOrigin = 'upload' | 'instagram_post' | 'reference_set'

export interface StyleRoundReadingItem {
  id: string
  text: string
  /** The brand fact behind a leave-out, shown muted after the text. */
  why?: string
  checked: boolean
}

/** ENG-1562 — a part of a painted slide a note can point at, in 0–1 of the slide. Not sent by the engine yet (asked on ENG-1545, 28 Oct). */
export interface StyleSlidePart {
  label: string
  zone: StyleNoteZone
  box: { x: number; y: number; width: number; height: number }
}

export interface StyleRoundSlide {
  role: 'cover' | 'middle' | 'end'
  label: string
  /** ENG-1562 — the slide's parts. Without them a note is dropped anywhere and its part is picked. */
  parts?: StyleSlidePart[]
  /** Null until that slide is painted, so a column fills in slide by slide. */
  url: string | null
  /** The engine's checks; `unplanned` lists words on the slide that nobody planned. */
  checks?: { words: 'pass' | 'flagged' | 'unread'; unplanned: string[]; logoArea?: 'pass' | 'flagged'; hardToRead?: string[] | null } | null
}

/**
 * The warning under a slide whose word check failed: the extra words when the check found some,
 * else a misspelt or missing planned word (staging round 2 painted "TYPIGALLY" with no extra word).
 */
export function slideWordWarning(slide: Pick<StyleRoundSlide, 'checks'>): string | null {
  if (slide.checks?.words !== 'flagged') return null
  const extra = slide.checks.unplanned.filter((word) => word.trim())
  return extra.length > 0 ? `Words we didn’t plan: ${extra.join(', ')}` : 'The words don’t match the plan. Check the spelling.'
}

/** The painter left a frame or a letter in the rectangle the logo file occupies. */
export function slideLogoWarning(slide: Pick<StyleRoundSlide, 'checks'>): string | null {
  return slide.checks?.logoArea === 'flagged' ? 'The logo box had extra marks. Check the logo sits cleanly.' : null
}

/** ENG-1732 — words a version from notes left hard to read on their new colours. */
export function slideReadabilityWarning(slide: Pick<StyleRoundSlide, 'checks'>): string | null {
  const words = (slide.checks?.hardToRead ?? []).filter((item) => item.trim())
  return words.length > 0 ? `Hard to read on the new colours: ${words.join(', ')}` : null
}

// ─── Refine: a new version from notes pinned to the slides (ENG-1545 engine, ENG-1562 screens) ───

/** The parts of a slide a note can point at, as the engine takes them. */
export const STYLE_NOTE_ZONES = ['logo', 'headline', 'body', 'photo', 'background', 'other'] as const
export type StyleNoteZone = (typeof STYLE_NOTE_ZONES)[number]
export const STYLE_NOTE_ZONE_LABEL: Record<StyleNoteZone, string> = {
  logo: 'Logo', headline: 'Headline', body: 'Body', photo: 'Photo', background: 'Background', other: 'Other',
}
/** Copied from `style-generation-contract.ts` (Andre, 27 Oct): V2–V4 from notes, 1–10 notes of up to 300 characters. */
export const STYLE_REFINES_PER_SET = 3
export const STYLE_NOTES_PER_VERSION = 10
export const STYLE_NOTE_MAX_CHARS = 300

export interface StyleRefineNote {
  /** 1-based, a slide of the version the notes are on. */
  slide: number
  zone: StyleNoteZone
  /** Where the pin was dropped, 0–1 of the slide's width and height. */
  point?: { x: number; y: number }
  text: string
}

export interface StyleRoundVersion {
  version: number
  status: StyleVariationStatus
  isLatest: boolean
  /** The version shown and saved by Pick. */
  isCurrent: boolean
  /** The notes this version was made from. Empty for version 1 and for a plain retry. */
  notes: StyleRefineNote[]
  /** The version those notes were pinned on: Compare's "Before", and where "Try again" starts. Null for version 1 and a plain retry. */
  fromVersion?: number | null
  whatChanged: string | null
  /** Changes no note asked for, from the after-paint check. */
  unaskedChanges: string[]
  hardToRead: string[]
  error: string | null
  createdAt: string | null
}

export interface StyleRoundVariation {
  letter: StyleVariationLetter
  version: number
  name: string
  description: string
  fonts: { heading: string; body: string }
  status: StyleVariationStatus
  progress: { done: number; total: number }
  slides: StyleRoundSlide[]
  chargeStatus: StyleChargeStatus | null
  adoptedReferenceSetId: string | null
  /** Why a failed set did not paint, when the engine knows. */
  error?: string | null
  /** ENG-2419 — removed after 30 days unsaved: its note shows, with no "Try again" and no charge line. */
  removed?: boolean
  /** ENG-1545 — the version Select Style saves. `version` equals it unless another version was opened. */
  currentVersion?: number
  /** ENG-1545 — the hold for one more version from notes; it settles at the real cost. */
  refineQuote?: { usageCents: number }
  versions?: StyleRoundVersion[]
}

/** "up to 45¢" under a dollar, as Fish's refine design reads; "up to $1.20" above. */
export function refineHoldLabel(cents: number): string {
  return cents < 100 ? `up to ${Math.max(0, Math.round(cents))}¢` : `up to ${formatUsageDollars(cents)}`
}

/** Versions made from notes that did not fail: the engine stops at `STYLE_REFINES_PER_SET`. */
export function refinesMade(versions: readonly StyleRoundVersion[]): number {
  return versions.filter((version) => version.notes.length > 0 && version.status !== 'failed').length
}

/** The engine numbers a new version after the newest one, failed ones included. */
export function nextVersionNumber(versions: readonly StyleRoundVersion[]): number {
  return versions.reduce((max, version) => Math.max(max, version.version), 1) + 1
}

/** A version from notes still painting for this set, if any. */
export function paintingVersion(versions: readonly StyleRoundVersion[]): StyleRoundVersion | null {
  return versions.find((version) => version.status === 'queued' || version.status === 'painting') ?? null
}

export interface StyleRound {
  id: string
  kind: StyleGenerationKind
  mode: StyleRoundMode
  status: StyleGenerationStatus
  stage: StyleRoundStage
  /** Set once the reading is approved; the job may still read `awaiting_approval` for a moment. */
  approved?: boolean
  /** Why the round stopped, when it failed. */
  error?: string | null
  /** Null until the example has been read. */
  reference: { name: string; origin: StyleReferenceOrigin; slides: Array<{ assetId: string; url: string | null }> } | null
  brand: { colours: string[]; headingFont: string; bodyFont: string; lookInWords: string } | null
  /** Present from `awaiting_approval` on. */
  reading: { keep: StyleRoundReadingItem[]; leaveOut: StyleRoundReadingItem[] } | null
  quote: { usageCents: number; minutes: number; roundsLeftThisWeek: number }
  eta: { secondsLeft: number } | null
  /** The approved piece whose copy the previews reuse. */
  story: { title: string } | null
  variations: StyleRoundVariation[]
}

export interface ActiveRoundSummary {
  id: string
  /** ENG-1565 — left out by older servers. */
  mode?: StyleRoundMode
  stage: StyleRoundStage
  readyCount: number
  total: number
  eta: { secondsLeft: number } | null
}

export interface StartRoundInput {
  kind: StyleGenerationKind
  mode: StyleRoundMode
  source: { referenceSetId?: string; files?: File[]; instagramPostUrl?: string; trendFormatIds?: string[] }
  /** ENG-1766 — no "What we read" stop: the Start click is the go-ahead and the sets paint straight away. */
  paintAfterReading?: boolean
}

// ─── The trend library (ENG-1550 engine, ENG-1565 screens) ───

/** A format as `GET …/brand-kit/style-trends` sends it: a layout only, painted in the brand's look. */
export interface TrendFormatView {
  id: string
  name: string
  description: string
  kind: 'image_carousel' | 'reel'
  suggestedTags: string[]
  slides: Array<{ role: 'cover' | 'middle' | 'end'; label: string }>
  /** One small SVG wireframe per slide, as data URLs. */
  wireframeUrls: string[]
}

export interface TrendLibrary {
  formats: TrendFormatView[]
  /** Five formats for this brand, with the reason for each. */
  suggested: { formatIds: string[]; why: Record<string, string> }
}

/** Most formats one round paints: one per set. */
export const TREND_PICKS_PER_ROUND = 5

/**
 * The picks filled up to five the way the engine fills them (`roundTrendFormats`): the suggestions
 * first, then the library's own order. Carousel formats only.
 */
export function fillTrendPicks(picked: readonly string[], library: TrendLibrary): string[] {
  const carousel = new Set(library.formats.filter((format) => format.kind === 'image_carousel').map((format) => format.id))
  const out = picked.filter((id) => carousel.has(id))
  for (const id of [...library.suggested.formatIds, ...library.formats.map((format) => format.id)]) {
    if (out.length >= TREND_PICKS_PER_ROUND) break
    if (carousel.has(id) && !out.includes(id)) out.push(id)
  }
  return out
}

export interface StyleSetProvider {
  startRound(input: StartRoundInput): Promise<StyleRound>
  readRound(roundId: string): Promise<StyleRound>
  approveReading(roundId: string, picks: { keep: string[]; leaveOut: string[] }): Promise<StyleRound>
  retryVariation(roundId: string, letter: StyleVariationLetter): Promise<StyleRound>
  /**
   * ENG-1560: `tags` are saved on the new set after it is adopted; `tagsSaved` is false when that write failed.
   * ENG-1564: `videoCover` turns on the set's matching video cover (ENG-1549).
   */
  adoptVariation(roundId: string, letter: StyleVariationLetter, input: { name: string; useNow: boolean; tags?: string[]; videoCover?: boolean }): Promise<{ referenceSetId: string; tagsSaved?: boolean }>
  activeRound(): Promise<ActiveRoundSummary | null>
  /** ENG-1782 — the price, minutes and rounds left for the Start button, before anything is charged. */
  startInfo(): Promise<StyleRoundStartInfo>
  /** Stops a round still on the reading step. Nothing has been charged by then. */
  cancelRound(roundId: string): Promise<void>
  /** ENG-1550 — the trend library and five formats suggested for this brand. */
  listTrends(): Promise<TrendLibrary>
  /** ENG-1545 — a new version of a painted set from notes. Answers with the round read back. */
  refineVariation(roundId: string, letter: StyleVariationLetter, input: { fromVersion: number; notes: StyleRefineNote[] }): Promise<StyleRound>
  /** ENG-1545 — makes an earlier painted version the one in use again. Free. */
  restoreVariation(roundId: string, letter: StyleVariationLetter, version: number): Promise<StyleRound>
  /** ENG-1545 — one set as another of its versions shows it (its slides, progress and checks). */
  readVariationVersion(roundId: string, letter: StyleVariationLetter, version: number): Promise<StyleRoundVariation>
}

/** A refused start that names the round already running, so the screen can open it. */
export class RoundAlreadyRunningError extends Error {
  constructor(message: string, readonly roundId: string) {
    super(message)
    this.name = 'RoundAlreadyRunningError'
  }
}

// ─── Copy the screens share ───

export const STYLE_ROUND_MINUTES = 3

/** "$2.60 of usage" for a fresh round: the five holds, as ENG-1541 charges them. */
export function styleRoundUsageLabel(cents: number = styleRoundHoldCents()): string {
  return `${formatUsageDollars(cents)} of usage`
}

export function styleRoundsLeftLabel(left: number, perWeek: number = STYLE_ROUNDS_PER_BRAND_PER_WEEK): string {
  if (left <= 0) return 'No rounds left this week'
  return `${left} of ${perWeek} rounds left this week`
}

export function styleRoundEtaLabel(secondsLeft: number): string {
  if (secondsLeft <= 10) return 'almost done'
  if (secondsLeft < 90) return 'about a minute left'
  return `about ${Math.round(secondsLeft / 60)} min left`
}

export function readyCount(round: Pick<StyleRound, 'variations'>): number {
  return round.variations.filter((variation) => variation.status === 'ready').length
}

/** Polled while the job is working: not while it waits on the person, unless they already approved. */
export function isRoundWorking(round: Pick<StyleRound, 'status' | 'stage' | 'approved'> | null): boolean {
  if (!round || round.status !== 'running') return false
  return round.stage !== 'awaiting_approval' || round.approved === true
}

/** A charge that may have gone through: the set can't be painted again until the team checks it. */
/** Retry is open only to a set that was never charged or was refunded; the engine refuses the rest. */
export function isChargeUnderReview(variation: Pick<StyleRoundVariation, 'chargeStatus'>): boolean {
  return variation.chargeStatus !== null && variation.chargeStatus !== 'refunded'
}

/** The failed column's words: the engine's reason, else "Not charged" only when nothing was kept. */
export function failedSetLine(variation: Pick<StyleRoundVariation, 'chargeStatus' | 'error'>): string {
  if (variation.error) return variation.error
  if (isChargeUnderReview(variation)) return 'Didn’t paint. The A47 team is checking this set’s charge.'
  if (variation.chargeStatus === null || variation.chargeStatus === 'refunded') return 'Didn’t paint. Not charged.'
  return 'Didn’t paint.'
}
