import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { buildMotionBoardPrompt } from '@/lib/ai/story-studio/prompts'
import { generateMotionBoard } from '@/lib/story-studio/generate-motion-board'
import { StoryImageError } from '@/lib/story-studio/generate-image'
import type { VisualStyle } from '@/types/story-studio'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Split one shot's motion prompt into ordered panel beats. The board is only as
// good a motion guide as the panels, so we always aim for a few balanced beats:
//   1) timecoded segments ("0.0–2.0s: …") win when present;
//   2) else group sentences/clauses into ~4 even panels;
//   3) else (one long run-on) split by word count into ~4 even panels.
const TARGET_PANELS = 4
function chunk<T>(arr: T[], n: number): T[][] {
  const per = Math.max(1, Math.ceil(arr.length / n))
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += per) out.push(arr.slice(i, i + per))
  return out
}
function toPanels(motion: string): string[] {
  const clean = motion.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  // 1) timecoded beats
  const byTime = clean
    .split(/(?=\b\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?\s*s\b)/i)
    .map(s => s.trim()).filter(Boolean)
  if (byTime.length >= 2) return byTime.slice(0, 6).map(p => p.slice(0, 120))
  // 2) sentence/clause beats → grouped into ~TARGET balanced panels
  const sentences = clean.split(/(?<=[.;!?])\s+/).map(s => s.trim()).filter(Boolean)
  if (sentences.length >= 2) {
    return chunk(sentences, Math.min(TARGET_PANELS, sentences.length))
      .map(g => g.join(' ').slice(0, 120))
  }
  // 3) one run-on sentence → split by words into ~TARGET even panels
  const words = clean.split(' ')
  if (words.length <= 8) return [clean.slice(0, 120)]
  return chunk(words, TARGET_PANELS).map(g => g.join(' ').slice(0, 120))
}

async function loadShot(supabase: Awaited<ReturnType<typeof createClient>>, id: string, userId: string) {
  return supabase
    .from('story_shots')
    .select('id, shot_number, video_prompt, keyframe_url, motion_board_url, story_episodes(project_id, story_projects(name, visual_style))')
    .eq('id', id)
    .eq('publisher_id', userId)
    .single()
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: shot } = await loadShot(supabase, id, user.id)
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

  const { data: shot } = await loadShot(supabase, id, user.id)
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  if (!shot.video_prompt) return NextResponse.json({ error: 'This shot has no motion prompt yet' }, { status: 409 })

  const ep = Array.isArray(shot.story_episodes) ? shot.story_episodes[0] : shot.story_episodes
  const project = ep && (Array.isArray(ep.story_projects) ? ep.story_projects[0] : ep.story_projects)
  const projectId = (ep as { project_id?: string } | null)?.project_id

  const { data: refs } = await supabase
    .from('story_reference_assets')
    .select('kind, name, description, image_url, status')
    .eq('project_id', projectId ?? '')
  const ready = (refs ?? []).filter(r => r.status === 'ready' && r.image_url)
  const characters = ready.filter(r => r.kind === 'character').map(r => ({ name: r.name, description: r.description }))
  const environments = ready.filter(r => r.kind === 'environment').map(r => ({ name: r.name, description: r.description }))

  const prompt = buildMotionBoardPrompt({
    title: `${(project as { name?: string } | null)?.name ?? 'Shot'} — Shot ${shot.shot_number} motion`,
    premise: (shot.video_prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 240),
    visualStyle: ((project as { visual_style?: string | null } | null)?.visual_style ?? null) as VisualStyle | null,
    characters,
    environments,
    beats: toPanels(shot.video_prompt),
  })

  // condition on the shot's OWN keyframe first (so the board matches the approved
  // frame), then the project character + environment references.
  const referenceUrls = [
    ...(shot.keyframe_url ? [shot.keyframe_url] : []),
    ...ready.filter(r => r.kind === 'character').map(r => r.image_url as string),
    ...ready.filter(r => r.kind === 'environment').map(r => r.image_url as string),
  ]

  const serviceClient = await createServiceClient()
  try {
    const { imageUrl, storagePath } = await generateMotionBoard({
      userId: user.id, subjectId: id, prompt, referenceUrls, serviceClient, timestamp: Date.now(),
    })
    await serviceClient.from('story_shots')
      .update({ motion_board_url: imageUrl, motion_board_path: storagePath })
      .eq('id', id)
    return NextResponse.json({ motionBoardUrl: imageUrl })
  } catch (err) {
    if (err instanceof StoryImageError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[story-studio] shot motion board failed:', err)
    return NextResponse.json({ error: 'Motion board generation failed' }, { status: 502 })
  }
}

/** Remove this shot's motion board (its renders stop using it). */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: shot } = await loadShot(supabase, id, user.id)
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })
  await supabase.from('story_shots').update({ motion_board_url: null, motion_board_path: null }).eq('id', id).eq('publisher_id', user.id)
  return NextResponse.json({ ok: true })
}
