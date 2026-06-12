import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { renameProjectSchema } from '@/types/story-studio'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const parsed = renameProjectSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid name' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('story_projects')
    .update({ name: parsed.data.name })
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select()
    .single()
  if (error || !data) {
    return NextResponse.json({ error: 'Project not found' }, { status: 404 })
  }
  return NextResponse.json({ project: data })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Row cascade removes episodes/scenes/shots/shot_references. Reference-asset
  // rows cascade via project FK. Storage objects are left for the M2 GC cron
  // (documented M1 limitation). Linked ai_video_generations rows survive by
  // design (clips remain in AI Videos history).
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
  return NextResponse.json({ ok: true })
}
