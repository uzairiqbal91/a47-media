/**
 * ENG-2364: the brand's part of the video rules card Fish signed on 25 Nov, for every Reel the server
 * starts or plans (Reel automations through `make_ad`, and `plan_ad` in Reel mode).
 *
 * - Rule 8: the brand's never-say list covers the footage too. The on-screen lines and the post caption
 *   already get it (`reel-line-writer`, `automation-post-caption`); the prompt now lists it as well.
 * - "Reels: no on-screen text" (`brand_kits.reel_no_on_screen_text`): every Reel for that brand runs as
 *   if its brief said "No on-screen text." Nothing is burned in; spoken lines stay.
 *
 * Rules 5, 6 and 12 are the same for every brand, so they are in the Reel prompt itself (`planReel`).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { withInstructionLines } from '@/lib/ads/ads-from-product-link'
import { planCaptions, type AdPlan } from '@/lib/ads/plan-ad'

/** "No hype" is listed as "hype": the line already says never. */
const NEVER_WORD = /^(?:no|never|avoid|don['’]?t|do not)\s+/i

/** The brand's never-say answer as short items ("No hype; discounts, cheap" is "hype", "discounts", "cheap"). */
export function brandNeverItems(avoid: string | null | undefined): string[] {
  return (avoid ?? '')
    .split(/[,;\n]+|\.\s+/)
    .map((item) => item.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '').replace(NEVER_WORD, ''))
    .filter(Boolean)
}

/** The Reel's footage never list: the instruction's own items first, then the brand's. */
export function reelNeverList(instruction: readonly string[] | undefined, brandAvoid: string | null | undefined): string[] {
  return [...(instruction ?? []), ...brandNeverItems(brandAvoid)]
}

export const REEL_NO_ON_SCREEN_TEXT_NOTE = 'This brand’s Reels show no on-screen text, so no captions are burned in.'

/** The plan with no on-screen text: no beat keeps a caption, so the burn has nothing to add. */
export function withoutOnScreenText(plan: AdPlan): AdPlan {
  const beats = plan.beats.map(({ onScreen: _onScreen, ...beat }) => beat)
  return {
    ...plan,
    beats,
    captions: planCaptions(beats),
    notes: plan.notes.includes(REEL_NO_ON_SCREEN_TEXT_NOTE) ? plan.notes : [...plan.notes, REEL_NO_ON_SCREEN_TEXT_NOTE],
  }
}

/** `plan_ad`'s Reel for a brand: its never-say list in the prompt, and no captions when the brand says so. */
export function withBrandReelRules(plan: AdPlan, brand: { avoid?: string | null; noOnScreenText?: boolean }): AdPlan {
  if (plan.mode !== 'reel') return plan
  const kept = withInstructionLines(plan, { avoid: brandNeverItems(brand.avoid) })
  return brand.noOnScreenText ? withoutOnScreenText(kept) : kept
}

/** Whether the brand's Reels show no on-screen text. Any failed read is "no", so the Reel runs as before. */
export async function loadReelNoOnScreenText(client: SupabaseClient, workspaceId: string | null | undefined): Promise<boolean> {
  if (!workspaceId) return false
  try {
    const { data, error } = await client
      .from('client_workspaces')
      .select('brand_kits!client_workspaces_brand_kit_id_fkey ( reel_no_on_screen_text )')
      .eq('id', workspaceId)
      .maybeSingle()
    if (error) throw error
    const joined = (data as { brand_kits?: unknown } | null)?.brand_kits
    const kit = (Array.isArray(joined) ? joined[0] : joined) as { reel_no_on_screen_text?: unknown } | null | undefined
    return kit?.reel_no_on_screen_text === true
  } catch (error) {
    console.warn(`[ads/reel-brand-rules] could not read the Reel text setting for workspace ${workspaceId}; captions stay on:`, error)
    return false
  }
}
