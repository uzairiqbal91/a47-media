import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { buildBriefPrompts } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import {
  briefSchema, briefGenerationSchema, briefInferSchema, BRIEF_LENGTHS, BRIEF_ENDINGS, BRIEF_TONES,
  type Brief, type BriefEnding, type BriefTone, type StoryGenre,
} from '@/types/story-studio'
import { z } from 'zod'

export const maxDuration = 120

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// POST body = the Layer-1 direction options. length is required; ending/tone are
// optional — omit them (rich pasted story) to INFER tone+ending from the source.
const generateSchema = z.object({
  length: z.enum(BRIEF_LENGTHS),
  ending: z.enum(BRIEF_ENDINGS).optional(),
  tone: z.enum(BRIEF_TONES).optional(),
  // Phase 2 clarify answers — fed into generation + stored on the brief.
  answers: z.array(z.object({ q: z.string().max(300), a: z.string().max(600) })).max(5).optional(),
})

async function loadEpisodeProject(supabase: Awaited<ReturnType<typeof createClient>>, id: string, userId: string) {
  const { data: episode } = await supabase
    .from('story_episodes')
    .select('id, current_step, brief, story_projects(genre, sub_genre, sub_genre_guidance, idea_text)')
    .eq('id', id)
    .eq('publisher_id', userId)
    .single()
  if (!episode) return null
  const project = Array.isArray(episode.story_projects) ? episode.story_projects[0] : episode.story_projects
  return project ? { episode, project } : null
}

/** Generate (or regenerate) the editable brief from the idea + Layer-1 options. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json({ error: `Generation limit reached (${rate.limit}/hour). Try again later.` }, { status: 429 })
  }

  const parsedBody = generateSchema.safeParse(await req.json().catch(() => null))
  if (!parsedBody.success) return NextResponse.json({ error: 'Pick a length for the story' }, { status: 400 })
  const { length, ending, tone, answers } = parsedBody.data
  const infer = !ending || !tone // rich pasted story → read tone+ending from the source

  const loaded = await loadEpisodeProject(supabase, id, user.id)
  if (!loaded) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
  const { episode, project } = loaded

  const { system, user: userPrompt } = buildBriefPrompts(
    project.genre as StoryGenre, project.idea_text, { ending, tone, answers }, project.sub_genre, project.sub_genre_guidance,
  )

  let generated
  try {
    const raw = await callOpenRouter(system, userPrompt, { temperature: 0.7, maxTokens: 1200, timeout: 90_000, responseFormat: { type: 'json_object' } })
    generated = (infer ? briefInferSchema : briefGenerationSchema).safeParse(parseAIResponse(raw))
  } catch (err) {
    console.error('[story-studio] brief generation failed:', err)
    return NextResponse.json({ error: 'Brief generation failed — please retry' }, { status: 502 })
  }
  if (!generated.success) {
    return NextResponse.json({ error: 'Brief came back malformed — please retry' }, { status: 502 })
  }

  // Provided options win; in infer mode tone+ending come from the model (it read
  // them off the source). The creative fields always come from the model.
  const g = generated.data as { logline: string; lead: Brief['lead']; setting: string; ending?: BriefEnding; tone?: BriefTone }
  const brief: Brief = {
    length,
    ending: ending ?? g.ending!,
    tone: tone ?? g.tone!,
    logline: g.logline, lead: g.lead, setting: g.setting,
    ...(answers?.length ? { answers } : {}),
    confirmed: false,
  }
  const { error: saveError } = await supabase
    .from('story_episodes')
    .update({ brief, current_step: episode.current_step === 'idea' ? 'brief' : episode.current_step })
    .eq('id', id)
    .eq('publisher_id', user.id)
  if (saveError) {
    console.error('[story-studio] brief save failed:', saveError)
    return NextResponse.json({ error: 'Failed to save the brief' }, { status: 500 })
  }
  return NextResponse.json({ brief })
}

/** Persist edits to the brief (and the confirm flag). The whole brief is sent back. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = briefSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid brief' }, { status: 400 })
  }
  const brief = parsed.data

  const { data, error } = await supabase
    .from('story_episodes')
    .update({ brief })
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select('id')
    .maybeSingle()
  if (error) {
    console.error('[story-studio] brief patch failed:', error)
    return NextResponse.json({ error: 'Failed to save the brief' }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
  return NextResponse.json({ brief })
}
