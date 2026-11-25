/**
 * MCP `resize_ad`: reframe and/or upscale one ad the caller already owns.
 * The first call stores a quote and starts nothing. A later call starts only when
 * `quoteId` and `confirmedUsageCents` match that row. The new file is a library video.
 * This does not post anywhere. Money moves only inside the reframe and upscale services.
 */

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { LINK_NOT_FOUND, LINK_NOT_READY, LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'
import { COPY_NOT_SAVED, persistProviderVideo, type PersistProviderVideoResult } from '@/lib/storage/persist-provider-video'
import { assertToolAllowed, mcpToolActorForPublisher, type McpToolActor } from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'
import { formatUsageDollars } from '@/lib/usage/prices'
import { isRefundError } from '@/lib/video/refund-error'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import type { UpscaleTarget } from '@/lib/ai/topaz-video-upscale'
import {
  inspectUpscaleSource,
  quoteUpscale,
  startUpscale,
  reconcileUpscale,
  UpscaleError,
  videoUpscaleEnabled,
  type StartUpscaleResult,
} from '@/lib/video-upscale/upscale-service'
import { sameShape, type ReframeResolution } from '@/lib/video-reframe/reframe-shape'
import {
  inspectReframeSource,
  quoteReframe,
  resolveReframeSource,
  startReframe,
  reconcileReframe,
  ReframeError,
  videoReframeEnabled,
  type ReframeChoice,
  type ReframeSource,
  type StartReframeResult,
} from '@/lib/video-reframe/reframe-service'
import { checkGuestWorkspace } from '@/lib/workspace/guest-own-account'

const QUOTE_TTL_MS = 15 * 60 * 1000
const QUOTE_TABLE = 'resize_ad_quotes'
const REFRAME_RESOLUTION: ReframeResolution = '720p'
const UPSCALE_TARGET: UpscaleTarget = '1080p'
const ASPECTS = ['9:16', '1:1', '16:9', '4:5'] as const

const MISSING_QUOTE = 'Pass the quoteId from the quote. A number by itself does not start the resize.'
const MISSING_CENTS = 'Pass confirmedUsageCents from the quote. The quote id alone does not start it.'
const MISMATCHED_QUOTE = 'That quote does not match this ad.'
const EXPIRED_QUOTE = 'That quote expired. Ask for a new quote.'
const REUSED_QUOTE = 'That quote was already used. Ask for a new quote.'
const USAGE_USED = 'Your weekly usage is used up, so this was not started.'
const NO_PRICE = 'This resize has no price. Nothing was started.'
const FOREIGN_PATH = 'That file is not in this account.'
const FAILED_REFUNDED = 'This resize failed and the charge was returned. Nothing was posted.'
/** Marks a stored result that has no job id, so a later read stays an error. */
const STORED_ERROR = 'error\n'
const FAILED_HELD = 'This resize failed. The refund did not go through, so the charge is still on your account.'
const REFUND_RETURNING = 'This resize failed. The charge is being returned.'
const PENDING_COPY = 'We could not tell if this started. The charge stays until we know. Nothing was posted.'
const WORKING_COPY = 'Still working. It saves to your library when it is ready. Nothing was posted.'
const READY_COPY = 'Ready. It is in your library. Nothing was posted.'

export const resizeAdInputSchema = z.object({
  mediaId: z.uuid().optional(),
  aspectRatio: z.enum(ASPECTS).optional(),
  upscale: z.boolean().optional(),
  confirmedUsageCents: z.number().int().min(0).max(1_000_000).optional(),
  quoteId: z.uuid().optional(),
})

export type ResizeAdInput = z.infer<typeof resizeAdInputSchema>
export type ResizeAspect = (typeof ASPECTS)[number]

export type ResizeAdResult = {
  text: string
  error?: boolean
}

type QuoteState = 'quoted' | 'claimed' | 'done'

type QuoteRow = {
  quote_id: string
  publisher_id: string
  media_id: string
  workspace_id: string | null
  aspect_ratio: ResizeAspect | ''
  upscale: boolean
  cents: number
  reframe_cents: number
  upscale_cents: number
  expires_at: string
  state: QuoteState
  result_text: string | null
}

type OwnedAd = {
  mediaId: string
  workspaceId: string | null
  storagePath: string
}

export type ResizeAdDeps = {
  client?: SupabaseClient
  actor?: McpToolActor
  now?: () => number
  createId?: () => string
  inspectReframe?: typeof inspectReframeSource
  inspectUpscale?: typeof inspectUpscaleSource
  quoteReframe?: typeof quoteReframe
  quoteUpscale?: typeof quoteUpscale
  startReframe?: typeof startReframe
  startUpscale?: typeof startUpscale
  resolveSource?: typeof resolveReframeSource
  persistVideo?: (
    client: SupabaseClient,
    mediaId: string,
    options: { pastWindow: true },
  ) => Promise<PersistProviderVideoResult>
  reframeEnabled?: () => boolean
  upscaleEnabled?: () => boolean
  reconcileReframe?: typeof reconcileReframe
  reconcileUpscale?: typeof reconcileUpscale
  workspaceAccess?: (
    client: SupabaseClient,
    workspaceId: string,
    publisherId: string,
  ) => Promise<'ok' | 'no' | 'error'>
}

/**
 * ENG-1987: a new shape and a 1080p upscale in one call would sharpen the original clip, not the new shape,
 * and charge for both. Until the upscale can run on the reframed file, the two are separate calls.
 */
export const SHAPE_AND_UPSCALE =
  'Pick one: a new shape (aspectRatio) or sharpening to 1080p (upscale: true). Asked together, the original clip would be sharpened, not the new shape. Nothing was quoted or charged.'

/** An older quote that asked for both. It was never started, so nothing was charged for it. */
export const SHAPE_AND_UPSCALE_QUOTE =
  'That quote asked for a new shape and sharpening together, which is now two separate steps. It was not started and nothing was charged. Ask for a new shape, or for sharpening, on its own.'

export function resizeAdQuoteText(quoteId: string, cents: number): string {
  const dollars = formatUsageDollars(cents)
  return `This would use ${dollars}. Say yes to start. Nothing is posted. quoteId: ${quoteId}. confirmedUsageCents: ${cents}.`
}

function text(value: string, error = false): ResizeAdResult {
  return error ? { text: value, error: true } : { text: value }
}

function isAspect(value: string): value is ResizeAspect {
  return (ASPECTS as readonly string[]).includes(value)
}

function asRow(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  return data as Record<string, unknown>
}

function quoteTable(client: SupabaseClient) {
  return client.from(QUOTE_TABLE)
}

function choiceFor(aspect: ResizeAspect): ReframeChoice {
  return {
    mode: 'ai_fill',
    aspectRatio: aspect,
    resolution: REFRAME_RESOLUTION,
    prompt: null,
    position: null,
  }
}

async function defaultWorkspaceAccess(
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

function reframeFailure(error: ReframeError): ResizeAdResult {
  if (error.code === 'foreign_path') return text(FOREIGN_PATH, true)
  if (error.code === 'not_found') return text(LINK_NOT_FOUND)
  if (error.code === 'not_ready') return text(LINK_NOT_READY)
  return text(error.message, true)
}

/** Why a provider file could not be copied. Never a "try again" when the link is gone. */
function copyFailure(reason: string): string {
  if (reason === 'no provider video' || reason === 'missing') {
    return 'This video has no source link to copy into storage.'
  }
  if (reason === 'provider link expired' || reason === 'source expired') {
    return 'The source link for this video has expired, so it cannot be copied into storage.'
  }
  const http = /HTTP (\d+)/.exec(reason)
  if (http && (http[1] === '401' || http[1] === '403' || http[1] === '404' || http[1] === '410')) {
    return `The source link for this video has expired (HTTP ${http[1]}), so it cannot be copied into storage.`
  }
  if (reason === 'in progress') return 'This video is already being copied into storage.'
  if (reason === 'saved without a file') {
    return 'This video is marked saved, but the file is not in our storage.'
  }
  if (reason === 'not pending') {
    return 'This video cannot be copied into storage from its current save state.'
  }
  if (reason === COPY_NOT_SAVED) return COPY_NOT_SAVED
  return `This video could not be copied into storage: ${reason}.`
}

async function resolveStored(
  client: SupabaseClient,
  publisherId: string,
  mediaId: string,
  deps: ResizeAdDeps,
) {
  return (deps.resolveSource ?? resolveReframeSource)(client, publisherId, { generationId: mediaId })
}

async function loadOwned(
  client: SupabaseClient,
  publisherId: string,
  mediaId: string,
  deps: ResizeAdDeps,
): Promise<{ ok: true; ad: OwnedAd } | { ok: false; result: ResizeAdResult }> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, client_workspace_id, storage_path')
    .eq('id', mediaId)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error) return { ok: false, result: text(LINK_SERVER_ERROR, true) }
  const row = asRow(data)
  if (!row || row.publisher_id !== publisherId || row.id !== mediaId) {
    return { ok: false, result: text(LINK_NOT_FOUND) }
  }
  const rawPath = typeof row.storage_path === 'string' ? row.storage_path : null
  if (rawPath && !ownedStoragePath(publisherId, rawPath)) {
    return { ok: false, result: text(FOREIGN_PATH, true) }
  }
  const workspaceId = typeof row.client_workspace_id === 'string' ? row.client_workspace_id : null
  if (workspaceId) {
    const access = await (deps.workspaceAccess ?? defaultWorkspaceAccess)(client, workspaceId, publisherId)
    if (access === 'error') return { ok: false, result: text(LINK_SERVER_ERROR, true) }
    if (access === 'no') return { ok: false, result: text(LINK_NOT_FOUND) }
  }
  try {
    const ref = await resolveStored(client, publisherId, mediaId, deps)
    return { ok: true, ad: { mediaId, workspaceId, storagePath: ref.storagePath } }
  } catch (caught) {
    if (!(caught instanceof ReframeError)) {
      console.error('[mcp/resize-ad] source lookup failed')
      return { ok: false, result: text(LINK_SERVER_ERROR, true) }
    }
    if (caught.code !== 'not_stored') return { ok: false, result: reframeFailure(caught) }
  }

  const saved = await (deps.persistVideo ?? persistProviderVideo)(client, mediaId, { pastWindow: true })
  if (!saved.ok) return { ok: false, result: text(copyFailure(saved.reason), true) }

  try {
    const ref = await resolveStored(client, publisherId, mediaId, deps)
    return { ok: true, ad: { mediaId, workspaceId, storagePath: ref.storagePath } }
  } catch (caught) {
    if (caught instanceof ReframeError) {
      if (caught.code === 'not_stored') {
        return { ok: false, result: text('The copy finished, but this video is still not in our storage.', true) }
      }
      return { ok: false, result: reframeFailure(caught) }
    }
    console.error('[mcp/resize-ad] source lookup failed')
    return { ok: false, result: text(LINK_SERVER_ERROR, true) }
  }
}

type Priced = {
  aspect: ResizeAspect | null
  upscale: boolean
  reframeCents: number
  upscaleCents: number
}

async function priceResize(
  client: SupabaseClient,
  publisherId: string,
  storagePath: string,
  input: ResizeAdInput,
  deps: ResizeAdDeps,
): Promise<Priced> {
  const explicitAspect = input.aspectRatio ?? null
  const explicitUpscale = input.upscale === true
  const implicit = explicitAspect == null && !explicitUpscale
  let aspect = explicitAspect
  let upscale = explicitUpscale
  let reframeSource: ReframeSource | null = null

  if (aspect || implicit) {
    try {
      reframeSource = await (deps.inspectReframe ?? inspectReframeSource)(client, storagePath)
    } catch (caught) {
      if (caught instanceof ReframeError && caught.code === 'too_long' && implicit) {
        aspect = null
        upscale = true
      } else {
        throw caught
      }
    }
  }

  if (implicit && reframeSource) {
    if (sameShape(reframeSource.width, reframeSource.height, '1:1')) {
      aspect = null
      upscale = true
    } else {
      aspect = '1:1'
    }
  }

  let reframeCents = 0
  if (aspect) {
    const source = reframeSource ?? await (deps.inspectReframe ?? inspectReframeSource)(client, storagePath)
    const quote = await (deps.quoteReframe ?? quoteReframe)(source, choiceFor(aspect), {
      publisherId,
      writePrompt: false,
    })
    reframeCents = quote.cents
  }

  let upscaleCents = 0
  if (upscale) {
    const source = await (deps.inspectUpscale ?? inspectUpscaleSource)(client, storagePath)
    const quote = await (deps.quoteUpscale ?? quoteUpscale)(source, UPSCALE_TARGET)
    upscaleCents = quote.cents
  }

  return { aspect, upscale, reframeCents, upscaleCents }
}

function asQuoteRow(data: unknown): QuoteRow | null {
  const row = asRow(data)
  if (!row) return null
  const state = row.state
  const aspect = row.aspect_ratio
  if (state !== 'quoted' && state !== 'claimed' && state !== 'done') return null
  if (typeof aspect !== 'string' || (aspect !== '' && !isAspect(aspect))) return null
  if (typeof row.quote_id !== 'string' || typeof row.publisher_id !== 'string') return null
  if (typeof row.media_id !== 'string' || typeof row.expires_at !== 'string') return null
  if (typeof row.cents !== 'number' || typeof row.reframe_cents !== 'number' || typeof row.upscale_cents !== 'number') {
    return null
  }
  if (typeof row.upscale !== 'boolean') return null
  return {
    quote_id: row.quote_id,
    publisher_id: row.publisher_id,
    media_id: row.media_id,
    workspace_id: typeof row.workspace_id === 'string' ? row.workspace_id : null,
    aspect_ratio: aspect === '' ? '' : aspect,
    upscale: row.upscale,
    cents: row.cents,
    reframe_cents: row.reframe_cents,
    upscale_cents: row.upscale_cents,
    expires_at: row.expires_at,
    state,
    result_text: typeof row.result_text === 'string' ? row.result_text : null,
  }
}

async function readQuote(client: SupabaseClient, quoteId: string): Promise<QuoteRow | null | 'error'> {
  const { data, error } = await quoteTable(client).select('*').eq('quote_id', quoteId).maybeSingle()
  if (error) return 'error'
  if (!data) return null
  return asQuoteRow(data) ?? 'error'
}

function matchesRequest(row: QuoteRow, input: ResizeAdInput): boolean {
  if (input.mediaId && input.mediaId !== row.media_id) return false
  if (input.aspectRatio && input.aspectRatio !== row.aspect_ratio) return false
  if (input.upscale != null && input.upscale !== row.upscale) return false
  return true
}

async function releaseClaim(client: SupabaseClient, quoteId: string): Promise<void> {
  await quoteTable(client)
    .update({ state: 'quoted' })
    .eq('quote_id', quoteId)
    .eq('state', 'claimed')
    .select('quote_id')
    .maybeSingle()
}

function storedResultText(resultText: string, isError: boolean): string {
  if (!isError || jobIds(resultText).length > 0) return resultText
  return `${STORED_ERROR}${resultText}`
}

async function saveQuoteResult(
  client: SupabaseClient,
  quoteId: string,
  resultText: string,
  isError = false,
): Promise<void> {
  const { error } = await quoteTable(client)
    .update({ state: 'done', result_text: storedResultText(resultText, isError) })
    .eq('quote_id', quoteId)
    .eq('state', 'claimed')
    .select('quote_id')
    .maybeSingle()
  if (error) console.error('[mcp/resize-ad] could not store the result')
}

async function revertPrice(
  client: SupabaseClient,
  row: QuoteRow,
  reframeCents: number,
  upscaleCents: number,
): Promise<void> {
  await quoteTable(client)
    .update({
      state: 'quoted',
      reframe_cents: reframeCents,
      upscale_cents: upscaleCents,
      cents: reframeCents + upscaleCents,
    })
    .eq('quote_id', row.quote_id)
    .eq('state', 'claimed')
    .select('quote_id')
    .maybeSingle()
}

function startedLines(ids: string[]): string {
  const lines = ids.map((id) => `id: ${id}`)
  return `Started. It saves to your library when it is ready. Nothing was posted.\n${lines.join('\n')}`
}

function pendingText(id: string): string {
  return `${PENDING_COPY}\nid: ${id}`
}

function jobIds(resultText: string): string[] {
  return [...resultText.matchAll(/^id: (\S+)/gm)].map((match) => match[1])
}

function reframeId(result: StartReframeResult): string | null {
  switch (result.kind) {
    case 'completed':
      return result.generationId
    case 'started':
      return result.id
    case 'pending':
    case 'price_changed':
    case 'insufficient':
    case 'cap_reached':
      return null
    default: {
      const _exhaustive: never = result
      return _exhaustive
    }
  }
}

function refundFailed(caught: unknown): caught is ReframeError | UpscaleError {
  return (caught instanceof ReframeError || caught instanceof UpscaleError) && caught.code === 'refund_failed'
}

async function runStarts(
  client: SupabaseClient,
  publisherId: string,
  row: QuoteRow,
  storagePath: string,
  deps: ResizeAdDeps,
): Promise<ResizeAdResult> {
  const ids: string[] = []
  const ref = { storagePath, generationId: row.media_id }
  try {
    if (row.aspect_ratio) {
      const result = await (deps.startReframe ?? startReframe)(
        client,
        publisherId,
        ref,
        choiceFor(row.aspect_ratio),
        row.reframe_cents,
        null,
      )
      switch (result.kind) {
        case 'price_changed':
          await revertPrice(client, row, result.quote.cents, row.upscale_cents)
          return text(resizeAdQuoteText(row.quote_id, result.quote.cents + row.upscale_cents))
        case 'insufficient':
          await releaseClaim(client, row.quote_id)
          return text(USAGE_USED, true)
        case 'cap_reached':
          await releaseClaim(client, row.quote_id)
          return text('That resize did not start.', true)
        case 'pending': {
          const message = pendingText(result.id)
          await saveQuoteResult(client, row.quote_id, message)
          return text(message, true)
        }
        case 'completed':
        case 'started': {
          const id = reframeId(result)
          if (id) ids.push(id)
          break
        }
        default: {
          const _exhaustive: never = result
          return _exhaustive
        }
      }
    }

    if (row.upscale) {
      const result = await (deps.startUpscale ?? startUpscale)(
        client,
        publisherId,
        ref,
        UPSCALE_TARGET,
        row.upscale_cents,
      )
      const upscaleReply = await finishUpscale(client, row, result, ids)
      if (upscaleReply) return upscaleReply
    }

    const message = startedLines(ids)
    await saveQuoteResult(client, row.quote_id, message)
    return text(message)
  } catch (caught) {
    console.error('[mcp/resize-ad] start failed', caught instanceof Error ? caught.message : 'unknown')
    if (refundFailed(caught)) {
      const message = ids.length > 0 ? `${startedLines(ids)}\n${caught.message}` : caught.message
      await saveQuoteResult(client, row.quote_id, message, true)
      return text(message, true)
    }
    if (ids.length > 0) {
      const message = `${startedLines(ids)}\nThe rest did not start.`
      await saveQuoteResult(client, row.quote_id, message)
      return text(message)
    }
    await releaseClaim(client, row.quote_id)
    if (caught instanceof ReframeError || caught instanceof UpscaleError) return text(caught.message, true)
    return text(LINK_SERVER_ERROR, true)
  }
}

async function finishUpscale(
  client: SupabaseClient,
  row: QuoteRow,
  result: StartUpscaleResult,
  ids: string[],
): Promise<ResizeAdResult | null> {
  switch (result.kind) {
    case 'price_changed':
      if (ids.length > 0) {
        const message = `${startedLines(ids)}\nThe upscale price changed, so that part did not start.`
        await saveQuoteResult(client, row.quote_id, message)
        return text(message)
      }
      await revertPrice(client, row, row.reframe_cents, result.quote.cents)
      return text(resizeAdQuoteText(row.quote_id, row.reframe_cents + result.quote.cents))
    case 'insufficient':
      if (ids.length > 0) {
        const message = `${startedLines(ids)}\nThe upscale did not start because usage is used up.`
        await saveQuoteResult(client, row.quote_id, message)
        return text(message)
      }
      await releaseClaim(client, row.quote_id)
      return text(USAGE_USED, true)
    case 'started':
      ids.push(result.id)
      return null
    case 'pending': {
      const message = ids.length > 0 ? `${startedLines(ids)}\n${pendingText(result.id)}` : pendingText(result.id)
      await saveQuoteResult(client, row.quote_id, message)
      return text(message, true)
    }
    default: {
      const _exhaustive: never = result
      return _exhaustive
    }
  }
}

type LiveJob = {
  status: string
  credits_refunded: boolean
  refundError: boolean
  result_generation_id: string | null
}

function asLiveJob(data: unknown): LiveJob | null {
  const row = asRow(data)
  if (!row || typeof row.status !== 'string') return null
  return {
    status: row.status,
    credits_refunded: row.credits_refunded === true,
    refundError: isRefundError(row.error_message),
    result_generation_id: typeof row.result_generation_id === 'string' ? row.result_generation_id : null,
  }
}

async function readLiveJob(client: SupabaseClient, table: 'video_reframes' | 'video_upscales', id: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await client.from(table).select('*').eq('id', id).maybeSingle()
  if (error || !data) return null
  return asRow(data)
}

function describeJob(id: string, job: LiveJob): ResizeAdResult {
  if (job.status === 'failed') {
    if (job.credits_refunded) return text(FAILED_REFUNDED, true)
    if (job.refundError) return text(FAILED_HELD, true)
    return text(REFUND_RETURNING, true)
  }
  if (job.status === 'completed') {
    return text(`${READY_COPY}\nid: ${job.result_generation_id ?? id}`)
  }
  if (job.status === 'checking') return text(pendingText(id), true)
  return text(`${WORKING_COPY}\nid: ${id}`)
}

async function liveJob(client: SupabaseClient, id: string, deps: ResizeAdDeps): Promise<ResizeAdResult | null> {
  const reframe = await readLiveJob(client, 'video_reframes', id)
  const upscale = reframe ? null : await readLiveJob(client, 'video_upscales', id)
  const row = reframe ?? upscale
  if (!row) return null
  let job = asLiveJob(row)
  if (!job) return null
  if (job.status !== 'failed' && job.status !== 'completed') {
    try {
      if (reframe) await (deps.reconcileReframe ?? reconcileReframe)(client, row as never)
      else await (deps.reconcileUpscale ?? reconcileUpscale)(client, row as never)
      const again = await readLiveJob(client, reframe ? 'video_reframes' : 'video_upscales', id)
      const refreshed = again ? asLiveJob(again) : null
      if (refreshed) job = refreshed
    } catch (caught) {
      console.error('[mcp/resize-ad] reconcile failed', caught instanceof Error ? caught.message : 'unknown')
    }
  }
  return describeJob(id, job)
}

function replayWithoutJob(stored: string): ResizeAdResult {
  if (stored.startsWith(STORED_ERROR)) return text(stored.slice(STORED_ERROR.length), true)
  if (stored.includes('refund did not go through')) return text(stored, true)
  return text(stored)
}

async function replayDone(client: SupabaseClient, row: QuoteRow, deps: ResizeAdDeps): Promise<ResizeAdResult> {
  const raw = row.result_text ?? ''
  const flagged = raw.startsWith(STORED_ERROR)
  const stored = flagged ? raw.slice(STORED_ERROR.length) : raw
  const ids = jobIds(stored)
  const parts: ResizeAdResult[] = []
  for (const id of ids) {
    const live = await liveJob(client, id, deps).catch(() => null)
    if (live) parts.push(live)
  }
  if (parts.length === 0) return replayWithoutJob(raw)
  const error = flagged || parts.some((part) => part.error === true)
  return text(parts.map((part) => part.text).join('\n'), error)
}

function flagsAllow(row: QuoteRow, deps: ResizeAdDeps): ResizeAdResult | null {
  const reframeOn = (deps.reframeEnabled ?? videoReframeEnabled)()
  const upscaleOn = (deps.upscaleEnabled ?? videoUpscaleEnabled)()
  if (row.aspect_ratio && !reframeOn) {
    return text('Reframe is not switched on, so nothing was started.', true)
  }
  if (row.upscale && !upscaleOn) {
    return text('Upscale is not switched on, so nothing was started.', true)
  }
  return null
}

async function confirmQuote(
  client: SupabaseClient,
  publisherId: string,
  input: ResizeAdInput,
  quoteId: string,
  nowIso: string,
  deps: ResizeAdDeps,
): Promise<ResizeAdResult> {
  const existing = await readQuote(client, quoteId)
  if (existing === 'error') return text(LINK_SERVER_ERROR, true)
  if (!existing || existing.publisher_id !== publisherId) return text(MISSING_QUOTE, true)
  if (!matchesRequest(existing, input)) return text(MISMATCHED_QUOTE, true)
  if (existing.expires_at <= nowIso) return text(EXPIRED_QUOTE, true)
  if (existing.state === 'done' && existing.result_text) return replayDone(client, existing, deps)
  if (existing.state === 'claimed') return text(REUSED_QUOTE, true)
  // ENG-1987: a combined quote made before the refusal is never started (a done or claimed one replays above).
  if (existing.aspect_ratio && existing.upscale) return text(SHAPE_AND_UPSCALE_QUOTE, true)
  if (input.confirmedUsageCents == null) return text(MISSING_CENTS, true)
  if (input.confirmedUsageCents !== existing.cents) return text(MISMATCHED_QUOTE, true)

  const owned = await loadOwned(client, publisherId, existing.media_id, deps)
  if (!owned.ok) return owned.result
  const blocked = flagsAllow(existing, deps)
  if (blocked) return blocked

  const { data, error } = await quoteTable(client)
    .update({ state: 'claimed' })
    .eq('quote_id', existing.quote_id)
    .eq('publisher_id', publisherId)
    .eq('media_id', existing.media_id)
    .eq('aspect_ratio', existing.aspect_ratio)
    .eq('upscale', existing.upscale)
    .eq('cents', existing.cents)
    .eq('reframe_cents', existing.reframe_cents)
    .eq('upscale_cents', existing.upscale_cents)
    .eq('state', 'quoted')
    .gt('expires_at', nowIso)
    .select('*')
    .maybeSingle()
  if (error) return text(LINK_SERVER_ERROR, true)
  if (asQuoteRow(data)?.state === 'claimed') {
    return runStarts(client, publisherId, existing, owned.ad.storagePath, deps)
  }

  const again = await readQuote(client, existing.quote_id)
  if (again === 'error') return text(LINK_SERVER_ERROR, true)
  if (!again || again.publisher_id !== publisherId) return text(MISSING_QUOTE, true)
  if (again.expires_at <= nowIso) return text(EXPIRED_QUOTE, true)
  if (again.state === 'done' && again.result_text) return replayDone(client, again, deps)
  return text(REUSED_QUOTE, true)
}

async function openQuote(
  client: SupabaseClient,
  publisherId: string,
  input: ResizeAdInput,
  nowIso: string,
  deps: ResizeAdDeps,
): Promise<ResizeAdResult> {
  if (input.confirmedUsageCents != null) return text(MISSING_QUOTE, true)
  if (!input.mediaId) return text('Pass the ad id from make_ad.', true)
  const owned = await loadOwned(client, publisherId, input.mediaId, deps)
  if (!owned.ok) return owned.result

  let priced: Priced
  try {
    priced = await priceResize(client, publisherId, owned.ad.storagePath, input, deps)
  } catch (caught) {
    if (caught instanceof ReframeError) return reframeFailure(caught)
    if (caught instanceof UpscaleError) return text(caught.message, true)
    console.error('[mcp/resize-ad] quote failed', caught instanceof Error ? caught.message : 'unknown')
    return text(LINK_SERVER_ERROR, true)
  }

  const cents = priced.reframeCents + priced.upscaleCents
  if (cents <= 0 || (!priced.aspect && !priced.upscale)) return text(NO_PRICE, true)
  const quoteId = (deps.createId ?? randomUUID)()
  const { error } = await quoteTable(client).insert({
    quote_id: quoteId,
    publisher_id: publisherId,
    media_id: owned.ad.mediaId,
    workspace_id: owned.ad.workspaceId,
    aspect_ratio: priced.aspect ?? '',
    upscale: priced.upscale,
    cents,
    reframe_cents: priced.reframeCents,
    upscale_cents: priced.upscaleCents,
    expires_at: new Date(Date.parse(nowIso) + QUOTE_TTL_MS).toISOString(),
    state: 'quoted',
    result_text: null,
  }).select('quote_id').maybeSingle()
  if (error) {
    console.error('[mcp/resize-ad] quote insert failed')
    return text(LINK_SERVER_ERROR, true)
  }
  return text(resizeAdQuoteText(quoteId, cents))
}

export async function resizeAd(
  publisherId: string,
  input: ResizeAdInput,
  deps: ResizeAdDeps = {},
): Promise<ResizeAdResult> {
  const actor = deps.actor ?? await mcpToolActorForPublisher(publisherId, deps.client)
  assertToolAllowed('resize_ad', actor)
  const client = deps.client ?? await createServiceClient()
  const nowIso = new Date(deps.now?.() ?? Date.now()).toISOString()
  // A confirm (quoteId) is judged by its quote, so a finished or running one still replays.
  if (!input.quoteId && input.aspectRatio && input.upscale === true) return text(SHAPE_AND_UPSCALE, true)
  if (input.quoteId) return confirmQuote(client, publisherId, input, input.quoteId, nowIso, deps)
  return openQuote(client, publisherId, input, nowIso, deps)
}
