import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { renameProjectSchema, STORY_VISUAL_STYLES } from '@/types/story-studio'
import { z } from 'zod'

// rename and/or change the visual style (the References-stage look-lock)
const patchProjectSchema = z.object({
  name: renameProjectSchema.shape.name.optional(),
  visualStyle: z.enum(STORY_VISUAL_STYLES).optional(),
}).refine(b => b.name !== undefined || b.visualStyle !== undefined, { message: 'Nothing to update' })

export const maxDuration = 30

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

  const update: Record<string, unknown> = {}
  if (parsed.data.name !== undefined) update.name = parsed.data.name
  if (parsed.data.visualStyle !== undefined) update.visual_style = parsed.data.visualStyle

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
