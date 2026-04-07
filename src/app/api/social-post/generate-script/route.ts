import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import type { SocialPlatform } from '@/types/wizard'

export const maxDuration = 60

interface GenerateScriptRequest {
  platform: SocialPlatform
  postType: string
  topic: string
  creativeDirection?: string
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body: GenerateScriptRequest = await request.json()
    const { platform, postType, topic, creativeDirection } = body

    if (!platform || !postType || !topic) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    // ── Fetch brand knowledge in parallel ──
    const [lensResult, brandKitResult, publisherResult, brandContext, visualContext] = await Promise.all([
      supabase
        .from('lenses')
        .select('id, name, lens_versions!inner ( json_payload )')
        .eq('publisher_id', user.id)
        .is('archived_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .single(),

      supabase
        .from('brand_kits')
        .select('colors, guidelines')
        .eq('publisher_id', user.id)
        .single(),

      supabase
        .from('publishers')
        .select('brand_synthesis')
        .eq('id', user.id)
        .single(),

      fetchBrandContext(
        `${platform} video reel about: ${topic}`,
        user.id,
        { matchCount: 6, matchThreshold: 0.25, maxContextChars: 3000 },
      ),

      fetchBrandContext(
        'brand visual style imagery photography aesthetic model appearance fashion',
        user.id,
        { matchCount: 5, matchThreshold: 0.20, maxContextChars: 2000 },
      ),
    ])

    // Extract lens markdown
    let lensMarkdown: string | null = null
    if (lensResult.data) {
      const versions = (lensResult.data as any).lens_versions
      const payload = Array.isArray(versions)
        ? versions[0]?.json_payload
        : versions?.json_payload
      if (payload) {
        lensMarkdown = lensDataToMarkdown(payload)
      }
    }

    const brandGuidelines = brandKitResult.data?.guidelines || null
    const brandSynthesis = (publisherResult.data?.brand_synthesis as Record<string, unknown>) || null
    const ragContext = brandContext || null
    const ragVisual = visualContext || null

    // ── Build prompt using Brand Content Architect framework ──
    let systemPrompt = `### Role: Brand Content Architect & Creative Engineer
You are an expert Content Strategist specializing in "Brand Cloning." Analyze the Brand Knowledge below to generate high-fidelity video production briefs for ${platform} ${postType}.

PLATFORM: ${platform}
POST TYPE: ${postType}
`

    // ── Brand Summary ──
    if (brandSynthesis) {
      systemPrompt += `\n## BRAND SUMMARY (Core Mission, Audience & USP)\n`
      const identity = brandSynthesis.brand_identity as Record<string, unknown> | undefined
      if (identity) {
        if (identity.summary) systemPrompt += `Mission: ${identity.summary}\n`
        if (identity.industry) systemPrompt += `Industry: ${identity.industry}\n`
        if (identity.positioning) systemPrompt += `USP: ${identity.positioning}\n`
      }
      const themes = brandSynthesis.key_themes
      if (Array.isArray(themes)) {
        systemPrompt += `Key Themes: ${themes.join(', ')}\n`
      }
      const audience = brandSynthesis.target_audience as Record<string, unknown> | undefined
      if (audience?.description) {
        systemPrompt += `Target Audience: ${audience.description}\n`
      }
    }
    if (lensMarkdown) {
      systemPrompt += `\n## BRAND VOICE DNA\n${lensMarkdown}\n`
    }
    if (brandGuidelines) {
      systemPrompt += `\n## BRAND GUIDELINES\n${brandGuidelines}\n`
    }
    if (ragContext) {
      systemPrompt += `\n## BRAND KNOWLEDGE — Reference DNA (from Vector DB)\nRetrieved data from previous content analysis — visual style, pacing, transitions, voice:\n${ragContext}\n`
    }
    if (ragVisual) {
      systemPrompt += `\n## VISUAL LOGIC & AESTHETIC CONTINUITY\nAnalyzed from brand images/documents:\n${ragVisual}\n`
    }
    if (creativeDirection) {
      systemPrompt += `\n## USER INPUT — Creative Direction\n${creativeDirection}\n`
    }

    systemPrompt += `
### PILLAR 3 — STRUCTURAL BLUEPRINT (Video Storyboard)
Break down each video into a 15-30 second storyboard structure:

**The Hook (0-3s):** Must mirror the brand's typical opening style from the Reference DNA above.
  - Fast cut to product? Text overlay? Cinematic reveal? Match what works for this brand.
**The Body (3-12s):** How the product/outfit is revealed and showcased.
  - "The Reveal" — slow pan to full outfit
  - "The Lifestyle Loop" — model in natural environment
  - "The Transformation" — before/after or multiple angles
**The Close (12-15s):** Brand moment or call to action.

**Transition Style:** Based on Reference DNA — whip-pans, zoom-ins, clean cuts, or steady gimbal tracking.

### PILLAR 4 — MULTIMODAL SYNTHESIS & BRAND FIT TEST
Summarize the Brand Summary into a "Creative Filter." Every script must pass:
- If brand says "Luxury" → NEVER use "Budget/Discount/Cheap" language or environments
- If brand says "Streetwear" → NEVER use "Corporate/Formal" settings
- Match the brand's visual world exactly

OUTPUT FORMAT — return valid JSON:
{
  "scripts": [
    {
      "title": "Short catchy concept name (3-5 words)",
      "description": "2-3 sentence description — include the Hook, Body, and Close structure. Describe what happens visually, the mood, the story arc.",
      "videoPrompt": "Detailed video generation prompt (50-100 words). Describe: one continuous gimbal tracking shot, smooth seamless motion, subject actions, lighting, environment. Real fashion film quality — shot on cinema camera, natural lighting, shallow depth of field. No abrupt cuts, no text, no watermarks."
    }
  ],
  "appearanceSuggestions": {
    "genderOptions": ["Female", "Male"],
    "lookOptions": ["3-4 look/style options matching the brand aesthetic from Reference DNA"],
    "outfitSuggestions": ["2-3 SPECIFIC outfit descriptions from the brand's actual products in the brand docs — not generic"],
    "settingSuggestions": ["3-4 setting/environment options from the brand world — match Reference DNA"]
  }
}

RULES:
1. Each script = distinct approach: (1) Classic/safe, (2) Trendy/engaging, (3) Bold/creative
2. The clothing/product is the STAR — video must showcase how fabric moves, how it fits, the details
3. Video prompts MUST describe one continuous flowing shot — smooth gimbal tracking, NO abrupt cuts or jumps
4. Outfit suggestions MUST reference SPECIFIC items from the brand docs, not generic descriptions
5. Settings must match the brand world from Reference DNA
6. Aim for REAL fashion film quality — editorial photography, NOT AI-looking
7. Include music/audio direction in each description (e.g., "ambient lo-fi beat," "upbeat fashion runway track")
8. Short clips: 5-10 seconds suitable for ${platform} reels`

    const userPrompt = `Create 3 video script concepts for a ${platform} ${postType} about: ${topic}`

    const raw = await callOpenRouter(systemPrompt, userPrompt, {
      temperature: 0.8,
      maxTokens: 4096,
      responseFormat: { type: 'json_object' },
    })

    const parsed = parseAIResponse(raw)

    if (!parsed?.scripts || !Array.isArray(parsed.scripts)) {
      return NextResponse.json({ error: 'Failed to parse AI response' }, { status: 500 })
    }

    const scripts = parsed.scripts.map((s: any, idx: number) => ({
      id: `script-${idx}-${Date.now()}`,
      title: s.title || `Concept ${idx + 1}`,
      description: s.description || '',
      videoPrompt: s.videoPrompt || '',
    }))

    const appearanceSuggestions = parsed.appearanceSuggestions || {
      genderOptions: ['Female', 'Male'],
      lookOptions: ['Elegant & Polished', 'Casual & Effortless', 'Bold & Editorial'],
      outfitSuggestions: ['Brand signature outfit'],
      settingSuggestions: ['Modern studio', 'Outdoor location', 'Urban street'],
    }

    console.log(`[SocialPost] Generated ${scripts.length} video scripts for ${platform} ${postType}`)

    return NextResponse.json({
      success: true,
      scripts,
      appearanceSuggestions,
    })
  } catch (error) {
    console.error('Error generating video scripts:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate scripts' },
      { status: 500 },
    )
  }
}
