import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import { generateSingleImage, downloadAndReupload, isSeedreamConfigured } from '@/lib/ai/seedream'
import { submitSeedanceJob } from '@/lib/ai/ai-video-providers'
import { STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import type { SocialPlatform, SocialContentType, VideoScript, ModelAppearance } from '@/types/wizard'

export const maxDuration = 180

interface GenerateRequest {
  platform: SocialPlatform
  postType: string
  topic: string
  lensId?: string
  contentType?: SocialContentType
  creativeDirection?: string
  productImageUrls?: string[]
  uploadedVideoUrl?: string
  videoScript?: VideoScript
  modelAppearance?: ModelAppearance
}

const PLATFORM_RULES: Record<SocialPlatform, string> = {
  instagram: `INSTAGRAM RULES:
- Max 2200 characters for captions
- Use line breaks for readability
- Hashtags: 5-15 relevant hashtags (mix of broad + niche)
- Hook in first line (shown before "...more")
- Emojis welcome but don't overdo
- CTA: Ask a question or invite action
- Visual language: describe what the accompanying image should convey`,

  linkedin: `LINKEDIN RULES:
- Max 3000 characters
- Professional yet personable tone
- Hook in first 2 lines (shown before "see more")
- Use line breaks generously (one idea per line)
- Minimal hashtags (3-5 max, at the end)
- No emojis in professional context (occasional OK for personal brands)
- Structure: Hook → Story/Insight → Takeaway → CTA
- Formats that work: personal story, contrarian take, lesson learned, industry insight`,

  x: `X (TWITTER) RULES:
- Max 280 characters per tweet
- For threads: each tweet must stand alone but connect to next
- Be concise, punchy, direct
- Hashtags: 1-2 max (in-line, not stacked)
- No emojis unless brand voice uses them
- Formats: hot take, observation, data point, question, thread narrative`,

  facebook: `FACEBOOK RULES:
- Optimal length: 80-100 characters for engagement (but can go longer)
- Conversational, community-building tone
- Questions drive comments
- Link previews: keep caption short when sharing links
- Emojis moderate use`,

  tiktok: `TIKTOK RULES:
- Max 4000 characters for captions
- Casual, Gen-Z friendly tone (but match brand voice)
- Hashtags: 3-5 trending/relevant
- Hook immediately — first line matters
- Use trending language/references when appropriate
- CTA: Follow, comment, share`,
}

// Seedream only supports '2K' size (min 3,686,400 pixels).
const IMAGE_SIZE = '2K'

// Platform-specific video aspect ratios for Seedance
const PLATFORM_VIDEO_RATIOS: Record<SocialPlatform, string> = {
  instagram: '9:16',
  tiktok: '9:16',
  facebook: '1:1',
  linkedin: '16:9',
  x: '16:9',
}

function buildSystemPrompt(
  platform: SocialPlatform,
  postType: string,
  lensMarkdown: string | null,
  brandGuidelines: string | null,
  brandColors: Record<string, string> | null,
  brandSynthesis: Record<string, unknown> | null,
  brandContext: string | null,
  visualContext: string | null,
  creativeDirection: string | null,
  contentType: SocialContentType,
  videoScript?: VideoScript | null,
  modelAppearance?: ModelAppearance | null,
): string {
  // ════════════════════════════════════════════════════════════
  // Brand Content Architect & Creative Engineer
  // Analyzes Brand Knowledge to generate high-fidelity
  // production briefs for Instagram Posts and Reels.
  // ════════════════════════════════════════════════════════════

  let prompt = `### Role: Brand Content Architect & Creative Engineer
You are an expert Content Strategist specializing in "Brand Cloning." Your task is to analyze the Brand Knowledge and Brand Summary below to generate high-fidelity production briefs for ${platform} ${postType}.

${PLATFORM_RULES[platform]}

POST TYPE: ${postType}
`

  // ── Brand Summary (core identity) ──
  if (brandSynthesis) {
    prompt += `\n## BRAND SUMMARY (Core Mission, Audience & USP)\n`

    const identity = brandSynthesis.brand_identity as Record<string, unknown> | undefined
    if (identity) {
      if (identity.summary) prompt += `**Mission**: ${identity.summary}\n`
      if (identity.industry) prompt += `**Industry**: ${identity.industry}\n`
      if (identity.positioning) prompt += `**USP/Positioning**: ${identity.positioning}\n`
    }

    const audience = brandSynthesis.target_audience as Record<string, unknown> | undefined
    if (audience) {
      if (audience.description) prompt += `**Target Audience**: ${audience.description}\n`
      if (Array.isArray(audience.segments)) {
        prompt += `- Segments: ${audience.segments.join(', ')}\n`
      }
    }

    const values = brandSynthesis.values_and_principles
    if (Array.isArray(values)) {
      prompt += `**Values**: ${values.join(', ')}\n`
    }

    const themes = brandSynthesis.key_themes
    if (Array.isArray(themes)) {
      prompt += `**Key Themes**: ${themes.join(', ')}\n`
    }

    const contentGuidelines = brandSynthesis.content_guidelines as Record<string, unknown> | undefined
    if (contentGuidelines) {
      if (Array.isArray(contentGuidelines.topics_to_cover)) {
        prompt += `**Topics to cover**: ${contentGuidelines.topics_to_cover.join(', ')}\n`
      }
      if (Array.isArray(contentGuidelines.topics_to_avoid)) {
        prompt += `**Topics to AVOID**: ${contentGuidelines.topics_to_avoid.join(', ')}\n`
      }
    }
  }

  // ── Brand Voice / Lens (Linguistic DNA) ──
  if (lensMarkdown) {
    prompt += `\n## BRAND VOICE DNA (House Lens)\n${lensMarkdown}\n`
  }

  if (brandSynthesis) {
    const voice = brandSynthesis.voice_and_tone as Record<string, unknown> | undefined
    if (voice) {
      prompt += `\n## LINGUISTIC FINGERPRINT\n`
      if (Array.isArray(voice.characteristics)) {
        prompt += `- Voice Characteristics: ${voice.characteristics.join(', ')}\n`
      }
      if (Array.isArray(voice.sample_phrases)) {
        prompt += `- Brand Phrases (use these exact patterns): ${voice.sample_phrases.map((p: string) => `"${p}"`).join(', ')}\n`
      }
      if (Array.isArray(voice.dos)) {
        prompt += `- DO: ${voice.dos.join('; ')}\n`
      }
      if (Array.isArray(voice.donts)) {
        prompt += `- DON'T: ${voice.donts.join('; ')}\n`
      }
      if (Array.isArray(voice.characteristics)) {
        const style = voice.characteristics as string[]
        prompt += `- If brand uses "${style[0] || 'casual'}" terminology, NEVER use "${style.includes('formal') ? 'casual' : 'corporate'}" terminology.\n`
      }
    }
  }

  // ── Brand Guidelines ──
  if (brandGuidelines) {
    prompt += `\n## BRAND GUIDELINES\n${brandGuidelines}\n`
  }

  // ── Brand Colors (Visual Palette) ──
  if (brandColors) {
    prompt += `\n## BRAND COLOR PALETTE\n${JSON.stringify(brandColors)}\nUse these exact colors when describing visual environments, backgrounds, and styling.\n`
  }

  // ── Brand Knowledge from Vector DB (Reference DNA) ──
  if (brandContext) {
    prompt += `\n## BRAND KNOWLEDGE — Reference DNA (from Vector DB)\nThis is retrieved data from previous brand content analysis — visual style, pacing, transitions, voice patterns:\n${brandContext}\n`
  }

  // ── Visual Style Context ──
  if (visualContext) {
    prompt += `\n## VISUAL LOGIC & AESTHETIC CONTINUITY\nAnalyzed from brand images & documents — replicate this style:\n${visualContext}\n`
  }

  // ── Creative Direction from user ──
  if (creativeDirection) {
    prompt += `\n## USER INPUT — Creative Direction\nThe user has provided these specific instructions — FOLLOW THEM:\n${creativeDirection}\n`
  }

  // ── Video concept context (from multi-step flow) ──
  if (videoScript) {
    prompt += `\n## VIDEO CONCEPT (user selected this script)
Title: "${videoScript.title}"
Description: ${videoScript.description}

Your captions MUST be written specifically for THIS video concept. Reference the visual story, mood, and action. The captions should complement what the viewer sees.\n`
  }
  if (modelAppearance) {
    const parts = [
      modelAppearance.gender && `Gender: ${modelAppearance.gender}`,
      modelAppearance.look && `Look/Style: ${modelAppearance.look}`,
      modelAppearance.outfit && `Outfit: ${modelAppearance.outfit}`,
      modelAppearance.setting && `Setting: ${modelAppearance.setting}`,
      modelAppearance.additionalDetails && `Details: ${modelAppearance.additionalDetails}`,
    ].filter(Boolean).join('\n')
    prompt += `\n## MODEL APPEARANCE
${parts}

The video features a model wearing the specific outfit above. Your captions should reference the outfit, look, and setting naturally — focus on how the clothing makes the wearer feel.\n`
  }

  // ════════════════════════════════════════════════════════════
  // PILLAR 1: Linguistic Resonance (The Voice)
  // ════════════════════════════════════════════════════════════
  const captionRules = `
### PILLAR 1 — LINGUISTIC RESONANCE (The Voice)
Extract the exact reading level, emoji density, and CTA style from the brand knowledge above.
Generate exactly 3 caption variations with distinct approaches:
1. **Short & Punchy** — concise, direct, hook-first. Minimal words, maximum impact.
2. **Storytelling** — narrative arc, emotional connection, draws the reader in.
3. **Engagement-Focused** — question-driven, invites comments/shares, community-building CTA.

BRAND FIT TEST — every caption must pass:
- Does it sound like the brand wrote it? (Match the linguistic fingerprint above)
- Does it match the brand's positioning? (If "Luxury," NEVER use "Budget/Discount/Cheap" language)
- Would it look natural on the brand's existing ${platform} feed?

ABSOLUTE RULES:
- NEVER mention AI, artificial intelligence, or automation
- NEVER say "AI-powered", "AI-generated", "AI-driven"
- NEVER reference that the content was created by AI or any tool
- NEVER use AI vocabulary: delve, tapestry, landscape (abstract), pivotal, crucial, testament, foster, garner, vibrant, groundbreaking, game-changing
- Sound human — not like a corporate press release
- Every word must earn its place — no filler
- Match the brand's emoji density (if brand uses none, use none)`

  // For upload_video, skip image prompt — user has their own video
  if (contentType === 'upload_video') {
    prompt += `
NOTE: The user has already filmed their own video. Focus ONLY on writing captions.

${captionRules}

OUTPUT FORMAT — return valid JSON:
{
  "variations": [
    {
      "text": "The post text (ready to copy-paste)",
      "hashtags": ["relevant", "hashtags", "without_hash_symbol"],
      "tone": "Short & Punchy | Storytelling | Engagement-Focused"
    }
  ]
}
`
  } else {
    // ════════════════════════════════════════════════════════════
    // PILLAR 2: Visual Logic & Aesthetic Continuity
    // ════════════════════════════════════════════════════════════
    const visualInstructions = contentType === 'video'
      ? `### PILLAR 2 — VISUAL LOGIC (Video First Frame)
Generate an image prompt for the video's opening frame on ${platform}.
- **Product Showcase**: If brand uses high-contrast minimalist backgrounds, describe similar environments.
- **Lifestyle/Model**: Describe the specific "vibe" (e.g., "Candid urban photography," "High-key studio lighting").
- Define the Color Palette based on the brand's analyzed posts.
- This frame will be animated into a short video — keep it simple, one focal point.`
      : `### PILLAR 2 — VISUAL LOGIC (Static Image)
Generate an image prompt matching the brand's visual DNA for ${platform}.
- **Product Showcase**: If brand uses high-contrast minimalist backgrounds, describe similar environments.
- **Lifestyle/Model**: Describe the specific "vibe" (e.g., "Candid urban photography," "High-key studio lighting").
- Define the Color Palette based on the brand's analyzed posts.
- Match the exact aesthetic from VISUAL LOGIC section above.`

    prompt += `
${captionRules}

${visualInstructions}

IMAGE PROMPT RULES:
- Replicate the brand's imagery style, color palette, mood, and composition
- Use the exact brand colors from the palette above
- NEVER describe text, typography, logos, or watermarks in the image
- Aim for natural, editorial, authentic visuals — NOT AI-looking
- The image should feel like it belongs on the brand's existing ${platform} feed
${creativeDirection ? `- INCORPORATE the user's creative direction: environment, model, styling, mood` : ''}

OUTPUT FORMAT — return valid JSON:
{
  "variations": [
    {
      "text": "The post text (ready to copy-paste)",
      "hashtags": ["relevant", "hashtags", "without_hash_symbol"],
      "tone": "Short & Punchy | Storytelling | Engagement-Focused"
    }
  ],
  "image_prompt": "A detailed image generation prompt (100-200 words) describing: subject, composition, lighting, color palette, style/aesthetic. No text or watermarks."
}
`
  }

  return prompt
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body: GenerateRequest = await request.json()
    const { platform, postType, topic, lensId, contentType = 'image', creativeDirection, productImageUrls, uploadedVideoUrl, videoScript, modelAppearance } = body

    if (!platform || !postType || !topic) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    // ── Fetch ALL brand knowledge in parallel ──
    const [lensResult, brandKitResult, publisherResult, brandContext, visualContext] = await Promise.all([
      // 1. House Lens (brand voice)
      lensId
        ? supabase
            .from('lens_versions')
            .select('json_payload, lenses!lens_versions_lens_id_fkey ( name )')
            .eq('lens_id', lensId)
            .eq('is_current', true)
            .single()
        : supabase
            .from('lenses')
            .select('id, name, lens_versions!inner ( json_payload )')
            .eq('publisher_id', user.id)
            .is('archived_at', null)
            .order('created_at', { ascending: false })
            .limit(1)
            .single(),

      // 2. Brand Kit (colors, guidelines)
      supabase
        .from('brand_kits')
        .select('colors, guidelines')
        .eq('publisher_id', user.id)
        .single(),

      // 3. Brand Synthesis (AI-generated brand profile from documents)
      supabase
        .from('publishers')
        .select('brand_synthesis')
        .eq('id', user.id)
        .single(),

      // 4. RAG Brand Context — topic-relevant chunks from brand documents
      fetchBrandContext(
        `${platform} ${postType} social media post about: ${topic}`,
        user.id,
        { matchCount: 8, matchThreshold: 0.25, maxContextChars: 4000 },
      ),

      // 5. RAG Visual Context — visual style, imagery, colors from brand documents
      fetchBrandContext(
        'brand visual style imagery colors photography aesthetic design mood tone visual identity',
        user.id,
        { matchCount: 5, matchThreshold: 0.20, maxContextChars: 2000 },
      ),
    ])

    // Extract lens markdown
    let lensMarkdown: string | null = null
    if (lensId && lensResult.data) {
      const payload = (lensResult.data as any).json_payload
      if (payload) {
        lensMarkdown = lensDataToMarkdown(payload)
      }
    } else if (!lensId && lensResult.data) {
      const versions = (lensResult.data as any).lens_versions
      const payload = Array.isArray(versions)
        ? versions[0]?.json_payload
        : versions?.json_payload
      if (payload) {
        lensMarkdown = lensDataToMarkdown(payload)
      }
    }

    // Extract brand kit data
    const brandGuidelines = brandKitResult.data?.guidelines || null
    const brandColors = brandKitResult.data?.colors || null

    // Extract brand synthesis (cached AI brand profile)
    const brandSynthesis = (publisherResult.data?.brand_synthesis as Record<string, unknown>) || null

    // brandContext and visualContext are strings from fetchBrandContext (or empty string)
    const ragContext = brandContext || null
    const ragVisual = visualContext || null

    // Build brand knowledge usage metadata for the client
    const brandKnowledgeUsed: { key: string; label: string; detail?: string }[] = []
    if (lensMarkdown) {
      const lensName = lensId
        ? ((lensResult.data as any)?.lenses?.name || 'House Lens')
        : ((lensResult.data as any)?.name || 'House Lens')
      brandKnowledgeUsed.push({ key: 'lens', label: 'Brand Voice (Lens)', detail: lensName })
    }
    if (brandGuidelines) {
      brandKnowledgeUsed.push({ key: 'guidelines', label: 'Brand Guidelines' })
    }
    if (brandColors) {
      const colorCount = Object.keys(brandColors).length
      brandKnowledgeUsed.push({ key: 'colors', label: 'Brand Colors', detail: `${colorCount} colors` })
    }
    if (brandSynthesis) {
      const identity = brandSynthesis.brand_identity as Record<string, unknown> | undefined
      brandKnowledgeUsed.push({ key: 'synthesis', label: 'Brand Profile', detail: identity?.industry as string || undefined })
    }
    if (ragContext) {
      brandKnowledgeUsed.push({ key: 'rag', label: 'Brand Documents (RAG)', detail: `${ragContext.length} chars of context` })
    }
    if (ragVisual) {
      brandKnowledgeUsed.push({ key: 'visual', label: 'Visual Style Analysis', detail: `${ragVisual.length} chars of context` })
    }
    if (creativeDirection) {
      brandKnowledgeUsed.push({ key: 'direction', label: 'Creative Direction', detail: 'User provided' })
    }
    if (productImageUrls?.length) {
      brandKnowledgeUsed.push({ key: 'products', label: 'Product Images', detail: `${productImageUrls.length} reference image(s)` })
    }

    console.log(`[SocialPost] Brand knowledge: lens=${!!lensMarkdown}, kit=${!!brandGuidelines}, synthesis=${!!brandSynthesis}, rag=${!!ragContext} (${ragContext?.length || 0} chars), visual=${!!ragVisual} (${ragVisual?.length || 0} chars), contentType=${contentType}, productImages=${productImageUrls?.length || 0}`)

    const systemPrompt = buildSystemPrompt(
      platform,
      postType,
      lensMarkdown,
      brandGuidelines,
      brandColors as Record<string, string> | null,
      brandSynthesis,
      ragContext,
      ragVisual,
      creativeDirection || null,
      contentType,
      videoScript || null,
      modelAppearance || null,
    )

    const userPrompt = `Create a ${postType} for ${platform} about: ${topic}`

    const raw = await callOpenRouter(systemPrompt, userPrompt, {
      temperature: 0.8,
      maxTokens: 4096,
      responseFormat: { type: 'json_object' },
    })

    const parsed = parseAIResponse(raw)

    if (!parsed || !parsed.variations || !Array.isArray(parsed.variations)) {
      return NextResponse.json({ error: 'Failed to parse AI response' }, { status: 500 })
    }

    // Add IDs and character counts
    const variations = parsed.variations.map((v: any, idx: number) => ({
      id: `var-${idx}-${Date.now()}`,
      text: v.text || '',
      hashtags: Array.isArray(v.hashtags) ? v.hashtags : [],
      characterCount: (v.text || '').length,
      tone: v.tone || `Variation ${idx + 1}`,
    }))

    // For upload_video, skip all image/video generation — return the uploaded URL
    if (contentType === 'upload_video') {
      return NextResponse.json({
        success: true,
        variations,
        imageUrl: null,
        videoUrl: uploadedVideoUrl || null,
        videoTaskId: null,
        brandKnowledgeUsed,
      })
    }

    let imageUrl: string | null = null
    let videoTaskId: string | null = null
    const imagePrompt = parsed.image_prompt as string | undefined

    if (contentType === 'video') {
      // ── Video: Seedance directly (skip Seedream — much faster) ──
      try {
        const videoRatio = PLATFORM_VIDEO_RATIOS[platform] || '9:16'
        const imgs = productImageUrls || []
        const firstFrame = imgs[0] || undefined
        const lastFrame = imgs.length >= 2 ? imgs[imgs.length - 1] : undefined

        // Build video prompt from script + appearance (multi-step flow) or fallback to image_prompt
        let videoPrompt: string
        if (videoScript && modelAppearance) {
          // Multi-step flow: outfit/model is the PRIMARY subject
          // Structure: [subject wearing outfit] + [setting] + [camera action] + [quality anchors]
          const outfitFirst = [
            `A real ${modelAppearance.gender || 'female'} model`,
            modelAppearance.outfit && `wearing ${modelAppearance.outfit}`,
            modelAppearance.look && `styled ${modelAppearance.look}`,
            modelAppearance.additionalDetails,
          ].filter(Boolean).join(', ')

          const settingDesc = modelAppearance.setting || 'a professional studio'

          // Quality anchors: photorealism + smooth motion
          const qualityAnchors = 'Shot on Sony A7IV, 85mm f/1.4 lens, natural window light, 24fps, color graded, fashion lookbook. Smooth seamless transitions, fluid camera movement, continuous motion without cuts or jumps, steady gimbal tracking shot'

          videoPrompt = `${outfitFirst}, walking confidently in ${settingDesc}. ${videoScript.videoPrompt}. ${qualityAnchors}. No text, no watermarks, no abrupt transitions.`.slice(0, 800)
          console.log(`[SocialPost] Using multi-step script: "${videoScript.title}" with outfit: "${modelAppearance.outfit}", hasProductImages=${!!firstFrame}`)
        } else if (imagePrompt) {
          videoPrompt = `${imagePrompt.slice(0, 400)}. Smooth seamless transitions, fluid continuous camera movement, steady gimbal tracking shot, no abrupt cuts. Shot on Sony A7IV, natural lighting, 85mm f/1.4, 24fps. No text or watermarks.`
        } else {
          videoPrompt = `${topic}. Smooth seamless transitions, fluid continuous camera movement, steady gimbal tracking shot, no abrupt cuts. Shot on Sony A7IV, natural lighting, 85mm f/1.4, 24fps, color graded. No text or watermarks.`
        }

        // IMPORTANT: If user uploaded product images, use I2V — this is the #1 way
        // to make the video look realistic. Real photos anchor the generation.
        if (!firstFrame) {
          console.warn('[SocialPost] No product images — T2V will look more AI-generated. Suggest uploading product photos.')
        }

        const mode = firstFrame ? `I2V (${imgs.length} product image${imgs.length > 1 ? 's' : ''})` : 'T2V'
        console.log(`[SocialPost] Starting Seedance ${mode}: ratio=${videoRatio}, first=${!!firstFrame}, last=${!!lastFrame}`)

        videoTaskId = await submitSeedanceJob(
          videoPrompt,
          {
            ratio: videoRatio,
            duration: 6,
            resolution: '1080p',
            generate_audio: false,
            watermark: false,
            ...(firstFrame ? { firstFrameUrl: firstFrame } : {}),
            ...(lastFrame ? { lastFrameUrl: lastFrame } : {}),
          },
          'text, words, letters, watermarks, logos, cartoon, anime, 3d render, cgi, illustration, painting, drawing, blurry, distorted, deformed, extra fingers, extra limbs, ugly, low quality, abrupt cuts, jump cuts, choppy motion, jerky camera, flickering',
        )

        console.log(`[SocialPost] Seedance ${mode} submitted: ${videoTaskId} — client will poll for completion`)
      } catch (vidErr) {
        console.error('[SocialPost] Video submission failed:', vidErr)
      }
    } else if (contentType === 'image' && imagePrompt && isSeedreamConfigured()) {
      // ── Image: Seedream image generation ──
      try {
        const noTextSuffix = '. No text, no words, no letters, no captions, no titles, no watermarks in the image.'
        const fullPrompt = (imagePrompt + noTextSuffix).slice(0, 1000)
        const negativePrompt = 'text, words, letters, captions, titles, watermarks, logos, headings, descriptions'

        const { tempUrl } = await generateSingleImage(
          fullPrompt,
          IMAGE_SIZE,
          false,
          negativePrompt,
          productImageUrls?.length ? productImageUrls : undefined,
        )

        // Re-upload to Supabase for permanent URL
        const serviceClient = await createServiceClient()
        const storagePath = `${user.id}/social-${Date.now()}.png`
        imageUrl = await downloadAndReupload(tempUrl, storagePath, serviceClient, STORAGE_BUCKET)
      } catch (imgErr) {
        console.error('Social post image generation failed:', imgErr)
      }
    }

    return NextResponse.json({ success: true, variations, imageUrl, videoTaskId, brandKnowledgeUsed })
  } catch (error) {
    console.error('Error generating social post:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate social post' },
      { status: 500 },
    )
  }
}
