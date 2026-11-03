/**
 * ENG-1854 — the reel template gallery: the six ready-made templates (code) and the ones the A47 team
 * made from an example reel (`reel_templates`, shared across brands), and a brand's use of one.
 *
 * Using a template copies its kit into the brand's video styles (`brand_reel_styles`, origin
 * 'template', `template_ref`), with the topic tags it should be matched by and, when asked, as the
 * brand's default for new reels. From there it is an ordinary video style: the reel renderers, the
 * story matcher (ENG-1547) and Brand Setup's style cards read it as they read every other one.
 *
 * `reel_templates` is closed to client roles: pass the service client.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { normalizeStyleSetTags } from '@/lib/brand/style-set-tags'

import { REEL_TEMPLATE_PRESET_IDS, TEMPLATE_REF_PREFIX, reelTemplatePreset, reelTemplatePresets } from './reel-template-presets'
import { videoKitSchema, type VideoKit } from './video-kit'
import { kitsFull, setVideoKitDefault, type KitChange } from './video-kit-store'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type GalleryTemplateKind = 'ready_made' | 'from_reel'

export interface GalleryTemplate {
  ref: string
  name: string
  kind: GalleryTemplateKind
  looks: string
  bestFor: string
  kit: VideoKit
  /** From a reel: the example, what we left out of it, and the screens we built ourselves. */
  sourceUrl: string | null
  leftOut: string[]
  madeByUs: string[]
  createdAt: string | null
}

interface TemplateRow {
  id: string
  name: string
  kit: unknown
  description: string | null
  source_url: string | null
  left_out: string[] | null
  made_by_us: string[] | null
  created_at: string
}

const TEMPLATE_COLUMNS = 'id, name, kit, description, source_url, left_out, made_by_us, created_at'
/** How many made-from-a-reel templates the gallery shows, newest first. */
export const GALLERY_FROM_REEL_MAX = 60

/** `template:<preset id>` or `template:<uuid>`; null for anything else. PURE. */
export function parseTemplateRef(ref: unknown): { preset: string } | { id: string } | null {
  if (typeof ref !== 'string' || !ref.startsWith(TEMPLATE_REF_PREFIX)) return null
  const key = ref.slice(TEMPLATE_REF_PREFIX.length)
  if ((REEL_TEMPLATE_PRESET_IDS as readonly string[]).includes(key)) return { preset: key }
  return UUID.test(key) ? { id: key.toLowerCase() } : null
}

function fromRow(row: TemplateRow): GalleryTemplate | null {
  const kit = videoKitSchema.safeParse(row.kit)
  if (!kit.success || kit.data.format !== 'reel') return null
  return {
    ref: `${TEMPLATE_REF_PREFIX}${row.id}`,
    name: row.name,
    kind: 'from_reel',
    looks: row.description ?? 'Learned from an example reel.',
    bestFor: 'Stories like the example',
    kit: kit.data,
    sourceUrl: row.source_url,
    leftOut: row.left_out ?? [],
    madeByUs: row.made_by_us ?? [],
    createdAt: row.created_at,
  }
}

function presetTemplates(): GalleryTemplate[] {
  return reelTemplatePresets().map((p) => ({
    ref: `${TEMPLATE_REF_PREFIX}${p.id}`, name: p.name, kind: 'ready_made', looks: p.looks, bestFor: p.bestFor, kit: p.kit,
    sourceUrl: null, leftOut: [], madeByUs: [], createdAt: null,
  }))
}

/** The gallery: the ready-made templates first, then the team's own, newest first. */
export async function listGalleryTemplates(service: SupabaseClient): Promise<GalleryTemplate[]> {
  const { data, error } = await service.from('reel_templates').select(TEMPLATE_COLUMNS).is('archived_at', null).order('created_at', { ascending: false }).limit(GALLERY_FROM_REEL_MAX)
  if (error) throw new Error(`reel_templates read failed: ${error.message}`)
  const own = ((data ?? []) as TemplateRow[]).map(fromRow).filter((t): t is GalleryTemplate => Boolean(t))
  return [...presetTemplates(), ...own]
}

export async function getGalleryTemplate(service: SupabaseClient, ref: string): Promise<GalleryTemplate | null> {
  const parsed = parseTemplateRef(ref)
  if (!parsed) return null
  if ('preset' in parsed) {
    const p = reelTemplatePreset(parsed.preset)
    return p ? presetTemplates().find((t) => t.ref === ref) ?? null : null
  }
  const { data, error } = await service.from('reel_templates').select(TEMPLATE_COLUMNS).eq('id', parsed.id).is('archived_at', null).maybeSingle()
  if (error) throw new Error(`reel_templates read failed: ${error.message}`)
  return data ? fromRow(data as TemplateRow) : null
}

/** ENG-1855 — a template made from an example reel joins the shared gallery. */
export async function saveReelTemplate(service: SupabaseClient, input: {
  name: string
  kit: VideoKit
  description: string
  sourceUrl: string | null
  leftOut: readonly string[]
  madeByUs: readonly string[]
  createdBy: string
  createdIn: string
}): Promise<{ ok: true; ref: string } | { ok: false; error: string }> {
  const kit = videoKitSchema.safeParse(input.kit)
  if (!kit.success || kit.data.format !== 'reel') return { ok: false, error: 'That template could not be read.' }
  const { data, error } = await service.from('reel_templates').insert({
    name: input.name.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Template from a reel',
    kit: kit.data,
    description: input.description.slice(0, 600),
    source_url: input.sourceUrl?.slice(0, 500) ?? null,
    left_out: input.leftOut.map((s) => s.slice(0, 200)).slice(0, 10),
    made_by_us: input.madeByUs.slice(0, 5),
    created_by: input.createdBy,
    created_in: input.createdIn,
  }).select('id').single()
  if (error || !data) return { ok: false, error: 'The template could not be saved. Try again.' }
  return { ok: true, ref: `${TEMPLATE_REF_PREFIX}${(data as { id: string }).id}` }
}

export async function archiveReelTemplate(service: SupabaseClient, ref: string): Promise<boolean> {
  const parsed = parseTemplateRef(ref)
  if (!parsed || !('id' in parsed)) return false
  const { data, error } = await service.from('reel_templates').update({ archived_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', parsed.id).is('archived_at', null).select('id').maybeSingle()
  return !error && Boolean(data)
}

/**
 * A brand uses a template: its kit becomes one of the brand's video styles, matched to stories by
 * `tags` (none: only as the default or when named), and the default for new reels when asked.
 */
export async function useTemplateForBrand(
  service: SupabaseClient,
  workspaceId: string,
  input: { ref: string; tags: readonly string[]; makeDefault: boolean; name?: string },
): Promise<KitChange> {
  const template = await getGalleryTemplate(service, input.ref)
  if (!template) return { ok: false, status: 404, error: 'That template is not in the gallery.' }
  // The same count as every other saved style (review: ready-made rows and unsaved chat references do not count).
  const full = await kitsFull(service, workspaceId)
  if (full) return full
  let tags: string[]
  try {
    tags = normalizeStyleSetTags(input.tags)
  } catch (error) {
    return { ok: false, status: 400, error: error instanceof Error ? error.message : 'Those tags could not be used.' }
  }
  const { data, error } = await service.from('brand_reel_styles').insert({
    client_workspace_id: workspaceId,
    name: (input.name ?? template.name).replace(/\s+/g, ' ').trim().slice(0, 60) || template.name,
    status: 'confirmed',
    kit: template.kit,
    format: 'reel',
    origin: 'template',
    template_ref: template.ref,
    topic_tags: tags,
    description: template.looks.slice(0, 500),
  }).select('id').single()
  if (error || !data) return { ok: false, status: 503, error: 'The template could not be added. Try again.' }
  const styleId = (data as { id: string }).id
  if (input.makeDefault) {
    const made = await setVideoKitDefault(service, workspaceId, { styleId })
    if (!made.ok) {
      // Not left half-added: a retry would make a second copy (review).
      await service.from('brand_reel_styles').delete().eq('id', styleId).eq('client_workspace_id', workspaceId).eq('is_kit_default', false)
      return made
    }
  }
  return { ok: true, styleId }
}

/** Which templates this brand already uses (template ref → its style ids). */
export async function brandTemplateUse(service: SupabaseClient, workspaceId: string): Promise<Record<string, string[]>> {
  const { data, error } = await service.from('brand_reel_styles').select('id, template_ref').eq('client_workspace_id', workspaceId).not('template_ref', 'is', null)
  if (error) return {}
  const out: Record<string, string[]> = {}
  for (const row of (data ?? []) as Array<{ id: string; template_ref: string }>) (out[row.template_ref] ??= []).push(row.id)
  return out
}
