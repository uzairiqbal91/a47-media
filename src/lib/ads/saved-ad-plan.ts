/**
 * ENG-2007 part 2 (G4): plan_ad keeps each video plan (`ad_plans`, service role only) and returns its id.
 * start_video takes that `planId`, reads the server's copy and saves the captions and end card from it,
 * so nothing a client sends is burned into a video as is. Ad review (ENG-1959) reads the same row for
 * "How it was made". The stored shape is the one `save-test-video.ts --plan` takes:
 * `{ brief, plan, prompts: { plan, enhanced } }`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  captionBurnFromPlan,
  saveAdCaptionPlan,
  spokenBeatsFromPlan,
  type AdCaptionBeat,
  type AdEndCard,
  type CaptionBurnMeta,
} from '@/lib/ads/burn-ad-captions'
import type { AdBrief, AdPlan } from '@/lib/ads/plan-ad'

const TABLE = 'ad_plans'
/** The generation's pointer to its saved plan, in `ai_video_generations.options`. */
export const AD_PLAN_ID_KEY = 'adPlanId'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const PLAN_NOT_FOUND =
  'That plan was not found on this account, so nothing was started or charged. Run plan_ad again and pass its planId.'

/**
 * ENG-2390: a Reel planned with `stills: true` keeps one still per shot here, on the plan's own row.
 * `waiting` until a person approves them (review_stills); start_video renders only an `approved` plan.
 */
export type PlanStillStatus = 'made' | 'processing' | 'failed' | 'not_made'
export type PlanStill = {
  /** 1-based shot number, in the plan's beat order (the loop beat has no still). */
  shot: number
  startSec: number
  endSec: number
  prompt: string
  imageId: string | null
  status: PlanStillStatus
  /** What the person asked to change on the last redo of this still. */
  note?: string
}
export type PlanStills = {
  status: 'waiting' | 'approved' | 'stopped'
  /** 1 for the first stills, +1 on every redo. Writes are checked against it. */
  round: number
  /** The product photo every still was made from (a library image id). */
  photoId: string
  /** The plan_ad stills quote these were made for, so a repeated yes finds this plan instead of keeping another. */
  quoteRef?: string
  /** The quote's reference before any start-over: plans of the same brief share it (see `stillsQuoteFor`). */
  baseRef?: string
  items: PlanStill[]
}

export type SavedAdPlan = {
  id: string
  workspaceId: string | null
  brief: Record<string, unknown>
  plan: AdPlan
  prompts: { plan: string; enhanced: string | null }
  /** Null: the plan has no stills. `unreadable`: it has stills this code cannot read, so it is never rendered. */
  stills: PlanStills | 'unreadable' | null
}

function rec(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

const REF = /^[0-9a-f]{16}$/
const STILLS_STATUSES = new Set(['waiting', 'approved', 'stopped'])
const STILL_STATUSES = new Set(['made', 'processing', 'failed', 'not_made'])

function parseStill(value: unknown): PlanStill | null {
  const still = rec(value)
  if (!still) return null
  const { shot, startSec, endSec, prompt, imageId, status, note } = still
  if (typeof shot !== 'number' || !Number.isInteger(shot) || shot < 1) return null
  if (typeof startSec !== 'number' || typeof endSec !== 'number' || typeof prompt !== 'string') return null
  if (imageId !== null && (typeof imageId !== 'string' || !UUID.test(imageId))) return null
  if (typeof status !== 'string' || !STILL_STATUSES.has(status)) return null
  return {
    shot,
    startSec,
    endSec,
    prompt,
    imageId: imageId as string | null,
    status: status as PlanStillStatus,
    ...(typeof note === 'string' && note ? { note } : {}),
  }
}

/** A plan row's stills. Anything malformed is `unreadable`, so a plan with stills is never rendered by mistake. */
export function parsePlanStills(value: unknown): PlanStills | 'unreadable' | null {
  if (value === undefined || value === null) return null
  const stills = rec(value)
  if (!stills || !Array.isArray(stills.items) || stills.items.length === 0) return 'unreadable'
  const { status, round, photoId, quoteRef, baseRef } = stills
  if (typeof status !== 'string' || !STILLS_STATUSES.has(status)) return 'unreadable'
  if (typeof round !== 'number' || !Number.isInteger(round) || round < 1) return 'unreadable'
  if (typeof photoId !== 'string' || !UUID.test(photoId)) return 'unreadable'
  const items = stills.items.map(parseStill)
  if (items.some((item) => item === null)) return 'unreadable'
  for (const ref of [quoteRef, baseRef]) {
    if (ref !== undefined && (typeof ref !== 'string' || !REF.test(ref))) return 'unreadable'
  }
  return {
    status: status as PlanStills['status'],
    round,
    photoId,
    ...(typeof quoteRef === 'string' ? { quoteRef } : {}),
    ...(typeof baseRef === 'string' ? { baseRef } : {}),
    items: items as PlanStill[],
  }
}

/** Keeps one video plan. A failed write returns null: the plan is still returned, without a planId. */
export async function saveAdPlan(
  service: SupabaseClient,
  input: {
    publisherId: string
    workspaceId: string | null
    brief: AdBrief
    plan: AdPlan
    enhancedPrompt: string | null
    stills?: PlanStills
  },
): Promise<string | null> {
  const { data, error } = await service
    .from(TABLE)
    .insert({
      publisher_id: input.publisherId,
      client_workspace_id: input.workspaceId,
      plan: {
        brief: input.brief,
        plan: input.plan,
        prompts: { plan: input.plan.prompt, enhanced: input.enhancedPrompt },
        ...(input.stills ? { stills: input.stills } : {}),
      },
    })
    .select('id')
    .single()
  if (error || !data) {
    console.error('[ads/saved-ad-plan] plan was not kept', error?.message ?? 'no row')
    return null
  }
  return (data as { id: string }).id
}

/** This person's saved plan, or null (none, someone else's, or not readable). */
export async function loadAdPlan(service: SupabaseClient, publisherId: string, id: string): Promise<SavedAdPlan | null> {
  if (!UUID.test(id)) return null
  const { data, error } = await service
    .from(TABLE)
    .select('id, client_workspace_id, plan')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { id: string; client_workspace_id: string | null; plan: unknown }
  const root = rec(row.plan)
  const plan = rec(root?.plan)
  if (!root || !plan || !Array.isArray(plan.beats)) return null
  const prompts = rec(root.prompts) ?? {}
  return {
    id: row.id,
    workspaceId: row.client_workspace_id,
    brief: rec(root.brief) ?? {},
    plan: plan as unknown as AdPlan,
    prompts: {
      plan: typeof prompts.plan === 'string' ? prompts.plan : String(plan.prompt ?? ''),
      enhanced: typeof prompts.enhanced === 'string' ? prompts.enhanced : null,
    },
    stills: parsePlanStills(root.stills),
  }
}

/**
 * ENG-2390: replaces a plan's stills, only while they are still `waiting` on round `expectRound`, so two
 * reviews can never both win. Returns false when nothing was written (the stills moved on, or the write failed).
 */
export async function updatePlanStills(
  service: SupabaseClient,
  publisherId: string,
  id: string,
  expectRound: number,
  stills: PlanStills,
): Promise<boolean> {
  if (!UUID.test(id)) return false
  const { data: row, error: readError } = await service
    .from(TABLE)
    .select('plan')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  const root = rec((row as { plan?: unknown } | null)?.plan)
  if (readError || !root) return false
  const { data, error } = await service
    .from(TABLE)
    .update({ plan: { ...root, stills } })
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .eq('plan->stills->>status', 'waiting')
    .eq('plan->stills->>round', String(expectRound))
    .select('id')
  if (error) {
    console.error('[ads/saved-ad-plan] stills were not saved', error.message)
    return false
  }
  return Array.isArray(data) && data.length === 1
}

export type KeptStillsPlan = { id: string; stills: PlanStills; enhanced: string | null }

async function keptStillsPlans(
  service: SupabaseClient,
  publisherId: string,
  key: 'quoteRef' | 'baseRef',
  ref: string,
  newestFirst: boolean,
): Promise<KeptStillsPlan | null | 'error'> {
  if (!REF.test(ref)) return null
  const { data, error } = await service
    .from(TABLE)
    .select('id, plan')
    .eq('publisher_id', publisherId)
    .eq(`plan->stills->>${key}`, ref)
    .order('created_at', { ascending: !newestFirst })
    .limit(1)
  if (error || !Array.isArray(data)) return 'error'
  if (data.length === 0) return null
  const row = data[0] as { id: string; plan: unknown }
  const root = rec(row.plan)
  const stills = parsePlanStills(root?.stills)
  if (!stills || stills === 'unreadable') return 'error'
  const enhanced = rec(root?.prompts)?.enhanced
  return { id: row.id, stills, enhanced: typeof enhanced === 'string' ? enhanced : null }
}

/**
 * ENG-2390: the newest of this person's plans kept for the same brief's stills (one `baseRef`), or null.
 * `error` when it cannot be read: plan_ad then refuses rather than keep a second plan on the same stills.
 */
export function newestStillsPlanForBrief(service: SupabaseClient, publisherId: string, baseRef: string) {
  return keptStillsPlans(service, publisherId, 'baseRef', baseRef, true)
}

/** The first plan kept for one stills quote: when two yeses raced, that one wins and is what both return. */
export function firstPlanForStillsQuote(service: SupabaseClient, publisherId: string, quoteRef: string) {
  return keptStillsPlans(service, publisherId, 'quoteRef', quoteRef, false)
}

/** Puts an Enhance rewrite on a stills plan kept before Enhance was confirmed. Best effort. */
export async function setPlanEnhancedPrompt(service: SupabaseClient, publisherId: string, id: string, enhanced: string): Promise<void> {
  const { data, error } = await service.from(TABLE).select('plan').eq('id', id).eq('publisher_id', publisherId).maybeSingle()
  const root = rec((data as { plan?: unknown } | null)?.plan)
  if (error || !root) return
  const prompts = rec(root.prompts) ?? {}
  if (typeof prompts.enhanced === 'string') return
  const { error: writeError } = await service
    .from(TABLE)
    .update({ plan: { ...root, prompts: { ...prompts, enhanced } } })
    .eq('id', id)
    .eq('publisher_id', publisherId)
  if (writeError) console.error('[ads/saved-ad-plan] enhanced prompt was not kept', writeError.message)
}

/** The plan's stored row, as Ad review reads it (`{ brief, plan, prompts }`), or null. */
export async function loadAdPlanBody(service: SupabaseClient, id: string): Promise<Record<string, unknown> | null> {
  if (!UUID.test(id)) return null
  const { data, error } = await service.from(TABLE).select('plan').eq('id', id).maybeSingle()
  if (error || !data) return null
  return rec((data as { plan: unknown }).plan)
}

/** The plan id a generation was started from, or null. */
export function adPlanIdOf(options: unknown): string | null {
  const value = rec(options)?.[AD_PLAN_ID_KEY]
  return typeof value === 'string' && UUID.test(value) ? value : null
}

/**
 * What the caption burn needs from a saved plan: its on-screen beats and styles, and the end card's
 * product and offer. A Reel ends on its send line, so it gets no end card at all (not even the logo).
 * ENG-2349: the plan's spoken lines too, so a captions fail on the automatic check can be re-burned
 * (ENG-2267), as on a make_ad ad.
 */
export function captionsFromSavedPlan(saved: SavedAdPlan): {
  beats: AdCaptionBeat[]
  meta: CaptionBurnMeta
  endCard?: AdEndCard
  noEndCard?: boolean
  spoken?: AdCaptionBeat[]
} {
  const spokenBeats = spokenBeatsFromPlan(saved.plan)
  const burn = { ...captionBurnFromPlan(saved.plan), ...(spokenBeats.length > 0 ? { spoken: spokenBeats } : {}) }
  if (saved.plan.mode === 'reel') return { ...burn, noEndCard: true }
  const text = (key: string) => {
    const value = saved.brief[key]
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  }
  const product = text('product')
  const offer = text('offer')
  if (!product && !offer) return burn
  return { ...burn, endCard: { ...(product ? { product } : {}), ...(offer ? { offer } : {}) } }
}

/**
 * Saves a saved plan's captions, end card and plan pointer on a video. start_video with a planId uses it,
 * and so does a remake of that video (ENG-2349), so both burn the same plan. Throws when not saved.
 */
export async function saveCaptionsFromPlan(
  client: SupabaseClient,
  publisherId: string,
  generationId: string,
  saved: SavedAdPlan,
  save: typeof saveAdCaptionPlan = saveAdCaptionPlan,
): Promise<void> {
  const { beats, meta, endCard, noEndCard, spoken } = captionsFromSavedPlan(saved)
  await save(client, publisherId, generationId, beats, meta, {
    endCard,
    adPlanId: saved.id,
    ...(noEndCard ? { noEndCard } : {}),
    ...(spoken ? { spoken } : {}),
  })
}
