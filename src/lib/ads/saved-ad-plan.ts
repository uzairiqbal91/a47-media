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

export type SavedAdPlan = {
  id: string
  workspaceId: string | null
  brief: Record<string, unknown>
  plan: AdPlan
  prompts: { plan: string; enhanced: string | null }
}

function rec(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Keeps one video plan. A failed write returns null: the plan is still returned, without a planId. */
export async function saveAdPlan(
  service: SupabaseClient,
  input: { publisherId: string; workspaceId: string | null; brief: AdBrief; plan: AdPlan; enhancedPrompt: string | null },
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
  }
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
