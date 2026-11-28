/**
 * ENG-2049 items 4 and 5: the automatic AI check on every `make_ad` ad, and the remake loop.
 * ENG-2349: a `start_video` with a plan_ad `planId`, filed under a brand, is queued the same way.
 *
 * `make_ad` adds one `ad_auto_checks` row per ad it starts (`enqueueAutoCheck`). A background job
 * (`/api/internal/ad-auto-check`) picks a due row, claims it, and once the ad's file is stored and its
 * captions are done, runs the whole check on it. A47 pays; the person is not charged (Andre, Q32).
 *
 * When the ad fails:
 * - A customer's ad is never remade. It is delivered with the result and one fix for each miss.
 * - A staff brand's ad is remade, at most `MAX_REMAKES` times, with the fix written into its inputs
 *   first. Every remake goes through the whole check again, and any fail counts toward the same limit.
 *   Only a fail starts a remake, never a warning. A fail only on offer is flagged, never remade: the fix
 *   is in the brief, not the video (ENG-2095). Any length fail is flagged as well: a remake keeps the
 *   asked-for length, so it would fail again (ENG-2228). Any product match fail is flagged for a
 *   person before a re-burn or a remake, until a remake is shown to fix a wrong label or logo (ENG-2260),
 *   and so is an on-plan fail (ENG-2261).
 *
 * ENG-2267, each fail goes to its cheapest fix (`FIX_ROUTES`, ENG-2015 Part 4):
 * - Product match: a person, before any re-burn or remake. It is never a video fail.
 * - On plan: a person too. A missing hook line or a broken ban may need the plan changed (ENG-2261).
 * - Captions (with or without an offer fail): the caption step is fixed (the spoken lines that had no
 *   caption are added) and the SAME video is burned again, then checked again. No new video. At most
 *   `MAX_REBURNS` per ad, counted in the database before the burn is queued. A47 pays the re-check,
 *   staff brands in `remake` mode only, like a remake. A captions fail next to a video fail (hook, cta,
 *   brand) is still flagged: a remake would get the old caption plan and fail captions again.
 * - Caption accuracy (warn-only today): the words or timing on screen are wrong; a person looks.
 * - Hook, call to action, brand: the ENG-2049 remake (the fix is written into the plan's prompt).
 * - Offer: the brief. Length: the length asked for. Both flagged for a person.
 * - Payoff, audio, visual, feels native: warnings only, a person decides. Nothing automatic.
 * - Claims agree (fails since 28 Nov, Andre): the ad is blocked and held for a person. Never a remake.
 * Every check run keeps its failed checks and what was done (`StoredAutoResult.failed` / `action`), and
 * a fail that repeats on 3 ads of one staff brand is proposed as a brand ad lesson (`proposeLessons`).
 *
 * Guards (Ken, 12 Nov):
 * - The count lives on the original ad's row, in the database. A remake is a row in
 *   `ad_auto_check_remakes` written before the video starts; the database refuses attempt 3.
 * - A remake never gets a row of its own, so it never starts its own loop or its own check.
 * - Each row is claimed with a token (the ENG-1993 pattern) and every write matches that token.
 * - A check that errors is unknown, never failed: retried, then flagged. It never starts a remake.
 * - A spend cap per ad as well as the count. A limit hit flags the ad and raises a staff alert.
 *
 * Production gets this code before its migration: every read and write here works when the tables are
 * missing (logged, then nothing happens).
 */

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { AdPlatform, AdReview } from '@/lib/ads/ad-review'
import { AD_CHECK_IDS, type AdCheckId } from '@/lib/ads/ad-review-checks'
import type { AdCaptionBeat } from '@/lib/ads/burn-ad-captions'
import type { AdCheckData } from '@/lib/mcp/check-ad'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { AD_REVIEW_HOLD_CENTS, usageCents } from '@/lib/usage/prices'

export const AUTO_CHECK_TABLE = 'ad_auto_checks'
export const AUTO_CHECK_REMAKE_TABLE = 'ad_auto_check_remakes'

/** Andre, ENG-2016 Q30: at most 2 remakes per ad. The database refuses a 3rd as well. */
export const MAX_REMAKES = 2
/** ENG-2267: caption re-burns per ad. The same fix burned twice gives the same file. The database caps it too. */
export const MAX_REBURNS = 1
/** A check that errors is retried, then flagged. The database caps the column at 3. */
export const MAX_CHECK_ERRORS = 3
/**
 * Usage cents A47 may spend on one ad's checks and remakes (USD 20). Two remakes of a 15-second ad
 * (844 cents each) fit; a third never would. The database refuses more than this as well.
 */
export const AUTO_REMAKE_SPEND_CAP_CENTS = 2000
/** A claim older than this is taken over. The job route's maxDuration is 300 s. */
export const AUTO_CHECK_CLAIM_STALE_MS = 6 * 60 * 1000
/** How long a file may take to be ready (video, copy, captions) before a person is asked to look. */
export const AUTO_CHECK_WAIT_LIMIT_MS = 6 * 60 * 60 * 1000
export const AUTO_CHECK_ALERT = 'ad_auto_check_flagged'
/** A check whose cost was not reported counts as the check_ad hold, never 0. */
export const UNKNOWN_CHECK_COST_CENTS = AD_REVIEW_HOLD_CENTS

/**
 * Checks whose cheapest fix is a caption re-render on the same video (ENG-2015 Part 4, ENG-2267). There
 * is no separate end-card check today: the end card is burned in the caption step, so its misses show
 * up as a captions fail. Caption accuracy (ENG-2135) is here too: a remade video would drift again.
 */
export const CAPTION_FIX_CHECKS: readonly AdCheckId[] = ['captions', 'caption_match']

/**
 * ENG-2095: checks a remake can't fix, because the fix is in the brief, not the video. An offer the
 * brief and the product read never gave can't be added by remaking, so an ad whose only fails are here
 * is flagged for a person at once, and A47 spends only the check (14 Nov: 2 remakes, $17, no change).
 */
export const BRIEF_FIX_CHECKS: readonly AdCheckId[] = ['offer']

/**
 * ENG-2228: checks a remake can never pass. A remake changes only the prompt and keeps the length it was
 * asked for, so a length fail comes back every time (20 Nov: a 6 s ad, 2 remakes, about $7, no change).
 * Unlike offer, any fail here flags the ad, even next to a fixable fail: the remake would still fail.
 */
export const SAME_INPUT_CHECKS: readonly AdCheckId[] = ['length']

/**
 * ENG-2267: where each check's fail is fixed, cheapest first (ENG-2015 Part 4 table).
 * caption: burn the captions again on the same video. remake: the plan's prompt, then a new video
 * (ENG-2049). brief / length: the person's brief or the length asked for; a person is asked.
 * person: a warning today, or a check a person must look at before a re-burn or a remake.
 */
export type FixRoute = 'caption' | 'remake' | 'brief' | 'length' | 'person'

export const FIX_ROUTES: Readonly<Record<AdCheckId, FixRoute>> = {
  captions: 'caption',
  // Wrong words or timing in the captions already burned. The plan's lines at the plan's times would
  // not fix that (there is no speech timing without a local transcript), so a person looks.
  caption_match: 'person',
  hook: 'remake',
  cta: 'remake',
  brand: 'remake',
  offer: 'brief',
  length: 'length',
  payoff: 'person',
  audio: 'person',
  visual: 'person',
  // ENG-2260: a wrong label or logo. A remake keeps the same product photo, so a person looks.
  product_match: 'person',
  // ENG-2261: a missing hook line or a broken ban may need the plan changed, so a person looks.
  on_plan: 'person',
  // ENG-2262: feels native only warns, so nothing is automatic. A person decides, like payoff and visual.
  native: 'person',
  // ENG-2379: a remake would make another AI proof shot. A person replaces it with real footage.
  proof: 'person',
  // ENG-2226: two claims that disagree come from the brief or the plan, not the video. A person looks.
  claims: 'person',
}

/** What was done about a check run's fails. */
export type FailAction = 'reburn' | 'remake' | 'flagged' | 'delivered'

/**
 * ENG-2260: checks a person looks at before a re-burn or a remake. A remake keeps the same product
 * photo and only adds words to the prompt. ENG-2261: on-plan too. A missing hook line or a broken ban
 * may need the plan changed, not the video. ENG-2379: proof too: a remake is another AI demonstration,
 * and only real footage fixes it. ENG-2226: claims agree too (it fails since 28 Nov): a wrong price
 * is fixed in the brief or the plan, and a remake would say it again. Any fail here flags the ad, so it never counts as a video
 * fail and never starts a re-burn or a paid remake.
 */
export const PERSON_CHECKS: readonly AdCheckId[] = ['product_match', 'on_plan', 'proof', 'claims']

const WAIT_RETRY_MS = 60 * 1000
const ERROR_RETRY_MS = 5 * 60 * 1000
const REMAKE_FIRST_LOOK_MS = 2 * 60 * 1000
/** The caption job runs every few minutes; look again once it has had time to burn. */
const REBURN_FIRST_LOOK_MS = 3 * 60 * 1000
const PROMPT_MAX = 5000
const MISSING_TABLE_CODES = new Set(['42P01', 'PGRST205', 'PGRST204', '42703'])

/**
 * The off switch (Ken, 13 Nov). `AD_AUTO_CHECK_ENABLED`: unset or anything else is `off` (production does
 * nothing until someone turns it on); `check` checks every ad but never remakes; `remake` also remakes a
 * staff brand's failed ad. Off: make_ad and start_video add no row, so nothing can spend, and the job returns at once.
 */
export type AutoCheckMode = 'off' | 'check' | 'remake'

export function autoCheckMode(value: string | undefined = process.env.AD_AUTO_CHECK_ENABLED): AutoCheckMode {
  const mode = value?.trim().toLowerCase()
  if (mode === 'remake') return 'remake'
  if (mode === 'check') return 'check'
  return 'off'
}

export type AutoCheckStatus = 'waiting' | 'passed' | 'failed' | 'flagged' | 'video_failed'

export type StoredAutoResult = {
  text: string
  data: AdCheckData
  generationId: string
  /** 0 for the ad itself, then the remake number. */
  attempt: number
  checkedAt: string
  /** ENG-2267: the checks that failed on this run. Missing on older results. */
  failed?: AdCheckId[]
  /** ENG-2267: what was done about them. Missing while undecided, on a pass, and on older results. */
  action?: FailAction
}

export type AutoCheckRow = {
  generation_id: string
  publisher_id: string
  status: AutoCheckStatus
  current_generation_id: string
  start_input: Record<string, unknown>
  caption_beats: AdCaptionBeat[]
  platform: AdPlatform
  result: StoredAutoResult | null
  results: StoredAutoResult[]
  remakes: number
  /** ENG-2267: caption re-burns done on this ad (0 when the column is not there yet). */
  reburns: number
  check_errors: number
  spent_cents: number
  flag_reason: string | null
  claim_token: string | null
  claimed_at: string | null
  next_run_at: string
  created_at: string
  updated_at: string
}

export type RemakeRow = {
  original_generation_id: string
  attempt: number
  remake_generation_id: string | null
  input: Record<string, unknown>
  reason: { check: AdCheckId; fix: string }[]
  cost_cents: number
  created_at: string
}

export type AutoCheckPatch = Partial<Pick<AutoCheckRow,
  'status' | 'current_generation_id' | 'result' | 'results' | 'remakes' | 'reburns' | 'check_errors' | 'spent_cents'
  | 'flag_reason' | 'next_run_at'>>

/** The database, behind one seam so tests can run the loop against a fake with the same constraints. */
export interface AutoCheckStore {
  /** Waiting rows that are due and not held by a fresh claim. 'missing' when the table is not there yet. */
  due(nowIso: string, staleBeforeIso: string, limit: number): Promise<AutoCheckRow[] | 'missing' | 'error'>
  /** Takes the row when it is free or its claim is stale. Null when another run holds it. */
  claim(id: string, token: string, nowIso: string, staleBeforeIso: string): Promise<AutoCheckRow | null>
  /**
   * Writes only while this token still holds the row. 'lost': another run holds it now. 'refused': the
   * database refused the write (a limit such as remakes, spend or check errors) or did not answer.
   */
  update(id: string, token: string, patch: AutoCheckPatch, nowIso: string): Promise<'ok' | 'lost' | 'refused'>
  /** Clears the claim, only when this token holds it. */
  release(id: string, token: string): Promise<void>
  remakes(id: string): Promise<RemakeRow[]>
  /** 'exists': that attempt was already written. 'refused': the database refused it (a 3rd remake). */
  insertRemake(row: Omit<RemakeRow, 'created_at' | 'remake_generation_id'>): Promise<'ok' | 'exists' | 'refused' | 'error'>
  setRemakeGeneration(id: string, attempt: number, generationId: string): Promise<boolean>
}

/**
 * `captionsFailed`: the file is ready but its last caption burn (or re-burn) failed.
 * `captionReburns`: how many re-burns this file's caption record has been through.
 */
export type ClipState =
  | { state: 'ready'; captionsFailed?: boolean; captionReburns?: number }
  | { state: 'waiting' }
  | { state: 'failed' }

/** ENG-2267: what asking for a caption re-burn did. Mirrors `requeueAdCaptions`. */
export type ReburnStart =
  | { state: 'queued'; added: number }
  | { state: 'unchanged' }
  | { state: 'not_possible'; reason: string }
  | { state: 'busy' }

export type RemakeStart =
  | { ok: true; generationId: string }
  | { ok: false; unknown: boolean; message: string }

export type AutoCheckAlert = {
  kind: string
  dedupeKey: string
  message: string
  context: Record<string, unknown>
}

export type AutoCheckDeps = {
  /** The off switch. Left out means off. */
  mode?: AutoCheckMode
  store: AutoCheckStore
  /** Whether the file is stored and its captions are done. */
  readClip: (generationId: string) => Promise<ClipState>
  /** The whole check. Throws on any error: the loop treats that as unknown. */
  review: (publisherId: string, generationId: string, platform: AdPlatform) => Promise<AdReview>
  /** Formats the result the person reads. */
  format: (review: AdReview, chargedCents: number) => { text: string; data: AdCheckData }
  /** Whether the ad's owner is A47 staff (a staff brand). An unreadable answer must be false. */
  isStaff: (publisherId: string) => Promise<boolean>
  /** Usage cents a remake with this input would cost. Null when it cannot be priced. */
  quoteRemake: (input: Record<string, unknown>) => number | null
  /**
   * Starts the remake. The key is fixed per ad and attempt, so a resent start replays, never charges twice.
   * `originalGenerationId` is the ad being remade: the remake keeps its brand workspace (ENG-2071).
   */
  startRemake: (
    publisherId: string,
    input: Record<string, unknown>,
    usageCents: number,
    idempotencyKey: string,
    originalGenerationId: string,
  ) => Promise<RemakeStart>
  /**
   * Saves the remake's caption plan. `originalGenerationId` is the ad being remade: an ad from a plan_ad
   * plan gets that same plan's captions and end card again (ENG-2349); otherwise `beats`.
   */
  saveCaptions: (publisherId: string, generationId: string, beats: AdCaptionBeat[], originalGenerationId: string) => Promise<void>
  /**
   * ENG-2267: fixes the caption step and queues the same video to be burned again. Left out: a captions
   * fail is flagged for a person. Throws when the outcome is unknown: the loop flags, never retries.
   */
  reburnCaptions?: (publisherId: string, generationId: string) => Promise<ReburnStart>
  /**
   * ENG-2267: a staff brand's fail was recorded; propose a brand ad lesson when a check now fails on
   * enough of that brand's ads. Best effort: a failure here is logged and changes nothing else.
   */
  proposeLessons?: (ad: { generationId: string; publisherId: string; failed: AdCheckId[] }) => Promise<void>
  alert: (alert: AutoCheckAlert) => Promise<void>
  now?: () => number
  newToken?: () => string
}

export type AutoCheckOutcome =
  | 'off'
  | 'busy'
  | 'waiting'
  | 'passed'
  | 'failed'
  | 'flagged'
  | 'video_failed'
  | 'remade'
  | 'reburned'
  | 'retry'
  | 'lost_claim'

export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code && MISSING_TABLE_CODES.has(error.code)) return true
  return /does not exist|could not find the table/i.test(error.message ?? '')
}

/** The checks that failed. Warnings and skipped checks never count. */
export function failingChecks(review: AdReview): AdCheckId[] {
  return AD_CHECK_IDS.filter((id) => {
    const check = review.checks[id]
    // A result made before a check existed (ENG-2135) has no entry for it: that is not a fail.
    if (!check) return false
    return check.status !== 'skipped' && check.status !== 'warn' && check.pass === false
  })
}

export function remakeIdempotencyKey(originalId: string, attempt: number): string {
  return `ad-auto-remake.${originalId}.${attempt}`
}

/**
 * The fix goes into the inputs before the remake (ENG-2015 Part 4). make_ad sends one prompt for the
 * whole ad, so the fix is written into that prompt. Earlier fixes stay in, so a remake keeps them.
 */
export function inputWithFix(
  input: Record<string, unknown>,
  attempt: number,
  fixes: readonly { check: AdCheckId; fix: string }[],
): Record<string, unknown> {
  const prompt = typeof input.prompt === 'string' ? input.prompt : ''
  const lines = fixes.map((item) => `${item.check}: ${item.fix.replace(/\s+/g, ' ').trim()}`)
  const note = `\n\nFix from the ad check (remake ${attempt}): ${lines.join('; ')}`.slice(0, 1200)
  const base = prompt.slice(0, Math.max(0, PROMPT_MAX - note.length))
  return { ...input, prompt: `${base}${note}` }
}

function reasonFor(review: AdReview, ids: readonly AdCheckId[]): { check: AdCheckId; fix: string }[] {
  return ids.map((id) => ({ check: id, fix: (review.checks[id].reason ?? '').slice(0, 400) }))
}

function costCents(review: AdReview): number {
  if (review.costUsd == null) return UNKNOWN_CHECK_COST_CENTS
  // The same 2.25x usage markup as every charge (`USAGE_MARKUP` in prices.ts).
  return usageCents(review.costUsd)
}

/** A write the database refused. The ad is flagged and its claim is kept, so it is not retried every minute. */
class RefusedWrite extends Error {}

async function put(deps: AutoCheckDeps, id: string, token: string, patch: AutoCheckPatch, nowIso: string): Promise<boolean> {
  const written = await deps.store.update(id, token, patch, nowIso)
  if (written === 'refused') throw new RefusedWrite(Object.keys(patch).join(', '))
  return written === 'ok'
}

async function alertStaff(deps: AutoCheckDeps, row: AutoCheckRow, reason: string, patch: AutoCheckPatch): Promise<void> {
  try {
    await deps.alert({
      kind: AUTO_CHECK_ALERT,
      dedupeKey: row.generation_id,
      message: `ad ${row.generation_id} needs a person: ${reason}`,
      context: {
        generationId: row.generation_id,
        publisherId: row.publisher_id,
        currentGenerationId: patch.current_generation_id ?? row.current_generation_id,
        remakes: patch.remakes ?? row.remakes,
        spentCents: patch.spent_cents ?? row.spent_cents,
        results: (patch.results ?? row.results).map((item) => ({
          generationId: item.generationId,
          attempt: item.attempt,
          overall: item.data.overall,
          text: item.text,
        })),
      },
    })
  } catch {
    console.error('[ads/auto-check] staff alert failed', row.generation_id)
  }
}

async function flag(
  deps: AutoCheckDeps,
  row: AutoCheckRow,
  token: string,
  reason: string,
  patch: AutoCheckPatch,
  nowIso: string,
): Promise<AutoCheckOutcome> {
  const saved = await put(deps, row.generation_id, token, { ...patch, status: 'flagged', flag_reason: reason.slice(0, 500) }, nowIso)
  if (!saved) return 'lost_claim'
  await alertStaff(deps, row, reason, patch)
  return 'flagged'
}

/** Starts (or resumes) the remake a row was written for. The same key on a resume replays the first start. */
async function startWrittenRemake(
  deps: AutoCheckDeps,
  row: AutoCheckRow,
  token: string,
  remake: Pick<RemakeRow, 'attempt' | 'input' | 'cost_cents'>,
  nowMs: number,
): Promise<AutoCheckOutcome> {
  const nowIso = new Date(nowMs).toISOString()
  const started = await deps.startRemake(
    row.publisher_id,
    remake.input,
    remake.cost_cents,
    remakeIdempotencyKey(row.generation_id, remake.attempt),
    row.generation_id,
  )
  if (!started.ok) {
    // An unknown start is never retried blindly or refunded here: a person looks (critical invariants).
    return flag(deps, row, token, started.unknown
      ? `remake ${remake.attempt} may or may not have started: ${started.message}`
      : `remake ${remake.attempt} did not start: ${started.message}`, {}, nowIso)
  }
  const linked = await deps.store.setRemakeGeneration(row.generation_id, remake.attempt, started.generationId)
  if (!linked) {
    return flag(deps, row, token, `remake ${remake.attempt} started (${started.generationId}) but was not linked to the ad`, {}, nowIso)
  }
  const saved = await put(deps, row.generation_id, token, {
    status: 'waiting',
    current_generation_id: started.generationId,
    check_errors: 0,
    next_run_at: new Date(nowMs + REMAKE_FIRST_LOOK_MS).toISOString(),
  }, nowIso)
  if (!saved) return 'lost_claim'
  try {
    await deps.saveCaptions(row.publisher_id, started.generationId, row.caption_beats, row.generation_id)
  } catch {
    console.error('[ads/auto-check] remake caption plan was not saved', started.generationId)
  }
  return 'remade'
}

/**
 * ENG-2267: a fail only the caption step can fix. The count goes into the database first (it refuses a
 * 2nd), then the same video is queued to be burned again. Any answer but `queued` flags the ad; an
 * unknown one is never retried here.
 */
async function reburnOrFlag(
  deps: AutoCheckDeps,
  row: AutoCheckRow,
  token: string,
  captionFails: AdCheckId[],
  patch: AutoCheckPatch,
  nowMs: number,
): Promise<AutoCheckOutcome> {
  const nowIso = new Date(nowMs).toISOString()
  const failed = captionFails.join(', ')
  if (!deps.reburnCaptions) {
    return flag(deps, row, token, `${failed} failed: the captions need burning again, and that is not switched on here`, patch, nowIso)
  }
  if (row.reburns >= MAX_REBURNS) {
    return flag(deps, row, token, `${failed} still failing after the captions were burned again`, patch, nowIso)
  }
  const spent = patch.spent_cents ?? row.spent_cents
  if (spent + UNKNOWN_CHECK_COST_CENTS > AUTO_REMAKE_SPEND_CAP_CENTS) {
    return flag(deps, row, token, `spend cap reached: no room for the check after a caption re-burn`, patch, nowIso)
  }
  const counted = await put(deps, row.generation_id, token, {
    ...patch,
    reburns: row.reburns + 1,
    next_run_at: new Date(nowMs + REBURN_FIRST_LOOK_MS).toISOString(),
  }, nowIso)
  if (!counted) return 'lost_claim'
  let started: ReburnStart
  try {
    started = await deps.reburnCaptions(row.publisher_id, row.current_generation_id)
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 200) : 'unknown error'
    return flag(deps, row, token, `the caption re-burn may or may not have been queued: ${message}`, {}, nowIso)
  }
  switch (started.state) {
    case 'queued':
      return 'reburned'
    case 'unchanged':
      return flag(deps, row, token, `${failed} failed, and burning the captions again would change nothing (no spoken line is left without a caption)`, {}, nowIso)
    case 'not_possible':
      return flag(deps, row, token, `${failed} failed, and the captions cannot be burned again: ${started.reason}`, {}, nowIso)
    case 'busy':
      return flag(deps, row, token, `${failed} failed, and the captions were busy, so they were not burned again`, {}, nowIso)
    default: {
      const unreachable: never = started
      return unreachable
    }
  }
}

async function remakeOrFlag(
  deps: AutoCheckDeps,
  row: AutoCheckRow,
  token: string,
  review: AdReview,
  failing: AdCheckId[],
  patch: AutoCheckPatch,
  nowMs: number,
): Promise<AutoCheckOutcome> {
  const nowIso = new Date(nowMs).toISOString()
  const remakes = row.remakes
  const spent = patch.spent_cents ?? row.spent_cents
  const sameInputFails = failing.filter((id) => SAME_INPUT_CHECKS.includes(id))
  if (sameInputFails.length > 0) {
    return flag(deps, row, token, `${sameInputFails.join(', ')} failed: a remake keeps the same length, so it would fail again; change the length asked for, not the video`, patch, nowIso)
  }
  const personFails = failing.filter((id) => PERSON_CHECKS.includes(id))
  if (personFails.length > 0) {
    return flag(deps, row, token, `${personFails.join(', ')} failed: a person checks it before anything is remade`, patch, nowIso)
  }
  const captionFails = failing.filter((id) => CAPTION_FIX_CHECKS.includes(id))
  // What only a new video can fix. Captions are burned in the caption step, an offer is in the brief,
  // and a person check is never a video fail.
  const videoFails = failing.filter((id) => !CAPTION_FIX_CHECKS.includes(id) && !BRIEF_FIX_CHECKS.includes(id) && !PERSON_CHECKS.includes(id))
  if (captionFails.length > 0 && videoFails.length > 0) {
    // A remake gets the old caption plan, so its captions would fail again. A person picks the fix.
    return flag(deps, row, token, `${captionFails.join(', ')} and ${videoFails.join(', ')} failed: the captions need burning again and the video needs a remake; a person decides`, patch, nowIso)
  }
  if (captionFails.includes('caption_match')) {
    return flag(deps, row, token, 'caption accuracy failed: the captions show other words than the speech, or at the wrong time; a person fixes them', patch, nowIso)
  }
  if (captionFails.length > 0) {
    return reburnOrFlag(deps, row, token, captionFails, patch, nowMs)
  }
  if (videoFails.length === 0) {
    return flag(deps, row, token, `${failing.join(', ')} failed: a remake can't add an offer the brief does not give; fix the brief or product page, not the video`, patch, nowIso)
  }
  if (remakes >= MAX_REMAKES) {
    return flag(deps, row, token, `still failing after ${MAX_REMAKES} remakes`, patch, nowIso)
  }
  const attempt = remakes + 1
  // A brief-level fix never goes into the video prompt: it would ask the model to invent an offer.
  const reason = reasonFor(review, videoFails)
  // Every remake builds on the latest inputs, so an earlier fix is kept.
  const previous = (await deps.store.remakes(row.generation_id)).sort((a, b) => b.attempt - a.attempt)[0]
  const input = inputWithFix(previous?.input ?? row.start_input, attempt, reason)
  const cost = deps.quoteRemake(input)
  if (cost == null) return flag(deps, row, token, `remake ${attempt} could not be priced`, patch, nowIso)
  if (spent + cost > AUTO_REMAKE_SPEND_CAP_CENTS) {
    return flag(deps, row, token, `spend cap reached: ${spent} + ${cost} cents is over ${AUTO_REMAKE_SPEND_CAP_CENTS}`, patch, nowIso)
  }
  const written = await deps.store.insertRemake({
    original_generation_id: row.generation_id,
    attempt,
    input,
    reason,
    cost_cents: cost,
  })
  if (written === 'refused') return flag(deps, row, token, `the database refused remake ${attempt}`, patch, nowIso)
  if (written === 'error') {
    const saved = await put(deps, row.generation_id, token, {
      ...patch,
      next_run_at: new Date(nowMs + ERROR_RETRY_MS).toISOString(),
    }, nowIso)
    return saved ? 'retry' : 'lost_claim'
  }
  if (written === 'exists') {
    // That attempt is already written, but this run expected to write it: the count and the rows disagree.
    // Nothing starts; a person looks.
    return flag(deps, row, token, `remake ${attempt} was already written; the count and the remakes disagree`, patch, nowIso)
  }
  const counted = await put(deps, row.generation_id, token, {
    ...patch,
    remakes: attempt,
    spent_cents: spent + cost,
  }, nowIso)
  if (!counted) return 'lost_claim'
  return startWrittenRemake(deps, { ...row, ...patch, remakes: attempt, spent_cents: spent + cost } as AutoCheckRow, token, { attempt, input, cost_cents: cost }, nowMs)
}

async function runClaimed(deps: AutoCheckDeps, row: AutoCheckRow, token: string, nowMs: number): Promise<AutoCheckOutcome> {
  const nowIso = new Date(nowMs).toISOString()

  // A restart after a remake row was written but before its video was linked: finish that remake.
  const written = await deps.store.remakes(row.generation_id)
  const unlinked = written.find((remake) => !remake.remake_generation_id)
  if (unlinked && deps.mode !== 'remake') {
    return flag(deps, row, token, `remake ${unlinked.attempt} was written but not started, and remakes are switched off`, {}, nowIso)
  }
  if (unlinked) {
    if (row.remakes < unlinked.attempt) {
      const spent = row.spent_cents + unlinked.cost_cents
      if (spent > AUTO_REMAKE_SPEND_CAP_CENTS) {
        return flag(deps, row, token, `spend cap reached before remake ${unlinked.attempt} started`, {}, nowIso)
      }
      const counted = await put(deps, row.generation_id, token, { remakes: unlinked.attempt, spent_cents: spent }, nowIso)
      if (!counted) return 'lost_claim'
      row = { ...row, remakes: unlinked.attempt, spent_cents: spent }
    }
    return startWrittenRemake(deps, row, token, unlinked, nowMs)
  }
  // The count is never below the remakes written. A restart after the remake was linked but before the
  // ad pointed at it: point at it now.
  const latest = [...written].sort((a, b) => b.attempt - a.attempt)[0]
  const remakes = Math.max(row.remakes, latest?.attempt ?? 0)
  const current = latest?.remake_generation_id ?? row.current_generation_id
  if (remakes !== row.remakes || current !== row.current_generation_id) {
    const pointed = await put(deps, row.generation_id, token, { current_generation_id: current, remakes }, nowIso)
    if (!pointed) return 'lost_claim'
    row = { ...row, current_generation_id: current, remakes }
  }

  const clip = await deps.readClip(row.current_generation_id)
  if (clip.state === 'failed') {
    if (row.current_generation_id === row.generation_id) {
      // The ad itself did not come: the video route refunds it. Nothing to check.
      const saved = await put(deps, row.generation_id, token, { status: 'video_failed' }, nowIso)
      return saved ? 'video_failed' : 'lost_claim'
    }
    return flag(deps, row, token, `remake ${row.remakes} did not produce a video`, {}, nowIso)
  }
  if (clip.state === 'waiting') {
    const since = written.find((remake) => remake.remake_generation_id === row.current_generation_id)?.created_at ?? row.created_at
    if (nowMs - new Date(since).getTime() > AUTO_CHECK_WAIT_LIMIT_MS) {
      return flag(deps, row, token, 'the video was not ready to check after 6 hours', {}, nowIso)
    }
    const saved = await put(deps, row.generation_id, token, {
      next_run_at: new Date(nowMs + WAIT_RETRY_MS).toISOString(),
    }, nowIso)
    return saved ? 'waiting' : 'lost_claim'
  }

  // ENG-2267: this same file was sent for a re-burn. If the burn failed, or the re-burn was counted but
  // never reached the video (a crash in between), checking it again would only fail again: no check.
  if (row.reburns > 0 && row.result?.generationId === row.current_generation_id) {
    if (clip.captionsFailed) {
      return flag(deps, row, token, 'the caption re-burn failed; the video keeps its first captions', {}, nowIso)
    }
    if ((clip.captionReburns ?? 0) < row.reburns) {
      return flag(deps, row, token, 'a caption re-burn was counted but never queued on the video', {}, nowIso)
    }
  }

  let review: AdReview
  try {
    review = await deps.review(row.publisher_id, row.current_generation_id, row.platform)
  } catch (error) {
    // Unknown, never failed: no remake. Retried, then flagged.
    const errors = row.check_errors + 1
    const message = error instanceof Error ? error.message : 'unknown error'
    if (errors >= MAX_CHECK_ERRORS) {
      return flag(deps, row, token, `the check could not run ${errors} times: ${message}`, { check_errors: errors }, nowIso)
    }
    const saved = await put(deps, row.generation_id, token, {
      check_errors: errors,
      next_run_at: new Date(nowMs + ERROR_RETRY_MS).toISOString(),
    }, nowIso)
    return saved ? 'retry' : 'lost_claim'
  }

  const formatted = deps.format(review, 0)
  const result: StoredAutoResult = {
    text: formatted.text,
    data: formatted.data,
    generationId: row.current_generation_id,
    attempt: row.remakes,
    checkedAt: nowIso,
  }
  const failing = failingChecks(review)
  if (failing.length > 0) result.failed = failing
  const patch: AutoCheckPatch = {
    result,
    results: [...row.results, result],
    check_errors: 0,
    spent_cents: Math.min(AUTO_REMAKE_SPEND_CAP_CENTS, row.spent_cents + costCents(review)),
  }
  if (review.overall === 'pass' || failing.length === 0) {
    const saved = await put(deps, row.generation_id, token, { ...patch, status: 'passed' }, nowIso)
    return saved ? 'passed' : 'lost_claim'
  }
  // A customer's ad is never remade: it is delivered with the result and its fixes.
  const staff = await deps.isStaff(row.publisher_id).catch(() => false)
  let outcome: AutoCheckOutcome
  if (!staff) {
    const saved = await put(deps, row.generation_id, token, { ...patch, status: 'failed' }, nowIso)
    outcome = saved ? 'failed' : 'lost_claim'
  } else if (deps.mode !== 'remake') {
    outcome = await flag(deps, row, token, 'failed, and remakes are switched off (AD_AUTO_CHECK_ENABLED is not remake)', patch, nowIso)
  } else {
    outcome = await remakeOrFlag(deps, row, token, review, failing, patch, nowMs)
  }
  await recordAction(deps, row, token, result, outcome, staff)
  return outcome
}

function failAction(outcome: AutoCheckOutcome): FailAction | null {
  switch (outcome) {
    case 'failed': return 'delivered'
    case 'reburned': return 'reburn'
    case 'remade': return 'remake'
    case 'flagged': return 'flagged'
    // Another run holds the row, or the step will run again: that run records it.
    default: return null
  }
}

/**
 * ENG-2267: writes what was done onto this run's result (the claim is still held), then, for a staff
 * brand, asks for a lesson. Best effort: nothing here changes what the loop already did.
 */
async function recordAction(
  deps: AutoCheckDeps,
  row: AutoCheckRow,
  token: string,
  result: StoredAutoResult,
  outcome: AutoCheckOutcome,
  staff: boolean,
): Promise<void> {
  const action = failAction(outcome)
  if (!action || !result.failed) return
  const done: StoredAutoResult = { ...result, action }
  const nowIso = new Date(deps.now?.() ?? Date.now()).toISOString()
  const written = await deps.store.update(row.generation_id, token, { result: done, results: [...row.results, done] }, nowIso)
    .catch(() => 'refused' as const)
  if (written !== 'ok') console.error('[ads/auto-check] action not recorded', row.generation_id, written)
  if (!staff || !deps.proposeLessons) return
  try {
    await deps.proposeLessons({ generationId: row.generation_id, publisherId: row.publisher_id, failed: result.failed })
  } catch (error) {
    console.error('[ads/auto-check] lesson not proposed', row.generation_id, error instanceof Error ? error.message : 'unknown')
  }
}

/** One step for one ad: claim it, do what is due, release it. */
export async function runAutoCheck(deps: AutoCheckDeps, generationId: string): Promise<AutoCheckOutcome> {
  if ((deps.mode ?? 'off') === 'off') return 'off'
  const nowMs = deps.now?.() ?? Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const staleBefore = new Date(nowMs - AUTO_CHECK_CLAIM_STALE_MS).toISOString()
  const token = deps.newToken?.() ?? randomUUID()
  const row = await deps.store.claim(generationId, token, nowIso, staleBefore)
  if (!row) return 'busy'
  if (row.status !== 'waiting') {
    await deps.store.release(generationId, token)
    return row.status === 'video_failed' ? 'video_failed' : row.status
  }
  let keepClaim = false
  try {
    return await runClaimed(deps, row, token, nowMs)
  } catch (error) {
    if (!(error instanceof RefusedWrite)) throw error
    // The database refused a write. Flag with nothing but the status and reason, alert, and keep the
    // claim: the row is not picked up again every minute, and nothing more is checked, started or spent.
    keepClaim = true
    const reason = `the database refused a write (${error.message}); stopped for a person`
    await deps.store.update(generationId, token, { status: 'flagged', flag_reason: reason }, nowIso).catch(() => 'refused')
    await alertStaff(deps, row, reason, {})
    return 'flagged'
  } finally {
    if (!keepClaim) await deps.store.release(generationId, token)
  }
}

/** The job: a few due ads per run. Returns what happened to each. */
export async function runDueAutoChecks(deps: AutoCheckDeps, limit = 2): Promise<AutoCheckOutcome[] | 'off' | 'missing' | 'error'> {
  if ((deps.mode ?? 'off') === 'off') return 'off'
  const nowMs = deps.now?.() ?? Date.now()
  const due = await deps.store.due(
    new Date(nowMs).toISOString(),
    new Date(nowMs - AUTO_CHECK_CLAIM_STALE_MS).toISOString(),
    limit,
  )
  if (due === 'missing' || due === 'error') return due
  const outcomes: AutoCheckOutcome[] = []
  for (const row of due) outcomes.push(await runAutoCheck(deps, row.generation_id))
  return outcomes
}

// ---------------------------------------------------------------------------------------------------
// make_ad and start_video with a planId (ENG-2349): add the row. Best effort: a missing table never stops the ad.

export function autoCheckStartInput(input: McpVideoStartInput): Record<string, unknown> {
  const { confirmedUsageCents: _cents, idempotencyKey: _key, ...rest } = input
  return rest as Record<string, unknown>
}

export async function enqueueAutoCheck(
  client: SupabaseClient,
  ad: { generationId: string; publisherId: string; startInput: Record<string, unknown>; beats: AdCaptionBeat[] },
): Promise<boolean> {
  try {
    const { error } = await client.from(AUTO_CHECK_TABLE).upsert({
      generation_id: ad.generationId,
      publisher_id: ad.publisherId,
      current_generation_id: ad.generationId,
      start_input: ad.startInput,
      caption_beats: ad.beats,
    }, { onConflict: 'generation_id', ignoreDuplicates: true })
    if (error) {
      console.error('[ads/auto-check] not queued', ad.generationId, isMissingTable(error) ? 'table missing' : error.message)
      return false
    }
    return true
  } catch (error) {
    console.error('[ads/auto-check] not queued', ad.generationId, error instanceof Error ? error.message : 'unknown')
    return false
  }
}

export const AUTO_CHECK_QUEUED_NOTE = 'Each ad is checked automatically once it is ready, at no charge. get_generation_link shows the result.'
/** ENG-2349: the same note for the one ad start_video starts from a plan. */
export const AUTO_CHECK_QUEUED_ONE_NOTE = 'This ad is checked automatically once it is ready, at no charge. get_generation_link shows the result.'

// ---------------------------------------------------------------------------------------------------
// Readers: get_generation_link (the ad, its remakes, and resize_ad copies). Missing table → no line.

type ReadRow = Pick<AutoCheckRow, 'generation_id' | 'status' | 'current_generation_id' | 'result' | 'remakes' | 'flag_reason'>
const READ_COLUMNS = 'generation_id, status, current_generation_id, result, remakes, flag_reason'

function asReadRow(data: unknown): ReadRow | null {
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  if (typeof row.generation_id !== 'string' || typeof row.status !== 'string') return null
  const result = row.result && typeof row.result === 'object' && typeof (row.result as StoredAutoResult).text === 'string'
    ? row.result as StoredAutoResult
    : null
  return {
    generation_id: row.generation_id,
    status: row.status as AutoCheckStatus,
    current_generation_id: typeof row.current_generation_id === 'string' ? row.current_generation_id : row.generation_id,
    result,
    remakes: typeof row.remakes === 'number' ? row.remakes : 0,
    flag_reason: typeof row.flag_reason === 'string' ? row.flag_reason : null,
  }
}

async function rowFor(client: SupabaseClient, generationId: string): Promise<ReadRow | null | 'missing'> {
  const own = await client.from(AUTO_CHECK_TABLE).select(READ_COLUMNS)
    .or(`generation_id.eq.${generationId},current_generation_id.eq.${generationId}`)
    .limit(1)
    .maybeSingle()
  if (own.error) return isMissingTable(own.error) ? 'missing' : null
  const found = asReadRow(own.data)
  if (found) return found
  const remake = await client.from(AUTO_CHECK_REMAKE_TABLE).select('original_generation_id')
    .eq('remake_generation_id', generationId)
    .maybeSingle()
  if (remake.error || !remake.data) return null
  const originalId = (remake.data as { original_generation_id?: unknown }).original_generation_id
  if (typeof originalId !== 'string') return null
  const original = await client.from(AUTO_CHECK_TABLE).select(READ_COLUMNS).eq('generation_id', originalId).maybeSingle()
  return original.error ? null : asReadRow(original.data)
}

export function autoCheckLine(row: ReadRow, viewedId: string, carried: boolean): string | null {
  if (row.status === 'video_failed') return null
  const from = carried ? ' (carried over from the original ad; this copy was not checked again)' : ''
  const head = `Ad check, automatic, no charge${from}:`
  const latest = row.current_generation_id !== viewedId && !carried && row.remakes > 0
    ? `\nThe latest version is ${row.current_generation_id}.`
    : ''
  switch (row.status) {
    case 'waiting':
      if (!row.result) return `${head} it runs once the ad is ready.`
      // ENG-2267: the same file is checked again after its captions are burned again.
      if (row.result.generationId === row.current_generation_id) {
        return `${head} the captions did not pass, so they are being burned again on the same video, then checked again.\n${row.result.text}${latest}`
      }
      return `${head} the last version did not pass, so it is being remade (remake ${row.remakes} of ${MAX_REMAKES}).\n${row.result.text}${latest}`
    case 'passed':
    case 'failed':
      return row.result ? `${head}\n${row.result.text}${latest}` : null
    case 'flagged':
      return `${head}\n${row.result?.text ?? 'The check could not finish.'}\nA person at A47 will look at this ad.${latest}`
    default:
      return null
  }
}

/**
 * The line `get_generation_link` adds for a video. A `resize_ad` copy is found through its
 * `parent_video_id` and shows the original's result: it is never checked or charged again.
 */
export async function autoCheckLineFor(client: SupabaseClient, publisherId: string, generationId: string): Promise<string | null> {
  try {
    let id = generationId
    for (let hop = 0; hop < 3; hop += 1) {
      const row = await rowFor(client, id)
      if (row === 'missing') return null
      if (row) return autoCheckLine(row, generationId, hop > 0)
      const parent = await client.from('ai_video_generations').select('parent_video_id')
        .eq('id', id)
        .eq('publisher_id', publisherId)
        .maybeSingle()
      const next = (parent.data as { parent_video_id?: unknown } | null)?.parent_video_id
      if (parent.error || typeof next !== 'string' || next === id) return null
      id = next
    }
    return null
  } catch (error) {
    console.error('[ads/auto-check] result read failed', generationId, error instanceof Error ? error.message : 'unknown')
    return null
  }
}

// ---------------------------------------------------------------------------------------------------
// The Supabase store. Every write after the claim matches the claim token.

function asAutoRow(data: unknown): AutoCheckRow | null {
  if (!data || typeof data !== 'object') return null
  const row = data as AutoCheckRow
  if (typeof row.generation_id !== 'string') return null
  return {
    ...row,
    caption_beats: Array.isArray(row.caption_beats) ? row.caption_beats : [],
    results: Array.isArray(row.results) ? row.results : [],
    reburns: typeof row.reburns === 'number' ? row.reburns : 0,
  }
}

export function supabaseAutoCheckStore(client: SupabaseClient): AutoCheckStore {
  const table = () => client.from(AUTO_CHECK_TABLE)
  const remakes = () => client.from(AUTO_CHECK_REMAKE_TABLE)
  return {
    async due(nowIso, staleBeforeIso, limit) {
      const { data, error } = await table().select('*')
        .eq('status', 'waiting')
        .lte('next_run_at', nowIso)
        .or(`claim_token.is.null,claimed_at.lt.${staleBeforeIso}`)
        .order('next_run_at', { ascending: true })
        .limit(limit)
      if (error) return isMissingTable(error) ? 'missing' : 'error'
      return (data ?? []).map(asAutoRow).filter((row): row is AutoCheckRow => row !== null)
    },
    async claim(id, token, nowIso, staleBeforeIso) {
      const { data, error } = await table()
        .update({ claim_token: token, claimed_at: nowIso })
        .eq('generation_id', id)
        .or(`claim_token.is.null,claimed_at.lt.${staleBeforeIso}`)
        .select('*')
        .maybeSingle()
      if (error) return null
      return asAutoRow(data)
    },
    async update(id, token, patch, nowIso) {
      const { data, error } = await table()
        .update({ ...patch, updated_at: nowIso })
        .eq('generation_id', id)
        .eq('claim_token', token)
        .select('generation_id')
        .maybeSingle()
      if (error) {
        // A limit (check constraint) or no answer: never treated as a lost claim, which would retry.
        console.error('[ads/auto-check] write refused', id, error.code, error.message)
        return 'refused'
      }
      return data ? 'ok' : 'lost'
    },
    async release(id, token) {
      await table().update({ claim_token: null, claimed_at: null }).eq('generation_id', id).eq('claim_token', token)
    },
    async remakes(id) {
      const { data, error } = await remakes().select('*').eq('original_generation_id', id).order('attempt')
      if (error) return []
      return (data ?? []) as RemakeRow[]
    },
    async insertRemake(row) {
      const { error } = await remakes().insert(row)
      if (!error) return 'ok'
      if (error.code === '23505') return 'exists'
      if (error.code === '23514') return 'refused'
      console.error('[ads/auto-check] remake row not written', row.original_generation_id, error.message)
      return 'error'
    },
    async setRemakeGeneration(id, attempt, generationId) {
      const { data, error } = await remakes()
        .update({ remake_generation_id: generationId })
        .eq('original_generation_id', id)
        .eq('attempt', attempt)
        .is('remake_generation_id', null)
        .select('attempt')
        .maybeSingle()
      return !error && Boolean(data)
    },
  }
}
