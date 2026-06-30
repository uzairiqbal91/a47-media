import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildClarifyPrompts } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import { clarifyResponseSchema, type StoryGenre } from '@/types/story-studio'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Phase 2 triage (read-only): return up to 3 quick-reply questions when the idea
 * is thin or clashes with the chosen sub-type; an empty array means "no questions
 * — proceed straight to the brief". Never writes.
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  // soft-fail the gate → just skip clarify rather than block creation
  if (!rate.allowed) return NextResponse.json({ questions: [] })

  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id, story_projects(genre, sub_genre, sub_genre_guidance, idea_text)')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!episode) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
  const project = Array.isArray(episode.story_projects) ? episode.story_projects[0] : episode.story_projects
  if (!project) return NextResponse.json({ error: 'Project not found' }, { status: 404 })

  const { system, user: userPrompt } = buildClarifyPrompts(
    project.genre as StoryGenre, project.idea_text, project.sub_genre, project.sub_genre_guidance,
  )
  // Retry a malformed parse twice — a transient fence/garble must not silently
  // drop a real conflict question. After that, skip clarify (never block creation).
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await callOpenRouter(system, userPrompt, { temperature: 0.4, maxTokens: 700, timeout: 45_000, responseFormat: { type: 'json_object' } })
      const parsed = clarifyResponseSchema.safeParse(parseAIResponse(raw))
      if (parsed.success) return NextResponse.json({ questions: parsed.data.questions })
    }
    return NextResponse.json({ questions: [] })
  } catch (err) {
    console.error('[story-studio] clarify triage failed (skipping):', err)
    return NextResponse.json({ questions: [] })
  }
}
