import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { renameProjectSchema, STORY_VISUAL_STYLES, STORY_NARRATION_VOICES } from '@/types/story-studio'
import { archiveStoryStorage, collectProjectStorageItems } from '@/lib/story-studio/archive-storage'
import { z } from 'zod'

const NARRATION_VOICE_IDS = STORY_NARRATION_VOICES.map(v => v.id) as [string, ...string[]]

// rename, change the visual style (References-stage look-lock), or set the
// narration voice (finalize-stage voiceover)
const patchProjectSchema = z.object({
  name: renameProjectSchema.shape.name.optional(),
  visualStyle: z.enum(STORY_VISUAL_STYLES).optional(),
  // voiceId must be a curated narrator — an arbitrary id would silently degrade
  // to DashScope's default model and fail synthesis for every scene.
  narrationVoice: z.object({ type: z.literal('stock'), voiceId: z.enum(NARRATION_VOICE_IDS) }).optional(),
}).refine(b => b.name !== undefined || b.visualStyle !== undefined || b.narrationVoice !== undefined, { message: 'Nothing to update' })

// 60s: project DELETE fans out a few reads + a (now parallelized) best-effort
// storage archive after the row delete. The archive is non-blocking for
// correctness, but the headroom avoids a 504 mid-archive on large projects.
export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const parsed = patchProjectSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  // detect a REAL style change (so a no-op rename doesn't restale anything)
  const { data: current } = await supabase
    .from('story_projects')
    .select('visual_style')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!current) return NextResponse.json({ error: 'Project not found' }, { status: 404 })
  const styleChanged = parsed.data.visualStyle !== undefined && parsed.data.visualStyle !== current.visual_style

  const update: Record<string, unknown> = {}
  if (parsed.data.name !== undefined) update.name = parsed.data.name
  if (parsed.data.visualStyle !== undefined) update.visual_style = parsed.data.visualStyle
  if (parsed.data.narrationVoice !== undefined) update.narration_voice = parsed.data.narrationVoice

  const { data, error } = await supabase
    .from('story_projects')
    .update(update)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select()
    .single()
  if (error || !data) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 })
  }

  // Changing the style restyles the whole project: existing keyframes were
  // generated in the old style, so mark every shot stale (regen applies the new
  // style) and dequeue any queued renders. References lack a stale column — the
  // UI prompts the user to regenerate those. (Already-rendered videos are kept.)
  let restyled = { shots: 0 }
  if (styleChanged) {
    const serviceClient = await createServiceClient()
    const { data: eps } = await serviceClient.from('story_episodes').select('id').eq('project_id', id)
    const epIds = (eps ?? []).map(e => e.id)
    if (epIds.length) {
      const { data: staled } = await serviceClient
        .from('story_shots').update({ stale: true }).in('episode_id', epIds).eq('stale', false).select('id')
      await serviceClient
        .from('story_shots').update({ video_status: 'none' }).in('episode_id', epIds).eq('video_status', 'queued')
      restyled = { shots: staled?.length ?? 0 }
    }
  }

  return NextResponse.json({ project: data, restyled })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Gather every storage object owned by the project BEFORE the row cascade
  // removes the rows we read the paths from. Row cascade removes episodes/scenes/
  // shots/shot_references; reference-asset rows cascade via project FK. Linked
  // ai_video_generations rows survive in the DB but are NOT surfaced in AI Videos
  // history (the source='story-studio' filter excludes them).
  //
  // Use the service client (not the RLS client) so a future RLS tightening can't
  // silently truncate the path list and strand storage. Best-effort: a read
  // failure must NOT block the delete — archive is recoverable, the row delete is
  // the user's actual intent.
  const serviceClient = await createServiceClient()
  const storageItems = await collectProjectStorageItems(serviceClient, id).catch(() => [])

  const { error, count } = await supabase
    .from('story_projects')
    .delete({ count: 'exact' })
    .eq('id', id)
    .eq('publisher_id', user.id)
  if (error) {
    console.error('[story-studio] delete project failed:', error)
    return NextResponse.json({ error: 'Failed to delete project' }, { status: 500 })
  }
  if (!count) return NextResponse.json({ error: 'Project not found' }, { status: 404 })

  // Soft-delete the media: move it under archive/ (recoverable) rather than
  // leaving it orphaned. Best-effort — never fail the delete on a storage hiccup.
  await archiveStoryStorage(serviceClient, storageItems).catch(err =>
    console.error('[story-studio] archive project storage failed', err))
  return NextResponse.json({ ok: true })
}
