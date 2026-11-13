import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import {
  AD_CHECK_IDS,
  AD_REVIEW_LEDGER_OPERATION,
  AD_REVIEW_NO_SOUND,
  AdReviewUnreadable,
  reviewAdVideo,
  type AdCheckId,
  type AdPlatform,
  type AdReview,
  type AdReviewBrand,
} from '@/lib/ads/ad-review'
import { loadAdReviewBrand } from '@/lib/ads/ad-review-brand'
import { isAllowedClientVideoDownloadUrl } from '@/lib/ai/ai-video-providers'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { LINK_NOT_FOUND, LINK_NOT_READY, LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { assertToolAllowed, mcpToolActorForPublisher, type McpToolActor } from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'
import { AD_REVIEW_HOLD_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { fullyDecodePath, ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'

export { fullyDecodePath, ownedStoragePath } from '@/lib/storage/owned-storage-path'

const VIDEO_BUCKET = 'ai_videos'
const DOWNLOAD_CAP_BYTES = 80 * 1024 * 1024
const QUOTE_TTL_MS = 15 * 60 * 1000
const QUOTE_TABLE = 'check_ad_quotes'
const MISSING_QUOTE = 'Pass the quoteId from the quote. A number by itself does not start the check.'
const MISMATCHED_QUOTE = 'That quote does not match this ad.'
const EXPIRED_QUOTE = 'That quote expired. Ask for a new quote.'
const REUSED_QUOTE = 'That quote was already used. Ask for a new quote.'
const FOREIGN_FILE = 'That video is not in this account.'

const CHECK_NAMES: Record<AdCheckId, string> = {
  brand: 'brand',
  hook: 'hook',
  offer: 'offer',
  cta: 'call to action',
  length: 'length',
  captions: 'captions',
  payoff: 'payoff',
  audio: 'audio quality',
  visual: 'visual quality',
}

export const checkAdInputSchema = z.object({
  adId: z.uuid().optional(),
  mediaId: z.uuid().optional(),
  platform: z.enum(['tiktok', 'reels', 'shorts', 'meta_feed']).optional(),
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

type OwnedClip = {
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
  loadBrand?: (client: SupabaseClient, workspaceId: string) => Promise<AdReviewBrand>
  prepareVideo?: (clip: OwnedClip) => Promise<{ path: string; cleanup: () => Promise<void> }>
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

export function adCheckData(review: AdReview, usageCents: number): AdCheckData {
  return {
    overall: review.overall,
    platform: review.platform,
    durationSeconds: review.durationSeconds,
    usageCents,
    version: review.v,
    checks: AD_CHECK_IDS.map((id) => {
      const check = review.checks[id]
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

export function formatAdCheck(review: AdReview, _usageCents: number): string {
  const verdict = review.overall === 'pass' ? 'This ad passed.' : 'This ad did not pass.'
  const fixes = AD_CHECK_IDS
    .filter((id) => review.checks[id].status !== 'skipped' && !review.checks[id].pass)
    .map((id) => `${CHECK_NAMES[id]}: ${review.checks[id].reason}${where(review.checks[id].at)}`)
  const warnings = AD_CHECK_IDS
    .filter((id) => review.checks[id].status === 'warn')
    .map((id) => `Warning, ${CHECK_NAMES[id]}: ${review.checks[id].reason}${where(review.checks[id].at)}`)
  const skipped = review.checks.brand.status === 'skipped' ? [review.checks.brand.reason] : []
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
  if (access.ok) return 'ok'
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

async function bytesFromStorage(client: SupabaseClient, objectPath: string): Promise<Buffer | null> {
  const downloaded = await client.storage.from(VIDEO_BUCKET).download(objectPath)
  if (downloaded.error || !downloaded.data) return null
  const bytes = Buffer.from(await downloaded.data.arrayBuffer())
  if (bytes.byteLength === 0 || bytes.byteLength > DOWNLOAD_CAP_BYTES) return null
  return bytes
}

async function bytesFromUrl(url: string): Promise<Buffer | null> {
  if (!isAllowedClientVideoDownloadUrl(url)) return null
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) return null
  const length = Number(response.headers.get('content-length'))
  if (Number.isFinite(length) && length > DOWNLOAD_CAP_BYTES) return null
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength === 0 || bytes.byteLength > DOWNLOAD_CAP_BYTES) return null
  return bytes
}

async function defaultPrepare(client: SupabaseClient, clip: OwnedClip): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const objectPath = ownedClipPath(clip)
  let bytes: Buffer | null = null
  if (objectPath) bytes = await bytesFromStorage(client, objectPath)
  if (!bytes && clip.trustedExternalUrl && clip.videoUrl?.trim() === clip.trustedExternalUrl) {
    bytes = await bytesFromUrl(clip.trustedExternalUrl)
  }
  if (!bytes) throw new Error('unread')
  const dir = await mkdtemp(join(tmpdir(), 'check-ad-'))
  const path = join(dir, 'ad.mp4')
  await writeFile(path, bytes)
  return {
    path,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

type Hold = 'ok' | 'insufficient' | 'duplicate' | 'failed'

async function holdUsage(client: SupabaseClient, publisherId: string, dedupeId: string): Promise<Hold> {
  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    const { data, error } = await client.rpc('deduct_credits', {
      p_publisher_id: publisherId,
      p_amount: AD_REVIEW_HOLD_CENTS,
      p_description: 'Ad check',
      p_dedupe_id: dedupeId,
    })
    if (error) {
      if (error.message?.includes('Insufficient credits')) return 'insufficient'
      console.error('[mcp/check-ad] charge failed')
      return 'failed'
    }
    if (data === -1) return 'duplicate'
    return 'ok'
  } catch {
    console.error('[mcp/check-ad] charge failed')
    return 'failed'
  }
}

async function refundHold(client: SupabaseClient, publisherId: string, dedupeId: string): Promise<void> {
  const { error } = await client.rpc('refund_credits', {
    p_publisher_id: publisherId,
    p_amount: AD_REVIEW_HOLD_CENTS,
    p_description: 'Ad check returned',
    p_usage_ref: dedupeUsageRef(dedupeId),
  })
  if (error) console.error('[mcp/check-ad] refund failed')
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
  return client.from(QUOTE_TABLE)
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
    return { kind: 'reply', result: text(checkAdQuoteText(quoteId), true) }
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

async function brandFor(
  client: SupabaseClient,
  publisherId: string,
  clip: OwnedClip,
  loadBrand: CheckAdOptions['loadBrand'],
): Promise<{ brand: AdReviewBrand; workspaceId: string | null }> {
  let workspaceId = clip.workspaceId
  if (workspaceId && clip.source === 'media') {
    const allowed = await workspaceAccess(client, workspaceId, publisherId)
    if (allowed === 'error') throw new Error('workspace')
    if (allowed === 'no') workspaceId = null
  }
  if (!workspaceId) workspaceId = await findPersonalWorkspaceId(client, publisherId)
  if (!workspaceId) return { brand: accountBrand(), workspaceId: null }
  const brand = await (loadBrand ?? loadAdReviewBrand)(client, workspaceId)
  return { brand, workspaceId }
}

export async function checkAd(
  publisherId: string,
  input: CheckAdInput,
  options: CheckAdOptions = {},
): Promise<CheckAdResult> {
  const actor = options.actor ?? await mcpToolActorForPublisher(publisherId, options.client)
  assertToolAllowed('check_ad', actor)

  const hasAd = Boolean(input.adId)
  const hasMedia = Boolean(input.mediaId)
  if (hasAd === hasMedia) {
    return text(
      hasAd
        ? 'Pass one id, the library ad or the media id.'
        : 'Pass the ad id from your library, or a media id.',
      true,
    )
  }

  const client = options.client ?? await createServiceClient()
  let loaded: OwnedClip | null | 'error'
  if (input.mediaId) loaded = await loadMedia(client, publisherId, input.mediaId)
  else if (input.adId) loaded = await loadAd(client, publisherId, input.adId)
  else return text('Pass the ad id from your library, or a media id.', true)
  if (loaded === 'error') return text(LINK_SERVER_ERROR, true)
  if (!loaded) return text(LINK_NOT_FOUND)
  const file = await clipFile(client, loaded)
  if (file === 'foreign') return text(FOREIGN_FILE, true)
  if (file === 'missing') return text(LINK_NOT_READY)
  const clipPath = clipPathForQuote(loaded)
  if (!clipPath) return text(FOREIGN_FILE, true)

  const platform: AdPlatform = input.platform ?? 'tiktok'
  const now = options.now?.() ?? Date.now()
  const binding: QuoteBinding = {
    publisherId,
    clipId: loaded.id,
    clipKind: loaded.source,
    clipPath,
    platform,
  }
  const gate = await takeQuote(client, input, binding, new Date(now).toISOString(), options.createId)
  if (gate.kind === 'reply') return gate.result
  const quoteId = gate.quoteId
  // A refunded attempt leaves its deduction row. deduct_credits refuses that id forever,
  // so each claim uses a new id. The quote id still decides who may run.
  const dedupeId = randomUUID()

  let deducted = false
  let finished = false
  let unreadable: AdReviewUnreadable | null = null
  let cleanup: (() => Promise<void>) | null = null
  try {
    const { brand, workspaceId } = await brandFor(client, publisherId, loaded, options.loadBrand)
    const held = await holdUsage(client, publisherId, dedupeId)
    if (held === 'insufficient') {
      return text('Your weekly usage is used up, so this was not checked. It comes back when your week resets, or add extra usage.', true)
    }
    if (held === 'duplicate') {
      // This attempt's id was already charged and not refunded. Leave the claim so a new id cannot charge again.
      finished = true
      return text(REUSED_QUOTE, true)
    }
    if (held === 'failed') return text('The usage charge failed. Try again.', true)
    deducted = true

    const prepare = options.prepareVideo ?? ((clip: OwnedClip) => defaultPrepare(client, clip))
    const file = await prepare(loaded)
    cleanup = file.cleanup
    const review = await (options.review ?? reviewAdVideo)({
      videoPath: file.path,
      brand,
      platform,
      workspaceId,
      onCompletion: workspaceId
        ? (completion) => {
            void recordOpenRouterCost(client, {
              workspaceId,
              actorUserId: publisherId,
              operation: AD_REVIEW_LEDGER_OPERATION,
              completion,
            }).catch(() => undefined)
          }
        : undefined,
    })
    const settled = await settleExactCost(client, {
      publisherId,
      dedupeKey: dedupeId,
      holdCents: AD_REVIEW_HOLD_CENTS,
      costUsd: review.costUsd ?? 0,
      complete: review.costUsd != null,
      description: 'Ad check unused usage',
      usageRef: dedupeUsageRef(dedupeId),
    })
    const resultText = formatAdCheck(review, settled.chargedCents)
    await saveQuoteResult(client, quoteId, packStoredResult(resultText, adCheckData(review, settled.chargedCents)))
    finished = true
    return text(resultText, false, adCheckData(review, settled.chargedCents))
  } catch (error) {
    if (error instanceof AdReviewUnreadable) unreadable = error
    else return text(LINK_SERVER_ERROR, true)
  } finally {
    // One exit for every failure after the claim. Refund first, then put the row back to quoted.
    if (deducted && !finished) await refundHold(client, publisherId, dedupeId)
    if (unreadable) {
      const saved = await saveQuoteResult(client, quoteId, unreadable.message)
      if (saved) finished = true
    }
    if (!finished) await releaseClaim(client, quoteId)
    await cleanup?.().catch(() => undefined)
  }
  return text(unreadable?.message ?? LINK_SERVER_ERROR, true)
}
