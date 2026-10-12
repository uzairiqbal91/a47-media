/**
 * ENG-1265 (V1) — a brand's saved video styles (kits) in `brand_reel_styles` rows that carry a
 * `kit` (migration 20261013_01). Service-role only; routes re-check the human.
 *
 * Kept apart from the reel recipes on purpose (devil review, 13 Oct): morning reels, slideshows,
 * roundups and video carousels resolve their style with `resolveReelStyle`, which never sees a kit
 * row (a kit row is never `is_default` and has no recipe), so nothing they make changes until the
 * morning follow-up (ENG-1276).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { ReelStyleStatus } from './reel-style-store'
import { videoKitSchema, type VideoFormat, type VideoKit } from './video-kit'
import { DEFAULT_VIDEO_PRESET, VIDEO_PRESET_NAMES, presetIdOf, presetRef, videoPreset } from './video-kit-presets'

export const VIDEO_KIT_ORIGINS = ['preset', 'learned', 'template_image', 'chat_reference'] as const
export type VideoKitOrigin = (typeof VIDEO_KIT_ORIGINS)[number]

export interface VideoKitRow {
  id: string
  client_workspace_id: string
  name: string
  status: ReelStyleStatus
  kit: unknown
  format: VideoFormat
  origin: VideoKitOrigin
  is_kit_default: boolean
  description: string | null
  error: string | null
  created_at: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const VIDEO_KIT_COLUMNS = 'id, client_workspace_id, name, status, kit, format, origin, is_kit_default, description, error, created_at'
/** A brand keeps at most this many saved video styles (apart from the reel recipes' own cap). */
export const VIDEO_KITS_MAX = 12

export async function listVideoKits(service: SupabaseClient, workspaceId: string): Promise<VideoKitRow[]> {
  const { data, error } = await service
    .from('brand_reel_styles')
    .select(VIDEO_KIT_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .not('kit', 'is', null)
    .order('created_at', { ascending: false })
    .limit(VIDEO_KITS_MAX * 2)
  if (error) throw new Error(`brand_reel_styles read failed: ${error.message}`)
  return (data ?? []) as unknown as VideoKitRow[]
}

export interface ResolvedVideoKit {
  /** `preset:<id>` or the saved style's id. */
  ref: string
  kit: VideoKit
  styleId: string | null
  name: string
  /** A specific style was asked for and is gone, unconfirmed, another format or unreadable: this is the default instead. */
  wantedMissing?: boolean
}

function fromPreset(format: VideoFormat, wantedMissing?: boolean): ResolvedVideoKit {
  const id = DEFAULT_VIDEO_PRESET[format]
  return { ref: presetRef(id), kit: videoPreset(id), styleId: null, name: VIDEO_PRESET_NAMES[id], ...(wantedMissing ? { wantedMissing } : {}) }
}

function usableRow(row: VideoKitRow | null, workspaceId: string, format: VideoFormat): ResolvedVideoKit | null {
  if (!row || row.client_workspace_id !== workspaceId || row.status !== 'confirmed' || row.format !== format) return null
  const kit = videoKitSchema.safeParse(row.kit)
  if (!kit.success || kit.data.format !== format) return null
  return { ref: row.id, kit: kit.data, styleId: row.id, name: row.name }
}

/**
 * The kit a video is made in: the one asked for (a preset, or the brand's own confirmed style of this
 * format), else the brand's default for the format, else the house default (cream editorial; the
 * Evolving AI reel for reels). A failed read falls back to the house default — a video in the house
 * style beats no video — except when a specific saved style was asked for, which throws so the caller
 * can say so rather than silently change the look.
 */
export async function resolveVideoKit(
  service: SupabaseClient,
  workspaceId: string,
  format: VideoFormat,
  wanted?: string | null,
): Promise<ResolvedVideoKit> {
  const wantedPreset = presetIdOf(wanted)
  if (wantedPreset) {
    const kit = videoPreset(wantedPreset)
    if (kit.format === format) return { ref: presetRef(wantedPreset), kit, styleId: null, name: VIDEO_PRESET_NAMES[wantedPreset] }
  }
  const wantedMissing = Boolean(wanted)
  if (wanted && !wantedPreset && UUID.test(wanted)) {
    const { data, error } = await service.from('brand_reel_styles').select(VIDEO_KIT_COLUMNS).eq('client_workspace_id', workspaceId).eq('id', wanted).maybeSingle()
    if (error) throw new Error(`brand_reel_styles read failed: ${error.message}`)
    const asked = usableRow(data as unknown as VideoKitRow | null, workspaceId, format)
    if (asked) return asked
  }
  const { data, error } = await service
    .from('brand_reel_styles')
    .select(VIDEO_KIT_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .eq('format', format)
    .eq('is_kit_default', true)
    .maybeSingle()
  if (error) return fromPreset(format, wantedMissing || undefined)
  const fallback = usableRow(data as unknown as VideoKitRow | null, workspaceId, format)
  if (fallback) return wantedMissing ? { ...fallback, wantedMissing } : fallback
  return fromPreset(format, wantedMissing || undefined)
}
