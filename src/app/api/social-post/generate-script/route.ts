import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import type { SocialPlatform, SocialContentType } from '@/types/wizard'

export const maxDuration = 60

interface GenerateScriptRequest {
  platform: SocialPlatform
  postType: string
  topic: string
  creativeDirection?: string
  contentType?: SocialContentType
  hasProductImages?: boolean
  slideCount?: number
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body: GenerateScriptRequest = await request.json()
    const { platform, postType, topic, creativeDirection, contentType = 'video', hasProductImages = false, slideCount = 5 } = body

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
        `${platform} ${contentType === 'carousel' ? 'carousel post' : contentType === 'image' ? 'image post' : 'video reel'} about: ${topic}`,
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

    const isImageFlow = contentType === 'image'
    const isCarouselFlow = contentType === 'carousel'

    // ── Build prompt using Brand Content Architect framework ──
    let systemPrompt = `### Role: Brand Content Architect & Creative Engineer
You are an expert Content Strategist specializing in "Brand Cloning." Analyze the Brand Knowledge below to generate high-fidelity ${isCarouselFlow ? 'carousel' : isImageFlow ? 'image post' : 'video production'} briefs for ${platform} ${postType}.

PLATFORM: ${platform}
POST TYPE: ${postType}
CONTENT TYPE: ${isCarouselFlow ? `Carousel (${slideCount} slides)` : isImageFlow ? 'Static Image Post' : 'Video Reel'}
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

    // ── PILLAR 4 — Brand Fit Test (shared) ──
    systemPrompt += `
### PILLAR 4 — MULTIMODAL SYNTHESIS & BRAND FIT TEST
Summarize the Brand Summary into a "Creative Filter." Every concept must pass:
- If brand says "Luxury" → NEVER use "Budget/Discount/Cheap" language or environments
- If brand says "Streetwear" → NEVER use "Corporate/Formal" settings
- Match the brand's visual world exactly
`

    if (isCarouselFlow) {
      // ════════════════════════════════════════════════════════════
      // CAROUSEL — Slide Concepts
      // ════════════════════════════════════════════════════════════
      const productImageNote = hasProductImages
        ? `\nCRITICAL: The user has uploaded REAL product images. Your slide concepts MUST reference the EXACT same products — same color, same fabric, same design, same pattern.`
        : ''

      systemPrompt += `
### PILLAR 3 — CAROUSEL CONCEPTS (${slideCount}-Slide Storytelling)
Generate 3 creative carousel concepts. Each concept should tell a cohesive story across ${slideCount} slides with a clear narrative arc.${productImageNote}

OUTPUT FORMAT — return valid JSON:
{
  "scripts": [
    {
      "title": "Short catchy concept name (3-5 words)",
      "description": "2-3 sentence description of the overall carousel narrative arc — the story told across all slides, the visual progression, and the emotional journey.",
      "videoPrompt": "",
      "imagePrompt": "",
      "slideTexts": [
        {
          "headline": "Slide 1 headline (3-6 words, impactful hook)",
          "body": "Slide 1 body text (1-2 short sentences, sets up the story)"
        },
        {
          "headline": "Slide 2 headline",
          "body": "Slide 2 body text (builds on slide 1)"
        }
      ]
    }
  ],
  "appearanceSuggestions": null
}

RULES:
1. Each concept = distinct approach: (1) Classic/safe, (2) Trendy/engaging, (3) Bold/creative
2. Each concept MUST have exactly ${slideCount} slideTexts entries
3. Slide 1 = HOOK — grab attention, create curiosity. Use the brand's opening style
4. Middle slides = STORY — reveal, showcase, educate, or inspire. Each builds on the previous
5. Last slide = CTA — drive action, create urgency, or leave a lasting impression
6. Headlines should be short, punchy, and scannable — the viewer is swiping
7. Body text should be concise — carousel viewers read fast
8. The narrative arc must be cohesive — each slide should make the viewer want to swipe to the next
9. Use the brand voice from the Brand Knowledge above
10. DO NOT use generic filler text — every word should serve the story`
    } else if (isImageFlow) {
      // ════════════════════════════════════════════════════════════
      // IMAGE POST — Creative Concepts
      // ════════════════════════════════════════════════════════════
      const productImageNote = hasProductImages
        ? `\nCRITICAL: The user has uploaded REAL product images. Your image prompts MUST describe the EXACT same product — same color, same fabric, same design, same pattern. DO NOT invent different clothes or different colors. The uploaded product is the STAR of every concept.`
        : ''

      systemPrompt += `
### PILLAR 3 — VISUAL CONCEPTS (Image Post Ideas)
Generate 3 creative image post concepts. Each should describe a distinct visual approach to showcase the product/topic.${productImageNote}

OUTPUT FORMAT — return valid JSON:
{
  "scripts": [
    {
      "title": "Short catchy concept name (3-5 words)",
      "description": "2-3 sentence description of the image concept — describe the scene, mood, composition, and how the product is showcased.",
      "imagePrompt": "Detailed image generation prompt (100-200 words). Describe: the EXACT product from uploaded images (same color, fabric, pattern), model pose and styling, composition, lighting, background/setting, color palette, mood. ${hasProductImages ? 'The product in the reference images must appear EXACTLY as-is — do not change color, pattern, or design.' : ''} Editorial fashion photography quality — shot on cinema camera, natural lighting, shallow depth of field. No text, no watermarks.",
      "videoPrompt": ""
    }
  ],
  "appearanceSuggestions": {
    "genderOptions": ["Female", "Male"],
    "lookOptions": ["3-4 look/style options matching the brand aesthetic"],
    "outfitSuggestions": ["2-3 SPECIFIC outfit descriptions from the brand's actual products — not generic"],
    "settingSuggestions": ["3-4 setting/environment options from the brand world"]
  }
}

RULES:
1. Each concept = distinct approach: (1) Classic/safe, (2) Trendy/engaging, (3) Bold/creative
2. The product/clothing is the STAR of every image — it must be the focal point
${hasProductImages ? '3. The product from uploaded images must appear EXACTLY as-is — same color, same fabric, same pattern. NEVER change or substitute the product.' : '3. Describe specific product details from the brand docs.'}
4. Settings and environments must match the brand world from Reference DNA
5. Aim for REAL editorial fashion photography — NOT AI-looking
6. Describe natural, authentic compositions — not overly posed or artificial
7. Each concept should have a different setting/environment/mood`
    } else {
      // ════════════════════════════════════════════════════════════
      // VIDEO REEL — Script Concepts
      // ════════════════════════════════════════════════════════════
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

OUTPUT FORMAT — return valid JSON:
{
  "scripts": [
    {
      "title": "Short catchy concept name (3-5 words)",
      "description": "2-3 sentence description — include the Hook, Body, and Close structure. Describe what happens visually, the mood, the story arc.",
      "videoPrompt": "Detailed video generation prompt (50-100 words). Describe: one continuous gimbal tracking shot, smooth seamless motion, subject actions, lighting, environment. Fabric flowing naturally with body movement — dupatta, hem, sleeves moving gracefully with wind and walking. Cloth draping smoothly, soft natural fabric physics. Real fashion film quality — shot on cinema camera, natural lighting, shallow depth of field. No abrupt cuts, no text, no watermarks, no stiff clothing.",
      "imagePrompt": ""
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
2. The clothing/product is the STAR — video must showcase how fabric moves, how it drapes, how it flows with the body. Dupatta, scarves, flowing hems must move NATURALLY with wind and walking — never stiff or frozen
3. Video prompts MUST describe one continuous flowing shot — smooth gimbal tracking, NO abrupt cuts or jumps. Fabric must have natural flowing physics — soft, graceful movement
4. Outfit suggestions MUST reference SPECIFIC items from the brand docs, not generic descriptions
5. Settings must match the brand world from Reference DNA
6. Aim for REAL fashion film quality — editorial photography, NOT AI-looking
7. Include music/audio direction in each description (e.g., "ambient lo-fi beat," "upbeat fashion runway track")
8. Short clips: 5-10 seconds suitable for ${platform} reels`
    }

    const userPrompt = `Create 3 ${isCarouselFlow ? `${slideCount}-slide carousel concepts` : isImageFlow ? 'image post concepts' : 'video script concepts'} for a ${platform} ${postType} about: ${topic}`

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
      imagePrompt: s.imagePrompt || '',
      ...(Array.isArray(s.slideTexts) ? { slideTexts: s.slideTexts } : {}),
    }))

    const appearanceSuggestions = parsed.appearanceSuggestions || {
      genderOptions: ['Female', 'Male'],
      lookOptions: ['Elegant & Polished', 'Casual & Effortless', 'Bold & Editorial'],
      outfitSuggestions: ['Brand signature outfit'],
      settingSuggestions: ['Modern studio', 'Outdoor location', 'Urban street'],
    }

    console.log(`[SocialPost] Generated ${scripts.length} ${isCarouselFlow ? 'carousel concepts' : isImageFlow ? 'image concepts' : 'video scripts'} for ${platform} ${postType}`)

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
