import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildReferenceProposalPrompts } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import { beatSheetSchema, referenceProposalSchema, type StoryGenre } from '@/types/story-studio'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Propose reference assets (LLM, free). Only fills the bank when it's empty —
 *  add-character afterwards is manual row creation from the UI. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json({ error: `Generation limit reached (${rate.limit}/hour).` }, { status: 429 })
  }

  const { data: project } = await supabase
    .from('story_projects')
    .select('id, genre, sub_genre, sub_genre_guidance, story_episodes(id, beat_sheet)')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 })

  const episode = project.story_episodes[0]
  const beatSheet = beatSheetSchema.safeParse(episode?.beat_sheet)
  if (!episode || !beatSheet.success || !beatSheet.data.digest) {
    return NextResponse.json({ error: 'Approve the script before proposing characters' }, { status: 409 })
  }

  const { data: scenes } = await supabase
    .from('story_scenes')
    .select('scene_number, description')
    .eq('episode_id', episode.id)
    .order('scene_number')
  if (!scenes?.length) {
    return NextResponse.json({ error: 'Approve the script before proposing characters' }, { status: 409 })
  }

  // proposals replace only an EMPTY bank — never clobber generated images
  const { count: existing } = await supabase
    .from('story_reference_assets')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', id)
  if ((existing ?? 0) > 0) {
    return NextResponse.json({ error: 'References already exist for this project' }, { status: 409 })
  }

  const { system, user: userPrompt } = buildReferenceProposalPrompts(
    project.genre as StoryGenre,
    beatSheet.data.digest,
    scenes.map(s => s.description ?? ''),
    project.sub_genre, project.sub_genre_guidance,
  )

  let raw: string
  try {
    raw = await callOpenRouter(system, userPrompt, {
      temperature: 0.7, maxTokens: 4096, timeout: 120_000, responseFormat: { type: 'json_object' },
    })
  } catch (error) {
    console.error('[story-studio] reference proposal failed:', error)
    return NextResponse.json({ error: 'Proposal failed — please retry' }, { status: 502 })
  }

  const validated = referenceProposalSchema.safeParse(parseAIResponse(raw))
  if (!validated.success) {
    return NextResponse.json({ error: 'Proposal returned an invalid structure — please retry' }, { status: 502 })
  }

  const rows = validated.data.references.map(r => ({
    project_id: id,
    publisher_id: user.id,
    kind: r.kind,
    name: r.name,
    description: r.description,
  }))
  const { data: inserted, error: insertError } = await supabase
    .from('story_reference_assets')
    .insert(rows)
    .select('id, kind, name, description, image_url, status')
  if (insertError) {
    console.error('[story-studio] reference insert failed:', insertError)
    return NextResponse.json({ error: 'Failed to save references' }, { status: 500 })
  }

  return NextResponse.json({ references: inserted })
}
