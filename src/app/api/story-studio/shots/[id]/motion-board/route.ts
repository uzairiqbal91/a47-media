import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateShotMotionBoard } from '@/lib/story-studio/generate-shot-motion-board'
import { StoryImageError } from '@/lib/story-studio/generate-image'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Current motion board for this shot. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: shot } = await supabase
    .from('story_shots').select('motion_board_url').eq('id', id).eq('publisher_id', user.id).single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  return NextResponse.json({ motionBoardUrl: shot.motion_board_url ?? null })
}

/** Generate (or regenerate) this shot's motion board — 1 credit. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  try {
    const { imageUrl } = await generateShotMotionBoard(serviceClient, user.id, id, Date.now())
    return NextResponse.json({ motionBoardUrl: imageUrl })
  } catch (err) {
    if (err instanceof StoryImageError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[story-studio] shot motion board failed:', err)
    return NextResponse.json({ error: 'Motion board generation failed' }, { status: 502 })
  }
}

/** Remove this shot's motion board (its renders stop using it — until re-rendered, which auto-regenerates). */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: shot } = await supabase.from('story_shots').select('id').eq('id', id).eq('publisher_id', user.id).single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  // motion_board_url/path are server-managed (protect trigger) → service client,
  // else this silently no-ops and the board never actually clears.
  const serviceClient = await createServiceClient()
  await serviceClient.from('story_shots').update({ motion_board_url: null, motion_board_path: null, motion_board_status: 'none' }).eq('id', id).eq('publisher_id', user.id)
  return NextResponse.json({ ok: true })
}
