/**
 * MCP `make_ad`: read a product link, plan one or three Seedance ads, quote the
 * set once, and start only after `confirmedUsageCents` matches that quote.
 * Finished rows are the caller's own `ai_video_generations` (their library).
 * This does not post anywhere. A job that already started is not refunded here.
 * A job that fails before it starts, or fails for real, is refunded by the video route.
 */

import { createHash, randomBytes } from 'node:crypto'
import { findAdHookPattern } from '@/lib/ads/ad-hooks'
import {
  AD_BENEFIT_LINES_MAX,
  adVoiceIsCalm,
  checkAdBenefit,
  checkAdHook,
  plainAdHook,
  writeAdHooks,
  type AdHookLines,
  type AdHookRequest,
  type AdHookVoice,
} from '@/lib/ads/ad-hook-writer'
import { loadAdReviewBrand } from '@/lib/ads/ad-review-brand'
import { brandAdMusic, loadSavedAdMusic } from '@/lib/ads/ad-music'
import { findAdTemplate } from '@/lib/ads/ad-templates'
import { AUTO_CHECK_QUEUED_NOTE, autoCheckMode, autoCheckStartInput, enqueueAutoCheck, type AutoCheckMode } from '@/lib/ads/auto-check-ad'
import { captionBurnFromPlan, END_CARD_TEXT_MAX, saveAdCaptionPlan, spokenBeatsFromPlan, type AdCaptionBeat, type AdEndCard, type CaptionBurnMeta } from '@/lib/ads/burn-ad-captions'
import {
  adLookFor,
  adSetQuoteText,
  calmAdPlan,
  chargeInputsForAdSet,
  withBenefitLines,
  chooseAdBriefs,
  planAdSet,
  quoteAdPlans,
  resolveMakeAdRequest,
  withBrandColours,
  withInstructionLines,
  withProductAnchor,
  type AdBrandLook,
  type AdProductFacts,
} from '@/lib/ads/ads-from-product-link'
import { planAd, planCaptions, type AdBrief, type AdPlan } from '@/lib/ads/plan-ad'
import { recentReelHooks, REEL_LINE_TIMEOUT_MS, withinMs, writeReelLines, type ReelLineRequest, type ReelOnScreenLines } from '@/lib/ads/reel-line-writer'
import { loadCaptionRules, NO_CAPTION_RULES } from '@/lib/mcp/post-it-caption'
import { asksForNoOnScreenText, briefFromInstruction, isWriterDirection, type InstructionBrief, type InstructionBriefResult } from '@/lib/ads/brief-from-instruction'
import { loadReelNoOnScreenText, reelNeverList } from '@/lib/ads/reel-brand-rules'
import { automationCaptionPlan, saveAutomationPostCaption, type AutomationCaptionJob, type AutomationCaptionOutcome } from '@/lib/ads/automation-post-caption'
import {
  adVideoForceFailEnabled,
  productLinkRequestsAdVideoFail,
  stripAdVideoForceFailQuery,
} from '@/lib/ads/force-ad-video-fail'
import { NO_PRODUCT_IMAGE, readProductFacts } from '@/lib/ads/read-product-link'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'
import { chooseAdBrandWorkspace, type AdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import { currentVoiceAnswers } from '@/lib/mcp/brand-voice'
import { pickBrandWhenNoneNamed } from '@/lib/mcp/pick-brand'
import { resolveVideoKit } from '@/lib/clip-reel/video-kit-store'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import { saveProductReference } from '@/lib/mcp/product-reference'
import { reelModeRefusal, type ActorLookup } from '@/lib/mcp/reel-mode'
import { urlSafeToFetch } from '@/lib/net/safe-fetch'
import type { VideoStartServerOptions } from '@/lib/ads/a47-pays-remake'
import { startVideo } from '@/lib/mcp/start-media'
import { guestOwnAccountEnabled } from '@/lib/workspace/guest-own-account'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import type { AdMode } from '@/lib/ads/ad-templates'
import { createServiceClient } from '@/lib/supabase/server'
import { fileAdUnderBrand } from '@/lib/ads/brand-ad-card'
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
  /** ENG-2070: the opening lines the quote showed, one per ad, passed back with confirmedUsageCents. */
  hooks?: string[]
  /** ENG-2070: the quote's own reference, passed back with the yes. A new quote gets a new one. */
  quoteRef?: string
  /** ENG-2132: each ad's middle lines the quote showed, passed back with the yes. */
  benefits?: string[][]
  /**
   * ENG-2007 part 2: the offer, word for word as the caller typed it ("20% off this week"). Shown in the
   * quote, used as the ad's offer line, and put on the end card. Never written by us. Not used on a Reel.
   */
  offer?: string
  /**
   * Set only by the MCP route (never part of the tool schema). A chat yes must carry the quote's
   * `quoteRef`, so a retry of that yes is the same ad and a new quote is a new ad. Automations
   * confirm a stored price with their own run key instead.
   */
  fromChat?: boolean
  /**
   * ENG-2158: an automation's saved instruction. Set only by ad automations (never part of the tool
   * schema). It is read once into brief fields (who is on camera, setting, music, shot order, what never
   * to show, the closing line) that win over the product page. A failed read starts the ad without them.
   */
  instruction?: string
}

/** ENG-2070: the brand's voice and colours as the ad check reads them. */
export type AdVoiceLook = { voice: AdHookVoice | null; palette: string[] }

type FactRead = (url: string, publisherId: string) => Promise<{ ok: true; facts: AdProductFacts } | { ok: false; message: string }>
type BrandRead = (publisherId: string, workspaceId: string | null) => Promise<AdBrandLook | null>
type StartOne = (
  publisherId: string,
  input: McpVideoStartInput,
  extra?: { forceAdCopyrightWorkspaceId?: string } & VideoStartServerOptions,
) => Promise<MediaLinkResult>
type SaveCaptions = (
  publisherId: string,
  generationId: string,
  beats: AdCaptionBeat[],
  meta?: CaptionBurnMeta,
  endCard?: AdEndCard,
  /** A Reel: no held end card at all, even with a brand logo. */
  noEndCard?: boolean,
  /** ENG-2267: the plan's spoken lines, kept for a re-burn after a captions fail. */
  spoken?: AdCaptionBeat[],
  /** ENG-2341: a replayed start: lines already saved and waiting to be burned stay. */
  keepPending?: boolean,
) => Promise<void>
type QueueCheck = (ad: { generationId: string; publisherId: string; startInput: Record<string, unknown>; beats: AdCaptionBeat[] }) => Promise<boolean>
type SaveProductImage = (publisherId: string, imageUrl: string) => Promise<{ ok: true; id: string } | { ok: false; message: string }>
type ChooseBrand = (publisherId: string, requested: string | undefined) => Promise<AdBrandWorkspace>
type SaveWorkspace = (publisherId: string, generationId: string, workspaceId: string, title?: string) => Promise<void>
type VoiceRead = (workspaceId: string | null) => Promise<AdVoiceLook | null>
type HookWrite = (request: AdHookRequest, workspaceId: string | null) => Promise<AdHookLines>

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
  /** ENG-2070: the brand's voice and colours. */
  loadVoice?: VoiceRead
  /** ENG-2070: writes each ad's opening line. */
  writeHooks?: HookWrite
  /** ENG-2227: the brand workspace's saved ad music line, or null. */
  loadMusic?: (workspaceId: string | null) => Promise<string | null>
  /** ENG-2364: whether the brand's Reels show no on-screen text. Never throws; a failed read is false. */
  loadReelNoText?: (workspaceId: string | null) => Promise<boolean>
  /** ENG-2217: whether this brand workspace is a test workspace. Default reads client_workspaces.is_test. */
  workspaceIsTest?: (workspaceId: string) => Promise<boolean>
  /** ENG-2158: reads an automation's instruction into brief fields. Never throws. */
  readInstruction?: (instruction: string, options: { mode: AdMode; workspaceId: string | null }) => Promise<InstructionBriefResult>
  /** ENG-2303: writes and saves the post caption an automation's instruction asks for. Never throws. */
  writePostCaption?: (job: AutomationCaptionJob) => Promise<AutomationCaptionOutcome>
  /** ENG-2341: writes the on-screen lines of an automation's Reel that its instruction does not give. Never throws. */
  writeReelLines?: (request: Omit<ReelLineRequest, 'rules' | 'recentHooks'>, workspaceId: string | null) => Promise<ReelOnScreenLines>
}

const HEX = /^#[0-9a-fA-F]{6}$/

/**
 * ENG-2070: the voice the hook is written in, and the colours the check grades against. The chat
 * voice answers carry the never-say list; a Mission Control brand has only its House Lens tone.
 * Colours come from the same theme the check reads, and only from a saved brand kit. Any failure
 * is "no voice, no palette", so the ad keeps today's kit colours.
 */
export async function loadAdVoiceLook(workspaceId: string | null): Promise<AdVoiceLook | null> {
  if (!workspaceId) return null
  try {
    const service = await createServiceClient()
    const [review, answers] = await Promise.all([
      loadAdReviewBrand(service, workspaceId).catch(() => null),
      currentVoiceAnswers(service, workspaceId).catch(() => 'error' as const),
    ])
    const saved = answers && answers !== 'error' ? answers : null
    const sound = saved?.sound ?? review?.tone ?? null
    const voice = sound || saved?.avoid
      ? { sound, audience: saved?.audience ?? null, avoid: saved?.avoid ?? null }
      : null
    const palette = review?.hasSavedLook
      ? [...new Set([review.colors.background, review.colors.accent, review.colors.surface])]
        .filter((colour): colour is string => typeof colour === 'string' && HEX.test(colour))
      : []
    return { voice, palette }
  } catch (error) {
    console.error('[mcp/make-ad] brand voice read failed', {
      workspaceId,
      message: error instanceof Error ? error.message : 'unknown',
    })
    return null
  }
}

/**
 * ENG-2070: each ad's opening line. Lines passed back from the quote are used when they still pass
 * the checks; otherwise they are written. A slot whose line was not written keeps the brand's claim
 * (as before), or gets the product's name instead of plan-ad's generic fallback.
 */
function hookFor(written: string | null, claim: string | undefined, product: string): string | null {
  if (written) return written
  return claim ? null : plainAdHook(product)
}

export const HOOKS_REWRITTEN =
  'The lines passed back could not be used (a line was missing, too long, stated a number or claim that is not on the product page, or used words the brand never says), so these are new lines. Nothing was charged.'

export const QUOTE_REF_NEEDED =
  'To start, pass the quoteRef from this quote with confirmedUsageCents and hooks. Nothing was charged.'

export const OFFER_NOT_QUOTED =
  'The offer passed back is not the one this quote was for, so this is a new quote. To start, pass this quote\'s quoteRef with the same offer. Nothing was charged.'

/** 16 hex, plus an 8-hex offer tag when the quote had an offer (ENG-2007 part 2). */
const QUOTE_REF = /^[0-9a-f]{16}(?:[0-9a-f]{8})?$/

function hookSlot(brief: AdBrief): AdHookRequest['slots'][number] {
  const pattern = brief.hookPattern ? findAdHookPattern(brief.hookPattern) : null
  return {
    templateName: findAdTemplate(brief.template)?.name ?? brief.template,
    ...(pattern ? { pattern: { name: pattern.name, opening: pattern.opening, onScreen: pattern.hook.onScreen } } : {}),
  }
}

/**
 * The lines the quote showed, passed back with the yes. One per ad, each still passing the checks;
 * the brand's own claim may come back as is. Anything else is null, and a new quote is written.
 */
function givenHooks(lines: readonly string[] | undefined, count: number, request: AdHookRequest): string[] | null {
  if (!lines || lines.length !== count) return null
  const kept = lines.map((line) => {
    const trimmed = line.trim()
    // The two lines the quote itself may show without the writer: the brand's claim and the product name.
    if (request.claim && trimmed === request.claim.trim()) return trimmed
    if (trimmed === plainAdHook(request.product)) return trimmed
    return checkAdHook(trimmed, request)
  })
  return kept.every((line): line is string => line !== null) ? kept : null
}

/**
 * ENG-2132: the middle lines the quote showed, passed back with the yes: one list per ad, each line
 * still passing its check. Null when none were passed; 'bad' when they no longer pass (a new quote).
 */
function givenBenefits(lists: readonly (readonly string[])[] | undefined, count: number, request: AdHookRequest): string[][] | null | 'bad' {
  if (!lists) return null
  if (lists.length !== count || lists.some((lines) => lines.length > AD_BENEFIT_LINES_MAX)) return 'bad'
  const kept = lists.map((lines) => lines.map((line) => checkAdBenefit(line, request)))
  return kept.every((lines) => lines.every((line) => line !== null)) ? (kept as string[][]) : 'bad'
}

function withHook(brief: AdBrief, hook: string | null): AdBrief {
  if (!hook) return brief
  const { claim: _claim, ...rest } = brief
  return { ...rest, hook }
}

/**
 * ENG-2007 part 2: the product and offer the end card shows, from the same brief the ad was planned from.
 * A Reel ends on its send line, so it saves none. The call to action stays the ad's own cta beat.
 */
export function endCardFor(brief: AdBrief | undefined): AdEndCard | undefined {
  if (!brief || brief.mode === 'reel') return undefined
  const product = brief.product?.trim()
  const offer = brief.offer?.trim()
  if (!product && !offer) return undefined
  return { ...(product ? { product } : {}), ...(offer ? { offer } : {}) }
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

/**
 * ENG-2007 part 2: the caller's offer, as the ad and its end card will use it. A Reel has no offer by
 * design (ENG-2037), so it gets none and its retry key is not changed by one.
 */
function callerOffer(input: MakeAdInput, mode: AdMode | undefined): string | undefined {
  if (mode === 'reel') return undefined
  return input.offer?.replace(/\s+/g, ' ').trim().slice(0, END_CARD_TEXT_MAX) || undefined
}

/**
 * ENG-2007 part 2: the quoteRef carries the quoted offer without storing the quote. A quote with an
 * offer gets a 24-hex ref, its last 8 a hash of that offer; a quote with none keeps today's 16 hex.
 */
function offerTag(offer: string): string {
  return createHash('sha256').update(`make-ad.offer\0${offer}`).digest('hex').slice(0, 8)
}

function newQuoteRef(offer: string | undefined): string {
  const ref = randomBytes(8).toString('hex')
  return offer ? `${ref}${offerTag(offer)}` : ref
}

/** True when the ref was made for this offer (or for none, when none is passed). */
function quoteRefFitsOffer(quoteRef: string, offer: string | undefined): boolean {
  if (quoteRef.length === 16) return !offer
  return offer ? quoteRef.slice(16) === offerTag(offer) : false
}

/** What the charge key binds besides the request: never model-written text. */
type AdKeyPlan = {
  looks: [string, string][]
  colours: readonly string[]
  /** The quote this yes answers. Retries of one yes share it; a new quote has a new one. */
  quoteRef?: string
}

function idempotencyBase(
  input: MakeAdInput,
  count: number,
  durationSec: number,
  mode: AdMode,
  usageCents: number,
  imageUrl: string,
  plan: AdKeyPlan,
  workspaceId: string | null,
  offer: string | undefined,
): string {
  // Seedance 2.5 prices reveal and talking-head the same, so the price alone cannot tell them apart.
  // ENG-2070: the key binds what was asked for, the look chosen (each template and style, the brand
  // colours) and the quote the yes answers, never the final prompt text. The page read and the hook
  // writer are model calls that word things a little differently each time, so a key built from the
  // prompt let a retried yes start, and charge for, a second ad.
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
      // ENG-2007 part 2: only an offer adds it, so an ad with none keeps the key it had before.
      ...(offer ? { offer } : {}),
      usageCents,
      template: input.template?.trim() ?? '',
      style: input.style?.trim() ?? '',
      plan,
    }))
    .digest('hex')
  const given = input.idempotencyKey?.trim()
  if (given && KEY.test(given)) return `${given}.${scope.slice(0, 16)}`
  return `make-ad.${scope.slice(0, 32)}`
}

/** Records the brand on the video row and opens its Mission Control card (ENG-2194). */
async function saveVideoWorkspace(
  publisherId: string,
  generationId: string,
  workspaceId: string,
  title?: string,
): Promise<void> {
  await fileAdUnderBrand(await createServiceClient(), { publisherId, generationId, workspaceId, title })
}

async function saveStartedCaptions(
  publisherId: string,
  generationId: string,
  beats: AdCaptionBeat[],
  meta?: CaptionBurnMeta,
  endCard?: AdEndCard,
  noEndCard?: boolean,
  spoken?: AdCaptionBeat[],
  keepPending?: boolean,
): Promise<void> {
  const service = await createServiceClient()
  await saveAdCaptionPlan(service, publisherId, generationId, beats, meta, {
    endCard,
    ...(noEndCard ? { noEndCard } : {}),
    ...(spoken && spoken.length > 0 ? { spoken } : {}),
    ...(keepPending ? { keepPending } : {}),
  })
}

async function savePostCaption(job: AutomationCaptionJob): Promise<AutomationCaptionOutcome> {
  return saveAutomationPostCaption(await createServiceClient(), job)
}

const REEL_LINE_READS_MS = 4_000

/**
 * ENG-2341: the plan with the lines the operator quoted exactly as typed. The planner starts every
 * caption with a capital, so "pour it at camp" would not stay as it is.
 */
function withReelLines(plan: AdPlan, lines: ReelOnScreenLines): AdPlan {
  if (Object.keys(lines).length === 0) return plan
  let before: string | undefined
  let after: string | undefined
  const beats = plan.beats.map((beat) => {
    const own = lines[beat.job as keyof ReelOnScreenLines]
    // A beat with no line of its own holds the one before it.
    const next = own && beat.onScreen ? own : beat.onScreen && beat.onScreen === before ? after : beat.onScreen
    before = beat.onScreen
    after = next
    return next === beat.onScreen ? beat : { ...beat, onScreen: next }
  })
  return { ...plan, beats, captions: planCaptions(beats) }
}

function plainWords(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim()
}

function sameLine(a: string, b: string): boolean {
  return plainWords(a) === plainWords(b)
}

function includesLine(text: string, line: string): boolean {
  return ` ${plainWords(text)} `.includes(` ${plainWords(line)} `)
}

async function writeAutomationReelLines(
  request: Omit<ReelLineRequest, 'rules' | 'recentHooks'>,
  workspaceId: string | null,
): Promise<ReelOnScreenLines> {
  try {
    const deadline = Date.now() + REEL_LINE_TIMEOUT_MS
    const reads = workspaceId
      ? createServiceClient().then((service) => Promise.all([
        loadCaptionRules(service, workspaceId).catch(() => NO_CAPTION_RULES),
        recentReelHooks(service, workspaceId),
      ]))
      : null
    const read = reads ? await withinMs(reads, REEL_LINE_READS_MS) : null
    const [rules, recentHooks] = read ?? [NO_CAPTION_RULES, []]
    return await writeReelLines({ ...request, rules, recentHooks }, { workspaceId, timeoutMs: deadline - Date.now() })
  } catch (error) {
    console.error('[mcp/make-ad] Reel lines were not written', { workspaceId, message: error instanceof Error ? error.message : 'unknown' })
    return {}
  }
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

/** ENG-2227: the chosen brand's saved music. The brand was already checked by `chooseBrand`. */
async function defaultLoadMusic(workspaceId: string | null): Promise<string | null> {
  if (!workspaceId) return null
  try {
    return await loadSavedAdMusic(await createServiceClient(), workspaceId)
  } catch {
    return null
  }
}

async function defaultLoadReelNoText(workspaceId: string | null): Promise<boolean> {
  if (!workspaceId) return false
  try {
    return await loadReelNoOnScreenText(await createServiceClient(), workspaceId)
  } catch {
    return false
  }
}

function failed(text: string): MediaLinkResult {
  return { text, error: true }
}

/** ENG-2120: a price quote or a question for the person is a normal answer, not a tool error. */
function asked(text: string): MediaLinkResult {
  return { text }
}

async function brandWorkspaceIsTest(workspaceId: string): Promise<boolean> {
  const service = await createServiceClient()
  const { data, error } = await service.from('client_workspaces').select('is_test').eq('id', workspaceId).maybeSingle()
  if (error) return false
  return data?.is_test === true
}

export async function makeAd(
  publisherId: string,
  input: MakeAdInput,
  deps: MakeAdDeps = {},
  /**
   * ENG-2470: set by our own code only (an ad automation on an A47-paid workspace), never from tool
   * input. `a47Pays` starts each video without charging the person; the video route re-reads who pays
   * for `a47PaysWorkspaceId`.
   */
  server: Pick<VideoStartServerOptions, 'a47Pays' | 'a47PaysWorkspaceId'> = {},
): Promise<MediaLinkResult> {
  const forceRequested = productLinkRequestsAdVideoFail(input.productUrl)
  const productUrl = stripAdVideoForceFailQuery(input.productUrl)
  if (productUrl !== input.productUrl) input = { ...input, productUrl }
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
  const loadVoice = deps.loadVoice ?? loadAdVoiceLook
  const writeHooks = deps.writeHooks ?? ((request: AdHookRequest, ws: string | null) => writeAdHooks(request, { workspaceId: ws }))
  const checking = (deps.autoCheckMode ?? autoCheckMode)() !== 'off'
  const look = adLookFor({ template: input.template, style: input.style })
  if ('error' in look) return failed(look.error)

  // Checked before any quote or charge: a brand the caller may not use, or one still locked, stops here.
  const chosen = await (deps.chooseBrand ?? defaultChooseBrand)(publisherId, input.workspaceId)
  if (!chosen.ok) return chosen.reason === 'ask' ? asked(chosen.text) : failed(chosen.text)
  const workspaceId = chosen.workspaceId
  const brandLine = chosen.name ? `Brand: ${chosen.name}.\n` : ''
  let forceWorkspaceId: string | undefined
  if (forceRequested && adVideoForceFailEnabled() && workspaceId) {
    const isTest = await (deps.workspaceIsTest ?? brandWorkspaceIsTest)(workspaceId)
    if (isTest) forceWorkspaceId = workspaceId
  }

  const loadMusic = deps.loadMusic ?? defaultLoadMusic
  const readInstruction = deps.readInstruction ?? ((text: string, options: { mode: AdMode; workspaceId: string | null }) =>
    briefFromInstruction(text, options))
  // Only automations set it; a chat call never carries one, even if one slipped into the input.
  const instruction = input.fromChat ? undefined : input.instruction?.trim()
  const [read, brand, voiceLook, savedMusic, instructionRead, brandNoReelText] = await Promise.all([
    readFacts(input.productUrl, publisherId),
    loadBrand(publisherId, workspaceId),
    loadVoice(workspaceId),
    loadMusic(workspaceId),
    instruction
      ? readInstruction(instruction, { mode: request.mode ?? 'ad', workspaceId }).catch(() => ({ ok: false as const, reason: 'threw' }))
      : null,
    request.mode === 'reel' ? (deps.loadReelNoText ?? defaultLoadReelNoText)(workspaceId).catch(() => false) : false,
  ])
  if (!read.ok) return failed(read.message)
  // ENG-2158: fail open. An instruction that could not be read starts the ad as before, without it.
  const fromInstruction: InstructionBrief = instructionRead?.ok ? instructionRead.brief : {}
  const sendLine = fromInstruction.send && !isWriterDirection(fromInstruction.send) ? fromInstruction.send : undefined
  const captionEnding = fromInstruction.caption?.ending && !isWriterDirection(fromInstruction.caption.ending)
    ? fromInstruction.caption.ending
    : undefined
  // ENG-2406: an instruction with no caption request still gets a caption (`automationCaptionPlan`).
  const askedCaption = fromInstruction.caption
    ? { rules: fromInstruction.caption.rules, ...(captionEnding ? { ending: captionEnding } : {}) }
    : undefined
  const imageUrl = read.facts.imageUrl
  if (!imageUrl || !(await urlSafeToFetch(imageUrl))) return failed(NO_PRODUCT_IMAGE)

  const voice = voiceLook?.voice ?? null
  const calm = adVoiceIsCalm(voice) === true
  // ENG-2007 part 2: the caller's offer becomes the ad's offer: its offer caption, the check, and the
  // end card (endCardFor reads it from the brief).
  const offer = callerOffer(input, request.mode)
  const facts = offer ? { ...read.facts, offer } : read.facts
  const chosenBriefs = chooseAdBriefs({
    count: request.count,
    durationSec: request.durationSec,
    mode: request.mode,
    facts,
    styleSetId: brand?.styleSetId,
    claim: brand?.claim,
    template: input.template,
    style: input.style,
    calm,
    brandMusic: brandAdMusic(savedMusic, voice?.sound),
    overrides: {
      ...(fromInstruction.person ? { person: fromInstruction.person } : {}),
      ...(fromInstruction.setting ? { setting: fromInstruction.setting } : {}),
      ...(fromInstruction.music ? { music: fromInstruction.music } : {}),
      ...(sendLine ? { send: sendLine } : {}),
      ...(fromInstruction.promise ? { promise: fromInstruction.promise } : {}),
      // ENG-2302: the instruction's shots become the timeline, in place of the template's own.
      ...(fromInstruction.shots?.length ? { operatorShots: fromInstruction.shots } : {}),
    },
  })
  if (!Array.isArray(chosenBriefs)) return failed(chosenBriefs.error)
  // ENG-2341: an automation's Reel shows its own lines: the instruction's, exactly as quoted, and the rest
  // written from the instruction and the brand's voice. A quote shows no Reel lines, so it writes none.
  let briefs = chosenBriefs
  const ownReelLines = request.mode === 'reel' && !input.fromChat && input.confirmedUsageCents !== undefined
  const [hook, promise, rehook] = fromInstruction.onScreen ?? []
  const quoted: ReelOnScreenLines = ownReelLines
    ? { ...(hook ? { hook } : {}), ...(promise ? { promise } : {}), ...(rehook ? { rehook } : {}) }
    : {}
  const operatorLines: ReelOnScreenLines = { ...quoted, ...(ownReelLines && sendLine ? { send: sendLine } : {}) }
  // Quoted on-screen lines win over "no on-screen text"; a send line alone does not. ENG-2364: the brand's
  // "Reels: no on-screen text" setting counts as the instruction saying it.
  const noOnScreenText = ownReelLines && !hook && (brandNoReelText || asksForNoOnScreenText(instruction))
  if (ownReelLines) {
    // The operator's own promise is a line only when it is their words.
    const said = fromInstruction.promise
    if (said && !operatorLines.promise && instruction && includesLine(instruction, said) && !Object.values(operatorLines).some((line) => sameLine(line, said))) {
      operatorLines.promise = said
    }
    // With no text on screen, lines matter only when someone says them.
    const speaks = !noOnScreenText || chosenBriefs.some((brief) => {
      const plan = planAd(brief)
      return plan.ok && plan.plan.medium === 'video' && plan.plan.beats.some((beat) => beat.line)
    })
    const writtenLines = speaks
      ? await (deps.writeReelLines ?? writeAutomationReelLines)({
        instruction: instruction ?? '',
        product: read.facts.product,
        category: read.facts.category ?? null,
        labelText: read.facts.labelText ?? null,
        pageNote: read.facts.pageNote ?? null,
        shots: fromInstruction.shots,
        voice,
        avoid: fromInstruction.avoid,
        given: operatorLines,
      }, workspaceId)
      : {}
    const reelLines: ReelOnScreenLines = { ...writtenLines, ...operatorLines }
    briefs = chosenBriefs.map((brief) => {
      const opening = reelLines.hook ?? (brief.hook || brief.claim ? null : plainAdHook(read.facts.product))
      return {
        ...withHook(brief, opening),
        ...(reelLines.promise ? { promise: reelLines.promise } : {}),
        ...(reelLines.rehook ? { rehook: reelLines.rehook } : {}),
        ...(reelLines.send ? { send: reelLines.send } : {}),
      }
    })
  }

  // ENG-2070: each ad opens on a line written in the brand's voice. A Reel keeps its own plan.
  const reel = request.mode === 'reel'
  const claim = brand?.claim
  const hookRequest: AdHookRequest = {
    product: read.facts.product,
    category: read.facts.category ?? null,
    labelText: read.facts.labelText ?? null,
    pageNote: read.facts.pageNote ?? null,
    pageText: read.facts.pageText ?? null,
    claim: claim ?? null,
    // ENG-2158: the instruction's never list joins the brand's, so the written lines keep to it too.
    voice: !reel && fromInstruction.avoid?.length
      ? { ...(voice ?? {}), avoid: [voice?.avoid?.trim(), fromInstruction.avoid.join(', ')].filter(Boolean).join('; ') }
      : voice,
    slots: briefs.map(hookSlot),
  }
  const given = reel ? null : givenHooks(input.hooks, briefs.length, hookRequest)
  const givenBen = reel ? null : givenBenefits(input.benefits, briefs.length, hookRequest)
  const givenRejected = !reel && (((input.hooks?.length ?? 0) > 0 && !given) || givenBen === 'bad')
  // A yes that passes the opening lines but no middle lines gets none: only what the quote showed is
  // burned into a paid ad (an older client that never saw middle lines keeps today's captions).
  const keptBen = givenBen === 'bad' ? null : givenBen ?? (given ? briefs.map(() => []) : null)
  const written: AdHookLines = reel || (given && keptBen)
    ? { hooks: [], benefits: [] }
    : await writeHooks(hookRequest, workspaceId)
  const hooks = briefs.map((_brief, index) => {
    if (reel) return null
    if (given) return claim && given[index] === claim.trim() ? null : given[index] ?? null
    return hookFor(written.hooks[index] ?? null, claim, read.facts.product)
  })
  const benefits = briefs.map((_brief, index) => (reel ? [] : keptBen ? keptBen[index] ?? [] : written.benefits[index] ?? []))
  const planned = planAdSet(briefs.map((brief, index) => withHook(brief, hooks[index] ?? null)))
  if (!planned.ok) return failed(planned.error)

  const colours = voiceLook?.palette.length ? voiceLook.palette : brand?.colours ?? []
  const coloured = planned.plans.map((plan, index) =>
    withInstructionLines(
      withProductAnchor(withBrandColours(withBenefitLines(withReelLines(calm ? calmAdPlan(plan) : plan, quoted), benefits[index] ?? []), colours), read.facts),
      // ENG-2364: a Reel's footage keeps to the brand's never-say list too, as its lines and caption do.
      { avoid: reel ? reelNeverList(fromInstruction.avoid, voice?.avoid) : fromInstruction.avoid },
    ))
  const quote = quoteAdPlans(coloured)
  if (!quote.ok) return failed(quote.message)

  const quoteRef = input.quoteRef?.trim()
  const refOk = Boolean(quoteRef && QUOTE_REF.test(quoteRef))
  const refMissing = input.fromChat === true && input.confirmedUsageCents !== undefined && !refOk
  // A yes whose offer is not the one quoted (changed, added or dropped) is a new quote, never a charge.
  const offerChanged = !refMissing && refOk && input.confirmedUsageCents !== undefined && !quoteRefFitsOffer(quoteRef as string, offer)
  const keyPlan: AdKeyPlan = {
    looks: coloured.map((plan) => [plan.template.id, plan.style.id]),
    colours,
    ...(refOk && quoteRef ? { quoteRef } : {}),
  }
  const charge = chargeInputsForAdSet(
    quote,
    givenRejected || refMissing || offerChanged ? undefined : input.confirmedUsageCents,
    idempotencyBase(input, request.count, request.durationSec, request.mode ?? 'ad', quote.usageCents, imageUrl, keyPlan, workspaceId, offer),
  )
  if (!charge.ready) {
    const redo = givenRejected
      ? `${HOOKS_REWRITTEN}\n`
      : refMissing ? `${QUOTE_REF_NEEDED}\n` : offerChanged ? `${OFFER_NOT_QUOTED}\n` : ''
    return asked(brandLine + redo + adSetQuoteText(quote, {
      quoteRef: newQuoteRef(offer),
      product: read.facts.product,
      category: read.facts.category,
      imageUrl,
      style: briefs[0]?.style,
      ...(reel ? { reel: { durationSec: request.durationSec } } : {}),
      ...(reel ? {} : { hooks: hooks.map((hook) => hook ?? claim ?? ''), benefits }),
      ...(offer ? { offer } : {}),
    }))
  }

  const saved = await saveImage(publisherId, imageUrl)
  if (!saved.ok) return failed(saved.message)
  const reference = { id: saved.id, role: 'reference_image' as const }

  const started: {
    queued: boolean
    replayed?: boolean
    brandSaved: boolean
    brief?: AdBrief
    name: string
    id: string
    cents: number
    item: NonNullable<MediaLinkResult['item']>
  }[] = []
  // ENG-2365: only the person's own chat call may start a guest's ad. An automation's run never does.
  const ownAccount = input.fromChat === true && guestOwnAccountEnabled()
  const a47Pays = server.a47Pays === true
  const startOptions = forceWorkspaceId || ownAccount || a47Pays
    ? {
        ...(forceWorkspaceId ? { forceAdCopyrightWorkspaceId: forceWorkspaceId } : {}),
        ...(ownAccount ? { guestOwnAccount: true } : {}),
        ...(a47Pays ? { a47Pays: true, ...(server.a47PaysWorkspaceId ? { a47PaysWorkspaceId: server.a47PaysWorkspaceId } : {}) } : {}),
      }
    : undefined
  for (const [index, video] of charge.inputs.entries()) {
    let result: MediaLinkResult
    try {
      result = await startOne(
        publisherId,
        { ...video, references: [reference] },
        startOptions,
      )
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
    // ENG-2070: a retried yes reuses the first start and charges nothing. The saves below still run (each
    // is safe to repeat), in case the first attempt stopped before them.
    const replayed = result.replayed === true
    // Without the brand on the row the check would judge the personal brand, so a failed save skips it.
    let brandSaved = true
    if (workspaceId) {
      try {
        const product = read.facts.product.trim()
        await saveWorkspace(publisherId, result.item.id, workspaceId, product ? `Ad: ${product}` : undefined)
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
    // ENG-2341: an instruction that asks for no on-screen text burns none.
    const burn = source && source.medium === 'video' && !noOnScreenText
      ? captionBurnFromPlan(source)
      : { beats: [] as AdCaptionBeat[], meta: undefined }
    try {
      const spoken = source && source.medium === 'video' ? spokenBeatsFromPlan(source) : []
      await saveCaptions(publisherId, result.item.id, burn.beats, burn.meta, endCardFor(briefs[index]), request.mode === 'reel', spoken, ...(replayed && ownReelLines ? [true] : []))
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
      ...(replayed ? { replayed } : {}),
      brandSaved: Boolean(workspaceId) && brandSaved,
      brief: briefs[index],
      name: quote.jobs[index]?.templateName ?? 'Ad',
      id: result.item.id,
      cents: replayed ? 0 : video.confirmedUsageCents ?? 0,
      item: result.item,
    })
  }

  // ENG-2303: the post caption the automation's instruction asks for, saved on each started video's post
  // draft. Text only, after every start: it never blocks, fails or changes the charge of a video.
  // ENG-2406: an instruction that asks for none gets one too, so Autopilot does not hold the video for it.
  let captionNote: string | undefined
  if (instruction && workspaceId) {
    const writeCaption = deps.writePostCaption ?? savePostCaption
    const plan = automationCaptionPlan({ instruction, asked: askedCaption, send: sendLine, voice })
    for (const job of started) {
      if (!job.brandSaved) continue
      try {
        const outcome = await writeCaption({
          generationId: job.id,
          workspaceId,
          ...plan,
          product: read.facts.product,
          brandName: chosen.name,
          // A Reel: only the operator's own lines, and only when the video shows them. A written line is no fact.
          promise: ownReelLines ? (noOnScreenText ? null : operatorLines.promise ?? fromInstruction.promise ?? null) : job.brief?.promise ?? null,
          send: ownReelLines ? (noOnScreenText ? null : operatorLines.send ?? null) : job.brief?.send ?? null,
          voice,
          avoid: fromInstruction.avoid ?? [],
          // ENG-2344: the instruction's own rules hold for the caption, and the page says what may be named.
          instruction,
          pageText: read.facts.pageText ?? null,
          labelText: read.facts.labelText ?? null,
        })
        if (outcome.note) captionNote = outcome.note
      } catch (error) {
        console.error('[mcp/make-ad] post caption was not written', {
          publisherId,
          id: job.id,
          message: error instanceof Error ? error.message : 'unknown',
        })
      }
    }
  }

  const usedCents = started.reduce((sum, job) => sum + job.cents, 0)
  const lines = started.map((job) => `${job.name}\nid: ${job.id}`)
  const ads = (n: number) => (n === 1 ? '1 ad' : `${n} ads`)
  const library = started.every((job) => job.replayed)
    ? `Already started ${ads(started.length)}. No new charge.`
    : started.length === charge.inputs.length
      ? `Started ${ads(started.length)}. This used ${formatUsageDollars(usedCents)}.`
      : `Started ${started.length} of ${charge.inputs.length}. This used ${formatUsageDollars(usedCents)}. The rest did not start.`
  const checkNote = started.some((job) => job.queued) ? `\n${AUTO_CHECK_QUEUED_NOTE}` : ''
  return {
    text: `${brandLine}${library} Saved to your library. Nothing was posted.\n${lines.join('\n')}${checkNote}`,
    item: started[0]?.item,
    ...(captionNote ? { captionNote } : {}),
  }
}
