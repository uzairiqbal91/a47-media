import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Per-shot render variants — every completed render of this shot (different
// models, same prompt+refs), so the user can compare and pick the keeper.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: shot } = await supabase
    .from('story_shots').select('id, video_generation_id')
    .eq('id', id).eq('publisher_id', user.id).single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })

  const { data: gens } = await supabase
    .from('ai_video_generations')
    .select('id, model, video_url, created_at')
    .eq('story_shot_id', id)
    .eq('publisher_id', user.id)
    .eq('status', 'completed')
    .not('video_url', 'is', null)
    .order('created_at', { ascending: false })

  return NextResponse.json({
    currentGenerationId: shot.video_generation_id,
    variants: gens ?? [],
  })
}

/** Make a chosen variant the shot's canonical clip (after comparing models). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const generationId = typeof body?.generationId === 'string' ? body.generationId : null
  if (!generationId || !UUID_RE.test(generationId)) {
    return NextResponse.json({ error: 'Invalid generationId' }, { status: 400 })
  }

  // the generation must be a completed render OF THIS shot, owned by the user
  const { data: gen } = await supabase
    .from('ai_video_generations')
    .select('id, video_url, storage_path, status')
    .eq('id', generationId)
    .eq('story_shot_id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!gen || gen.status !== 'completed' || !gen.video_url) {
    return NextResponse.json({ error: 'That render is not a completed version of this shot' }, { status: 409 })
  }

  // video_status/video_url are server-owned (reconciled) → service client
  const serviceClient = await createServiceClient()
  const { data: updated, error } = await serviceClient
    .from('story_shots')
    // keep video_storage_path aligned with the chosen version (gen.storage_path
    // is null until the reupload cron runs; the status/drain re-sync fills it in)
    .update({ video_generation_id: gen.id, video_url: gen.video_url, video_storage_path: gen.storage_path, video_status: 'completed' })
    .eq('id', id).eq('publisher_id', user.id)
    .select('id, video_generation_id, video_url, video_status, updated_at')
    .single()
  if (error || !updated) return NextResponse.json({ error: 'Failed to switch version' }, { status: 500 })
  return NextResponse.json({ shot: updated })
}
