import type { SupabaseClient } from '@supabase/supabase-js'
import { carouselEndingOf, DEFAULT_PRODUCT_CAROUSEL_ENDING, type CarouselEnding } from '@/lib/brand/carousel-ending-setting'
import { resolveVideoConfig } from '@/lib/brand/video-config'
import { isProductBrandOrigin, readIsProductBrand } from '@/lib/clients/product-brand-rules'

/**
 * ENG-997 — Brand Setup › "End every carousel with a follow slide" (`brand_kits.always_end_card`) and
 * the account that slide names (`brand_kits.end_card_handle`).
 *
 * Read by the server only, from the workspace's own kit: the switch reaches the deck through
 * `brandEndCardAsked` (src/lib/content/carousel-end-card.ts), the one place the end-card decision is
 * made, and the handle through `brandEndCardCopy`.
 */
export interface BrandEndCardSetting {
  /** Every new carousel of two or more slides ends on the brand follow slide. */
  always: boolean
  /** The account the follow slide names, without the @ ("a47news"). */
  handle: string | null
  /** ENG-2330 — a product brand only: how its carousels end. Absent for every other brand, whose `always` decides. */
  ending?: CarouselEnding
  /** ENG-2330 — a product brand's own short line under the product's name on the closing slide. */
  endingLine?: string
}

export const NO_BRAND_END_CARD_SETTING: BrandEndCardSetting = { always: false, handle: null }

/** Instagram's own handle shape (TikTok and X fit inside it): letters, digits, dots, underscores. */
const HANDLE = /^[A-Za-z0-9._]{1,30}$/

/**
 * The handle as stored: trimmed, the leading @ dropped; `null` for an empty value (no handle). A value
 * that is not a handle is refused, never coerced — the brand-kit route answers 400 with the message.
 */
export function parseEndCardHandle(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') throw new Error('end_card_handle must be text or null')
  const handle = raw.trim().replace(/^@/, '')
  if (!handle) return null
  if (!HANDLE.test(handle)) {
    throw new Error('The handle can use only letters, numbers, dots and underscores, at most 30 (for example @a47news)')
  }
  return handle
}

/** A stored handle read back defensively: anything off-shape is no handle. */
export function safeEndCardHandle(raw: unknown): string | null {
  try {
    return parseEndCardHandle(raw)
  } catch {
    return null
  }
}

/**
 * The workspace's setting. A failed read is the default (switch off, no handle) — today's behaviour —
 * and is logged, so a deck that should have ended on the follow slide can be traced to it.
 */
export async function loadBrandEndCardSetting(
  client: SupabaseClient,
  workspaceId: string | null | undefined,
): Promise<BrandEndCardSetting> {
  if (!workspaceId) return NO_BRAND_END_CARD_SETTING
  try {
    const { data, error } = await client
      .from('client_workspaces')
      .select('origin, brand_kits!client_workspaces_brand_kit_id_fkey ( always_end_card, end_card_handle, video_config )')
      .eq('id', workspaceId)
      .maybeSingle()
    if (error) throw error
    const joined = (data as { brand_kits?: unknown } | null)?.brand_kits
    const kit = (Array.isArray(joined) ? joined[0] : joined) as
      | { always_end_card?: unknown; end_card_handle?: unknown; video_config?: unknown }
      | null
      | undefined
    const always = kit?.always_end_card === true
    const handle = safeEndCardHandle(kit?.end_card_handle)
    if (!isProductBrandOrigin((data as { origin?: unknown } | null)?.origin)) return { always, handle }
    const { carouselEnding, carouselEndingLine } = resolveVideoConfig(kit?.video_config)
    return {
      always,
      handle,
      ending: carouselEndingOf({ always, chosen: carouselEnding }),
      ...(carouselEndingLine ? { endingLine: carouselEndingLine } : {}),
    }
  } catch (error) {
    console.warn(`[brand] could not read the follow-slide setting for workspace ${workspaceId}; treating it as off:`, error)
    // ENG-2330 — a product brand whose kit could not be read still never gets a follow card it did not choose.
    return await readIsProductBrand(client, workspaceId) === true
      ? { ...NO_BRAND_END_CARD_SETTING, ending: DEFAULT_PRODUCT_CAROUSEL_ENDING }
      : NO_BRAND_END_CARD_SETTING
  }
}
