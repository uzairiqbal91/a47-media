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
import { DEFAULT_VIDEO_PRESET, VIDEO_PRESET_NAMES, presetIdOf, presetRef, videoPreset, type VideoPresetId } from './video-kit-presets'

export const VIDEO_KIT_ORIGINS = ['preset', 'learned', 'template_image', 'chat_reference', 'generated', 'template'] as const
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
  /** ENG-1274 — the links a learned style came from, each with why it could not be read. */
  examples?: Array<{ url: string; error?: string }> | null
  created_at: string
  updated_at?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const VIDEO_KIT_COLUMNS = 'id, client_workspace_id, name, status, kit, format, origin, is_kit_default, description, error, examples, created_at, updated_at'
/** A brand keeps at most this many saved video styles (apart from the reel recipes' own cap). */
export const VIDEO_KITS_MAX = 12

/** V11 — a look learned from a chat reference is the brand's only once someone saves it from the card. */
const SAVED_OR_NOT_CHAT = 'origin.neq.chat_reference,status.eq.confirmed'

export async function listVideoKits(service: SupabaseClient, workspaceId: string): Promise<VideoKitRow[]> {
  const { data, error } = await service
    .from('brand_reel_styles')
    .select(VIDEO_KIT_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .not('kit', 'is', null)
    .or(SAVED_OR_NOT_CHAT)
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

function usableRow(row: VideoKitRow | null, workspaceId: string, format: VideoFormat, oneOff = false): ResolvedVideoKit | null {
  // V11 — the one-off look learned from a chat reference is used for its own video before anyone saves it.
  const usable = row?.status === 'confirmed' || (oneOff && row?.status === 'ready' && row.origin === 'chat_reference')
  if (!row || row.client_workspace_id !== workspaceId || !usable || row.format !== format) return null
  const kit = videoKitSchema.safeParse(row.kit)
  if (!kit.success || kit.data.format !== format) return null
  // ENG-1273 — a ready-made look the brand picked is drawn from the code (so later fixes reach it);
  // the row keeps only the brand's choices, such as subtitles off.
  const presetId = row.origin === 'preset' ? presetIdOf(row.description) : null
  if (presetId) {
    const preset = videoPreset(presetId)
    return { ref: row.id, kit: { ...preset, subtitles: { ...preset.subtitles, show: kit.data.subtitles.show } }, styleId: row.id, name: row.name }
  }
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
  return withBrandSwitch(service, workspaceId, await chooseVideoKit(service, workspaceId, format, wanted))
}

/**
 * ENG-1288 review — a ready-made look used by its code ref (asked for as `preset:<id>`, or the house
 * fallback) still keeps the brand's own switch for it (subtitles off), saved on its preset row. A
 * failed read keeps the look as it is.
 */
async function withBrandSwitch(service: SupabaseClient, workspaceId: string, resolved: ResolvedVideoKit): Promise<ResolvedVideoKit> {
  if (!presetIdOf(resolved.ref)) return resolved
  try {
    const { data } = await service.from('brand_reel_styles').select('kit').eq('client_workspace_id', workspaceId).eq('origin', 'preset').eq('description', resolved.ref).not('kit', 'is', null).order('created_at', { ascending: true }).limit(1).maybeSingle()
    const show = (data as { kit?: { subtitles?: { show?: unknown } } } | null)?.kit?.subtitles?.show
    return typeof show === 'boolean' ? { ...resolved, kit: { ...resolved.kit, subtitles: { ...resolved.kit.subtitles, show } } } : resolved
  } catch {
    return resolved
  }
}

async function chooseVideoKit(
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
    const asked = usableRow(data as unknown as VideoKitRow | null, workspaceId, format, true)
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

// ── ENG-1273 (V9) — managing a brand's video styles from Brand setup ─────────────────────────────

export type KitChange = { ok: true; styleId?: string } | { ok: false; status: number; error: string }

/** A preset the brand picked is kept as its own row, marked by its ref, so the default can point at it. */
async function presetRow(service: SupabaseClient, workspaceId: string, presetId: VideoPresetId): Promise<string | KitChange> {
  const lookup = async () => {
    const { data, error } = await service.from('brand_reel_styles').select('id').eq('client_workspace_id', workspaceId).eq('origin', 'preset').eq('description', presetRef(presetId)).not('kit', 'is', null).order('created_at', { ascending: true }).limit(5)
    return { ids: ((data ?? []) as Array<{ id: string }>).map((r) => r.id), error }
  }
  const found = await lookup()
  if (found.error) return { ok: false, status: 503, error: 'Your video styles could not be read. Try again.' }
  if (found.ids.length) return found.ids[0]
  // A ready-made look is not one of the brand's own styles: it never counts against their limit.
  const kit = videoPreset(presetId)
  const { data, error } = await service.from('brand_reel_styles').insert({
    client_workspace_id: workspaceId,
    name: VIDEO_PRESET_NAMES[presetId],
    status: 'confirmed',
    kit,
    format: kit.format,
    origin: 'preset',
    description: presetRef(presetId),
  }).select('id').single()
  if (error || !data) return { ok: false, status: 503, error: 'The style could not be saved. Try again.' }
  // Two picks at the same moment may both have saved it: the oldest copy is kept, the others go.
  const after = await lookup()
  if (after.ids.length > 1) await service.from('brand_reel_styles').delete().eq('client_workspace_id', workspaceId).in('id', after.ids.slice(1)).eq('is_kit_default', false)
  return after.ids[0] ?? (data as { id: string }).id
}

/** Make a saved style (or a preset, saved on first use) the brand's default for its format. */
export async function setVideoKitDefault(service: SupabaseClient, workspaceId: string, target: { styleId: string } | { presetId: VideoPresetId }): Promise<KitChange> {
  let styleId: string
  if ('presetId' in target) {
    const row = await presetRow(service, workspaceId, target.presetId)
    if (typeof row !== 'string') return row
    styleId = row
  } else styleId = target.styleId
  const { data: style } = await service.from('brand_reel_styles').select('id, format, status').eq('client_workspace_id', workspaceId).eq('id', styleId).not('kit', 'is', null).maybeSingle()
  const s = style as { id: string; format: VideoFormat; status: string } | null
  if (!s) return { ok: false, status: 404, error: 'That style is not in this brand.' }
  if (s.status !== 'confirmed') return { ok: false, status: 409, error: 'Only a confirmed style can be the default.' }
  // One default per format (a unique index): the old one is cleared first. ENG-1708 — the style-set
  // default of this format (`is_style_default`, what the Styles screen and the matcher read) moves
  // with it; the database trigger keeps that one per workspace and format.
  const cleared = await service.from('brand_reel_styles').update({ is_kit_default: false, is_style_default: false, updated_at: new Date().toISOString() }).eq('client_workspace_id', workspaceId).eq('format', s.format).eq('is_kit_default', true).neq('id', styleId)
  if (cleared.error) return { ok: false, status: 503, error: 'The default could not be changed. Try again.' }
  const { error } = await service.from('brand_reel_styles').update({ is_kit_default: true, is_style_default: true, updated_at: new Date().toISOString() }).eq('client_workspace_id', workspaceId).eq('id', styleId)
  if (error) return { ok: false, status: 409, error: 'The default could not be changed. Try again.' }
  return { ok: true, styleId }
}

/** No saved default for a format: the house default is used again. */
export async function clearVideoKitDefault(service: SupabaseClient, workspaceId: string, format: VideoFormat): Promise<KitChange> {
  const clear = { is_kit_default: false, is_style_default: false, updated_at: new Date().toISOString() }
  for (const flag of ['is_kit_default', 'is_style_default'] as const) {
    const { error } = await service.from('brand_reel_styles').update(clear).eq('client_workspace_id', workspaceId).eq('format', format).eq(flag, true)
    if (error) return { ok: false, status: 503, error: 'The default could not be changed. Try again.' }
  }
  return { ok: true }
}

export async function renameVideoKit(service: SupabaseClient, workspaceId: string, styleId: string, name: string): Promise<KitChange> {
  const clean = name.replace(/\s+/g, ' ').trim()
  if (clean.length < 1 || clean.length > 60) return { ok: false, status: 422, error: 'A name is 1 to 60 characters.' }
  const { data, error } = await service.from('brand_reel_styles').update({ name: clean, updated_at: new Date().toISOString() }).eq('client_workspace_id', workspaceId).eq('id', styleId).not('kit', 'is', null).select('id').maybeSingle()
  if (error) return { ok: false, status: 503, error: 'The name could not be saved. Try again.' }
  return data ? { ok: true, styleId } : { ok: false, status: 404, error: 'That style is not in this brand.' }
}

/**
 * A style's subtitles switch: off, its videos get none even where someone speaks. A ready-made look
 * (the house look too) is saved for the brand on first use, so its switch can be kept.
 */
export async function setVideoKitSubtitles(service: SupabaseClient, workspaceId: string, target: { styleId: string } | { presetId: VideoPresetId }, show: boolean): Promise<KitChange> {
  let styleId: string
  if ('presetId' in target) {
    const saved = await presetRow(service, workspaceId, target.presetId)
    if (typeof saved !== 'string') return saved
    styleId = saved
  } else styleId = target.styleId
  const { data: row, error: readError } = await service.from('brand_reel_styles').select('kit').eq('client_workspace_id', workspaceId).eq('id', styleId).not('kit', 'is', null).maybeSingle()
  if (readError) return { ok: false, status: 503, error: 'The style could not be read. Try again.' }
  const kit = videoKitSchema.safeParse((row as { kit?: unknown } | null)?.kit)
  if (!row || !kit.success) return { ok: false, status: 404, error: 'That style is not in this brand.' }
  const next: VideoKit = { ...kit.data, subtitles: { ...kit.data.subtitles, show } }
  const { error } = await service.from('brand_reel_styles').update({ kit: next, updated_at: new Date().toISOString() }).eq('client_workspace_id', workspaceId).eq('id', styleId)
  return error ? { ok: false, status: 503, error: 'The switch could not be saved. Try again.' } : { ok: true, styleId }
}

/** Delete a saved style. A default goes too: the house default is used again. */
export async function deleteVideoKit(service: SupabaseClient, workspaceId: string, styleId: string): Promise<KitChange> {
  const { data, error } = await service.from('brand_reel_styles').delete().eq('client_workspace_id', workspaceId).eq('id', styleId).not('kit', 'is', null).select('id').maybeSingle()
  if (error) return { ok: false, status: 503, error: 'The style could not be deleted. Try again.' }
  return data ? { ok: true } : { ok: false, status: 404, error: 'That style is not in this brand.' }
}

/** The brand's saved styles are at the cap (or could not be counted): the refusal, else null. ENG-1854: shared with the template gallery. */
export async function kitsFull(service: SupabaseClient, workspaceId: string): Promise<KitChange | null> {
  const { count, error } = await service.from('brand_reel_styles').select('id', { count: 'exact', head: true })
    .eq('client_workspace_id', workspaceId).not('kit', 'is', null).neq('origin', 'preset').or(SAVED_OR_NOT_CHAT)
  if (error) return { ok: false, status: 503, error: 'Your video styles could not be read. Try again.' }
  return (count ?? 0) >= VIDEO_KITS_MAX ? { ok: false, status: 409, error: `A brand keeps at most ${VIDEO_KITS_MAX} video styles. Delete one first.` } : null
}

/**
 * ENG-1274 (V10) — a learned style waits for a person's check (status ready) before it can be used:
 * they look at it drawn in their brand and confirm where the video goes.
 */
export async function saveLearnedVideoKit(service: SupabaseClient, workspaceId: string, input: { name: string; kit: VideoKit; origin: VideoKitOrigin; description: string }): Promise<KitChange> {
  const full = await kitsFull(service, workspaceId)
  if (full) return full
  const { data, error } = await service.from('brand_reel_styles').insert({
    client_workspace_id: workspaceId,
    name: input.name.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Learned style',
    status: 'ready',
    kit: input.kit,
    format: input.kit.format,
    origin: input.origin,
    description: input.description.slice(0, 500),
  }).select('id').single()
  if (error || !data) return { ok: false, status: 503, error: 'The style could not be saved. Try again.' }
  return { ok: true, styleId: (data as { id: string }).id }
}

/** A person checked a learned style: it can now be used (and made a default). */
export async function confirmVideoKit(service: SupabaseClient, workspaceId: string, styleId: string): Promise<KitChange> {
  const { data, error } = await service.from('brand_reel_styles').update({ status: 'confirmed', updated_at: new Date().toISOString() })
    .eq('client_workspace_id', workspaceId).eq('id', styleId).eq('status', 'ready').not('kit', 'is', null).select('id').maybeSingle()
  if (error) return { ok: false, status: 503, error: 'The style could not be saved. Try again.' }
  return data ? { ok: true, styleId } : { ok: false, status: 404, error: 'That style is not waiting for a check.' }
}

/**
 * ENG-1274 / ENG-2018 — why a style still learning has died with its job, or null while it may still finish.
 * A reel is read across the whole video in a durable job (about 15 minutes at worst), so it gets 20;
 * carousel posts are read in the request's own background (5 minutes at most), so they get 6. PURE.
 */
export function staleLearningError(row: { status: string; format: VideoFormat | null; updated_at?: string | null; created_at: string }, now: number): string | null {
  if (row.status !== 'learning') return null
  const reel = row.format === 'reel'
  if (Date.parse(row.updated_at ?? row.created_at) >= now - (reel ? 20 : 6) * 60_000) return null
  return reel ? 'Reading the reel took too long. Try again.' : 'Learning took too long. Try again with fewer examples.'
}

/**
 * ENG-1274 part 2 — a style learned from example links starts as a row learning in the background.
 * It carries the ready-made look meanwhile (a kit row always has a kit); the learner replaces it.
 */
export async function startLearningVideoKit(service: SupabaseClient, workspaceId: string, input: { name: string; format: VideoFormat; links: readonly string[]; origin?: 'learned' | 'chat_reference' }): Promise<KitChange> {
  // V11 — a chat reference is not the brand's yet: it never counts against the cap until saved.
  if (input.origin !== 'chat_reference') {
    const full = await kitsFull(service, workspaceId)
    if (full) return full
  }
  const { data, error } = await service.from('brand_reel_styles').insert({
    client_workspace_id: workspaceId,
    name: input.name.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Learned style',
    status: 'learning',
    kit: videoPreset(DEFAULT_VIDEO_PRESET[input.format]),
    format: input.format,
    origin: input.origin ?? 'learned',
    examples: input.links.map((url) => ({ url })),
    description: `Learning from ${input.links.length} example${input.links.length === 1 ? '' : 's'}.`,
  }).select('id').single()
  if (error || !data) return { ok: false, status: 503, error: 'The style could not be started. Try again.' }
  return { ok: true, styleId: (data as { id: string }).id }
}

/**
 * V11 — "Save this look": the one-off look learned from a chat reference joins the brand's styles
 * (checked by the person who saw the video made in it), under the name they give it.
 */
export async function saveChatReferenceKit(service: SupabaseClient, workspaceId: string, styleId: string, name: string): Promise<KitChange> {
  const full = await kitsFull(service, workspaceId)
  if (full) return full
  const { data, error } = await service.from('brand_reel_styles')
    .update({ status: 'confirmed', name: name.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Look from a reference', updated_at: new Date().toISOString() })
    .eq('client_workspace_id', workspaceId).eq('id', styleId).eq('origin', 'chat_reference').eq('status', 'ready').not('kit', 'is', null)
    .select('id').maybeSingle()
  if (error) return { ok: false, status: 503, error: 'The look could not be saved. Try again.' }
  return data ? { ok: true, styleId } : { ok: false, status: 409, error: 'This look is already saved, or is no longer there.' }
}
