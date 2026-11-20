/**
 * ENG-2227 — the brand's music for `plan_ad`. Read from the brand workspace the plan is for, after the
 * same owner-or-staff check the ad lessons use (`plan-ad-lessons.ts`), so a workspace the caller cannot
 * use gives nothing. Any miss plans with the style's own music.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { brandAdMusic, loadSavedAdMusic } from '@/lib/ads/ad-music'
import type { AdBrief } from '@/lib/ads/plan-ad'
import { loadAdVoiceLook } from '@/lib/mcp/make-ad'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

export type PlanAdMusicDeps = {
  resolveActor?: typeof resolveWorkspaceActor
  loadSaved?: (client: SupabaseClient, workspaceId: string) => Promise<string | null>
  loadSound?: (workspaceId: string) => Promise<string | null>
}

export async function loadPlanAdBrandMusic(
  service: SupabaseClient,
  publisherId: string,
  workspaceId: string | undefined,
  deps: PlanAdMusicDeps = {},
): Promise<AdBrief['brandMusic']> {
  if (!workspaceId) return undefined
  try {
    const actor = await (deps.resolveActor ?? resolveWorkspaceActor)(workspaceId, publisherId, service)
    if (!actor.ok || (actor.via !== 'owner' && actor.via !== 'staff')) return undefined
    const saved = await (deps.loadSaved ?? loadSavedAdMusic)(service, workspaceId)
    if (saved) return brandAdMusic(saved, null)
    const sound = await (deps.loadSound ?? (async (id: string) => (await loadAdVoiceLook(id))?.voice?.sound ?? null))(workspaceId)
    return brandAdMusic(null, sound)
  } catch (error) {
    console.error('[plan_ad] brand music read failed, using the style music:', error instanceof Error ? error.message : 'unknown')
    return undefined
  }
}
