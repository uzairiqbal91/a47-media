import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  IMAGE_PROMPT_MAX_CHARS, SHOT_DURATION_MAX, SHOT_DURATION_MIN, VIDEO_PROMPT_MAX_CHARS, STORY_TRANSITIONS,
} from '@/types/story-studio'
import { archiveStoryStorage, collectShotStorageItems } from '@/lib/story-studio/archive-storage'
import { z } from 'zod'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const patchSchema = z.object({
  imagePrompt: z.string().trim().min(1).max(IMAGE_PROMPT_MAX_CHARS).optional(),
  videoPrompt: z.string().trim().min(1).max(VIDEO_PROMPT_MAX_CHARS).optional(),
  durationSec: z.number().int().min(SHOT_DURATION_MIN).max(SHOT_DURATION_MAX).optional(),
  // per-shot keyframe continuity override (false = fresh look, don't anchor on
  // the previous in-scene keyframe). Only affects the NEXT keyframe generation.
  continuityAnchor: z.boolean().optional(),
  // how this shot follows the previous one (continuation behaviour at render)
  transition: z.enum(STORY_TRANSITIONS).optional(),
  // approval is requested via PATCH but executed with the service client
  // (keyframe_status is a trigger-protected column)
  approveKeyframe: z.literal(true).optional(),
  // ending-keyframe approval (match_cut, Phase 3) — same pattern as above
  approveEndKeyframe: z.literal(true).optional(),
}).refine(b => Object.keys(b).length > 0, { message: 'Nothing to update' })

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const { data: shot } = await supabase
    .from('story_shots')
    .select('id, scene_id, duration_sec, keyframe_status, end_keyframe_status, video_status')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })

  if (shot.video_status === 'queued' || shot.video_status === 'rendering') {
    return NextResponse.json({ error: 'This shot is rendering — wait for it to finish' }, { status: 409 })
  }

  const { imagePrompt, videoPrompt, durationSec, continuityAnchor, transition, approveKeyframe, approveEndKeyframe } = parsed.data

  if (approveKeyframe) {
    if (shot.keyframe_status !== 'ready') {
      return NextResponse.json({ error: 'Generate a keyframe before approving it' }, { status: 409 })
    }
    const serviceClient = await createServiceClient()
    const { data: approved } = await serviceClient
      .from('story_shots')
      .update({ keyframe_status: 'approved' })
      .eq('id', id)
      .eq('keyframe_status', 'ready')
      .select('id, keyframe_status, updated_at')
      .maybeSingle()
    if (!approved) return NextResponse.json({ error: 'Keyframe changed — refresh and retry' }, { status: 409 })
    return NextResponse.json({ shot: approved })
  }

  if (approveEndKeyframe) {
    if (shot.end_keyframe_status !== 'ready') {
      return NextResponse.json({ error: 'Generate an ending keyframe before approving it' }, { status: 409 })
    }
    const serviceClient = await createServiceClient()
    const { data: approved } = await serviceClient
      .from('story_shots')
      .update({ end_keyframe_status: 'approved' })
      .eq('id', id)
      .eq('end_keyframe_status', 'ready')
      .select('id, end_keyframe_status, updated_at')
      .maybeSingle()
    if (!approved) return NextResponse.json({ error: 'Ending keyframe changed — refresh and retry' }, { status: 409 })
    return NextResponse.json({ shot: approved })
  }

  // prompt/duration edits (client-editable columns)
  const update: Record<string, unknown> = {}
  if (imagePrompt !== undefined) update.image_prompt = imagePrompt
  if (videoPrompt !== undefined) update.video_prompt = videoPrompt
  if (durationSec !== undefined) update.duration_sec = durationSec
  if (continuityAnchor !== undefined) update.continuity_anchor = continuityAnchor
  if (transition !== undefined) update.transition = transition
  // The motion board is conditioned on this shot's motion prompt AND its keyframe
  // (the image prompt drives the keyframe). Editing either invalidates the board —
  // reset it fully so it offers a fresh Generate and the render never rides a
  // stale pose guide. #364: motion_board_status is now server-managed (the protect
  // trigger covers the CAS claim), so it — like motion_board_url/path — is nulled via
  // the service client below, NOT through this user-RLS update (which would 42501).
  const boardReset = videoPrompt !== undefined || imagePrompt !== undefined

  const { data: updated, error } = await supabase
    .from('story_shots')
    .update(update)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select('id, image_prompt, video_prompt, duration_sec, keyframe_status, continuity_anchor, motion_board_url, motion_board_status, transition, updated_at')
    .single()
  if (error || !updated) {
    console.error('[story-studio] shot patch failed:', error)
    return NextResponse.json({ error: 'Failed to save shot' }, { status: 500 })
  }

  // null the (server-managed) board url/path/status when a prompt edit invalidated it
  if (boardReset) {
    const serviceClient = await createServiceClient()
    await serviceClient.from('story_shots')
      .update({ motion_board_url: null, motion_board_path: null, motion_board_status: 'none' })
      .eq('id', id)
  }
  const boardPatch = boardReset ? { motion_board_url: null, motion_board_status: 'none' } : {}

  // changing a shot's duration changes its scene's video length, so any voiced
  // narration (sized to the OLD length) no longer fits. Reset the scene's
  // narration so the UI prompts a re-voice — never ship audio sized to a stale
  // budget. narration_status is server-managed (protect trigger) → service client.
  if (durationSec !== undefined && durationSec !== shot.duration_sec) {
    const serviceClient = await createServiceClient()
    await serviceClient.from('story_scenes')
      .update({ narration_status: 'none' })
      .eq('id', shot.scene_id)
      .eq('publisher_id', user.id)
      .neq('narration_status', 'none')
  }

  // editing the image prompt invalidates the current keyframe (S7: triggers
  // regen + approval reset) — server-owned column, service client
  if (imagePrompt !== undefined && ['ready', 'approved'].includes(shot.keyframe_status)) {
    const serviceClient = await createServiceClient()
    await serviceClient.from('story_shots').update({ keyframe_status: 'none' }).eq('id', id)
    return NextResponse.json({ shot: { ...updated, ...boardPatch, keyframe_status: 'none' } })
  }

  return NextResponse.json({ shot: { ...updated, ...boardPatch } })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: shot } = await supabase
    .from('story_shots')
    .select('id, scene_id, video_status, keyframe_storage_path, end_keyframe_storage_path, motion_board_path, video_storage_path')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  if (shot.video_status === 'queued' || shot.video_status === 'rendering') {
    return NextResponse.json({ error: 'This shot is rendering — wait for it to finish' }, { status: 409 })
  }

  const { error } = await supabase.from('story_shots').delete().eq('id', id).eq('publisher_id', user.id)
  if (error) return NextResponse.json({ error: 'Failed to delete shot' }, { status: 500 })

  const serviceClient = await createServiceClient()

  // Archive (not delete) this shot's media so it's recoverable. Best-effort —
  // archiveStoryStorage never throws internally, but createServiceClient() can
  // (missing env), so log rather than swallow the outer catch silently.
  await archiveStoryStorage(serviceClient, collectShotStorageItems(shot)).catch(err =>
    console.error('[story-studio] archive shot storage failed', err))

  // deleting a shot shortens the scene's video length → voiced narration no
  // longer fits; reset it so the UI prompts a re-voice (same fit-rot as a
  // duration edit). narration_status is server-managed → service client.
  await serviceClient.from('story_scenes')
    .update({ narration_status: 'none' })
    .eq('id', shot.scene_id)
    .eq('publisher_id', user.id)
    .neq('narration_status', 'none')

  return NextResponse.json({ ok: true })
}
