import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/service'

type ProvisionPreviewWorkspaceResult = { ok: true; workspaceId: string; created: boolean } | { ok: false; reason: string }
const workspaceRow = z.object({
  id: z.uuid(), created_by: z.uuid(), workspace_kind: z.literal('mission_control_preview'), archived_at: z.null(),
})
const columns = 'id, created_by, workspace_kind, archived_at'

async function findWorkspace(client: SupabaseClient, actorUserId: string) {
  const { data, error } = await client.from('client_workspaces').select(columns)
    .eq('created_by', actorUserId).eq('workspace_kind', 'mission_control_preview').is('archived_at', null).maybeSingle()
  if (error) throw new Error('Unable to read preview workspace')
  if (!data) return null
  const row = workspaceRow.parse(data)
  if (row.created_by !== actorUserId) throw new Error('Invalid preview workspace owner')
  return row
}

async function uniqueSlug(client: SupabaseClient, actorUserId: string) {
  const stem = `mission-control-preview-${actorUserId.slice(0, 8)}`
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = attempt === 0 ? stem : `${stem}-${Math.random().toString(36).slice(2, 6)}`
    const { data, error } = await client.from('client_workspaces').select('id').eq('slug', candidate).limit(1).maybeSingle()
    if (error) throw new Error('Unable to allocate preview workspace slug')
    if (!data) return candidate
  }
  return `${stem}-${Date.now().toString(36)}`
}

export async function provisionMissionControlPreviewWorkspace(actorUserId: string, injectedClient?: SupabaseClient): Promise<ProvisionPreviewWorkspaceResult> {
  try {
    z.uuid().parse(actorUserId)
    const client = injectedClient ?? await createServiceClient()
    const existing = await findWorkspace(client, actorUserId)
    if (existing) return { ok: true, workspaceId: existing.id, created: false }
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = await uniqueSlug(client, actorUserId)
      const { data, error } = await client.from('client_workspaces').insert({
        created_by: actorUserId, name: 'Mission Control Preview', slug, agent_config: {},
        workspace_kind: 'mission_control_preview', onboarding_status: 'onboarded', is_personal: false,
      }).select(columns).single()
      if (!error && data) {
        const row = workspaceRow.parse(data)
        if (row.created_by !== actorUserId) throw new Error('Invalid preview workspace owner')
        return { ok: true, workspaceId: row.id, created: true }
      }
      if (error?.code !== '23505') throw new Error('Unable to create preview workspace')
      // The winner lookup always includes kind and owner, including ambiguous unique violations.
      const winner = await findWorkspace(client, actorUserId)
      if (winner) return { ok: true, workspaceId: winner.id, created: false }
      const constraint = `${error.message ?? ''} ${error.details ?? ''}`
      if (!constraint.includes('client_workspaces_slug_key') && !/\(slug\)/.test(constraint)) {
        throw new Error('Preview workspace uniqueness race has no valid winner')
      }
    }
    throw new Error('Could not allocate a unique preview workspace slug after retries')
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Preview workspace unavailable' }
  }
}
