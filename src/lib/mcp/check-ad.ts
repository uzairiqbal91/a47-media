import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import {
  AD_REVIEW_LEDGER_OPERATION,
  AD_REVIEW_NO_SOUND,
  AdReviewUnreadable,
  reviewAdVideo,
  reviewCheck,
  reviewCheckIds,
  reviewReelVideo,
  type AdPlatform,
  type AdReview,
  type AdReviewBrand,
  type AnyAdReview,
  type AnyCheckId,
} from '@/lib/ads/ad-review'
import { loadAdReviewBrand } from '@/lib/ads/ad-review-brand'
import { loadReviewPlan } from '@/lib/ads/ad-review-plan'
import { loadProductPhotos, NO_PRODUCT_PHOTOS, type LoadedProductPhotos } from '@/lib/ads/ad-review-product'
import type { AdReviewPlan } from '@/lib/ads/ad-review-trace'
import { recordCheckRun } from '@/lib/ads/record-check-run'
import { AD_MODES, type AdMode } from '@/lib/ads/ad-templates'
import { isAllowedClientVideoDownloadUrl } from '@/lib/ai/ai-video-providers'
import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { LINK_NOT_READY, LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { downloadBoundedVideo, writeStreamCapped } from '@/lib/net/download-bounded-video'
import { reelModeRefusal } from '@/lib/mcp/reel-mode'
import { assertToolAllowed, mcpToolActorForPublisher, type McpToolActor } from '@/lib/mcp/tool-access'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { createServiceClient } from '@/lib/supabase/server'
import { AD_REVIEW_HOLD_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { fullyDecodePath, ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'
import { checkGuestWorkspace } from '@/lib/workspace/guest-own-account'

export { fullyDecodePath, ownedStoragePath } from '@/lib/storage/owned-storage-path'

const VIDEO_BUCKET = 'ai_videos'
const DOWNLOAD_CAP_BYTES = 80 * 1024 * 1024
export const QUOTE_TTL_MS = 15 * 60 * 1000
/** The settle row's description: a finished check gives back what it did not use (ENG-2055 replays it). */
export const CHECK_AD_SETTLE_DESCRIPTION = 'Ad check unused usage'
export const CHECK_AD_QUOTE_TABLE = 'check_ad_quotes'
const MISSING_QUOTE = 'Pass the quoteId from the quote. A number by itself does not start the check.'
const MISMATCHED_QUOTE = 'That quote does not match this ad.'
const EXPIRED_QUOTE = 'That quote expired. Ask for a new quote.'
const REUSED_QUOTE = 'That quote was already used. Ask for a new quote.'
const FOREIGN_FILE = 'That video is not in this account.'
const NOT_CHARGED = 'The usage charge did not go through, so nothing was used and this was not checked. Try again with the same quoteId.'
const CHARGE_UNKNOWN = 'We could not tell whether the usage charge went through, so this was not checked. Try again with the same quoteId: it is never charged twice.'
const TOO_MANY_TRIES = 'That quote was tried too many times. Ask for a new quote.'
export const CHECK_AD_ID_NOT_FOUND = 'Not found. This account has no video with that id. Pass mediaId with the id from make_ad, start_video or list_library_links.'
/** Charge ids one quote may use. A refunded attempt keeps its id for good, so a retry after a refund moves on to the next. */
export const MAX_CHARGE_ATTEMPTS = 5
export const CHECK_AD_UNKNOWN_CHARGE_ALERT = 'check_ad_unknown_charge'

const CHECK_NAMES: Record<AnyCheckId, string> = {
  brand: 'brand',
  hook: 'hook',
  offer: 'offer',
  cta: 'call to action',
  length: 'length',
  captions: 'captions',
  payoff: 'payoff',
  audio: 'audio quality',
  visual: 'visual quality',
  caption_match: 'caption accuracy',
  product_match: 'product match',
  on_plan: 'on plan',
  native: 'feels native',
  proof: 'proof shot',
  claims: 'claims agree',
  promise: 'promise',
  pacing: 'pacing',
  send: 'send line',
  loop: 'loop',
}

export const checkAdInputSchema = z.object({
  adId: z.uuid().optional(),
  mediaId: z.uuid().optional(),
  platform: z.enum(['tiktok', 'reels', 'shorts', 'meta_feed']).optional(),
  /** ENG-2037 — `ad` (default) checks a paid ad; `reel` (staff only) checks an organic Reel. */
  mode: z.enum(AD_MODES).optional(),
  confirmedUsageCents: z.number().int().min(0).max(1_000_000).optional(),
  quoteId: z.uuid().optional(),
})

export type CheckAdInput = z.infer<typeof checkAdInputSchema>

export type CheckAdResult = {
  text: string
  error?: boolean
  /** Same checks as the summary. The text the person reads does not include this. */
  structured?: AdCheckData
}

export type OwnedClip = {
  source: 'media' | 'ad'
  id: string
  workspaceId: string | null
  /** The key owner. Storage paths for a media row must sit under this id. */
  publisherId: string
  storagePath: string | null
  videoUrl: string | null
  /** The provider URL stored on the generation row, when this clip is one. */
  providerVideoUrl: string | null
  /** Set only when an external URL is exactly the caller's own generation URL. */
  trustedExternalUrl: string | null
  status: string
}

type CheckAdOptions = {
  client?: SupabaseClient
  /** The caller's role. Looked up when omitted. The handler passes the actor it already checked. */
  actor?: McpToolActor
  review?: typeof reviewAdVideo
  /** ENG-2037 — the Reel check, for `mode: 'reel'`. Tests inject it. */
  reviewReel?: typeof reviewReelVideo
  loadBrand?: (client: SupabaseClient, workspaceId: string) => Promise<AdReviewBrand>
  prepareVideo?: (clip: OwnedClip) => Promise<{ path: string; cleanup: () => Promise<void> }>
  /** ENG-2260 — the product photos for a clip. Tests inject it. */
  loadPhotos?: (client: SupabaseClient, clip: OwnedClip) => Promise<LoadedProductPhotos>
  /** ENG-2261 — the saved plan for a clip, with the brand's lessons and bans. Tests inject it. */
  loadPlan?: (client: SupabaseClient, clip: OwnedClip, workspaceId: string | null) => Promise<AdReviewPlan | null>
  createId?: () => string
  now?: () => number
}

type QuoteBinding = {
  publisherId: string
  clipId: string
  clipKind: 'media' | 'ad'
  clipPath: string
  platform: AdPlatform
}

type QuoteState = 'quoted' | 'claimed' | 'done'

type QuoteRow = {
  quote_id: string
  publisher_id: string
  clip_kind: 'media' | 'ad'
  clip_id: string
  clip_path: string
  platform: AdPlatform
  cents: number
  expires_at: string
  state: QuoteState
  result_text: string | null
}

/**
 * ENG-2037 — the stored quote key for a clip in a mode. Ad mode keeps the plain path, so quotes made
 * before Reel mode still match. A Reel quote carries a `#reel` suffix, so a quote for one mode never
 * runs the other. The key is only compared, never used to read the file. No table change is needed.
 */
export function quoteClipPath(clipPath: string, mode: AdMode): string {
  return mode === 'reel' ? `${clipPath}#reel` : clipPath
}

export function checkAdQuoteText(quoteId: string): string {
  const dollars = formatUsageDollars(AD_REVIEW_HOLD_CENTS)
  return `This would use up to ${dollars}. Say yes to check it. quoteId: ${quoteId}. confirmedUsageCents: ${AD_REVIEW_HOLD_CENTS}. What it did not use comes back.`
}

/**
 * The structured `check_ad` result assistants read. ENG-2015 added `version`, `at` and the `warn`
 * status. A warning row keeps `pass: true` and carries its text in `warning`, never in `fix`, so a
 * reader that only knows pass and fail still treats it as not failed. `overall` is still pass or fail.
 */
export type AdCheckData = {
  overall: AdReview['overall']
  platform: AdReview['platform']
  durationSeconds: number | null
  usageCents: number
  /** The check-list version that judged the ad. */
  version?: number
  /** ENG-2037 — which mode judged it. Left out on ad results. */
  mode?: 'reel'
  checks: {
    check: string
    status: 'skipped' | 'pass' | 'warn' | 'fail'
    reason?: string
    pass?: boolean
    fix?: string
    warning?: string
    /** Where it happens: a second or a shot. */
    at?: string
  }[]
  note?: string
}

/**
 * The checks this result has, in its mode's order. A result made before a check existed (ENG-2135)
 * simply has fewer.
 */
const checksOf = (review: AnyAdReview) =>
  reviewCheckIds(review).flatMap((id) => {
    const check = reviewCheck(review, id)
    return check ? [{ id, check }] : []
  })

export function adCheckData(review: AnyAdReview, usageCents: number): AdCheckData {
  return {
    overall: review.overall,
    platform: review.platform,
    durationSeconds: review.durationSeconds,
    usageCents,
    version: review.v,
    ...(review.mode === 'reel' ? { mode: review.mode } : {}),
    checks: checksOf(review).map(({ id, check }) => {
      const at = check.at ? { at: check.at } : {}
      if (check.status === 'skipped') {
        return { check: CHECK_NAMES[id], status: 'skipped' as const, reason: check.reason }
      }
      if (check.status === 'warn') {
        return { check: CHECK_NAMES[id], status: 'warn' as const, pass: true, warning: check.reason, ...at }
      }
      return {
        check: CHECK_NAMES[id],
        status: check.pass ? 'pass' as const : 'fail' as const,
        pass: check.pass,
        ...(check.pass ? {} : { fix: check.reason, ...at }),
      }
    }),
    ...(review.hasAudio === false ? { note: AD_REVIEW_NO_SOUND } : {}),
  }
}

const where = (at: string | undefined) => (at ? ` (at ${at})` : '')

export function formatAdCheck(review: AnyAdReview, _usageCents: number): string {
  const what = review.mode === 'reel' ? 'Reel' : 'ad'
  const verdict = review.overall === 'pass' ? `This ${what} passed.` : `This ${what} did not pass.`
  const rows = checksOf(review)
  const fixes = rows
    .filter(({ check }) => check.status !== 'skipped' && !check.pass)
    .map(({ id, check }) => `${CHECK_NAMES[id]}: ${check.reason}${where(check.at)}`)
  const warnings = rows
    .filter(({ check }) => check.status === 'warn')
    .map(({ id, check }) => `Warning, ${CHECK_NAMES[id]}: ${check.reason}${where(check.at)}`)
  // A skipped brand, product match or on-plan is said, so nobody takes it as checked.
  const skipped = (['brand', 'product_match', 'on_plan'] as const)
    .map((id) => reviewCheck(review, id))
    .filter((check) => check?.status === 'skipped')
    .map((check) => check!.reason)
  const sound = review.hasAudio === false ? [AD_REVIEW_NO_SOUND] : []
  return [verdict, ...fixes, ...warnings, ...skipped, ...sound].join('\n')
}

function text(body: string, error = false, structured?: AdCheckData): CheckAdResult {
  if (error) return { text: body, error: true }
  return structured ? { text: body, structured } : { text: body }
}

function packStoredResult(body: string, structured?: AdCheckData): string {
  if (!structured) return body
  return JSON.stringify({ v: 1, text: body, data: structured })
}

function unpackStoredResult(stored: string): CheckAdResult {
  if (!stored.startsWith('{"v":1,')) return text(stored)
  try {
    const parsed = JSON.parse(stored) as { v?: unknown; text?: unknown; data?: AdCheckData }
    if (
      parsed.v === 1
      && typeof parsed.text === 'string'
      && parsed.data
      && typeof parsed.data.overall === 'string'
      && Array.isArray(parsed.data.checks)
    ) {
      return text(parsed.text, false, parsed.data)
    }
  } catch {
    // Older rows stored the plain summary on its own.
  }
  return text(stored)
}

function accountBrand(): AdReviewBrand {
  return {
    name: 'This account',
    hasSavedLook: false,
    colors: {
      background: DEFAULT_BRAND_COLORS.background,
      foreground: DEFAULT_BRAND_COLORS.text,
      accent: DEFAULT_BRAND_COLORS.accent,
      surface: null,
    },
    fonts: { heading: null, body: null },
    lookName: null,
    tone: null,
  }
}

function classifyVideoUrl(
  publisherId: string,
  url: string,
): { kind: 'owned'; path: string } | { kind: 'external' } | { kind: 'foreign' } {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!base) return { kind: 'foreign' }
  let expected: URL
  let parsed: URL
  try {
    expected = new URL(base)
    parsed = new URL(url)
  } catch {
    return { kind: 'foreign' }
  }
  if (parsed.origin !== expected.origin) return { kind: 'external' }
  if (parsed.username || parsed.password) return { kind: 'foreign' }
  const decoded = fullyDecodePath(parsed.pathname)
  if (decoded == null || decoded.includes('%') || decoded.includes('\\')) return { kind: 'foreign' }
  const marker = '/storage/v1/object/public/ai_videos/'
  const signed = '/storage/v1/object/sign/ai_videos/'
  const publicAt = decoded.indexOf(marker)
  const signedAt = decoded.indexOf(signed)
  const prefix = publicAt >= 0 ? marker : signedAt >= 0 ? signed : null
  const index = publicAt >= 0 ? publicAt : signedAt
  if (!prefix || index < 0) return { kind: 'foreign' }
  const objectPath = decoded.slice(index + prefix.length).replace(/^\/+/, '').replace(/\/+$/, '')
  const owned = ownedStoragePath(publisherId, objectPath)
  if (!owned) return { kind: 'foreign' }
  return { kind: 'owned', path: owned }
}

function ownedClipPath(clip: OwnedClip): string | null {
  if (clip.storagePath) return ownedStoragePath(clip.publisherId, clip.storagePath)
  const url = clip.videoUrl?.trim() ?? ''
  if (!url) return null
  const classified = classifyVideoUrl(clip.publisherId, url)
  return classified.kind === 'owned' ? classified.path : null
}

function pointsAtForeignStorage(clip: OwnedClip): boolean {
  if (clip.storagePath && !ownedStoragePath(clip.publisherId, clip.storagePath)) return true
  const url = clip.videoUrl?.trim() ?? ''
  if (!url) return false
  return classifyVideoUrl(clip.publisherId, url).kind === 'foreign'
}

function externalMatchesGeneration(clip: OwnedClip): boolean {
  const url = clip.videoUrl?.trim() ?? ''
  if (!url || clip.source !== 'media' || !clip.providerVideoUrl) return false
  if (url !== clip.providerVideoUrl) return false
  if (!isAllowedClientVideoDownloadUrl(url)) return false
  return classifyVideoUrl(clip.publisherId, url).kind === 'external'
}

async function generationHasExactUrl(client: SupabaseClient, publisherId: string, url: string): Promise<boolean> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id')
    .eq('publisher_id', publisherId)
    .eq('video_url', url)
    .eq('provider_video_url', url)
    .limit(1)
    .maybeSingle()
  if (error || !data) return false
  return true
}

async function clipFile(client: SupabaseClient, clip: OwnedClip): Promise<'ok' | 'foreign' | 'missing'> {
  if (clip.status !== 'completed') return 'missing'
  if (ownedClipPath(clip)) return 'ok'
  if (pointsAtForeignStorage(clip)) return 'foreign'
  const url = clip.videoUrl?.trim() ?? ''
  if (!url) return 'missing'
  if (externalMatchesGeneration(clip)) {
    clip.trustedExternalUrl = url
    return 'ok'
  }
  if (clip.source === 'ad' && isAllowedClientVideoDownloadUrl(url) && classifyVideoUrl(clip.publisherId, url).kind === 'external') {
    if (await generationHasExactUrl(client, clip.publisherId, url)) {
      clip.trustedExternalUrl = url
      return 'ok'
    }
  }
  return 'foreign'
}

function clipPathForQuote(clip: OwnedClip): string | null {
  return ownedClipPath(clip) ?? clip.trustedExternalUrl
}

async function workspaceAccess(
  client: SupabaseClient,
  workspaceId: string,
  publisherId: string,
): Promise<'ok' | 'no' | 'error'> {
  const access = await resolveWorkspaceActor(workspaceId, publisherId, client)
  if (access.ok) {
    // ENG-2365: the resolver admits a guest to a brand they review. Making ads there is not reviewing.
    const guest = await checkGuestWorkspace(client, publisherId, workspaceId)
    return guest === 'clear' ? 'ok' : guest === 'unknown' ? 'error' : 'no'
  }
  if (access.reason === 'infra_error') return 'error'
  return 'no'
}

function asRow(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  return data as Record<string, unknown>
}

async function loadMedia(
  client: SupabaseClient,
  publisherId: string,
  mediaId: string,
): Promise<OwnedClip | null | 'error'> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, client_workspace_id, status, storage_path, video_url, provider_video_url')
    .eq('id', mediaId)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error) return 'error'
  const row = asRow(data)
  if (!row || row.publisher_id !== publisherId) return null
  return {
    source: 'media',
    id: mediaId,
    workspaceId: typeof row.client_workspace_id === 'string' ? row.client_workspace_id : null,
    publisherId,
    storagePath: typeof row.storage_path === 'string' ? row.storage_path : null,
    videoUrl: typeof row.video_url === 'string' ? row.video_url : null,
    providerVideoUrl: typeof row.provider_video_url === 'string' ? row.provider_video_url : null,
    trustedExternalUrl: null,
    status: typeof row.status === 'string' ? row.status : '',
  }
}

async function loadAd(
  client: SupabaseClient,
  publisherId: string,
  adId: string,
): Promise<OwnedClip | null | 'error'> {
  const { data, error } = await client
    .from('content_outputs')
    .select('id, client_workspace_id, video_url, video_status')
    .eq('id', adId)
    .maybeSingle()
  if (error) return 'error'
  const row = asRow(data)
  const workspaceId = typeof row?.client_workspace_id === 'string' ? row.client_workspace_id : null
  if (!row || !workspaceId) return null
  const allowed = await workspaceAccess(client, workspaceId, publisherId)
  if (allowed === 'error') return 'error'
  if (allowed === 'no') return null
  return {
    source: 'ad',
    id: adId,
    workspaceId,
    publisherId,
    storagePath: null,
    videoUrl: typeof row.video_url === 'string' ? row.video_url : null,
    providerVideoUrl: null,
    trustedExternalUrl: null,
    status: typeof row.video_status === 'string' ? row.video_status : '',
  }
}

/** ENG-2124: a stored clip over the cap is refused from its listed size, before any download. */
async function clipFromStorage(client: SupabaseClient, objectPath: string, destPath: string): Promise<boolean> {
  const bucket = client.storage.from(VIDEO_BUCKET)
  const info = await bucket.info(objectPath)
  const listed = info.data?.size
  if (typeof listed === 'number' && (listed <= 0 || listed > DOWNLOAD_CAP_BYTES)) return false
  const downloaded = await bucket.download(objectPath).asStream()
  if (downloaded.error || !downloaded.data) return false
  return (await writeStreamCapped(downloaded.data, destPath, DOWNLOAD_CAP_BYTES)).ok
}

async function clipFromUrl(url: string, destPath: string): Promise<boolean> {
  if (!isAllowedClientVideoDownloadUrl(url)) return false
  const result = await downloadBoundedVideo(url, {
    maxBytes: DOWNLOAD_CAP_BYTES,
    destPath,
    allowHostSuffixes: [new URL(url).hostname],
    timeoutMs: 60_000,
    // Provider CDNs label clips inconsistently (or not at all); ffmpeg rejects a non-video file.
    acceptTypes: [''],
  })
  return result.ok
}

/** The clip on disk for ffmpeg, streamed with an 80 MB cap so it is never held whole in memory. */
export async function defaultPrepare(client: SupabaseClient, clip: OwnedClip): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const objectPath = ownedClipPath(clip)
  const dir = await mkdtemp(join(tmpdir(), 'check-ad-'))
  const path = join(dir, 'ad.mp4')
  const cleanup = () => rm(dir, { recursive: true, force: true })
  try {
    let saved = objectPath ? await clipFromStorage(client, objectPath, path) : false
    if (!saved && clip.trustedExternalUrl && clip.videoUrl?.trim() === clip.trustedExternalUrl) {
      saved = await clipFromUrl(clip.trustedExternalUrl, path)
    }
    if (!saved) throw new Error('unread')
  } catch (error) {
    await cleanup()
    throw error
  }
  return { path, cleanup }
}

function uuidFromHex(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/**
 * ENG-2049 (ENG-1983 finding 19): the charge id is fixed per quote and attempt, never random, so a
 * retry of the same quote after a charge that threw sends the same id. `deduct_credits` refuses an id
 * it already charged, so a charge that landed is never taken twice.
 */
export function checkAdChargeId(quoteId: string, attempt: number): string {
  return uuidFromHex(createHash('sha256').update(`check_ad:${quoteId}:${attempt}`).digest('hex'))
}

/** The key the full refund of a failed check is sent with. One per charge id. */
export function returnKey(chargeId: string): string {
  return `${chargeId}:returned`
}

/** The `credit_transactions.dedupe_id` that `refund_usage_difference` stores for a key: md5('usage-difference:' || key)::uuid. */
export function usageDifferenceDedupeId(key: string): string {
  return uuidFromHex(createHash('md5').update(`usage-difference:${key}`).digest('hex'))
}

export type LedgerRow = { type: string; dedupe_id: string; amount?: number }

export async function ledgerRows(client: SupabaseClient, publisherId: string, dedupeIds: string[]): Promise<LedgerRow[] | 'error'> {
  try {
    const { data, error } = await client
      .from('credit_transactions')
      .select('type, dedupe_id, amount')
      .eq('publisher_id', publisherId)
      .in('dedupe_id', dedupeIds)
    if (error || !Array.isArray(data)) return 'error'
    const rows: LedgerRow[] = []
    for (const row of data as Array<Record<string, unknown> | null>) {
      if (typeof row?.type !== 'string' || typeof row?.dedupe_id !== 'string') continue
      rows.push({ type: row.type, dedupe_id: row.dedupe_id, amount: typeof row.amount === 'number' ? row.amount : undefined })
    }
    return rows
  } catch {
    return 'error'
  }
}

/**
 * `settledCents`: this hold was already settled by an earlier try of the same quote (the check
 * finished, kept its cost and returned the rest, then died before the person got the result).
 * The retry keeps that settle and charges nothing more.
 */
type ChargeAttempt = { chargeId: string; held: boolean; settledCents?: number }

/**
 * The charge id this claim uses. The first attempt never charged is used fresh. An attempt that was
 * charged and never given back (its charge threw, but landed; or it settled, then died before its
 * result was stored) is used again as already held, so the retry is not charged again. Only a
 * give-back (`<charge id>:returned`) closes an attempt for good: a settle alone means the person
 * paid for a check whose result they may never have got.
 */
async function chargeAttempt(
  client: SupabaseClient,
  publisherId: string,
  quoteId: string,
): Promise<ChargeAttempt | 'exhausted' | 'error'> {
  const attempts = Array.from({ length: MAX_CHARGE_ATTEMPTS }, (_, n) => checkAdChargeId(quoteId, n))
  const giveBack = (chargeId: string) => usageDifferenceDedupeId(returnKey(chargeId))
  const settle = (chargeId: string) => usageDifferenceDedupeId(chargeId)
  const rows = await ledgerRows(client, publisherId, attempts.flatMap((id) => [id, giveBack(id), settle(id)]))
  if (rows === 'error') return 'error'
  const charged = new Set(rows.filter((row) => row.type === 'deduction').map((row) => row.dedupe_id))
  const refunds = rows.filter((row) => row.type === 'refund')
  for (const chargeId of attempts) {
    if (!charged.has(chargeId)) return { chargeId, held: false }
    if (refunds.some((row) => row.dedupe_id === giveBack(chargeId))) continue
    const settleRows = refunds.filter((row) => row.dedupe_id === settle(chargeId))
    if (settleRows.length === 0) return { chargeId, held: true }
    const settledCents = settleRows.reduce((sum, row) => sum + (typeof row.amount === 'number' && row.amount > 0 ? row.amount : 0), 0)
    return { chargeId, held: true, settledCents }
  }
  return 'exhausted'
}

type Hold = 'ok' | 'insufficient' | 'duplicate' | 'unknown'

async function holdUsage(client: SupabaseClient, publisherId: string, chargeId: string): Promise<Hold> {
  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    const { data, error } = await client.rpc('deduct_credits', {
      p_publisher_id: publisherId,
      p_amount: AD_REVIEW_HOLD_CENTS,
      p_description: 'Ad check',
      p_dedupe_id: chargeId,
    })
    if (error) {
      if (error.message?.includes('Insufficient credits')) return 'insufficient'
      console.error('[mcp/check-ad] charge returned an error')
      return 'unknown'
    }
    if (data === -1) return 'duplicate'
    return 'ok'
  } catch {
    console.error('[mcp/check-ad] charge threw')
    return 'unknown'
  }
}

/**
 * A charge that threw or errored may still have landed ("indeterminate is not failed"). Read the
 * ledger by its id before deciding. Never refund here: an unreadable outcome is escalated.
 */
async function confirmCharge(
  client: SupabaseClient,
  publisherId: string,
  chargeId: string,
): Promise<'held' | 'none' | 'unknown'> {
  const rows = await ledgerRows(client, publisherId, [chargeId])
  if (rows === 'error') return 'unknown'
  return rows.some((row) => row.type === 'deduction' && row.dedupe_id === chargeId) ? 'held' : 'none'
}

async function escalateUnknownCharge(
  client: SupabaseClient,
  publisherId: string,
  quoteId: string,
  chargeId: string,
): Promise<void> {
  try {
    await reportOpsAlert(client, {
      kind: CHECK_AD_UNKNOWN_CHARGE_ALERT,
      dedupeKey: chargeId,
      message: `check_ad: could not tell whether a ${AD_REVIEW_HOLD_CENTS}-cent hold went through. Not refunded. A retry of the same quote reuses the charge id.`,
      context: { publisherId, quoteId, chargeId, usageRef: dedupeUsageRef(chargeId), holdCents: AD_REVIEW_HOLD_CENTS },
    })
  } catch {
    console.error('[mcp/check-ad] unknown-charge alert failed')
  }
}

/**
 * What is left of this charge's hold to give back: the hold, less what the settle of a finished
 * check already returned on it. When the ledger cannot be read, the whole hold is tried, and
 * `refund_usage_difference` still refuses anything above what is left.
 */
async function holdLeft(client: SupabaseClient, publisherId: string, chargeId: string): Promise<number> {
  const rows = await ledgerRows(client, publisherId, [usageDifferenceDedupeId(chargeId)])
  if (rows === 'error') return AD_REVIEW_HOLD_CENTS
  const settled = rows
    .filter((row) => row.type === 'refund')
    .reduce((sum, row) => sum + (typeof row.amount === 'number' && row.amount > 0 ? row.amount : 0), 0)
  return Math.max(0, AD_REVIEW_HOLD_CENTS - settled)
}

/**
 * What a give-back did. `returned`: this call or an earlier one (same key, answered -1) gave the hold
 * back. `nothing_left`: the settle already returned all of it. `failed`: not given back, or not known;
 * a refund-failure alert is raised and the key still guards a later try.
 */
export type HoldReturn = 'returned' | 'nothing_left' | 'failed'

/**
 * Gives back what is left of the hold of a check that did not finish. Keyed, so it runs at most once
 * per charge id. A check that failed after its settle already returned the unused part gives back
 * only the rest, so the person is never left paying for a check they did not get.
 *
 * ENG-2055: the hold cleanup job gives back an abandoned hold through this same function and key, so
 * the job and the check itself can never both refund one charge.
 */
export async function refundHold(
  client: SupabaseClient,
  publisherId: string,
  chargeId: string,
  /** What is left of the hold, when the caller already read it from the ledger (the cleanup job does). */
  knownAmount?: number,
): Promise<HoldReturn> {
  const amount = knownAmount ?? await holdLeft(client, publisherId, chargeId)
  if (amount <= 0) return 'nothing_left'
  let message: string | null = null
  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    // An answer of -1 means this hold was already given back.
    const { error } = await client.rpc('refund_usage_difference', {
      p_publisher_id: publisherId,
      p_dedupe_id: returnKey(chargeId),
      p_amount: amount,
      p_description: 'Ad check returned',
      p_usage_ref: dedupeUsageRef(chargeId),
    })
    if (error) message = error.message ?? 'refund error'
  } catch (error) {
    message = error instanceof Error ? error.message : 'refund threw'
  }
  if (message == null) return 'returned'
  console.error('[mcp/check-ad] refund failed')
  // Not refunded yet, or not known. The ledger still shows the charge held, so a retry of the same quote reuses it.
  try {
    await reportRefundFailure(client, {
      dedupeKey: chargeId,
      message: `check_ad: ${amount} cents of the ${AD_REVIEW_HOLD_CENTS}-cent hold of a check that did not finish were not given back`,
      context: { rpc: 'refund_usage_difference', publisherId, holdCents: AD_REVIEW_HOLD_CENTS, refundCents: amount, error: message },
    })
  } catch {
    console.error('[mcp/check-ad] refund-failure alert failed')
  }
  return 'failed'
}

function asQuoteRow(data: unknown): QuoteRow | null {
  const row = asRow(data)
  if (!row) return null
  const state = row.state
  const clipKind = row.clip_kind
  const platform = row.platform
  if (state !== 'quoted' && state !== 'claimed' && state !== 'done') return null
  if (clipKind !== 'media' && clipKind !== 'ad') return null
  if (platform !== 'tiktok' && platform !== 'reels' && platform !== 'shorts' && platform !== 'meta_feed') return null
  if (typeof row.quote_id !== 'string' || typeof row.publisher_id !== 'string') return null
  if (typeof row.clip_id !== 'string' || typeof row.clip_path !== 'string') return null
  if (typeof row.expires_at !== 'string' || typeof row.cents !== 'number') return null
  return {
    quote_id: row.quote_id,
    publisher_id: row.publisher_id,
    clip_kind: clipKind,
    clip_id: row.clip_id,
    clip_path: row.clip_path,
    platform,
    cents: row.cents,
    expires_at: row.expires_at,
    state,
    result_text: typeof row.result_text === 'string' ? row.result_text : null,
  }
}

function sameBinding(quote: QuoteRow, binding: QuoteBinding): boolean {
  return quote.publisher_id === binding.publisherId
    && quote.clip_id === binding.clipId
    && quote.clip_kind === binding.clipKind
    && quote.clip_path === binding.clipPath
    && quote.platform === binding.platform
}

function quoteTable(client: SupabaseClient) {
  return client.from(CHECK_AD_QUOTE_TABLE)
}

async function readQuote(client: SupabaseClient, quoteId: string): Promise<QuoteRow | null | 'error'> {
  const { data, error } = await quoteTable(client).select('*').eq('quote_id', quoteId).maybeSingle()
  if (error) return 'error'
  if (!data) return null
  return asQuoteRow(data) ?? 'error'
}

async function releaseClaim(client: SupabaseClient, quoteId: string): Promise<void> {
  await quoteTable(client)
    .update({ state: 'quoted' })
    .eq('quote_id', quoteId)
    .eq('state', 'claimed')
    .select('quote_id')
    .maybeSingle()
}

async function saveQuoteResult(client: SupabaseClient, quoteId: string, resultText: string): Promise<boolean> {
  const { data, error } = await quoteTable(client)
    .update({ state: 'done', result_text: resultText })
    .eq('quote_id', quoteId)
    .eq('state', 'claimed')
    .select('quote_id')
    .maybeSingle()
  if (error || !data) {
    console.error('[mcp/check-ad] could not store the result')
    return false
  }
  return true
}

type QuoteGate = { kind: 'reply'; result: CheckAdResult } | { kind: 'go'; quoteId: string }

async function takeQuote(
  client: SupabaseClient,
  input: CheckAdInput,
  binding: QuoteBinding,
  nowIso: string,
  createId?: () => string,
): Promise<QuoteGate> {
  if (!input.quoteId) {
    if (input.confirmedUsageCents != null) return { kind: 'reply', result: text(MISSING_QUOTE, true) }
    const quoteId = (createId ?? randomUUID)()
    const { error } = await quoteTable(client).insert({
      quote_id: quoteId,
      publisher_id: binding.publisherId,
      clip_kind: binding.clipKind,
      clip_id: binding.clipId,
      clip_path: binding.clipPath,
      platform: binding.platform,
      cents: AD_REVIEW_HOLD_CENTS,
      expires_at: new Date(Date.parse(nowIso) + QUOTE_TTL_MS).toISOString(),
      state: 'quoted',
      result_text: null,
    }).select('quote_id').maybeSingle()
    if (error) return { kind: 'reply', result: text(LINK_SERVER_ERROR, true) }
    return { kind: 'reply', result: text(checkAdQuoteText(quoteId)) }
  }

  const existing = await readQuote(client, input.quoteId)
  if (existing === 'error') return { kind: 'reply', result: text(LINK_SERVER_ERROR, true) }
  if (!existing) return { kind: 'reply', result: text(MISSING_QUOTE, true) }
  if (!sameBinding(existing, binding)) return { kind: 'reply', result: text(MISMATCHED_QUOTE, true) }
  if (input.confirmedUsageCents != null && input.confirmedUsageCents !== existing.cents) {
    return { kind: 'reply', result: text(MISMATCHED_QUOTE, true) }
  }
  // Expired wins over every state, including a claim left behind and a stored result.
  if (existing.expires_at <= nowIso) return { kind: 'reply', result: text(EXPIRED_QUOTE, true) }
  if (existing.state === 'done' && existing.result_text) {
    return { kind: 'reply', result: unpackStoredResult(existing.result_text) }
  }
  if (existing.state === 'claimed') return { kind: 'reply', result: text(REUSED_QUOTE, true) }

  const { data, error } = await quoteTable(client)
    .update({ state: 'claimed' })
    .eq('quote_id', existing.quote_id)
    .eq('publisher_id', binding.publisherId)
    .eq('clip_id', binding.clipId)
    .eq('clip_kind', binding.clipKind)
    .eq('clip_path', binding.clipPath)
    .eq('platform', binding.platform)
    .eq('cents', AD_REVIEW_HOLD_CENTS)
    .eq('state', 'quoted')
    .gt('expires_at', nowIso)
    .select('*')
    .maybeSingle()
  if (error) return { kind: 'reply', result: text(LINK_SERVER_ERROR, true) }
  if (asQuoteRow(data)?.state === 'claimed') return { kind: 'go', quoteId: existing.quote_id }

  const again = await readQuote(client, existing.quote_id)
  if (again === 'error') return { kind: 'reply', result: text(LINK_SERVER_ERROR, true) }
  if (!again) return { kind: 'reply', result: text(MISSING_QUOTE, true) }
  if (again.expires_at <= nowIso) return { kind: 'reply', result: text(EXPIRED_QUOTE, true) }
  if (again.state === 'done' && again.result_text) {
    return { kind: 'reply', result: unpackStoredResult(again.result_text) }
  }
  return { kind: 'reply', result: text(REUSED_QUOTE, true) }
}

/** The workspace a staff test ad was made for (`ad_test_videos`), when the clip is one. */
async function testAdWorkspace(client: SupabaseClient, generationId: string): Promise<string | null> {
  const { data, error } = await client
    .from('ad_test_videos')
    .select('client_workspace_id')
    .eq('video_generation_id', generationId)
    .maybeSingle()
  if (error) throw new Error('workspace')
  const id = asRow(data)?.client_workspace_id
  return typeof id === 'string' ? id : null
}

/**
 * ENG-2049: judge the ad against the brand it was made for. In order: the clip's own workspace, the
 * workspace a test ad was saved for, then the person's personal workspace. A workspace is used only
 * when this person may use it (`created_by = actor OR is_staff(actor)`); otherwise the next one is tried.
 */
async function brandWorkspaceFor(client: SupabaseClient, publisherId: string, clip: OwnedClip): Promise<string | null> {
  // A library ad's workspace was access-checked when it was loaded.
  if (clip.source === 'ad' && clip.workspaceId) return clip.workspaceId
  const candidates = [clip.workspaceId, await testAdWorkspace(client, clip.id)]
  for (const workspaceId of new Set(candidates)) {
    if (!workspaceId) continue
    const allowed = await workspaceAccess(client, workspaceId, publisherId)
    if (allowed === 'error') throw new Error('workspace')
    if (allowed === 'ok') return workspaceId
  }
  return findPersonalWorkspaceId(client, publisherId)
}

async function brandFor(
  client: SupabaseClient,
  publisherId: string,
  clip: OwnedClip,
  loadBrand: CheckAdOptions['loadBrand'],
): Promise<{ brand: AdReviewBrand; workspaceId: string | null }> {
  const workspaceId = await brandWorkspaceFor(client, publisherId, clip)
  if (!workspaceId) return { brand: accountBrand(), workspaceId: null }
  const brand = await (loadBrand ?? loadAdReviewBrand)(client, workspaceId)
  return { brand, workspaceId }
}

/**
 * ENG-2260 — a generation's product photos, from this publisher's own storage. A library ad
 * (`content_outputs`) has none to read, so its product match is skipped.
 */
function photosFor(client: SupabaseClient, clip: OwnedClip, load: CheckAdOptions['loadPhotos']): Promise<LoadedProductPhotos> {
  if (load) return load(client, clip).catch(() => NO_PRODUCT_PHOTOS)
  if (clip.source !== 'media') return Promise.resolve(NO_PRODUCT_PHOTOS)
  return loadProductPhotos(client, clip.publisherId, clip.id)
}

/** ENG-2261 — a generation's saved plan. A library ad (`content_outputs`) has none, so on-plan is skipped. */
function planFor(
  client: SupabaseClient,
  clip: OwnedClip,
  workspaceId: string | null,
  load: CheckAdOptions['loadPlan'],
): Promise<AdReviewPlan | null> {
  if (load) return load(client, clip, workspaceId).catch(() => null)
  if (clip.source !== 'media') return Promise.resolve(null)
  return loadReviewPlan(client, clip.publisherId, clip.id, workspaceId)
}

/** Thrown by `reviewStoredAd` when the ad cannot be read yet. The automatic check treats it as unknown. */
export class StoredAdUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StoredAdUnavailable'
  }
}

/**
 * ENG-2049: the automatic check on a `make_ad` ad (and, ENG-2349, a start_video ad from a plan). The same loaders, brand and checks as `checkAd`,
 * with no quote and no usage charge: A47 pays (Andre, Q32). The model spend is still recorded on the
 * brand's workspace ledger. Any failure throws, so the caller can treat it as unknown, never failed.
 */
/**
 * Every completion: kept as the run's raw answer (ENG-2265, for the Ad review trace) and, when the
 * brand's workspace is known, written to its cost ledger as before.
 */
function completionHook(client: SupabaseClient, workspaceId: string | null, publisherId: string, rawAnswers: string[]) {
  return (completion: OpenRouterCompletion) => {
    rawAnswers.push(completion.content ?? '')
    if (!workspaceId) return
    void recordOpenRouterCost(client, {
      workspaceId,
      actorUserId: publisherId,
      operation: AD_REVIEW_LEDGER_OPERATION,
      completion,
    }).catch(() => undefined)
  }
}

export async function reviewStoredAd(
  client: SupabaseClient,
  publisherId: string,
  generationId: string,
  platform: AdPlatform,
  options: Pick<CheckAdOptions, 'review' | 'loadBrand' | 'prepareVideo' | 'loadPhotos' | 'loadPlan'> = {},
): Promise<AdReview> {
  const loaded = await loadMedia(client, publisherId, generationId)
  if (loaded === 'error') throw new StoredAdUnavailable('the ad could not be read')
  if (!loaded) throw new StoredAdUnavailable('the ad was not found')
  const file = await clipFile(client, loaded)
  if (file !== 'ok') throw new StoredAdUnavailable(file === 'foreign' ? 'the file is not in this account' : 'the file is not stored yet')
  const { brand, workspaceId } = await brandFor(client, publisherId, loaded, options.loadBrand)
  const prepare = options.prepareVideo ?? ((clip: OwnedClip) => defaultPrepare(client, clip))
  const [prepared, photos, plan] = await Promise.all([
    prepare(loaded),
    photosFor(client, loaded, options.loadPhotos),
    planFor(client, loaded, workspaceId, options.loadPlan),
  ])
  const rawAnswers: string[] = []
  try {
    const review = await (options.review ?? reviewAdVideo)({
      videoPath: prepared.path,
      brand,
      platform,
      workspaceId,
      productPhotos: photos.photos,
      plan,
      onCompletion: completionHook(client, workspaceId, publisherId, rawAnswers),
    })
    // ENG-2265 — on an Ad review test video, keep the run's trace. Never throws.
    if (loaded.source === 'media') {
      const given = { plan, productPhotoPaths: photos.paths }
      await recordCheckRun(client, { clipId: loaded.id, source: 'auto', brand, review, given, rawAnswers })
    }
    return review
  } finally {
    await prepared.cleanup().catch(() => undefined)
  }
}

async function loadEitherClip(
  client: SupabaseClient,
  publisherId: string,
  input: CheckAdInput,
): Promise<OwnedClip | null | 'error'> {
  const named = input.mediaId
    ? await loadMedia(client, publisherId, input.mediaId)
    : input.adId
      ? await loadAd(client, publisherId, input.adId)
      : null
  if (named === 'error' || named) return named
  const otherId = input.mediaId ?? input.adId
  if (!otherId) return null
  return input.mediaId
    ? loadAd(client, publisherId, otherId)
    : loadMedia(client, publisherId, otherId)
}

export async function checkAd(
  publisherId: string,
  input: CheckAdInput,
  options: CheckAdOptions = {},
): Promise<CheckAdResult> {
  const actor = options.actor ?? await mcpToolActorForPublisher(publisherId, options.client)
  assertToolAllowed('check_ad', actor)
  // ENG-2037 / ENG-2058 — Reel mode is staff only, refused before anything is read, quoted or charged.
  const reelRefused = await reelModeRefusal(publisherId, input.mode, async () => actor)
  if (reelRefused) return text(reelRefused, true)

  const hasAd = Boolean(input.adId)
  const hasMedia = Boolean(input.mediaId)
  if (hasAd === hasMedia) {
    return text(
      hasAd
        ? 'Pass one id: mediaId, the id from make_ad, start_video or list_library_links.'
        : 'Pass mediaId: the id from make_ad, start_video or list_library_links.',
      true,
    )
  }

  const client = options.client ?? await createServiceClient()
  const loaded = await loadEitherClip(client, publisherId, input)
  if (loaded === 'error') return text(LINK_SERVER_ERROR, true)
  if (!loaded) return text(CHECK_AD_ID_NOT_FOUND)
  const file = await clipFile(client, loaded)
  if (file === 'foreign') return text(FOREIGN_FILE, true)
  if (file === 'missing') return text(LINK_NOT_READY)
  const clipPath = clipPathForQuote(loaded)
  if (!clipPath) return text(FOREIGN_FILE, true)

  const platform: AdPlatform = input.platform ?? 'tiktok'
  const mode: AdMode = input.mode ?? 'ad'
  const now = options.now?.() ?? Date.now()
  const binding: QuoteBinding = {
    publisherId,
    clipId: loaded.id,
    clipKind: loaded.source,
    clipPath: quoteClipPath(clipPath, mode),
    platform,
  }
  const gate = await takeQuote(client, input, binding, new Date(now).toISOString(), options.createId)
  if (gate.kind === 'reply') return gate.result
  const quoteId = gate.quoteId

  let dedupeId: string | null = null
  let deducted = false
  let finished = false
  let unreadable: AdReviewUnreadable | null = null
  let cleanup: (() => Promise<void>) | null = null
  try {
    const { brand, workspaceId } = await brandFor(client, publisherId, loaded, options.loadBrand)
    const attempt = await chargeAttempt(client, publisherId, quoteId)
    if (attempt === 'error') return text(LINK_SERVER_ERROR, true)
    if (attempt === 'exhausted') return text(TOO_MANY_TRIES, true)
    dedupeId = attempt.chargeId
    if (!attempt.held) {
      const held = await holdUsage(client, publisherId, dedupeId)
      if (held === 'insufficient') {
        return text('Your weekly usage is used up, so this was not checked. It comes back when your week resets, or add extra usage.', true)
      }
      if (held === 'unknown') {
        const confirmed = await confirmCharge(client, publisherId, dedupeId)
        if (confirmed === 'none') return text(NOT_CHARGED, true)
        if (confirmed === 'unknown') {
          // Indeterminate is not failed: no refund. The claim goes back to quoted, and a retry reuses this id.
          await escalateUnknownCharge(client, publisherId, quoteId, dedupeId)
          return text(CHARGE_UNKNOWN, true)
        }
      }
      // 'duplicate': an earlier attempt's charge with this id landed after all. It is this check's hold.
    }
    deducted = true

    const prepare = options.prepareVideo ?? ((clip: OwnedClip) => defaultPrepare(client, clip))
    // ENG-2260 / ENG-2261 — Reel mode has no product match or on-plan, so it reads no photos or plan.
    const [file, photos, plan] = await Promise.all([
      prepare(loaded),
      mode === 'reel' ? Promise.resolve(NO_PRODUCT_PHOTOS) : photosFor(client, loaded, options.loadPhotos),
      mode === 'reel' ? Promise.resolve(null) : planFor(client, loaded, workspaceId, options.loadPlan),
    ])
    cleanup = file.cleanup
    const runReview = mode === 'reel' ? (options.reviewReel ?? reviewReelVideo) : (options.review ?? reviewAdVideo)
    const rawAnswers: string[] = []
    const review: AnyAdReview = await runReview({
      videoPath: file.path,
      brand,
      platform,
      workspaceId,
      productPhotos: photos.photos,
      plan,
      onCompletion: completionHook(client, workspaceId, publisherId, rawAnswers),
    })
    // An earlier try of this quote already settled this hold: keep what it kept, charge nothing more.
    const settled = attempt.settledCents != null
      ? { chargedCents: Math.max(0, AD_REVIEW_HOLD_CENTS - attempt.settledCents) }
      : await settleExactCost(client, {
        publisherId,
        dedupeKey: dedupeId,
        holdCents: AD_REVIEW_HOLD_CENTS,
        costUsd: review.costUsd ?? 0,
        complete: review.costUsd != null,
        description: CHECK_AD_SETTLE_DESCRIPTION,
        usageRef: dedupeUsageRef(dedupeId),
      })
    const resultText = formatAdCheck(review, settled.chargedCents)
    const saved = await saveQuoteResult(client, quoteId, packStoredResult(resultText, adCheckData(review, settled.chargedCents)))
    // A false save did not throw, but the result is not stored. Leave `finished` false so the
    // finally block gives the hold back and returns the quote to quoted, the same as a throw
    // before the result is stored. A retry then cannot take a second hold on top of this one.
    if (!saved) return text(LINK_SERVER_ERROR, true)
    finished = true
    // ENG-2265 — on an Ad review test video, keep the run's trace. After the result and charge are
    // saved, and it never throws, so it can't change either.
    if (loaded.source === 'media') {
      const given = { plan, productPhotoPaths: photos.paths }
      await recordCheckRun(client, { clipId: loaded.id, source: 'mcp', brand, review, given, rawAnswers })
    }
    return text(resultText, false, adCheckData(review, settled.chargedCents))
  } catch (error) {
    if (error instanceof AdReviewUnreadable) unreadable = error
    else return text(LINK_SERVER_ERROR, true)
  } finally {
    // One exit for every failure after the claim. Refund first, then put the row back to quoted.
    const refund: HoldReturn = deducted && !finished && dedupeId ? await refundHold(client, publisherId, dedupeId) : 'nothing_left'
    // An unreadable video is stored as done only once its hold is back. If the give-back failed, the
    // quote goes back to quoted, so a retry reuses the same hold and tries the give-back again.
    if (unreadable && refund !== 'failed') {
      const saved = await saveQuoteResult(client, quoteId, unreadable.message)
      if (saved) finished = true
    }
    if (!finished) await releaseClaim(client, quoteId)
    await cleanup?.().catch(() => undefined)
  }
  return text(unreadable?.message ?? LINK_SERVER_ERROR, true)
}
