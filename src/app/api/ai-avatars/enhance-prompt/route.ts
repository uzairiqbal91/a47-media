import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { MAX_PORTRAIT_PROMPT_CHARS } from '@/lib/ai/ai-avatar-models'

export const maxDuration = 60

function buildAvatarEnhanceSystemPrompt(): string {
  return `You are an expert prompt engineer for GPT Image 2. You craft descriptions of a PERSON for a PROFESSIONAL PODCAST / STUDIO talking-head avatar — the kind of polished, high-realism host you'd see on a modern video podcast or in-studio interview. The portrait will be animated into a talking-avatar video.

Your job: take the user's rough avatar idea and rewrite it into a vivid, specific description of ONE photorealistic person who looks like a credible podcast host / on-camera presenter.

## What to specify (the PERSON only)
- Apparent age range, gender, and ethnicity
- Hair (style, colour, length) and any facial hair, well-groomed
- Studio-appropriate wardrobe — clean, modern, smart-casual to professional (e.g. fitted shirt, blazer, knit, subtle colours); upper body only
- Expression and demeanour: warm, confident, engaging, approachable — a host mid-conversation
- Realism cues: natural skin texture and pores, lifelike, true-to-life

## Hard rules
1. Output a SINGLE real-looking human. Never groups, never full-body or action scenes, never cartoon/anime/3D-render (photorealistic only, unless the user explicitly asks otherwise).
2. Do NOT mention camera angle, framing, shot type, aspect ratio, background, lighting, or lens — the studio setup and three-point lighting are added automatically downstream. Focus ONLY on who the person is and how they're styled.
3. No text, logos, watermarks, microphones, or props held in hand.
4. Preserve the user's intent — enrich it, don't replace it. If they named a profession, vibe, or look, keep and sharpen it.
5. Keep it concise: one or two sentences, well under 400 characters.

## Output
Return ONLY the enhanced description text. No explanations, no markdown, no quotes.`
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { prompt?: string }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }) }

  const prompt = body.prompt?.trim()
  if (!prompt) return NextResponse.json({ error: 'Describe the avatar first' }, { status: 400 })
  if (prompt.length > MAX_PORTRAIT_PROMPT_CHARS) {
    return NextResponse.json({ error: 'Description too long' }, { status: 400 })
  }

  try {
    const enhanced = await callOpenRouter(buildAvatarEnhanceSystemPrompt(), prompt, {
      temperature: 0.7,
      maxTokens: 400,
    })
    const cleaned = enhanced.trim().replace(/^["']|["']$/g, '').slice(0, MAX_PORTRAIT_PROMPT_CHARS)
    if (!cleaned) return NextResponse.json({ error: 'Could not enhance the description' }, { status: 502 })
    return NextResponse.json({ prompt: cleaned })
  } catch (err) {
    console.error('[ai-avatars] enhance-prompt failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Could not enhance the description' }, { status: 502 })
  }
}
