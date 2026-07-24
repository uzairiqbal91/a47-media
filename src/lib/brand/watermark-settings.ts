import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_WATERMARK, type WatermarkConfig } from '@/lib/brand/watermark-defaults'

/**
 * Per-client watermark settings — the A47 port of NewsroomOS's "Show watermark on source images"
 * (client settings). Persisted on `brand_kits.watermark` (jsonb) and referenced by the workspace via
 * `client_workspaces.brand_kit_id`, exactly like `brand_kits.video_config`. The pipeline reads these
 * (via `loadWatermarkOverrides`) and `applyHeroWatermark` layers them over the masthead name on EVERY
 * hero (source photo AND AI illustration), so a client controls its own credit bar (colour, opacity,
 * text colour, and whether the bar shows at all).
 *
 * Shape stored in the jsonb column (all optional — a partial override of `DEFAULT_WATERMARK`):
 *   { enabled?: boolean, text?: string, barColor?: string, barOpacity?: number, textColor?: string }
 */
export interface WatermarkSettings {
  enabled?: boolean
  /** Custom bar text; when blank the hero falls back to the masthead name. */
  text?: string
  barColor?: string
  barOpacity?: number
  textColor?: string
}

const HEX = /^#[0-9a-fA-F]{6}$/

/** Coerce an unknown jsonb value into validated watermark overrides (drops malformed fields). */
export function parseWatermarkSettings(value: unknown): Partial<WatermarkConfig> {
  if (!value || typeof value !== 'object') return {}
  const v = value as Record<string, unknown>
  const out: Partial<WatermarkConfig> = {}
  if (typeof v.enabled === 'boolean') out.enabled = v.enabled
  if (typeof v.text === 'string' && v.text.trim()) out.text = v.text.trim().slice(0, 64)
  if (typeof v.barColor === 'string' && HEX.test(v.barColor)) out.barColor = v.barColor
  if (typeof v.textColor === 'string' && HEX.test(v.textColor)) out.textColor = v.textColor
  if (typeof v.barOpacity === 'number' && v.barOpacity >= 0 && v.barOpacity <= 1) {
    out.barOpacity = v.barOpacity
  }
  return out
}

/**
 * Canonicalize an untrusted request body into the jsonb we persist on `brand_kits.watermark`.
 * Only known, well-typed fields survive (malformed hex/opacity dropped), mirroring how the route
 * canonicalizes `video_config` before storing. Returns a full settings object so a saved config is
 * self-describing; `text` is omitted when blank (the hero then uses the masthead name).
 */
export function serializeWatermarkSettings(input: unknown): WatermarkSettings {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const out: WatermarkSettings = {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULT_WATERMARK.enabled,
    barColor:
      typeof v.barColor === 'string' && HEX.test(v.barColor) ? v.barColor : DEFAULT_WATERMARK.barColor,
    textColor:
      typeof v.textColor === 'string' && HEX.test(v.textColor) ? v.textColor : DEFAULT_WATERMARK.textColor,
    barOpacity:
      typeof v.barOpacity === 'number' && v.barOpacity >= 0 && v.barOpacity <= 1
        ? v.barOpacity
        : DEFAULT_WATERMARK.barOpacity,
  }
  if (typeof v.text === 'string' && v.text.trim()) out.text = v.text.trim().slice(0, 64)
  return out
}

/**
 * Load a workspace's watermark overrides (or undefined when none/absent). Defensive by contract:
 * any failure — no workspace, no linked brand_kit, or the `watermark` column not yet migrated —
 * resolves to undefined so the hero falls back to `DEFAULT_WATERMARK`. Never throws.
 */
export async function loadWatermarkOverrides(
  workspaceId: string | null,
  client: SupabaseClient,
): Promise<Partial<WatermarkConfig> | undefined> {
  if (!workspaceId) return undefined
  try {
    const { data: ws } = await client
      .from('client_workspaces')
      .select('brand_kit_id')
      .eq('id', workspaceId)
      .maybeSingle()
    const kitId = (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id
    if (!kitId) return undefined

    const { data: kit, error } = await client
      .from('brand_kits')
      .select('watermark')
      .eq('id', kitId)
      .maybeSingle()
    if (error || !kit) return undefined

    return parseWatermarkSettings((kit as { watermark?: unknown }).watermark)
  } catch {
    return undefined
  }
}
