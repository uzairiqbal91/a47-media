import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createProjectSchema, DEFAULT_VISUAL_STYLE, DEFAULT_LANGUAGE, DEFAULT_ASPECT_RATIO } from '@/types/story-studio'

export const maxDuration = 30

const MAX_PROJECTS_PER_USER = parseInt(process.env.MAX_STORY_PROJECTS ?? '50', 10) || 50

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('story_projects')
    .select('id, name, genre, created_at, updated_at, story_episodes(id, episode_number, current_step)')
    .eq('publisher_id', user.id)
    .order('updated_at', { ascending: false })

  if (error) {
    console.error('[story-studio] list projects failed:', error)
    return NextResponse.json({ error: 'Failed to load projects' }, { status: 500 })
  }
  return NextResponse.json({ projects: data ?? [] })
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const parsed = createProjectSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 }
    )
  }

  const { count } = await supabase
    .from('story_projects')
    .select('id', { count: 'exact', head: true })
    .eq('publisher_id', user.id)
  if ((count ?? 0) >= MAX_PROJECTS_PER_USER) {
    return NextResponse.json(
      { error: `Project limit reached (${MAX_PROJECTS_PER_USER}). Delete an old project first.` },
      { status: 429 }
    )
  }

  const { name, genre, ideaText, subGenre, visualStyle, language, generateAudio, aspectRatio } = parsed.data
  // sub-genre only applies to drama; ignore it for other genres
  const sub_genre = genre === 'fictional_drama' ? (subGenre ?? null) : null
  const { data: project, error: projectError } = await supabase
    .from('story_projects')
    .insert({
      publisher_id: user.id, name, genre, sub_genre,
      visual_style: visualStyle ?? DEFAULT_VISUAL_STYLE,
      language: language ?? DEFAULT_LANGUAGE,
      generate_audio: generateAudio ?? true,
      aspect_ratio: aspectRatio ?? DEFAULT_ASPECT_RATIO,
      idea_text: ideaText,
    })
    .select()
    .single()
  if (projectError || !project) {
    console.error('[story-studio] create project failed:', projectError)
    return NextResponse.json({ error: 'Failed to create project' }, { status: 500 })
  }

  const { data: episode, error: episodeError } = await supabase
    .from('story_episodes')
    .insert({ project_id: project.id, publisher_id: user.id, episode_number: 1 })
    .select()
    .single()
  if (episodeError || !episode) {
    // Roll back the orphan project so the user can retry cleanly
    await supabase.from('story_projects').delete().eq('id', project.id)
    console.error('[story-studio] create episode failed:', episodeError)
    return NextResponse.json({ error: 'Failed to create project' }, { status: 500 })
  }

  return NextResponse.json({ project, episode }, { status: 201 })
}
