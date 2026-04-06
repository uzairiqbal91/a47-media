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

    // ── Build prompt ──
    let systemPrompt = `You are an expert video content strategist for social media. Generate 3 distinct video script concepts and model appearance suggestions for a brand video.

PLATFORM: ${platform}
POST TYPE: ${postType}
`

    if (lensMarkdown) {
      systemPrompt += `\n## BRAND VOICE\n${lensMarkdown}\n`
    }
    if (brandGuidelines) {
      systemPrompt += `\n## BRAND GUIDELINES\n${brandGuidelines}\n`
    }
    if (brandSynthesis) {
      const identity = brandSynthesis.brand_identity as Record<string, unknown> | undefined
      if (identity) {
        systemPrompt += `\n## BRAND IDENTITY\n`
        if (identity.summary) systemPrompt += `Summary: ${identity.summary}\n`
        if (identity.industry) systemPrompt += `Industry: ${identity.industry}\n`
        if (identity.positioning) systemPrompt += `Positioning: ${identity.positioning}\n`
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
    if (ragContext) {
      systemPrompt += `\n## BRAND KNOWLEDGE\n${ragContext}\n`
    }
    if (ragVisual) {
      systemPrompt += `\n## BRAND VISUAL STYLE\n${ragVisual}\n`
    }
    if (creativeDirection) {
      systemPrompt += `\n## USER'S CREATIVE DIRECTION\n${creativeDirection}\n`
    }

    systemPrompt += `
OUTPUT FORMAT — return valid JSON:
{
  "scripts": [
    {
      "title": "Short catchy concept name (3-5 words)",
      "description": "2-3 sentence description of the video concept — what happens visually, the mood, the story arc",
      "videoPrompt": "Detailed video generation prompt (50-100 words) describing: smooth continuous camera movement (gimbal/steadicam), subject actions with fluid motion, lighting, environment, mood. Must have seamless transitions — no abrupt cuts or jumps. One continuous flowing shot. Professional cinematic quality. No text or watermarks."
    }
  ],
  "appearanceSuggestions": {
    "genderOptions": ["Female", "Male"],
    "lookOptions": ["3-4 look/style options based on brand aesthetic, e.g. 'Elegant & Polished', 'Casual Chic', 'Bold & Editorial'"],
    "outfitSuggestions": ["2-3 outfit descriptions that match the brand and topic"],
    "settingSuggestions": ["3-4 setting/environment options that fit the brand world"]
  }
}

RULES:
1. Each script should feel distinct: (1) Safe/classic approach, (2) Trendy/engaging approach, (3) Bold/creative approach
2. Video prompts must describe VISUAL MOTION — camera movements, subject actions, transitions
3. Never mention text, captions, logos, or watermarks in video prompts
4. Appearance suggestions should match the brand's visual identity and target audience
5. Settings should reflect the brand world (e.g. luxury → high-end showroom, streetwear → urban environment)
6. Use the brand knowledge above to make suggestions authentically on-brand
7. Video prompts should describe SHORT clips (5-10 seconds) suitable for ${platform} reels
8. If the brand is fashion/clothing, the video MUST focus on the outfit — how the fabric moves, how it fits the model, the details of the garment. The clothing is the STAR of the video.
9. Video prompts should aim for REAL fashion film quality — editorial photography, natural lighting, shallow depth of field, shot on cinema camera. NOT AI-looking.
10. Outfit suggestions must be SPECIFIC real clothing items the brand sells (from brand docs). Not generic descriptions.`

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
