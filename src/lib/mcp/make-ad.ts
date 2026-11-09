/**
 * MCP `make_ad`: read a product link, plan one or three Seedance ads, quote the
 * set once, and start only after `confirmedUsageCents` matches that quote.
 * Finished rows are the caller's own `ai_video_generations` (their library).
 * This does not post anywhere. A job that already started is not refunded here.
 * A job that fails before it starts, or fails for real, is refunded by the video route.
 */

import { createHash } from 'node:crypto'
import { captionBeatsFromPlan, saveAdCaptionPlan, type AdCaptionBeat } from '@/lib/ads/burn-ad-captions'
import {
  chargeInputsForAdSet,
  chooseAdBriefs,
  planAdSet,
  quoteAdPlans,
  resolveMakeAdRequest,
  withBrandColours,
  type AdBrandLook,
  type AdProductFacts,
} from '@/lib/ads/ads-from-product-link'
import { readProductFacts } from '@/lib/ads/read-product-link'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'
import { resolveVideoKit } from '@/lib/clip-reel/video-kit-store'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import { startVideo } from '@/lib/mcp/start-media'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { createServiceClient } from '@/lib/supabase/server'
import { formatUsageDollars } from '@/lib/usage/prices'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const KEY = /^[A-Za-z0-9_.:-]{8,180}$/

export type MakeAdInput = {
  productUrl: string
  count?: number
  durationSec?: number
  confirmedUsageCents?: number
  idempotencyKey?: string
}

type FactRead = (url: string, publisherId: string) => Promise<{ ok: true; facts: AdProductFacts } | { ok: false; message: string }>
type BrandRead = (publisherId: string) => Promise<AdBrandLook | null>
type StartOne = (publisherId: string, input: McpVideoStartInput) => Promise<MediaLinkResult>
type SaveCaptions = (publisherId: string, generationId: string, beats: AdCaptionBeat[]) => Promise<void>

export type MakeAdDeps = {
  readFacts?: FactRead
  loadBrand?: BrandRead
  startOne?: StartOne
  saveCaptions?: SaveCaptions
}

function brandColours(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  const row = value as Record<string, unknown>
  return [row.primary, row.secondary, row.accent].filter(
    (colour): colour is string => typeof colour === 'string' && /^#[0-9a-fA-F]{6}$/.test(colour),
  )
}

function firstClaim(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined
  const claim = value.find((item) => typeof item === 'string' && item.trim().length > 0 && item.trim().length <= 200)
  return typeof claim === 'string' ? claim.trim() : undefined
}

export async function loadAdBrand(publisherId: string): Promise<AdBrandLook | null> {
  try {
    const service = await createServiceClient()
    const resolved = await resolvePersonalBrandKit(service, publisherId, 'colors, brand_claims')
    if (!resolved.kit) return null
    const colours = brandColours(resolved.kit.colors)
    const claim = firstClaim(resolved.kit.brand_claims)
    let styleSetId: string | undefined
    if (resolved.workspaceId) {
      try {
        const kit = await resolveVideoKit(service, resolved.workspaceId, 'reel')
        if (kit.styleId && UUID.test(kit.styleId)) styleSetId = kit.styleId
      } catch (error) {
        console.error('[mcp/make-ad] reel style read failed', {
          publisherId,
          message: error instanceof Error ? error.message : 'unknown',
        })
      }
    }
    if (!styleSetId && colours.length === 0 && !claim) return null
    return {
      ...(styleSetId ? { styleSetId } : {}),
      ...(colours.length > 0 ? { colours } : {}),
      ...(claim ? { claim } : {}),
    }
  } catch (error) {
    console.error('[mcp/make-ad] brand kit read failed', {
      publisherId,
      message: error instanceof Error ? error.message : 'unknown',
    })
    return null
  }
}

function idempotencyBase(input: MakeAdInput, count: number, durationSec: number, usageCents: number): string {
  const given = input.idempotencyKey?.trim()
  if (given && KEY.test(given)) return given
  const hash = createHash('sha256')
    .update(`${input.productUrl}|${count}|${durationSec}|${usageCents}`)
    .digest('hex')
    .slice(0, 32)
  return `make-ad.${hash}`
}

async function saveStartedCaptions(publisherId: string, generationId: string, beats: AdCaptionBeat[]): Promise<void> {
  const service = await createServiceClient()
  await saveAdCaptionPlan(service, publisherId, generationId, beats)
}

function failed(text: string): MediaLinkResult {
  return { text, error: true }
}

export async function makeAd(
  publisherId: string,
  input: MakeAdInput,
  deps: MakeAdDeps = {},
): Promise<MediaLinkResult> {
  const request = resolveMakeAdRequest(input)
  if (!request.ok) return failed(request.ask)

  const readFacts = deps.readFacts ?? readProductFacts
  const loadBrand = deps.loadBrand ?? loadAdBrand
  const startOne = deps.startOne ?? startVideo
  const saveCaptions = deps.saveCaptions ?? saveStartedCaptions

  const [read, brand] = await Promise.all([
    readFacts(input.productUrl, publisherId),
    loadBrand(publisherId),
  ])
  if (!read.ok) return failed(read.message)

  const briefs = chooseAdBriefs({
    count: request.count,
    durationSec: request.durationSec,
    facts: read.facts,
    styleSetId: brand?.styleSetId,
    claim: brand?.claim,
  })
  const planned = planAdSet(briefs)
  if (!planned.ok) return failed(planned.error)

  const coloured = planned.plans.map((plan) => withBrandColours(plan, brand?.colours ?? []))
  const quote = quoteAdPlans(coloured)
  if (!quote.ok) return failed(quote.message)

  const charge = chargeInputsForAdSet(
    quote,
    input.confirmedUsageCents,
    idempotencyBase(input, request.count, request.durationSec, quote.usageCents),
  )
  if (!charge.ready) return failed(charge.text)

  const started: { name: string; id: string; cents: number; item: NonNullable<MediaLinkResult['item']> }[] = []
  for (const [index, video] of charge.inputs.entries()) {
    let result: MediaLinkResult
    try {
      result = await startOne(publisherId, video)
    } catch (error) {
      console.error('[mcp/make-ad] start failed', {
        publisherId,
        index,
        message: error instanceof Error ? error.message : 'unknown',
      })
      result = failed('That ad did not start.')
    }
    if (result.error || !result.item) {
      if (started.length === 0) return result.error ? result : failed(result.text || 'The ad did not start.')
      break
    }
    const beats = captionBeatsFromPlan(coloured[index] ?? { beats: [] })
    try {
      await saveCaptions(publisherId, result.item.id, beats)
    } catch (error) {
      console.error('[mcp/make-ad] caption plan was not saved', {
        publisherId,
        id: result.item.id,
        message: error instanceof Error ? error.message : 'unknown',
      })
    }
    started.push({
      name: quote.jobs[index]?.templateName ?? 'Ad',
      id: result.item.id,
      cents: video.confirmedUsageCents ?? 0,
      item: result.item,
    })
  }

  const usedCents = started.reduce((sum, job) => sum + job.cents, 0)
  const lines = started.map((job) => `${job.name}\nid: ${job.id}`)
  const library = started.length === charge.inputs.length
    ? `Started ${started.length === 1 ? '1 ad' : `${started.length} ads`}. This used ${formatUsageDollars(usedCents)}.`
    : `Started ${started.length} of ${charge.inputs.length}. This used ${formatUsageDollars(usedCents)}. The rest did not start.`
  return {
    text: `${library} Saved to your library. Nothing was posted.\n${lines.join('\n')}`,
    item: started[0]?.item,
  }
}
