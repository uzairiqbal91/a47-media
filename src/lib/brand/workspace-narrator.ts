/**
 * ENG-2187 — a brand workspace's narrator (the ONE brand voice that reads narrated pieces), shared by
 * the Brand screen's save (`POST /api/w/[id]/brand-kit`) and `my_brand` in chat.
 *
 * Stored as either `brand_kits.cloned_voice_id` (the brand's own cloned voice) or
 * `video_config.voiceSlug` (a stock `voice_samples` voice), never both (ENG-481 PR 2): choosing one
 * clears the other. Null in both is the house narrator. The admission checks are the write gate's
 * (#343 KTD3): a stock slug from the providers the resolver can serve, and a READY clone the actor
 * made or that belongs to this workspace.
 *
 * Service-role only (`cloned_voices` has no authenticated grants). Callers authorize the human first.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { RESOLVABLE_VOICE_PROVIDERS } from '@/lib/brand/brand-identity'
import { LEGACY_VOICE_SOURCE, resolveVideoConfig, serializeVideoConfig } from '@/lib/brand/video-config'

export type NarratorChoice = { kind: 'house' } | { kind: 'stock'; slug: string } | { kind: 'clone'; id: string }

/** Whether a stock `voice_samples` slug may be a brand voice. */
export async function stockNarratorAdmitted(client: SupabaseClient, slug: string): Promise<'ok' | 'unavailable' | 'error'> {
  const { data, error } = await client
    .from('voice_samples')
    .select('slug')
    .eq('slug', slug)
    // A CLOSED set, matching exactly what `resolveStudioCatalogueVoice` can turn into a VoiceConfig.
    .in('provider', RESOLVABLE_VOICE_PROVIDERS)
    .maybeSingle()
  if (error) {
    console.error('[narrator] stock voice lookup failed:', error.message)
    return 'error'
  }
  return data ? 'ok' : 'unavailable'
}

/** A ready clone the actor made, or one that belongs to this workspace. */
export async function cloneLinkable(
  service: SupabaseClient,
  params: { cloneId: string; actorUserId: string; workspaceId: string },
): Promise<'ok' | 'unavailable' | 'error'> {
  const { data, error } = await service
    .from('cloned_voices')
    .select('id, publisher_id, client_workspace_id')
    .eq('id', params.cloneId)
    .eq('status', 'ready')
    .maybeSingle()
  if (error) {
    console.error('[narrator] cloned voice lookup failed:', error.message)
    return 'error'
  }
  const clone = data as { publisher_id: string | null; client_workspace_id: string | null } | null
  return clone !== null && (clone.publisher_id === params.actorUserId || clone.client_workspace_id === params.workspaceId)
    ? 'ok'
    : 'unavailable'
}

export type StockNarrator = { slug: string; name: string; gender: string | null; audioOnly: boolean }
export type CloneNarrator = { id: string; name: string }

export type WorkspaceNarrator = {
  current: { kind: 'house' } | { kind: 'stock'; slug: string; name: string } | { kind: 'clone'; id: string; name: string; ready: boolean }
  stock: StockNarrator[]
  clones: CloneNarrator[]
}

/**
 * The narrator in use and the ones that can be chosen: the Brand screen's list, ready clones only. Every
 * choice passes the write gates above (the same providers; a ready clone of this workspace or the actor's),
 * so a choice from this list needs no second check.
 */
export async function readWorkspaceNarrator(
  service: SupabaseClient,
  params: { workspaceId: string; brandKitId: string | null; actorUserId: string },
): Promise<WorkspaceNarrator> {
  const [stockRows, kitRow, workspaceClones, ownClones] = await Promise.all([
    service.from('voice_samples').select('slug, voice_label, gender, provider')
      .in('provider', [...RESOLVABLE_VOICE_PROVIDERS]).order('provider', { ascending: true }).order('voice_label', { ascending: true }),
    params.brandKitId
      ? service.from('brand_kits').select('cloned_voice_id, video_config').eq('id', params.brandKitId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    service.from('cloned_voices').select('id, name, status').eq('client_workspace_id', params.workspaceId).eq('status', 'ready')
      .order('created_at', { ascending: false }),
    service.from('cloned_voices').select('id, name, status').eq('publisher_id', params.actorUserId).is('client_workspace_id', null)
      .eq('status', 'ready').order('created_at', { ascending: false }).limit(20),
  ])
  for (const read of [stockRows, kitRow, workspaceClones, ownClones]) {
    if (read.error) throw new Error(`Narrator read failed: ${read.error.message}`)
  }

  const stock = ((stockRows.data ?? []) as Array<{ slug: string; voice_label: string | null; gender: string | null; provider: string }>)
    .map((row) => ({ slug: row.slug, name: row.voice_label || row.slug, gender: row.gender, audioOnly: row.provider === 'ilmu' }))
  const clones = [
    ...((workspaceClones.data ?? []) as Array<{ id: string; name: string | null }>),
    ...((ownClones.data ?? []) as Array<{ id: string; name: string | null }>),
  ].map((row) => ({ id: row.id, name: row.name || 'Cloned voice' }))

  const kit = kitRow.data as { cloned_voice_id?: string | null; video_config?: unknown } | null
  const linkedId = kit?.cloned_voice_id ?? null
  const slug = resolveVideoConfig(kit?.video_config).voiceSlug
  let current: WorkspaceNarrator['current'] = { kind: 'house' }
  if (linkedId) {
    // The clone in use is named even when it is another staffer's own (neither list returns it).
    const listed = clones.find((clone) => clone.id === linkedId)
    const linked = listed
      ? { name: listed.name, status: 'ready' }
      : ((await service.from('cloned_voices').select('name, status').eq('id', linkedId).maybeSingle()).data as { name: string | null; status: string } | null)
    current = { kind: 'clone', id: linkedId, name: linked?.name || 'Cloned voice', ready: linked?.status === 'ready' }
  } else if (slug) {
    current = { kind: 'stock', slug, name: stock.find((voice) => voice.slug === slug)?.name ?? slug }
  }
  return { current, stock, clones }
}

/**
 * Save the narrator. The rest of `video_config` is read and kept: only the voice moves (the stored
 * config is never rewritten from a stale copy). A failed read throws rather than erase the config.
 */
export async function setWorkspaceNarrator(
  service: SupabaseClient,
  params: { brandKitId: string; choice: NarratorChoice },
): Promise<void> {
  const stored = await service.from('brand_kits').select('video_config').eq('id', params.brandKitId).maybeSingle()
  if (stored.error) throw new Error(`Brand kit read failed: ${stored.error.message}`)
  const config = resolveVideoConfig((stored.data as { video_config?: unknown } | null)?.video_config)
  const { choice } = params
  const voiceSlug = choice.kind === 'stock' ? choice.slug : null
  const { error } = await service.from('brand_kits').update({
    video_config: serializeVideoConfig({ ...config, voiceSlug, voiceSource: LEGACY_VOICE_SOURCE }),
    cloned_voice_id: choice.kind === 'clone' ? choice.id : null,
    updated_at: new Date().toISOString(),
  }).eq('id', params.brandKitId)
  if (error) throw new Error(`Narrator could not be saved: ${error.message}`)
}
