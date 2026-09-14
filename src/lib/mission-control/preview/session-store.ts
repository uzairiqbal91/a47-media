import 'server-only'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/service'
import { applyPreviewPatch, createPreviewSessionState } from './state'
import { PREVIEW_SEED_VERSION, PreviewSessionPatchSchema, PreviewSessionStateSchema } from './types'
import type { PreviewSessionPatch, PreviewSessionState } from './types'
import { provisionMissionControlPreviewWorkspace } from './workspace'

export interface PreviewSessionSnapshot {
  id: string
  workspaceId: string
  state: PreviewSessionState
  revision: number
  expiresAt: string
}

const revision = z.number().int().min(0).max(2147483647)
const sessionRow = z.object({
  id: z.uuid(), actor_user_id: z.uuid(), workspace_id: z.uuid(), seed_version: z.literal(PREVIEW_SEED_VERSION),
  state: PreviewSessionStateSchema, revision, expires_at: z.iso.datetime({ offset: true }),
})
const columns = 'id, actor_user_id, workspace_id, seed_version, state, revision, expires_at'
const commitResult = z.array(z.strictObject({ revision, patch: PreviewSessionPatchSchema, created: z.boolean() })).length(1)
const mutationRow = z.strictObject({ session_id: z.uuid(), mutation_key: z.string().min(1).max(200), patch: PreviewSessionPatchSchema, committed_revision: revision.min(1) })

function snapshotFromRow(data: unknown, actorUserId: string, sessionId?: string): PreviewSessionSnapshot {
  if (data && typeof data === 'object' && 'seed_version' in data && data.seed_version !== PREVIEW_SEED_VERSION) throw new Error('PREVIEW_SESSION_RESET_REQUIRED')
  const row = sessionRow.parse(data)
  if (row.actor_user_id !== actorUserId || (sessionId !== undefined && row.id !== sessionId) || Date.parse(row.expires_at) <= Date.now()) {
    throw new Error('Preview session is unavailable')
  }
  return { id: row.id, workspaceId: row.workspace_id, state: row.state, revision: row.revision, expiresAt: row.expires_at }
}

async function readSession(client: SupabaseClient, sessionId: string, actorUserId: string) {
  const { data, error } = await client.from('mission_control_preview_sessions').select(columns)
    .eq('id', sessionId).eq('actor_user_id', actorUserId).maybeSingle()
  if (error || !data) throw new Error('Preview session is unavailable')
  return snapshotFromRow(data, actorUserId, sessionId)
}

export async function createPreviewSession(actorUserId: string): Promise<PreviewSessionSnapshot> {
  z.uuid().parse(actorUserId)
  const client = await createServiceClient()
  const workspace = await provisionMissionControlPreviewWorkspace(actorUserId, client)
  if (!workspace.ok) throw new Error('Preview workspace is unavailable')
  const clock = new Date()
  const { data, error } = await client.from('mission_control_preview_sessions').insert({
    actor_user_id: actorUserId, workspace_id: workspace.workspaceId, seed_version: PREVIEW_SEED_VERSION,
    state: createPreviewSessionState(clock), revision: 0, expires_at: new Date(clock.getTime() + 86400000).toISOString(),
  }).select(columns).single()
  if (error || !data) throw new Error('Unable to create preview session')
  const snapshot = snapshotFromRow(data, actorUserId)
  if (snapshot.workspaceId !== workspace.workspaceId || snapshot.revision !== 0) throw new Error('Invalid created preview session')
  return snapshot
}

export async function resolvePreviewSession(sessionId: string, actorUserId: string): Promise<PreviewSessionSnapshot> {
  z.uuid().parse(sessionId)
  z.uuid().parse(actorUserId)
  return readSession(await createServiceClient(), sessionId, actorUserId)
}

export async function commitPreviewPatch(input: {
  sessionId: string; actorUserId: string; mutationKey: string; expectedRevision: number; patch: PreviewSessionPatch
}): Promise<{ snapshot: PreviewSessionSnapshot; appliedPatch: PreviewSessionPatch; created: boolean }> {
  const args = z.strictObject({
    sessionId: z.uuid(), actorUserId: z.uuid(), mutationKey: z.string().min(1).max(200).refine((value) => value.trim().length > 0),
    expectedRevision: revision, patch: PreviewSessionPatchSchema,
  }).parse(input)
  const client = await createServiceClient()
  let snapshot = await readSession(client, args.sessionId, args.actorUserId)
  if (args.expectedRevision > snapshot.revision) throw new Error('Preview revision is ahead of the current session')
  const workspaceId = snapshot.workspaceId
  let expectedRevision = args.expectedRevision
  for (let attempt = 0; attempt < 3; attempt++) {
    // A reset can remove a prior mutation's target. Inspect its receipt before reducing a replay.
    const receipt = await client.from('mission_control_preview_mutations').select('session_id, mutation_key, patch, committed_revision')
      .eq('session_id', args.sessionId).eq('mutation_key', args.mutationKey).maybeSingle()
    if (receipt.error) throw new Error('Unable to read preview mutation')
    const previous = receipt.data === null ? null : mutationRow.parse(receipt.data)
    if (previous && (previous.session_id !== args.sessionId || previous.mutation_key !== args.mutationKey)) throw new Error('Invalid preview mutation receipt')
    const next = previous ? snapshot.state : applyPreviewPatch(snapshot.state, args.patch)
    const { data, error } = await client.rpc('commit_mission_control_preview_state', {
      p_session_id: args.sessionId, p_actor_user_id: args.actorUserId, p_mutation_key: args.mutationKey,
      p_expected_revision: expectedRevision, p_next_state: next, p_patch: args.patch,
    })
    if (error) {
      if (error.code !== '40001' || attempt === 2) throw new Error('Unable to commit preview patch')
      snapshot = await readSession(client, args.sessionId, args.actorUserId)
      if (snapshot.workspaceId !== workspaceId) throw new Error('Preview workspace changed')
      expectedRevision = snapshot.revision
      continue
    }
    const [result] = commitResult.parse(data)
    const current = await readSession(client, args.sessionId, args.actorUserId)
    if (current.workspaceId !== workspaceId || current.revision < result.revision
      || (result.created && (previous !== null || result.revision !== expectedRevision + 1 || JSON.stringify(result.patch) !== JSON.stringify(args.patch)))) throw new Error('Invalid preview commit result')
    return { snapshot: current, appliedPatch: result.patch, created: result.created }
  }
  throw new Error('Preview revision conflict')
}
