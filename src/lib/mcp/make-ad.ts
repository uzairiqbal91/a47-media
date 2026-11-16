/**
 * MCP `make_ad`: read a product link, plan one or three Seedance ads, quote the
 * set once, and start only after `confirmedUsageCents` matches that quote.
 * Finished rows are the caller's own `ai_video_generations` (their library).
 * This does not post anywhere. A job that already started is not refunded here.
 * A job that fails before it starts, or fails for real, is refunded by the video route.
 */

import { createHash } from 'node:crypto'
import { AUTO_CHECK_QUEUED_NOTE, autoCheckMode, autoCheckStartInput, enqueueAutoCheck, type AutoCheckMode } from '@/lib/ads/auto-check-ad'
import { captionBurnFromPlan, saveAdCaptionPlan, type AdCaptionBeat, type CaptionBurnMeta } from '@/lib/ads/burn-ad-captions'
import {
  adLookFor,
  adSetQuoteText,
  chargeInputsForAdSet,
  chooseAdBriefs,
  planAdSet,
  quoteAdPlans,
  resolveMakeAdRequest,
  withBrandColours,
  withProductAnchor,
  type AdBrandLook,
  type AdProductFacts,
} from '@/lib/ads/ads-from-product-link'
import { NO_PRODUCT_IMAGE, readProductFacts } from '@/lib/ads/read-product-link'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'
import { chooseAdBrandWorkspace, type AdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import { pickBrandWhenNoneNamed } from '@/lib/mcp/pick-brand'
import { resolveVideoKit } from '@/lib/clip-reel/video-kit-store'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import { saveProductReference } from '@/lib/mcp/product-reference'
import { reelModeRefusal, type ActorLookup } from '@/lib/mcp/reel-mode'
import { urlSafeToFetch } from '@/lib/net/safe-fetch'
import { startVideo } from '@/lib/mcp/start-media'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import type { AdMode } from '@/lib/ads/ad-templates'
import { createServiceClient } from '@/lib/supabase/server'
import { formatUsageDollars } from '@/lib/usage/prices'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const KEY = /^[A-Za-z0-9_.:-]{8,180}$/

export type MakeAdInput = {
  productUrl: string
  count?: number
  durationSec?: number
  /** `reel` (ENG-2037) makes an organic Reel, 15–20 s, ending on a send line. Default `ad`. */
  mode?: AdMode
  template?: string
  style?: string
  confirmedUsageCents?: number
  idempotencyKey?: string
  /** ENG-2071: the brand workspace the ad is for. Left out: the caller's own brand, as before. */
  workspaceId?: string
}

type FactRead = (url: string, publisherId: string) => Promise<{ ok: true; facts: AdProductFacts } | { ok: false; message: string }>
type BrandRead = (publisherId: string, workspaceId: string | null) => Promise<AdBrandLook | null>
type StartOne = (publisherId: string, input: McpVideoStartInput) => Promise<MediaLinkResult>
type SaveCaptions = (publisherId: string, generationId: string, beats: AdCaptionBeat[], meta?: CaptionBurnMeta) => Promise<void>
type QueueCheck = (ad: { generationId: string; publisherId: string; startInput: Record<string, unknown>; beats: AdCaptionBeat[] }) => Promise<boolean>
type SaveProductImage = (publisherId: string, imageUrl: string) => Promise<{ ok: true; id: string } | { ok: false; message: string }>
type ChooseBrand = (publisherId: string, requested: string | undefined) => Promise<AdBrandWorkspace>
type SaveWorkspace = (publisherId: string, generationId: string, workspaceId: string) => Promise<void>

export type MakeAdDeps = {
  readFacts?: FactRead
  loadBrand?: BrandRead
  startOne?: StartOne
  saveCaptions?: SaveCaptions
  saveProductImage?: SaveProductImage
  /** ENG-2049: queue the automatic check. Best effort: a miss never stops the ad. */
  queueCheck?: QueueCheck
  /** The off switch (`AD_AUTO_CHECK_ENABLED`). Off: no row is added and the reply promises no check. */
  autoCheckMode?: () => AutoCheckMode
  /** Who the caller is. Reel mode is staff only (ENG-2037). */
  lookupActor?: ActorLookup
  /** ENG-2071: which brand workspace the ad is for (the named one, or the personal brand). */
  chooseBrand?: ChooseBrand
  /** ENG-2071: records the brand workspace on the video row, so check_ad judges the same brand. */
  saveWorkspace?: SaveWorkspace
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

/** The brand kit a workspace owns (`brand_kits.client_workspace_id`), the same row Mission Control edits. */
async function workspaceBrandKit(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  workspaceId: string,
): Promise<{ kit: Record<string, unknown> | null; workspaceId: string }> {
  const { data, error } = await service
    .from('brand_kits')
    .select('colors, brand_claims')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return { kit: (data as Record<string, unknown> | null) ?? null, workspaceId }
}

/** The video's look: the named brand workspace's kit, or (no workspace) the caller's own brand, as before. */
export async function loadAdBrand(publisherId: string, workspaceId: string | null = null): Promise<AdBrandLook | null> {
  try {
    const service = await createServiceClient()
    const resolved = workspaceId
      ? await workspaceBrandKit(service, workspaceId)
      : await resolvePersonalBrandKit(service, publisherId, 'colors, brand_claims')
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

function idempotencyBase(
  input: MakeAdInput,
  count: number,
  durationSec: number,
  mode: AdMode,
  usageCents: number,
  imageUrl: string,
  prompts: readonly string[],
  workspaceId: string | null,
): string {
  // Seedance 2.5 prices reveal and talking-head the same, so the price alone cannot tell them apart.
  // The key binds the plan that will actually be sent: template, style, and each final prompt.
  const scope = createHash('sha256')
    .update(JSON.stringify({
      productUrl: input.productUrl,
      imageUrl,
      count,
      durationSec,
      // Only a Reel adds the mode, so an ad's key is the key it had before ENG-2037.
      ...(mode === 'reel' ? { mode } : {}),
      // Only a named brand adds it, so an ad with no brand workspace keeps the key it had before ENG-2071.
      ...(workspaceId ? { workspaceId } : {}),
      usageCents,
      template: input.template?.trim() ?? '',
      style: input.style?.trim() ?? '',
      prompts,
    }))
    .digest('hex')
  const given = input.idempotencyKey?.trim()
  if (given && KEY.test(given)) return `${given}.${scope.slice(0, 16)}`
  return `make-ad.${scope.slice(0, 32)}`
}

async function saveVideoWorkspace(publisherId: string, generationId: string, workspaceId: string): Promise<void> {
  const service = await createServiceClient()
  const { error } = await service
    .from('ai_video_generations')
    .update({ client_workspace_id: workspaceId })
    .eq('id', generationId)
    .eq('publisher_id', publisherId)
  if (error) throw new Error(error.message)
}

async function saveStartedCaptions(
  publisherId: string,
  generationId: string,
  beats: AdCaptionBeat[],
  meta?: CaptionBurnMeta,
): Promise<void> {
  const service = await createServiceClient()
  await saveAdCaptionPlan(service, publisherId, generationId, beats, meta)
}

async function queueStartedCheck(ad: Parameters<QueueCheck>[0]): Promise<boolean> {
  const service = await createServiceClient()
  return enqueueAutoCheck(service, ad)
}

async function defaultChooseBrand(publisherId: string, requested: string | undefined): Promise<AdBrandWorkspace> {
  const service = await createServiceClient()
  if (requested) return chooseAdBrandWorkspace(service, publisherId, requested)
  // ENG-2119: no brand named. Their only brand (named in the quote), or a question; a customer before the
  // launch keeps their own brand, as before.
  const pick = await pickBrandWhenNoneNamed(service, publisherId)
  switch (pick.kind) {
    case 'own':
      return { ok: true, workspaceId: null, name: null }
    case 'brand':
      return chooseAdBrandWorkspace(service, publisherId, pick.workspaceId)
    case 'ask':
      return { ok: false, text: pick.text, isError: false, reason: 'ask' }
    case 'unread':
      return { ok: false, text: pick.text, isError: true, reason: 'unread' }
  }
}

function failed(text: string): MediaLinkResult {
  return { text, error: true }
}

/** ENG-2120: a price quote or a question for the person is a normal answer, not a tool error. */
function asked(text: string): MediaLinkResult {
  return { text }
}

export async function makeAd(
  publisherId: string,
  input: MakeAdInput,
  deps: MakeAdDeps = {},
): Promise<MediaLinkResult> {
  const request = resolveMakeAdRequest(input)
  if (!request.ok) return asked(request.ask)
  const refused = await reelModeRefusal(publisherId, input.mode, deps.lookupActor)
  if (refused) return failed(refused)

  const readFacts = deps.readFacts ?? readProductFacts
  const loadBrand = deps.loadBrand ?? loadAdBrand
  const startOne = deps.startOne ?? startVideo
  const saveCaptions = deps.saveCaptions ?? saveStartedCaptions
  const saveImage = deps.saveProductImage ?? saveProductReference
  const queueCheck = deps.queueCheck ?? queueStartedCheck
  const saveWorkspace = deps.saveWorkspace ?? saveVideoWorkspace
  const checking = (deps.autoCheckMode ?? autoCheckMode)() !== 'off'
  const look = adLookFor({ template: input.template, style: input.style })
  if ('error' in look) return failed(look.error)

  // Checked before any quote or charge: a brand the caller may not use, or one still locked, stops here.
  const chosen = await (deps.chooseBrand ?? defaultChooseBrand)(publisherId, input.workspaceId)
  if (!chosen.ok) return chosen.reason === 'ask' ? asked(chosen.text) : failed(chosen.text)
  const workspaceId = chosen.workspaceId
  const brandLine = chosen.name ? `Brand: ${chosen.name}.\n` : ''

  const [read, brand] = await Promise.all([
    readFacts(input.productUrl, publisherId),
    loadBrand(publisherId, workspaceId),
  ])
  if (!read.ok) return failed(read.message)
  const imageUrl = read.facts.imageUrl
  if (!imageUrl || !(await urlSafeToFetch(imageUrl))) return failed(NO_PRODUCT_IMAGE)

  const briefs = chooseAdBriefs({
    count: request.count,
    durationSec: request.durationSec,
    mode: request.mode,
    facts: read.facts,
    styleSetId: brand?.styleSetId,
    claim: brand?.claim,
    template: input.template,
    style: input.style,
  })
  if (!Array.isArray(briefs)) return failed(briefs.error)
  const planned = planAdSet(briefs)
  if (!planned.ok) return failed(planned.error)

  const coloured = planned.plans.map((plan) => withProductAnchor(withBrandColours(plan, brand?.colours ?? []), read.facts))
  const quote = quoteAdPlans(coloured)
  if (!quote.ok) return failed(quote.message)

  const charge = chargeInputsForAdSet(
    quote,
    input.confirmedUsageCents,
    idempotencyBase(input, request.count, request.durationSec, request.mode ?? 'ad', quote.usageCents, imageUrl, coloured.map((plan) => plan.prompt), workspaceId),
  )
  if (!charge.ready) {
    return asked(brandLine + adSetQuoteText(quote, {
      product: read.facts.product,
      category: read.facts.category,
      imageUrl,
      style: briefs[0]?.style,
      ...(request.mode === 'reel' ? { reel: { durationSec: request.durationSec } } : {}),
    }))
  }

  const saved = await saveImage(publisherId, imageUrl)
  if (!saved.ok) return failed(saved.message)
  const reference = { id: saved.id, role: 'reference_image' as const }

  const started: { queued: boolean; name: string; id: string; cents: number; item: NonNullable<MediaLinkResult['item']> }[] = []
  for (const [index, video] of charge.inputs.entries()) {
    let result: MediaLinkResult
    try {
      result = await startOne(publisherId, { ...video, references: [reference] })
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
    // Without the brand on the row the check would judge the personal brand, so a failed save skips it.
    let brandSaved = true
    if (workspaceId) {
      try {
        await saveWorkspace(publisherId, result.item.id, workspaceId)
      } catch (error) {
        brandSaved = false
        console.error('[mcp/make-ad] brand workspace was not saved on the video', {
          publisherId,
          id: result.item.id,
          message: error instanceof Error ? error.message : 'unknown',
        })
      }
    }
    const source = coloured[index]
    const burn = source && source.medium === 'video'
      ? captionBurnFromPlan(source)
      : { beats: [] as AdCaptionBeat[], meta: undefined }
    try {
      await saveCaptions(publisherId, result.item.id, burn.beats, burn.meta)
    } catch (error) {
      console.error('[mcp/make-ad] caption plan was not saved', {
        publisherId,
        id: result.item.id,
        message: error instanceof Error ? error.message : 'unknown',
      })
    }
    // A Reel (ENG-2037) has no offer or shop line by design, so the ad check would fail it.
    const queued = request.mode === 'reel' || !checking || !brandSaved
      ? false
      : await queueCheck({
        generationId: result.item.id,
        publisherId,
        startInput: autoCheckStartInput({ ...video, references: [reference] }),
        beats: burn.beats,
      }).catch((error: unknown) => {
        console.error('[mcp/make-ad] automatic check was not queued', {
          publisherId,
          id: result.item?.id,
          message: error instanceof Error ? error.message : 'unknown',
        })
        return false
      })
    started.push({
      queued,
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
  const checkNote = started.some((job) => job.queued) ? `\n${AUTO_CHECK_QUEUED_NOTE}` : ''
  return {
    text: `${brandLine}${library} Saved to your library. Nothing was posted.\n${lines.join('\n')}${checkNote}`,
    item: started[0]?.item,
  }
}
