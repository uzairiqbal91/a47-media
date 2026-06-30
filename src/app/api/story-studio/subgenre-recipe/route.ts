import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { buildSubgenreRecipePrompt } from '@/lib/ai/story-studio/prompts'
import { checkStoryLlmRateLimit } from '@/lib/story-studio/rate-limit'
import { CUSTOM_SUBGENRE_LABEL_MAX, SUBGENRE_GUIDANCE_MAX } from '@/types/story-studio'
import { z } from 'zod'

export const maxDuration = 60

// Custom drama type (option C): draft an AI storytelling "recipe" from a type name,
// in the house style of the built-in DRAMA_SUBGENRE_GUIDANCE blocks. Called from the
// create dialog BEFORE the project exists — auth + rate-limit only, no project row.
const bodySchema = z.object({
  label: z.string().trim().min(1).max(CUSTOM_SUBGENRE_LABEL_MAX),
  ideaText: z.string().trim().max(8000).optional(),
})

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rate = checkStoryLlmRateLimit(user.id)
  if (!rate.allowed) {
    return NextResponse.json({ error: `Generation limit reached (${rate.limit}/hour). Try again later.` }, { status: 429 })
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })

  const { system, user: userPrompt } = buildSubgenreRecipePrompt(parsed.data.label, parsed.data.ideaText)
  try {
    const raw = await callOpenRouter(system, userPrompt, { temperature: 0.6, maxTokens: 500, timeout: 45_000 })
    const recipe = raw.trim().slice(0, SUBGENRE_GUIDANCE_MAX)
    if (!recipe) return NextResponse.json({ error: 'Could not draft a recipe — please retry' }, { status: 502 })
    return NextResponse.json({ recipe })
  } catch (err) {
    console.error('[story-studio] subgenre recipe draft failed:', err)
    return NextResponse.json({ error: 'Could not draft a recipe — please retry' }, { status: 502 })
  }
}
