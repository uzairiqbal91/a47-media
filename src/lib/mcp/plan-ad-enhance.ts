/**
 * ENG-1945: `plan_ad` enhances by default. It loads the caller's own brand (their personal workspace,
 * `created_by = caller`, then `loadAdReviewBrand`, the loader the ad AI check uses) and runs the plan's
 * prompt through the Seedance enhancer once.
 *
 * It is charged exactly like the dashboard Enhance button (ENG-1142 exact cost): without
 * `confirmedUsageCents` it only quotes the hold and charges nothing. With the matching amount it holds
 * {@link VIDEO_ENHANCE_CREDIT_COST} (`deduct_credits`), enhances, and settles down to the exact
 * OpenRouter cost × 2.25 (`settleExactCost`). If the rewrite fails or a lock makes it fall back, the
 * whole hold is refunded (`refundVideoEnhanceCredit`). A deduct whose outcome is unknown is never
 * refunded automatically: it raises a staff alert. B2C and staff both go through the same charge.
 * It never starts a video or an image.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { goodExampleForEnhance, loadAdGoodExamples } from '@/lib/ads/ad-good-examples'
import { loadAdReviewBrand } from '@/lib/ads/ad-review-brand'
import { AD_ENHANCE_TAG, enhanceAdPrompt, type AdEnhanceCall, type AdEnhanceResult } from '@/lib/ads/enhance-ad-prompt'
import type { AdPlan } from '@/lib/ads/plan-ad'
import { enforceEnhanceRateLimit } from '@/lib/ai/enhance-rate-limit'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { VIDEO_ENHANCE_CREDIT_COST, VIDEO_PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { createServiceClient } from '@/lib/supabase/server'
import { measureAiCost } from '@/lib/usage/cost-scope'
import { formatUsageDollars } from '@/lib/usage/prices'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import { refundVideoEnhanceCredit } from '@/lib/usage/video-enhance-charge'
import { adVisualLessonsFor, loadAdLessons } from '@/lib/learning/lessons'
import { findPersonalWorkspaceId } from '@/lib/workspace/provision-personal-workspace'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

/** Same settings as the Enhance button's rewrite call (`/api/v1/ai-videos/enhance-prompt`). */
const callEnhancer: AdEnhanceCall = (systemPrompt, userPrompt) =>
  callOpenRouter(systemPrompt, userPrompt, {
    temperature: 0.7,
    maxTokens: 2_000,
    timeout: 45_000,
    tag: AD_ENHANCE_TAG,
    model: VIDEO_PROMPT_ENHANCER_MODEL,
  })

/** The quote is the Enhance button's hold: the most it can cost. It settles down to the exact cost. */
export const PLAN_AD_ENHANCE_QUOTE_CENTS = VIDEO_ENHANCE_CREDIT_COST

export type PlanAdEnhanceUsage = {
  /** The hold to confirm with `confirmedUsageCents`. */
  quotedCents: number
  /** What this call kept: 0 for a quote, a refund or no charge. */
  chargedCents: number
  /** One plain line for the person: the quote, what was charged, or why nothing was. */
  note: string
}

export type PlanAdEnhanced = AdEnhanceResult & { usage: PlanAdEnhanceUsage }

export type PlanAdEnhanceOutcome =
  | { ok: true; enhanced: PlanAdEnhanced }
  /** A `confirmedUsageCents` that is not the quote. Nothing ran and nothing was charged. */
  | { ok: false; message: string }

const quoteDollars = () => formatUsageDollars(PLAN_AD_ENHANCE_QUOTE_CENTS)
const QUOTE_TTL_MS = 30 * 60 * 1000
const QUOTES = 'plan_ad_enhance_quotes'

type QuoteState = 'quoted' | 'claimed' | 'done'
type QuoteRow = {
  quote_id: string
  publisher_id: string
  plan_hash: string
  cents: number
  expires_at: string
  state: QuoteState
  result: PlanAdEnhanced | null
}

export const PLAN_AD_WORKSPACE_REFUSAL = 'That workspaceId is not a brand workspace you can use. Nothing was enhanced or charged. Leave workspaceId out to be asked which brand.'

const NO_LESSONS = { universal: { texts: [], ids: [] }, brand: { texts: [], ids: [] } }

/**
 * The video-ad lessons only (ENG-2006, ENG-2100): the approved universal ad lessons and the brand's
 * AD lessons, never a carousel or caption lesson. A failed or thrown lesson read enhances without
 * lessons. It never blocks and it never refunds a hold by itself.
 */
async function workspaceVideoLessons(service: SupabaseClient, workspaceId: string) {
  try {
    const load = await loadAdLessons(service, workspaceId)
    if (!load.ok) {
      console.error('[plan_ad enhance] lessons read failed:', { workspaceId, error: load.error })
      return NO_LESSONS
    }
    return adVisualLessonsFor(load.lessons)
  } catch (error) {
    console.error('[plan_ad enhance] lessons read threw:', error instanceof Error ? error.message : 'unknown')
    return NO_LESSONS
  }
}

/** ENG-2099 — the brand's good examples for Enhance, after its lessons (staff callers only). A failed read gives none. */
async function workspaceGoodExamples(service: SupabaseClient, workspaceId: string) {
  const examples = await loadAdGoodExamples(service, workspaceId).catch(() => [])
  return { texts: examples.map(goodExampleForEnhance), ids: examples.map((example) => example.id) }
}

export function planAdEnhanceQuoteLine(quoteId: string): string {
  return `Enhancing this prompt holds up to ${quoteDollars()} and keeps only what the rewrite costs. To enhance it, call plan_ad again with the same arguments, quoteId: ${quoteId}, and confirmedUsageCents: ${PLAN_AD_ENHANCE_QUOTE_CENTS}. The same quoteId again returns the first result and does not charge again. To skip it, pass enhance: false.`
}

function planHash(plan: Pick<AdPlan, 'prompt' | 'durationSec' | 'startVideo'>, product: string): string {
  return createHash('sha256').update(JSON.stringify({
    prompt: plan.prompt,
    durationSec: plan.durationSec,
    generateAudio: plan.startVideo.generateAudio,
    product: product.trim(),
  })).digest('hex')
}

async function insertQuote(service: SupabaseClient, publisherId: string, hash: string): Promise<string | null> {
  const quoteId = randomUUID()
  const { error } = await service.from(QUOTES).insert({
    quote_id: quoteId,
    publisher_id: publisherId,
    plan_hash: hash,
    cents: PLAN_AD_ENHANCE_QUOTE_CENTS,
    expires_at: new Date(Date.now() + QUOTE_TTL_MS).toISOString(),
    state: 'quoted',
    result: null,
  })
  return error ? null : quoteId
}

async function readQuote(service: SupabaseClient, quoteId: string): Promise<QuoteRow | null | 'error'> {
  const { data, error } = await service.from(QUOTES).select('quote_id, publisher_id, plan_hash, cents, expires_at, state, result').eq('quote_id', quoteId).maybeSingle()
  if (error) return 'error'
  return (data as QuoteRow | null) ?? null
}

async function claimQuote(service: SupabaseClient, quoteId: string, publisherId: string, hash: string): Promise<boolean> {
  const { data, error } = await service.from(QUOTES).update({ state: 'claimed' })
    .eq('quote_id', quoteId)
    .eq('publisher_id', publisherId)
    .eq('plan_hash', hash)
    .eq('state', 'quoted')
    .gt('expires_at', new Date().toISOString())
    .select('quote_id')
    .maybeSingle()
  return !error && Boolean(data)
}

async function saveQuote(service: SupabaseClient, quoteId: string, result: PlanAdEnhanced): Promise<void> {
  const { error } = await service.from(QUOTES).update({ state: 'done', result }).eq('quote_id', quoteId).eq('state', 'claimed')
  if (error) console.error('[plan_ad enhance] could not store the quote result')
}

async function releaseQuote(service: SupabaseClient, quoteId: string): Promise<void> {
  await service.from(QUOTES).update({ state: 'quoted' }).eq('quote_id', quoteId).eq('state', 'claimed')
}

export async function enhancePlanForPublisher(
  publisherId: string,
  plan: Pick<AdPlan, 'prompt' | 'durationSec' | 'startVideo'>,
  product: string,
  confirmedUsageCents: number | undefined,
  options: { quoteId?: string; call?: AdEnhanceCall; workspaceId?: string } = {},
): Promise<PlanAdEnhanceOutcome> {
  const call = options.call ?? callEnhancer
  const quoteId = options.quoteId
  const requestedWorkspaceId = options.workspaceId
  const planOnly = (lost: string[], chargedCents: number, note: string): PlanAdEnhanceOutcome => ({
    ok: true,
    enhanced: {
      prompt: plan.prompt,
      source: 'plan',
      lost,
      brandLook: null,
      lessonIds: [],
      universalLessonIds: [],
      exampleIds: [],
      usage: { quotedCents: PLAN_AD_ENHANCE_QUOTE_CENTS, chargedCents, note },
    },
  })

  // ENG-2099 — good examples carry staff reviewers' words (Ad review is staff only), so only staff get them.
  let staffCaller = false
  if (requestedWorkspaceId) {
    const actor = await resolveWorkspaceActor(requestedWorkspaceId, publisherId, (await createServiceClient()) as SupabaseClient)
    if (!actor.ok || (actor.via !== 'owner' && actor.via !== 'staff')) {
      return { ok: false, message: PLAN_AD_WORKSPACE_REFUSAL }
    }
    staffCaller = actor.via === 'staff'
  }

  if (previewVendorsMustMock()) return planOnly(['enhancing is off on preview deployments'], 0, 'Nothing was charged.')
  const service = (await createServiceClient()) as SupabaseClient
  const hash = planHash(plan, product)
  if (confirmedUsageCents === undefined) {
    if (quoteId) {
      const existing = await readQuote(service, quoteId)
      if (existing && existing !== 'error' && existing.publisher_id === publisherId && existing.plan_hash === hash && existing.state === 'done' && existing.result) {
        return { ok: true, enhanced: existing.result }
      }
    }
    const created = await insertQuote(service, publisherId, hash)
    if (!created) return planOnly(['the quote could not be saved'], 0, 'Nothing was charged.')
    return planOnly([], 0, planAdEnhanceQuoteLine(created))
  }
  if (confirmedUsageCents !== PLAN_AD_ENHANCE_QUOTE_CENTS) {
    return { ok: false, message: `That confirmedUsageCents does not match the quote. Nothing was charged. Call plan_ad again without confirmedUsageCents for a quoteId, then pass confirmedUsageCents: ${PLAN_AD_ENHANCE_QUOTE_CENTS}.` }
  }
  if (!quoteId) {
    return { ok: false, message: 'Pass the quoteId from the quote. A number by itself does not enhance. Nothing was charged.' }
  }
  const row = await readQuote(service, quoteId)
  if (row === 'error' || !row || row.publisher_id !== publisherId || row.plan_hash !== hash || row.cents !== PLAN_AD_ENHANCE_QUOTE_CENTS) {
    return { ok: false, message: 'That quoteId cannot be used. Nothing was charged.' }
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { ok: false, message: 'That quote expired. Call plan_ad again without confirmedUsageCents. Nothing was charged.' }
  }
  if (row.state === 'done' && row.result) return { ok: true, enhanced: row.result }
  if (row.state !== 'quoted') {
    return { ok: false, message: 'That quote is already running. Nothing more was charged.' }
  }
  // Checked before the hold, as on the Enhance button: a limited call takes no usage and calls no model.
  if (await enforceEnhanceRateLimit(publisherId, 'video')) {
    return planOnly(['too many prompt enhancements just now; try again later'], 0, 'Nothing was charged.')
  }
  if (!await claimQuote(service, quoteId, publisherId, hash)) {
    const again = await readQuote(service, quoteId)
    if (again && again !== 'error' && again.publisher_id === publisherId && again.state === 'done' && again.result) {
      return { ok: true, enhanced: again.result }
    }
    return { ok: false, message: 'That quote is already running. Nothing more was charged.' }
  }

  const dedupeId = randomUUID()
  let deductError: { message?: string } | null
  try { // rpc-trycatch-ok: { error } checked below; a throw means the charge may have landed
    ;({ error: deductError } = await service.rpc('deduct_credits', {
      p_publisher_id: publisherId,
      p_amount: PLAN_AD_ENHANCE_QUOTE_CENTS,
      p_description: `Ad prompt Enhance (MCP plan_ad) — ${PLAN_AD_ENHANCE_QUOTE_CENTS} cents held, settled to the exact cost`,
      p_related_id: undefined,
      p_dedupe_id: dedupeId,
      p_media_request_id: undefined,
    }))
  } catch (error) {
    // Unknown outcome: never refunded automatically. A person checks the ledger.
    console.error('[plan_ad enhance] deduct threw:', error)
    await reportRefundFailure(service, {
      dedupeKey: dedupeId,
      message: `plan_ad Enhance hold of ${PLAN_AD_ENHANCE_QUOTE_CENTS} cents: outcome unknown, check the ledger before refunding`,
      context: { rpc: 'deduct_credits', publisherId, amount: PLAN_AD_ENHANCE_QUOTE_CENTS, error: error instanceof Error ? error.message : String(error) },
    }).catch((alertError) => console.error('[plan_ad enhance] alert failed:', alertError))
    // The claim stays. A retry must not take a second hold while this one is unknown.
    return planOnly(['the charge could not be confirmed'], 0, 'We could not confirm the charge, so nothing was enhanced. Our team checks it and returns any usage taken.')
  }
  if (deductError) {
    await releaseQuote(service, quoteId)
    if (deductError.message?.includes('Insufficient credits')) {
      return planOnly(['not enough usage'], 0, `Not enough usage to enhance. Enhance holds ${quoteDollars()}. Nothing was charged.`)
    }
    console.error('[plan_ad enhance] deduct failed:', deductError)
    return planOnly(['the charge failed'], 0, 'The charge failed, so nothing was enhanced or charged.')
  }

  let measured: Awaited<ReturnType<typeof measureAiCost<AdEnhanceResult>>>
  try {
    measured = await measureAiCost(async () => {
      const brandWorkspaceId = requestedWorkspaceId ?? (await findPersonalWorkspaceId(service, publisherId).catch(() => null))
      const brand = brandWorkspaceId ? await loadAdReviewBrand(service, brandWorkspaceId).catch(() => null) : null
      const visual = requestedWorkspaceId ? await workspaceVideoLessons(service, requestedWorkspaceId) : undefined
      const examples = requestedWorkspaceId && staffCaller ? await workspaceGoodExamples(service, requestedWorkspaceId) : undefined
      return enhanceAdPrompt(
        { prompt: plan.prompt, durationSec: plan.durationSec, generateAudio: plan.startVideo.generateAudio, product: product.trim(), brand, universal: visual?.universal, lessons: visual?.brand, examples },
        call,
      )
    })
  } catch (error) {
    await refundVideoEnhanceCredit(service, publisherId, dedupeId)
    await releaseQuote(service, quoteId)
    return planOnly([`the enhancer failed: ${error instanceof Error ? error.message : 'unknown error'}`], 0, 'Enhancing failed. The usage was returned.')
  }

  const result = measured.value
  if (result.source === 'plan') {
    // A failed rewrite, or one that lost a lock: the person gets the plan's own prompt and pays nothing.
    await refundVideoEnhanceCredit(service, publisherId, dedupeId)
    await releaseQuote(service, quoteId)
    return { ok: true, enhanced: { ...result, usage: { quotedCents: PLAN_AD_ENHANCE_QUOTE_CENTS, chargedCents: 0, note: 'Enhancing did not keep the plan (see lost), so this is the plan’s own prompt. The usage was returned.' } } }
  }

  const settled = await settleExactCost(service, {
    publisherId,
    dedupeKey: dedupeId,
    holdCents: PLAN_AD_ENHANCE_QUOTE_CENTS,
    costUsd: measured.costUsd,
    // No metered call seen means the cost is unknown, not zero: keep the hold.
    complete: measured.complete && measured.calls > 0,
    description: 'Ad prompt Enhance (MCP plan_ad) — unused hold returned (exact cost)',
  })
  const enhanced: PlanAdEnhanced = { ...result, usage: { quotedCents: PLAN_AD_ENHANCE_QUOTE_CENTS, chargedCents: settled.chargedCents, note: `Enhancing used ${formatUsageDollars(settled.chargedCents)}.` } }
  await saveQuote(service, quoteId, enhanced)
  return { ok: true, enhanced }
}
