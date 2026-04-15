import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterVision, parseAIResponse } from '@/lib/ai/openrouter'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import type { LensData } from '@/components/lens/StructuredLensEditor'
import type { SocialPlatform, SocialContentType } from '@/types/wizard'

export const maxDuration = 60

interface GenerateScriptRequest {
  platform: SocialPlatform
  postType: string
  topic: string
  creativeDirection?: string
  contentType?: SocialContentType
  hasProductImages?: boolean
  productImageUrls?: string[]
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
    const { platform, postType, topic, creativeDirection, contentType = 'video', hasProductImages = false, productImageUrls, slideCount = 5 } = body

    if (!platform || !postType || !topic) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    // Input length validation
    if (topic.length > 1000) {
      return NextResponse.json({ error: 'Topic too long (max 1000 chars)' }, { status: 400 })
    }
    if (creativeDirection && creativeDirection.length > 2000) {
      return NextResponse.json({ error: 'Creative direction too long (max 2000 chars)' }, { status: 400 })
    }

    // ── Fetch brand knowledge in parallel ──
    const [lensResult, brandKitResult, publisherResult, brandContext, visualContext, recreationContext] = await Promise.all([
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

      // 6. RAG Recreation Prompts — proven image/video generation prompts from brand content
      fetchBrandContext(
        'brand visual recreation prompt image video generation style photography aesthetic',
        user.id,
        { matchCount: 4, matchThreshold: 0.15, maxContextChars: 3000, metadataFilter: { stype: 'visual_prompt' } },
      ),
    ])

    // Extract lens markdown
    let lensMarkdown: string | null = null
    if (lensResult.data) {
      const lens = lensResult.data as unknown as { lens_versions: { json_payload: Record<string, unknown> }[] | { json_payload: Record<string, unknown> } }
      const versions = lens.lens_versions
      const payload = Array.isArray(versions)
        ? versions[0]?.json_payload
        : versions?.json_payload
      if (payload) {
        lensMarkdown = lensDataToMarkdown(payload as unknown as LensData)
      }
    }

    const brandGuidelines = brandKitResult.data?.guidelines || null
    const brandSynthesis = (publisherResult.data?.brand_synthesis as Record<string, unknown>) || null
    const ragContext = brandContext || null
    const ragVisual = visualContext || null
    const ragRecreation = recreationContext || null

    const isImageFlow = contentType === 'image'
    const isCarouselFlow = contentType === 'carousel'

    // ── Analyze product images via vision AI (if provided) ──
    let imageAnalysis = ''
    if (productImageUrls && productImageUrls.length > 0) {
      try {
        const imageUrl = productImageUrls[0] // Analyze first image
        const visionResponse = await callOpenRouterVision(
          'You are a product analyst. Analyze this image and return a concise JSON description.',
          [{ url: imageUrl }],
          'Analyze this product image. Return JSON with: category (e.g. "fashion", "food", "tech", "beauty", "home"), product_type (e.g. "dress", "sneakers", "perfume"), description (1-2 sentences describing the product, colors, materials, style), mood (e.g. "luxury", "casual", "festive", "minimal"), target_audience (e.g. "young women", "men 25-40"). Return ONLY the JSON.',
          { temperature: 0.3, maxTokens: 500, model: 'meta-llama/llama-4-maverick:free' },
        )
        const parsed = parseAIResponse<Record<string, string>>(visionResponse)
        if (parsed) {
          const parts: string[] = []
          if (parsed.category) parts.push(`Category: ${parsed.category}`)
          if (parsed.product_type) parts.push(`Product: ${parsed.product_type}`)
          if (parsed.description) parts.push(`Description: ${parsed.description}`)
          if (parsed.mood) parts.push(`Mood: ${parsed.mood}`)
          if (parsed.target_audience) parts.push(`Target: ${parsed.target_audience}`)
          imageAnalysis = parts.join('. ')
          console.log(`[SocialPost Script] Image analysis: ${imageAnalysis.slice(0, 200)}`)
        }
      } catch (err) {
        console.error('[SocialPost Script] Image analysis failed (non-critical):', err)
      }
    }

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
    if (ragRecreation) {
      systemPrompt += `\n## REFERENCE STYLE PROMPTS — Brand Visual DNA
The following are PROVEN image/video generation prompts extracted from the brand's actual content.
These represent the brand's visual language as ready-to-use generation prompts.

${ragRecreation}

CRITICAL INSTRUCTIONS FOR imagePrompt / videoPrompt:
1. Your imagePrompt and videoPrompt MUST use these reference prompts as the PRIMARY STYLE SOURCE
2. Match the same aesthetic: lighting, composition style, color palette, mood
3. Adapt the subject matter to the current topic, but KEEP the visual style identical
4. If multiple recreation prompts exist, blend the common style elements
`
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

      const imageAnalysisNote = imageAnalysis
        ? `\n\nPRODUCT IMAGE ANALYSIS (from AI vision):
${imageAnalysis}
Use this analysis to generate text that is SPECIFIC to the actual product. Reference the product category, type, style, and mood in your headlines and body text. Do NOT write generic marketing copy — write about THIS specific product.`
        : ''

      systemPrompt += `
### PILLAR 3 — CAROUSEL CONCEPTS (${slideCount}-Slide Storytelling)
Generate 3 creative carousel concepts. Each concept should tell a cohesive story across ${slideCount} slides with a clear narrative arc.${productImageNote}${imageAnalysisNote}

Each concept MUST also include a "slideImagePrompts" array — one image generation prompt per slide. Each prompt should describe a UNIQUE visual scene for that specific slide (different angle, different composition, different moment). The prompts should create visual variety across slides while maintaining a cohesive brand look.

OUTPUT FORMAT — return valid JSON:
{
  "scripts": [
    {
      "title": "Short catchy concept name (3-5 words)",
      "description": "2-3 sentence description of the overall carousel narrative arc. The story told across all slides, the visual progression, and the emotional journey.",
      "videoPrompt": "",
      "imagePrompt": "",
      "slideTexts": [
        {
          "headline": "The New Collection Just Dropped And It's Everything",
          "body": "Fresh styles, premium quality, delivered in minutes."
        },
        {
          "headline": "Designed to Move With Your Life",
          "body": "Versatile enough for work, bold enough for night."
        }
      ],
      "slideImagePrompts": [
        "Slide 1 image: [specific scene, angle, composition for this slide]. Editorial product photography, natural lighting, cinematic quality. No text, no words, no letters, no watermarks, no phones, no screens.",
        "Slide 2 image: [DIFFERENT scene, angle, or moment]. Editorial product photography, natural lighting, cinematic quality. No text, no words, no letters, no watermarks, no phones, no screens."
      ]
    }
  ],
  "appearanceSuggestions": null
}

HEADLINE vs BODY — THIS IS CRITICAL:
- "headline" = the BOLD title text that fills the large text area on each slide. Write 6-12 words per headline so it fills 1-2 lines in large font. Think newspaper headline or Instagram news post style. Examples: "The New Collection Just Dropped And It's Everything", "Designed to Move With Your Life", "Premium Fabrics That Feel As Good As They Look", "Three Reasons This Changes Everything"
- "body" = the shorter supporting text (1 sentence, 8-15 words). Renders in smaller font below the headline. Keep it punchy and concise. Examples: "Fresh styles, premium quality, delivered in minutes.", "Every piece crafted for the modern wardrobe."
- Headlines should be DESCRIPTIVE and INFORMATIVE, not just 1-2 vague words. Fill the space.

SLIDE IMAGE PROMPTS — CRITICAL RULES:
- Each slide MUST have a DIFFERENT image prompt describing a UNIQUE visual
- Vary the angle, composition, model pose, background detail, or product view per slide
- Slide 1: hero/establishing shot. Slide 2-${slideCount - 1}: different angles, details, lifestyle moments. Slide ${slideCount}: closing/CTA visual
- NEVER generate the same scene twice across slides
- NEVER describe phones, screens, devices, technology, or any digital objects
- NEVER describe text, words, typography, or overlays in the image
- Describe REAL photography: editorial fashion, product photography, lifestyle imagery

WRITING RULES — SOUND HUMAN, NOT AI:
1. NEVER use em dashes (—) or en dashes (–). Use periods or commas instead
2. NEVER use these AI words: unapologetically, elevate, reimagine, curate, delve, tapestry, landscape, pivotal, crucial, testament, foster, garner, vibrant, groundbreaking, game-changing, unleash, unlock, empower, synergy, leverage, holistic, paradigm, transformative, resonate, seamless, bespoke
3. Write like a real human copywriter. Short. Direct. Conversational
4. NO corporate jargon. NO motivational poster language
5. Read it out loud. If it sounds like an AI wrote it, rewrite it

STRUCTURE RULES:
1. Each concept = distinct approach: (1) Classic/safe, (2) Trendy/engaging, (3) Bold/creative
2. Each concept MUST have exactly ${slideCount} slideTexts entries AND exactly ${slideCount} slideImagePrompts entries
3. Slide 1 = HOOK. Grab attention, create curiosity
4. Middle slides = STORY. Reveal, showcase, educate, or inspire. Each builds on the previous
5. Last slide = CTA. Drive action, create urgency, or leave a lasting impression
6. The narrative arc must be cohesive. Each slide should make the viewer want to swipe to the next
7. Use the brand voice from the Brand Knowledge above
8. DO NOT use generic filler text. Every word should serve the story`
    } else if (isImageFlow) {
      // ════════════════════════════════════════════════════════════
      // IMAGE POST — Creative Concepts
      // ════════════════════════════════════════════════════════════
      const productImageNote = hasProductImages
        ? `\nCRITICAL: The user has uploaded REAL product images. Your image prompts MUST describe the EXACT same product — same color, same fabric, same design, same pattern. DO NOT invent different clothes or different colors. The uploaded product is the STAR of every concept.`
        : ''

      const imageFlowAnalysis = imageAnalysis
        ? `\n\nPRODUCT IMAGE ANALYSIS (from AI vision):
${imageAnalysis}
Use this analysis to write concepts that are SPECIFIC to this product. Reference the actual product type, style, colors, and mood.`
        : ''

      systemPrompt += `
### PILLAR 3 — VISUAL CONCEPTS (Image Post Ideas)
Generate 3 creative image post concepts. Each should describe a distinct visual approach to showcase the product/topic.${productImageNote}${imageFlowAnalysis}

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
    "lookOptions": ["3-4 look/style options that reflect the brand personality and aesthetic — e.g. 'Elegant & Polished', 'Casual & Effortless', 'Bold & Editorial'"],
    "outfitSuggestions": ["2-3 generic outfit style descriptions that match the brand's visual identity and tone — describe style categories like 'formal evening wear', 'casual streetwear', 'traditional ethnic wear' — NEVER mention specific product names, SKUs, or collection names from the brand"],
    "settingSuggestions": ["3-4 setting/environment options that match the brand mood and personality"]
  }
}

RULES:
1. Each concept = distinct approach: (1) Classic/safe, (2) Trendy/engaging, (3) Bold/creative
2. The product/clothing is the STAR of every image — it must be the focal point
${hasProductImages ? '3. The product from uploaded images must appear EXACTLY as-is — same color, same fabric, same pattern. NEVER change or substitute the product.' : '3. Use generic style descriptions inspired by the brand aesthetic — NEVER mention specific product names or collection names.'}
4. Settings and environments must match the brand mood and personality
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
      "videoPrompt": "Detailed video generation prompt (50-100 words). Describe: one continuous gimbal tracking shot, smooth seamless motion, subject posing or walking slowly, lighting, environment. Clothing resting naturally on the body, fabric settled and still, no wind, no fluttering dupatta. Calm steady gaze, relaxed natural expression. Real fashion film quality — shot on cinema camera, natural lighting, shallow depth of field. No abrupt cuts, no text, no watermarks.",
      "imagePrompt": ""
    }
  ],
  "appearanceSuggestions": {
    "genderOptions": ["Female", "Male"],
    "lookOptions": ["3-4 look/style options that reflect the brand personality and aesthetic — e.g. 'Elegant & Polished', 'Casual & Effortless', 'Bold & Editorial'"],
    "outfitSuggestions": ["2-3 generic outfit style descriptions that match the brand's visual identity and tone — describe style categories like 'formal evening wear', 'casual streetwear', 'traditional ethnic wear' — NEVER mention specific product names, SKUs, or collection names from the brand"],
    "settingSuggestions": ["3-4 setting/environment options that match the brand mood and personality"]
  }
}

RULES:
1. Each script = distinct approach: (1) Classic/safe, (2) Trendy/engaging, (3) Bold/creative
2. The video must showcase the garment's look, fit, and drape on the body. Keep fabric STILL and settled — NO wind, NO fluttering dupatta, NO flying scarves. Clothing should rest naturally without exaggerated motion
3. Video prompts MUST describe one continuous flowing shot — smooth gimbal tracking, NO abrupt cuts or jumps. Model should have calm steady gaze, relaxed natural expression — no rapid blinking or darting eyes
4. Outfit suggestions MUST be generic style descriptions (e.g. "elegant formal outfit", "casual chic ensemble") — NEVER mention specific product names, collection names, or SKUs from the brand documents
5. Settings must match the brand mood and personality — derive from brand elements and style direction
6. Aim for REAL fashion film quality — editorial photography, NOT AI-looking
7. Include music/audio direction in each description (e.g., "ambient lo-fi beat," "upbeat fashion runway track")
8. Short clips: 5-10 seconds suitable for ${platform} reels`
    }

    const userPrompt = `Create 3 ${isCarouselFlow ? `${slideCount}-slide carousel concepts` : isImageFlow ? 'image post concepts' : 'video script concepts'} for a ${platform} ${postType} about: ${topic}`

    // Carousel with 5-7 slides × 3 concepts needs 8192+ tokens to avoid truncation
    // (at 4096, jsonrepair silently fills in empty slideTexts)
    const tokenLimit = isCarouselFlow ? 8192 : 4096

    const raw = await callOpenRouter(systemPrompt, userPrompt, {
      temperature: 0.8,
      maxTokens: tokenLimit,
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
      ...(Array.isArray(s.slideImagePrompts) ? { slideImagePrompts: s.slideImagePrompts } : {}),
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
      { error: 'Failed to generate scripts' },
      { status: 500 },
    )
  }
}
