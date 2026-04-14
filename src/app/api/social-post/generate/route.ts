import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import type { LensData } from '@/components/lens/StructuredLensEditor'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import { generateSingleImage, downloadAndReupload, isSeedreamConfigured } from '@/lib/ai/seedream'
import { submitSeedanceJob } from '@/lib/ai/ai-video-providers'
import { STORAGE_BUCKET, isAllowedImageHost } from '@/lib/ai/ai-image-models'
import type { SocialPlatform, SocialContentType, VideoScript, ModelAppearance } from '@/types/wizard'

export const maxDuration = 300

const MAX_TOPIC_LENGTH = 1000
const MAX_DIRECTION_LENGTH = 2000

/** Minimal type for figma_template_layers rows used in carousel generation */
interface TemplateLayerRow {
  layer_key: string
  name: string
  layer_type: string
  input_name: string | null
  font_size: number | null
}

/** Supabase lens query result shape */
interface LensWithVersions {
  id: string
  name: string
  lens_versions: { id: string; json_payload: Record<string, unknown> }[] | { id: string; json_payload: Record<string, unknown> }
}

/** Supabase lens version query result shape */
interface LensVersionResult {
  json_payload: Record<string, unknown>
  lenses: { name: string } | null
}

interface GenerateRequest {
  platform: SocialPlatform
  postType: string
  topic: string
  lensId?: string
  contentType?: SocialContentType
  creativeDirection?: string
  productImageUrls?: string[]
  videoScript?: VideoScript
  modelAppearance?: ModelAppearance
  templateId?: string
  slideCount?: number
  carouselImageMode?: 'direct' | 'ai'
  carouselTextMode?: 'no_text' | 'with_text'
}

const PLATFORM_RULES: Partial<Record<SocialPlatform, string>> = {
  instagram: `INSTAGRAM RULES:
- Max 2200 characters for captions
- Use line breaks for readability
- Hashtags: 5-15 relevant hashtags (mix of broad + niche)
- Hook in first line (shown before "...more")
- Emojis welcome but don't overdo
- CTA: Ask a question or invite action
- Visual language: describe what the accompanying image should convey`,
}

// Seedream only supports '2K' size (min 3,686,400 pixels).
const IMAGE_SIZE = '2K'

// Platform-specific video aspect ratios for Seedance
const PLATFORM_VIDEO_RATIOS: Partial<Record<SocialPlatform, string>> = {
  instagram: '9:16',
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
  recreationContext: string | null,
  creativeDirection: string | null,
  contentType: SocialContentType,
  videoScript?: VideoScript | null,
  modelAppearance?: ModelAppearance | null,
  hasProductImages?: boolean,
): string {
  // ════════════════════════════════════════════════════════════
  // Brand Content Architect & Creative Engineer
  // Analyzes Brand Knowledge to generate high-fidelity
  // production briefs for Instagram Posts and Reels.
  // ════════════════════════════════════════════════════════════

  let prompt = `### Role: Brand Content Architect & Creative Engineer
You are an expert Content Strategist specializing in "Brand Cloning." Your task is to analyze the Brand Knowledge and Brand Summary below to generate high-fidelity production briefs for ${platform} ${postType}.

${PLATFORM_RULES[platform] || `${platform.toUpperCase()} post`}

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
      if (Array.isArray(voice.characteristics) && voice.characteristics.length > 0) {
        prompt += `- Voice style: ${(voice.characteristics as string[]).join(', ')}. Match this tone exactly.\n`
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

  // ── Recreation Prompts (Brand Visual DNA) ──
  if (recreationContext) {
    prompt += `\n## REFERENCE STYLE PROMPTS — Brand Visual DNA
The following are PROVEN image/video generation prompts extracted from the brand's actual content.
These represent the brand's visual language as ready-to-use generation prompts.

${recreationContext}

CRITICAL INSTRUCTIONS FOR IMAGE_PROMPT:
1. Your image_prompt MUST use these reference prompts as the PRIMARY STYLE SOURCE
2. Match the same aesthetic: lighting, composition style, color palette, mood
3. Adapt the subject matter to the current topic, but KEEP the visual style identical
4. If multiple recreation prompts exist, blend the common style elements
`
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

  {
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

    // When user uploaded product images, tell AI to describe the EXACT product
    const productImageRule = hasProductImages
      ? `\n\nCRITICAL — PRODUCT REFERENCE IMAGES UPLOADED:
The user has uploaded reference images of their ACTUAL product/clothing. The image prompt MUST:
- Describe the EXACT same product shown in the reference images — same color, same fabric, same design, same style
- DO NOT invent different clothes, different colors, or different products
- The reference images ARE the product — your prompt must describe THAT specific item being worn/displayed
- Focus on the setting, lighting, model pose, and composition — but the PRODUCT must match the uploaded images exactly
- Example: If reference shows a red silk dupatta, describe "red silk dupatta" not "blue chiffon scarf"`
      : ''

    prompt += `
${captionRules}

${visualInstructions}${productImageRule}

IMAGE PROMPT RULES:
- Replicate the brand's imagery style, color palette, mood, and composition
- Use the exact brand colors from the palette above
- NEVER describe text, typography, logos, or watermarks in the image
- Aim for natural, editorial, authentic visuals — NOT AI-looking
- The image should feel like it belongs on the brand's existing ${platform} feed
${hasProductImages ? `- MATCH THE EXACT PRODUCT from the uploaded reference images — same garment, same color, same fabric, same design. Do NOT change or substitute the product.` : ''}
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
    const { platform, postType, topic, lensId, contentType = 'image', creativeDirection, productImageUrls, videoScript, modelAppearance, templateId, slideCount = 5, carouselImageMode = 'direct', carouselTextMode = 'no_text' } = body

    if (!platform || !postType || !topic) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    // Input length validation (prevent cost amplification via massive prompts)
    if (topic.length > MAX_TOPIC_LENGTH) {
      return NextResponse.json({ error: `Topic too long (max ${MAX_TOPIC_LENGTH} chars)` }, { status: 400 })
    }
    if (creativeDirection && creativeDirection.length > MAX_DIRECTION_LENGTH) {
      return NextResponse.json({ error: `Creative direction too long (max ${MAX_DIRECTION_LENGTH} chars)` }, { status: 400 })
    }

    // SSRF prevention: validate all product image URLs against allowlist
    if (productImageUrls?.length) {
      for (const url of productImageUrls) {
        if (!isAllowedImageHost(url)) {
          return NextResponse.json({ error: 'Product image URLs must be uploaded through the platform' }, { status: 400 })
        }
      }
    }

    // ── CAROUSEL FAST PATH — skip AI caption generation, just create DB rows ──
    if (contentType === 'carousel' && videoScript) {
      try {
        const serviceClient = await createServiceClient()
        const hasTemplate = !!templateId
        const slideTexts: { headline: string; body: string }[] = videoScript.slideTexts ?? []

        // Fetch template (if selected) + user's lens/format in parallel
        const [tplResult, layersResult, userLens, graphicFormat] = await Promise.all([
          hasTemplate
            ? serviceClient.from('figma_templates').select('id, name, width, height').eq('id', templateId).or(`publisher_id.eq.${user.id},publisher_id.eq.00000000-0000-0000-0000-000000000000`).single()
            : Promise.resolve({ data: null, error: null }),
          hasTemplate
            ? serviceClient.from('figma_template_layers').select('layer_key, name, layer_type, input_name, font_size').eq('template_id', templateId).order('layer_order', { ascending: true })
            : Promise.resolve({ data: [], error: null }),
          serviceClient
            .from('lenses')
            .select('id, lens_versions!inner ( id )')
            .eq('publisher_id', user.id)
            .is('archived_at', null)
            .order('created_at', { ascending: false })
            .limit(1)
            .single(),
          serviceClient
            .from('format_specs')
            .select('id')
            .eq('format', 'graphic')
            .eq('is_active', true)
            .limit(1)
            .single(),
        ])

        let tpl = tplResult.data
        let layers = (layersResult.data as TemplateLayerRow[] | null) ?? []

        // Fallback: try system_templates / system_template_layers if not in figma_templates
        if (hasTemplate && !tpl) {
          const [sysTpl, sysLayers] = await Promise.all([
            serviceClient.from('system_templates').select('id, name, width, height').eq('id', templateId).single(),
            serviceClient.from('system_template_layers').select('layer_key, name, layer_type, input_name, font_size').eq('template_id', templateId).order('layer_order', { ascending: true }),
          ])
          if (sysTpl.data) {
            tpl = sysTpl.data
            layers = (sysLayers.data as TemplateLayerRow[] | null) ?? []
          }
        }

        const textLayers = layers.filter(l => l.layer_type === 'text')
        const imageLayers = layers.filter(l => l.layer_type === 'image')

        // Semantic matching for text layers (when template exists)
        // Priority: exact match on input_name → exact match on layer_key/name → contains match → fallback to position
        let headlineLayer: TemplateLayerRow | null = null
        let bodyLayer: TemplateLayerRow | null = null
        if (hasTemplate && textLayers.length > 0) {
          const headlineAliases = ['headline', 'title', 'heading', 'maintext', 'slidetitle']
          const bodyAliases = ['body', 'bodytext', 'copy', 'paragraph', 'subheadline', 'subtitle', 'subheading', 'description', 'subtext', 'content', 'text']
          function findLayerByRole(layerList: TemplateLayerRow[], aliases: string[]): TemplateLayerRow | null {
            // Pass 1: exact match on input_name
            for (const layer of layerList) {
              const inputName = (layer.input_name || '').toLowerCase().replace(/[_\s-]/g, '')
              if (inputName && aliases.some(a => a === inputName)) return layer
            }
            // Pass 2: exact match on layer_key or name
            for (const layer of layerList) {
              const name = (layer.layer_key || layer.name || '').toLowerCase().replace(/[_\s-]/g, '')
              if (aliases.some(a => a === name)) return layer
            }
            // Pass 3: contains match (e.g. "headline_text" contains "headline")
            for (const layer of layerList) {
              const combined = `${layer.input_name || ''} ${layer.layer_key || ''} ${layer.name || ''}`.toLowerCase().replace(/[_\s-]/g, '')
              if (aliases.some(a => combined.includes(a))) return layer
            }
            return null
          }
          headlineLayer = findLayerByRole(textLayers, headlineAliases) || textLayers[0]
          // For body, exclude the headline layer from candidates
          const bodyCandidates = textLayers.filter(l => l !== headlineLayer)
          bodyLayer = findLayerByRole(bodyCandidates, bodyAliases) || bodyCandidates[0] || null
        }

        // Slide images:
        // - When user uploaded product photos → use them as REFERENCE images for Seedream AI
        //   to generate new, unique images per slide that match the slide concept + brand style.
        // - When no product photos → AI-generate via Seedream (no reference).
        const hasProducts = !!productImageUrls?.length
        let aiImageUrls: string[] = []

        // Fetch brand visual context for image generation prompts (lightweight — runs in parallel)
        let brandVisualHint = ''
        if (isSeedreamConfigured()) {
          try {
            const [brandKitData, visualCtx] = await Promise.all([
              serviceClient.from('brand_kits').select('colors, guidelines').eq('publisher_id', user.id).single(),
              fetchBrandContext(
                'brand visual style imagery colors photography aesthetic design mood tone',
                user.id,
                { matchCount: 3, matchThreshold: 0.20, maxContextChars: 800 },
              ),
            ])
            const parts: string[] = []
            if (brandKitData.data?.guidelines) parts.push(String(brandKitData.data.guidelines).slice(0, 200))
            if (visualCtx) parts.push(visualCtx.slice(0, 300))
            brandVisualHint = parts.join('. ').slice(0, 400)
          } catch {
            // Non-critical — proceed without brand visual context
          }
        }

        if (hasProducts && isSeedreamConfigured()) {
          // Use uploaded photos as REFERENCE for AI to generate new, slide-specific images
          try {
            const conceptDesc = videoScript.description || topic
            const perSlidePrompts: string[] = videoScript.slideImagePrompts || []
            const negPrompt = 'text, words, letters, captions, titles, watermarks, logos, headings, bad hands, extra fingers, deformed hands, mutated hands, wrong anatomy'

            const batchSize = 3
            for (let batch = 0; batch < slideCount; batch += batchSize) {
              const batchIndices = Array.from({ length: Math.min(batchSize, slideCount - batch) }, (_, j) => batch + j)
              const batchResults = await Promise.all(
                batchIndices.map(async (slideIdx) => {
                  // Cycle through uploaded product photos as reference
                  const refUrl = productImageUrls![slideIdx % productImageUrls!.length]
                  const perSlidePrompt = perSlidePrompts[slideIdx]
                  const slidePrompt = perSlidePrompt
                    ? `${perSlidePrompt}. ${brandVisualHint ? `Brand style: ${brandVisualHint}.` : ''} Professional product photography, editorial quality, unique composition for slide ${slideIdx + 1}. No text, no words, no letters, no watermarks.`.slice(0, 1200)
                    : `${conceptDesc}. Slide ${slideIdx + 1} of ${slideCount}, unique angle and creative composition inspired by the reference product. ${brandVisualHint ? `Brand aesthetic: ${brandVisualHint}.` : ''} Professional editorial photography, premium lighting, clean background. No text, no words, no letters, no watermarks.`.slice(0, 1200)
                  try {
                    const { tempUrl } = await generateSingleImage(
                      slidePrompt,
                      IMAGE_SIZE,
                      false,
                      negPrompt,
                      [refUrl],
                    )
                    const storagePath = `${user.id}/carousel-slide-${Date.now()}-${slideIdx}.png`
                    return await downloadAndReupload(tempUrl, storagePath, serviceClient, STORAGE_BUCKET)
                  } catch (imgErr) {
                    console.error(`[SocialPost] Carousel ref-image slide ${slideIdx + 1} failed:`, imgErr)
                    // Fallback: use the original product photo if AI generation fails
                    return refUrl
                  }
                })
              )
              aiImageUrls.push(...batchResults)
            }
            console.log(`[SocialPost] Generated ${aiImageUrls.filter(Boolean).length}/${slideCount} AI images with product references`)
          } catch (aiImgErr) {
            console.error('[SocialPost] AI carousel ref-image generation failed, falling back to product photos:', aiImgErr)
            // Fallback: use product photos directly if the entire batch fails
            aiImageUrls = Array.from({ length: slideCount }, (_, i) =>
              productImageUrls![i % productImageUrls!.length]
            )
          }
        } else if (hasProducts && !isSeedreamConfigured()) {
          // Seedream not configured — use product photos directly as fallback
          aiImageUrls = Array.from({ length: slideCount }, (_, i) =>
            productImageUrls![i % productImageUrls!.length]
          )
          console.log(`[SocialPost] Seedream not configured, using ${productImageUrls!.length} product photos directly`)
        } else if (carouselImageMode === 'ai' && isSeedreamConfigured()) {
          try {
            const conceptDesc = videoScript.description || topic
            const perSlidePrompts: string[] = videoScript.slideImagePrompts || []
            const negPrompt = 'text, words, letters, captions, titles, watermarks, logos, headings, mobile phone, smartphone, tablet, laptop, computer screen, device, tech gadget, bad hands, extra fingers, deformed hands, mutated hands, fused fingers, missing fingers, six fingers, wrong anatomy'

            const batchSize = 3
            for (let batch = 0; batch < slideCount; batch += batchSize) {
              const batchIndices = Array.from({ length: Math.min(batchSize, slideCount - batch) }, (_, j) => batch + j)
              const batchResults = await Promise.all(
                batchIndices.map(async (slideIdx) => {
                  const perSlidePrompt = perSlidePrompts[slideIdx]
                  const slidePrompt = perSlidePrompt
                    ? `${perSlidePrompt}. ${brandVisualHint ? `Brand style: ${brandVisualHint}.` : ''} Editorial quality, natural lighting, correct human anatomy. No text, no words, no letters, no watermarks.`.slice(0, 1200)
                    : `${conceptDesc}. Slide ${slideIdx + 1} of ${slideCount}, unique angle and composition. ${brandVisualHint ? `Brand aesthetic: ${brandVisualHint}.` : ''} Professional product photography, editorial quality, clean composition, natural lighting, correct human anatomy. No text, no words, no letters, no watermarks.`.slice(0, 1200)
                  try {
                    const { tempUrl } = await generateSingleImage(
                      slidePrompt,
                      IMAGE_SIZE,
                      false,
                      negPrompt,
                    )
                    const storagePath = `${user.id}/carousel-slide-${Date.now()}-${slideIdx}.png`
                    return await downloadAndReupload(tempUrl, storagePath, serviceClient, STORAGE_BUCKET)
                  } catch (imgErr) {
                    console.error(`[SocialPost] Carousel slide ${slideIdx + 1} image failed:`, imgErr)
                    return ''
                  }
                })
              )
              aiImageUrls.push(...batchResults)
            }
            console.log(`[SocialPost] Generated ${aiImageUrls.filter(Boolean).length}/${slideCount} AI carousel images`)
          } catch (aiImgErr) {
            console.error('[SocialPost] AI carousel image generation failed:', aiImgErr)
          }
        }

        // Build carousel slides
        const carouselSlides = Array.from({ length: slideCount }).map((_, i) => {
          const slideText = slideTexts[i] || { headline: '', body: '' }
          const content: Record<string, string> = {}
          const wordCounts: Record<string, number> = {}

          if (hasTemplate && headlineLayer) {
            const key = headlineLayer.input_name || headlineLayer.layer_key
            content[key] = slideText.headline
            wordCounts[key] = slideText.headline.split(/\s+/).filter(Boolean).length
          } else {
            // No template — use generic keys
            content['headline'] = slideText.headline
            content['body'] = slideText.body
            wordCounts['headline'] = slideText.headline.split(/\s+/).filter(Boolean).length
            wordCounts['body'] = slideText.body.split(/\s+/).filter(Boolean).length
          }
          if (hasTemplate && bodyLayer && bodyLayer !== headlineLayer) {
            const key = bodyLayer.input_name || bodyLayer.layer_key
            content[key] = slideText.body
            wordCounts[key] = slideText.body.split(/\s+/).filter(Boolean).length
          }

          // Assign images — product photos (direct) or AI-generated, already resolved in aiImageUrls
          let imageUrl: string | undefined
          if (aiImageUrls[i]) {
            imageUrl = aiImageUrls[i]
          }
          if (imageUrl) {
            // Always set generic keys for fallback matching in FigmaSlideDisplay
            content['image'] = imageUrl
            content['image_url'] = imageUrl
            // Also set per-layer input_name keys so template layers find their images
            if (hasTemplate) {
              for (const imgLayer of imageLayers) {
                if (imgLayer?.input_name) content[imgLayer.input_name] = imageUrl
              }
            }
          }

          return {
            position: i + 1,
            template_id: templateId || '',
            content,
            word_counts: wordCounts,
            image_url: imageUrl,
          }
        })

        // Build proper CarouselCopy
        const carouselCopy = {
          story_summary: videoScript.description || topic,
          slides: carouselSlides,
          figma_template_mode: hasTemplate,
        }

        // Build proper CarouselStructure matching the type
        const carouselStructure = {
          graphic_format: 'social_carousel',
          total_slides: slideCount,
          news_category: 'lifestyle' as const,
          tone: 'neutral' as const,
          slides: carouselSlides.map((s, i) => ({
            position: i + 1,
            slide_type: (i === 0 ? 'intro' : i === slideCount - 1 ? 'end_slide' : 'content') as 'intro' | 'content' | 'end_slide',
            template_id: templateId || '',
            content: s.content,
            requires_image: imageLayers.length > 0,
          })),
        }

        // Generated image URLs — from product images or AI-generated
        const generatedImageUrls: string[] = carouselSlides.map(s => s.image_url || '')

        const lensData = userLens.data as LensWithVersions | null
        const lensVersionId = lensData
          ? (Array.isArray(lensData.lens_versions) ? lensData.lens_versions[0]?.id : lensData.lens_versions?.id)
          : null
        const formatSpecId = graphicFormat.data?.id || null

        // Create run + content_output
        const { data: run, error: runError } = await serviceClient
          .from('runs')
          .insert({
            publisher_id: user.id,
            status: 'completed',
            ...(lensVersionId ? { lens_version_id: lensVersionId } : {}),
            ...(formatSpecId ? { format_spec_id: formatSpecId } : {}),
          })
          .select('id')
          .single()

        if (runError || !run) {
          console.error('[SocialPost] Failed to create run for carousel:', runError)
          return NextResponse.json({ error: 'Failed to create carousel run' }, { status: 500 })
        }

        const { error: contentError } = await serviceClient
          .from('content_outputs')
          .insert({
            run_id: run.id,
            carousel_structure: carouselStructure,
            carousel_copy: carouselCopy,
            generated_image_urls: generatedImageUrls,
            content: 'CAROUSEL_FORMAT',
            version_number: 1,
            is_current: true,
            status: 'final',
          })

        if (contentError) {
          console.error('[SocialPost] Failed to create carousel content_output:', contentError)
          return NextResponse.json({ error: 'Failed to save carousel data' }, { status: 500 })
        }

        console.log(`[SocialPost] Carousel created: runId=${run.id}, slides=${slideCount}, template=${tpl?.name || 'none'}, imageMode=${carouselImageMode}`)

        // Return immediately — no AI caption generation needed
        // Use the concept description as a simple caption
        const variations = [
          {
            id: `var-0-${Date.now()}`,
            text: videoScript.description || topic,
            hashtags: [],
            characterCount: (videoScript.description || topic).length,
            tone: 'Carousel Caption',
          },
        ]

        return NextResponse.json({
          success: true,
          variations,
          imageUrl: null,
          videoTaskId: null,
          brandKnowledgeUsed: [],
          carouselRunId: run.id,
          carouselCopy,
          carouselGeneratedImageUrls: generatedImageUrls,
        })
      } catch (carouselErr) {
        console.error('[SocialPost] Carousel creation failed:', carouselErr)
        return NextResponse.json(
          { error: carouselErr instanceof Error ? carouselErr.message : 'Carousel creation failed' },
          { status: 500 },
        )
      }
    }

    // ── Fetch ALL brand knowledge in parallel ──
    const [lensResult, brandKitResult, publisherResult, brandContext, visualContext, recreationContext] = await Promise.all([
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

      // 6. RAG Recreation Prompts — proven image/video generation prompts from brand content
      fetchBrandContext(
        'brand visual recreation prompt image video generation style photography aesthetic',
        user.id,
        { matchCount: 4, matchThreshold: 0.15, maxContextChars: 3000, metadataFilter: { stype: 'visual_prompt' } },
      ),
    ])

    // Extract lens markdown
    let lensMarkdown: string | null = null
    if (lensId && lensResult.data) {
      const lensVersion = lensResult.data as unknown as LensVersionResult
      if (lensVersion.json_payload) {
        lensMarkdown = lensDataToMarkdown(lensVersion.json_payload as unknown as LensData)
      }
    } else if (!lensId && lensResult.data) {
      const lens = lensResult.data as unknown as LensWithVersions
      const versions = lens.lens_versions
      const payload = Array.isArray(versions)
        ? versions[0]?.json_payload
        : versions?.json_payload
      if (payload) {
        lensMarkdown = lensDataToMarkdown(payload as unknown as LensData)
      }
    }

    // Extract brand kit data
    const brandGuidelines = brandKitResult.data?.guidelines || null
    const brandColors = brandKitResult.data?.colors || null

    // Extract brand synthesis (cached AI brand profile)
    const brandSynthesis = (publisherResult.data?.brand_synthesis as Record<string, unknown>) || null

    // brandContext, visualContext, recreationContext are strings from fetchBrandContext (or empty string)
    const ragContext = brandContext || null
    const ragVisual = visualContext || null
    const ragRecreation = recreationContext || null

    // Build brand knowledge usage metadata for the client
    const brandKnowledgeUsed: { key: string; label: string; detail?: string }[] = []
    if (lensMarkdown) {
      const lensName = lensId
        ? ((lensResult.data as unknown as LensVersionResult)?.lenses?.name || 'House Lens')
        : ((lensResult.data as unknown as LensWithVersions)?.name || 'House Lens')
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
    if (ragRecreation) {
      brandKnowledgeUsed.push({ key: 'recreation', label: 'Recreation Prompts', detail: `${ragRecreation.length} chars of context` })
    }
    if (creativeDirection) {
      brandKnowledgeUsed.push({ key: 'direction', label: 'Creative Direction', detail: 'User provided' })
    }
    if (productImageUrls?.length) {
      brandKnowledgeUsed.push({ key: 'products', label: 'Product Images', detail: `${productImageUrls.length} reference image(s)` })
    }

    console.log(`[SocialPost] Brand knowledge: lens=${!!lensMarkdown}, kit=${!!brandGuidelines}, synthesis=${!!brandSynthesis}, rag=${!!ragContext} (${ragContext?.length || 0} chars), visual=${!!ragVisual} (${ragVisual?.length || 0} chars), recreation=${!!ragRecreation} (${ragRecreation?.length || 0} chars), contentType=${contentType}, productImages=${productImageUrls?.length || 0}`)

    const systemPrompt = buildSystemPrompt(
      platform,
      postType,
      lensMarkdown,
      brandGuidelines,
      brandColors as Record<string, string> | null,
      brandSynthesis,
      ragContext,
      ragVisual,
      ragRecreation,
      creativeDirection || null,
      contentType,
      videoScript || null,
      modelAppearance || null,
      !!(productImageUrls?.length),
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

          // Quality anchors: photorealism + calm human presence + still clothing + smooth transitions
          const qualityAnchors = 'Shot on Sony A7IV, 85mm f/1.4 lens, natural window light, 24fps, color graded, fashion lookbook. Calm steady gaze at camera, minimal blinking, relaxed natural expression, natural hand gestures with correct finger anatomy, five fingers per hand. Clothing resting naturally on the body, fabric settled and still, no wind, no fluttering, garments draping naturally without movement. Smooth seamless transitions, fluid camera movement, continuous motion without cuts or jumps, steady gimbal tracking shot'

          videoPrompt = `${outfitFirst}, posing elegantly in ${settingDesc}, calm steady eye contact with camera, relaxed natural expression, clothing resting naturally on the body, fabric settled and still, no wind, no fluttering dupatta. ${videoScript.videoPrompt}. ${qualityAnchors}. No text, no watermarks, no abrupt transitions.`.slice(0, 1000)
          console.log(`[SocialPost] Using multi-step script: "${videoScript.title}" with outfit: "${modelAppearance.outfit}", hasProductImages=${!!firstFrame}`)
        } else if (imagePrompt) {
          videoPrompt = `${imagePrompt.slice(0, 400)}. Calm steady gaze, relaxed natural expression, natural hand gestures with correct finger anatomy. Clothing resting naturally on the body, fabric settled and still, no wind, no fluttering. Smooth seamless transitions, fluid continuous camera movement, steady gimbal tracking shot, no abrupt cuts. Shot on Sony A7IV, natural lighting, 85mm f/1.4, 24fps. No text or watermarks.`
        } else {
          videoPrompt = `${topic}. Calm steady gaze, relaxed natural expression, natural hand gestures with correct finger anatomy. Clothing resting naturally on the body, fabric settled and still, no wind, no fluttering. Smooth seamless transitions, fluid continuous camera movement, steady gimbal tracking shot, no abrupt cuts. Shot on Sony A7IV, natural lighting, 85mm f/1.4, 24fps, color graded. No text or watermarks.`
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
          'text, words, letters, watermarks, logos, cartoon, anime, 3d render, cgi, illustration, painting, drawing, blurry, distorted, deformed, extra fingers, extra limbs, missing fingers, fused fingers, six fingers, mutated hands, bad hands, unnatural eye movement, cross-eyed, staring blankly, frozen eyes, rapid blinking, darting eyes, ugly, low quality, abrupt cuts, jump cuts, choppy motion, jerky camera, flickering, fluttering fabric, wind-blown clothing, dupatta flying, fabric swirling, unnatural cloth movement, exaggerated fabric motion',
        )

        console.log(`[SocialPost] Seedance ${mode} submitted: ${videoTaskId} — client will poll for completion`)
      } catch (vidErr) {
        console.error('[SocialPost] Video submission failed:', vidErr)
        // Return the error to the client instead of silently swallowing
        return NextResponse.json({
          success: true,
          variations,
          imageUrl: null,
          videoTaskId: null,
          brandKnowledgeUsed,
          videoError: vidErr instanceof Error ? vidErr.message : 'Video generation failed',
        })
      }
    } else if (contentType === 'image' && isSeedreamConfigured()) {
      // ── Image: AI-generate via Seedream (uses product images as reference if uploaded) ──
      const effectiveImagePrompt = videoScript?.imagePrompt || imagePrompt || `Product photo for ${platform} post about: ${topic}. Editorial fashion photography, natural lighting, high quality.`
      try {
        const noTextSuffix = '. No text, no words, no letters, no captions, no titles, no watermarks in the image.'
        const productMatchPrefix = productImageUrls?.length
          ? 'Using the exact same product from the reference image — same garment, same color, same fabric, same pattern, same design. Do not change the product. '
          : ''
        const fullPrompt = (productMatchPrefix + effectiveImagePrompt + noTextSuffix).slice(0, 1200)
        const negativePrompt = productImageUrls?.length
          ? 'text, words, letters, captions, titles, watermarks, logos, headings, descriptions, different clothing, wrong color, substituted product, altered design'
          : 'text, words, letters, captions, titles, watermarks, logos, headings, descriptions'

        console.log(`[SocialPost] AI image generation: usingSelectedConcept=${!!videoScript?.imagePrompt}, hasProductImages=${!!productImageUrls?.length}`)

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
        return NextResponse.json({
          success: true,
          variations,
          imageUrl: null,
          videoTaskId: null,
          brandKnowledgeUsed,
          imageError: imgErr instanceof Error ? imgErr.message : 'Image generation failed',
        })
      }
    }

    return NextResponse.json({ success: true, variations, imageUrl, videoTaskId, brandKnowledgeUsed })
  } catch (error) {
    console.error('Error generating social post:', error)
    return NextResponse.json(
      { error: 'Failed to generate social post' },
      { status: 500 },
    )
  }
}
