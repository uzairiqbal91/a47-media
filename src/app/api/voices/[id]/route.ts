import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getDashScopeVoiceCloneAdapter, isDashScopeVoiceNotFound } from '@/lib/ai/dashscope-tts'
import {
  mapStudioClonedVoice,
  type StudioClonedVoiceServerRow,
  type VoiceCloneProviderAdapter,
} from '@/lib/ai/voice-clones'
import { deleteVoiceCloneSample, PRIVATE_VOICE_CLONE_BUCKET } from '@/lib/ai/voice-clone-storage'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { checkGuestVoice } from '@/lib/workspace/guest-own-account'
import { unavailableResponse } from '@/lib/workspace/access-refusals'

const MAX_NAME_LENGTH = 100
// `provider_adapter` is load-bearing twice over, and omitting it fails SILENTLY both times: DELETE
// would post the legacy `{action:'delete'}` payload at a Qwen-Audio voice (which wants
// `{action:'delete_voice', voice_id}`) and strand the row in `deleting` forever, and
// `mapStudioClonedVoice` would report `requiresStatusRefresh: false` on a PATCH, stopping the
// library's /refresh polling for a clone that is still registering.
const CLONE_SELECT = [
  'id', 'publisher_id', 'client_workspace_id', 'name', 'status', 'provider_adapter', 'provider_status',
  'dashscope_voice_id', 'ref_audio_path',
  'ref_audio_bucket',
  'voice_clone_billing_id',
  'sample_duration_seconds', 'credits_charged', 'credits_refunded', 'error_code', 'created_at',
].join(', ')

type CloneRow = StudioClonedVoiceServerRow & {
  publisher_id: string
  client_workspace_id: string | null
  provider_adapter: VoiceCloneProviderAdapter
  provider_status?: string | null
  dashscope_voice_id: string | null
  ref_audio_path: string | null
  ref_audio_bucket?: string | null
  voice_clone_billing_id?: string | null
}

/**
 * Who may manage a clone: its creator, or anyone who can reach the client workspace that owns it.
 *
 * The workspace arm exists because ENG-481 PR 2 moved cloning into a CLIENT's Brand Setup, where
 * the voice is the client's and the clicker is whichever staff member was on the call. Without it,
 * a client's voice could only ever be managed by that one person.
 *
 * Used by BOTH rename and delete, deliberately. Widening only the delete would have left the
 * destructive operation open to a teammate and the harmless one closed to them.
 */
async function mayManageClone(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  voice: Pick<CloneRow, 'publisher_id' | 'client_workspace_id'>,
  actorUserId: string,
): Promise<{ allowed: true } | { allowed: false; infraError: boolean; unchecked?: true }> {
  // ENG-2365: a guest is admitted to the workspaces they review, so the rule below would hand them its voice.
  const guest = await checkGuestVoice(service, actorUserId, voice)
  if (guest === 'unknown') return { allowed: false, infraError: true, unchecked: true }
  if (guest === 'refused') return { allowed: false, infraError: false }
  if (voice.publisher_id === actorUserId) return { allowed: true }
  if (!voice.client_workspace_id) return { allowed: false, infraError: false }
  const access = await resolveWorkspaceActor(voice.client_workspace_id, actorUserId)
  if (access.ok) return { allowed: true }
  // A database blip is not a permission answer. Reported apart so the caller can return 500
  // rather than telling someone their client's voice has vanished.
  return { allowed: false, infraError: access.reason === 'infra_error' }
}

async function actor() {
  const auth = await createClient()
  const { data: { user }, error } = await auth.auth.getUser()
  return error ? null : user
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await actor()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial
  const { id } = await params
  const body = await request.json().catch(() => null)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > MAX_NAME_LENGTH) {
    return NextResponse.json({ error: 'Voice name must be 1-100 characters' }, { status: 400 })
  }

  const service = await createServiceClient()
  // Read by id, then authorize — same shape as DELETE, and for the same reason: a client's voice
  // belongs to the workspace, so a teammate must be able to rename it too.
  const { data: owned, error: readError } = await service.from('cloned_voices').select(CLONE_SELECT)
    .eq('id', id).maybeSingle()
  if (readError) {
    console.error(`[voices] rename lookup failed for clone ${id}:`, readError)
    return NextResponse.json({ error: 'Failed to rename voice' }, { status: 500 })
  }
  if (!owned) return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  const ownedRow = owned as unknown as CloneRow
  const renameAccess = await mayManageClone(service, ownedRow, user.id)
  if (!renameAccess.allowed) {
    if (renameAccess.unchecked) return unavailableResponse()
    if (renameAccess.infraError) {
      return NextResponse.json({ error: 'Could not check access to that voice' }, { status: 500 })
    }
    return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  }

  const { data, error } = await service.from('cloned_voices')
    .update({ name, updated_at: new Date().toISOString() })
    .eq('id', id).eq('publisher_id', ownedRow.publisher_id).select(CLONE_SELECT).maybeSingle()
  if (error || !data) {
    console.error(`[voices] rename failed for clone ${id}:`, error)
    return NextResponse.json({ error: 'Failed to rename voice' }, { status: 500 })
  }
  return NextResponse.json({ voice: mapStudioClonedVoice(data as unknown as CloneRow, null) })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await actor()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial
  const { id } = await params
  const service = await createServiceClient()
  // Read by id alone, then authorize in TypeScript. ENG-481 PR 2 gave a clone a second owner —
  // the CLIENT workspace whose voice it is — and a workspace clone must be deletable by anyone who
  // can reach that workspace, not only the staff member who happened to press record. Keeping the
  // check out of the query is deliberate: the alternative folds a caller-supplied workspace id into
  // a PostgREST `.or()` string beside parameterised filters.
  const { data, error: readError } = await service.from('cloned_voices').select(CLONE_SELECT)
    .eq('id', id).maybeSingle()
  if (readError) {
    console.error(`[voices] delete lookup failed for clone ${id}:`, readError)
    return NextResponse.json({ error: 'Failed to delete voice' }, { status: 500 })
  }
  const voice = data as CloneRow | null
  // A clone the caller may not touch is reported as MISSING, not forbidden: "you may not delete
  // this" would confirm the id exists to anyone who guesses one.
  if (!voice) return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  const deleteAccess = await mayManageClone(service, voice, user.id)
  if (!deleteAccess.allowed) {
    if (deleteAccess.unchecked) return unavailableResponse()
    if (deleteAccess.infraError) {
      return NextResponse.json({ error: 'Could not check access to that voice' }, { status: 500 })
    }
    return NextResponse.json({ error: 'Voice not found' }, { status: 404 })
  }
  if (voice.status === 'registering') {
    return NextResponse.json({ error: 'Voice creation is still in progress' }, { status: 409 })
  }
  if (voice.voice_clone_billing_id) {
    // The billing row belongs to whoever PAID — the clone's creator — which is not necessarily
    // the teammate deleting it.
    const { data: billing, error: billingError } = await service.from('voice_clone_billing')
      .select('status').eq('id', voice.voice_clone_billing_id).eq('publisher_id', voice.publisher_id).maybeSingle()
    if (billingError) {
      console.error(`[voices] billing lookup failed for clone ${id}:`, billingError)
      return NextResponse.json({ error: 'Failed to verify voice billing state' }, { status: 500 })
    }
    if (billing?.status === 'reserved' || billing?.status === 'reconciliation_required') {
      return NextResponse.json({ error: 'Voice creation reconciliation is still in progress' }, { status: 409 })
    }
  }

  if (voice.status !== 'deleting') {
    const { data: claimed, error: claimError } = await service.from('cloned_voices')
      .update({ status: 'deleting', updated_at: new Date().toISOString() })
      .eq('id', id).eq('publisher_id', voice.publisher_id).eq('status', voice.status)
      .select(CLONE_SELECT).maybeSingle()
    if (claimError || !claimed) {
      console.error(`[voices] delete claim failed for clone ${id}:`, claimError)
      return NextResponse.json({ error: 'Failed to start voice deletion' }, { status: 409 })
    }
    Object.assign(voice, claimed)
  }

  if (voice.dashscope_voice_id) {
    try {
      await getDashScopeVoiceCloneAdapter(voice.provider_adapter).deleteVoice(voice.dashscope_voice_id)
    } catch (error) {
      if (!isDashScopeVoiceNotFound(error)) {
        console.error(`[voices] provider delete failed for clone ${id}:`, error)
        return NextResponse.json({ error: 'Voice cleanup is temporarily unavailable. Please retry.' }, { status: 502 })
      }
    }
  }
  if (voice.ref_audio_path) {
    // The sample path is namespaced by the CREATOR's id, so this must compare against the clone's
    // own publisher. Comparing to the caller would refuse every workspace clone a colleague made.
    if (!voice.ref_audio_path.startsWith(`${voice.publisher_id}/`)) {
      console.error(`[voices] refusing unowned sample path for deleting clone ${id}`)
      return NextResponse.json({ error: 'Voice sample cleanup requires operator review.' }, { status: 502 })
    }
    try {
      await deleteVoiceCloneSample(
        voice.ref_audio_bucket ?? PRIVATE_VOICE_CLONE_BUCKET,
        voice.ref_audio_path,
      )
    } catch (error) {
      console.error(`[voices] sample delete failed for clone ${id}:`, error)
      return NextResponse.json({ error: 'Voice cleanup is temporarily unavailable. Please retry.' }, { status: 502 })
    }
  }

  const { error: deleteError } = await service.from('cloned_voices').delete()
    .eq('id', id).eq('publisher_id', voice.publisher_id).eq('status', 'deleting')
  if (deleteError) {
    console.error(`[voices] row delete failed for clone ${id}:`, deleteError)
    return NextResponse.json({ error: 'Failed to delete voice' }, { status: 500 })
  }
  // brand_kits.cloned_voice_id is ON DELETE SET NULL, so this final row delete
  // atomically makes every workspace fall back to its stock voice.
  return NextResponse.json({ success: true })
}
