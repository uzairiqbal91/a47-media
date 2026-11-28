import type { SupabaseClient } from '@supabase/supabase-js'
import { allowsCarouselPhotoViolence } from '@/lib/workspace/workspace-types'

/**
 * ENG-2444 phase 2c — the workspace's "Allow game and film violence in carousel photos" (Agent Config), read once per
 * render by every photo desk that places a found photo (carousels and reels alike). Andre (27 Nov): on unless the
 * workspace turned it off, so no workspace, a missing value or a read that fails: on. Never throws.
 */
export async function loadCarouselPhotoViolence(service: SupabaseClient, workspaceId: string | null | undefined): Promise<boolean> {
  if (!workspaceId) return true
  try {
    const { data } = await service.from('client_workspaces').select('agent_config').eq('id', workspaceId).maybeSingle()
    return allowsCarouselPhotoViolence((data as { agent_config?: unknown } | null)?.agent_config)
  } catch {
    return true
  }
}
