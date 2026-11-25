import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterVision, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'
import { needsWebSearch } from '@/lib/ai/topic-classifier'
import { searchTopicContext } from '@/lib/ai/search-topic-context'
import { AI_IMAGE_MODELS, isImageModelId } from '@/lib/ai/ai-image-models'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { isOwnAiImageReferenceUrl } from '@/lib/ai/upload-url-guard'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import { enforceEnhanceRateLimit } from '@/lib/ai/enhance-rate-limit'

export const maxDuration = 60

// Reference URLs must be the user's own AI image uploads, public-shaped or signed.
function isValidImageUrl(url: string | undefined, userId: string): boolean {
  if (!url) return true
  return isOwnAiImageReferenceUrl(url, userId)
}

function imageFamilyRules(model: string): string {
  // Context7 28 Sep 2026: Seedream, GPT Image, and Nano Banana all want plain
  // language. They do not share a video-token syntax, so Auto stays generic.
  if (model.startsWith('seedream')) {
    return `## Seedream
Write coherent natural language: subject, action, and environment in sentences. Use short phrases for style, color, lighting, and composition. Do not invent coordinate tags.`
  }
  if (model.startsWith('gpt-image')) {
    return `## GPT Image
Write a plain descriptive prompt. GPT Image revises prompts itself, so do not stack quality keywords.`
  }
  if (model.startsWith('nano-banana')) {
    return `## Nano Banana
Write a clear, concise natural-language instruction. If the picture must contain text, put the exact words in quotes.`
  }
  return `## Auto
The target model is not chosen yet. Stay with the shared natural-language formula above.`
}

function buildEnhanceSystemPrompt(model: string): string {
  const target = isImageModelId(model)
    ? `${AI_IMAGE_MODELS[model].label} by ${AI_IMAGE_MODELS[model].provider}`
    : 'the image model that Auto will select after enhancement'
  return `You are an expert image prompt engineer for ${target}.

Your job is to take a user's basic image idea and enhance it into a detailed, production-quality prompt optimized for that target.

## Prompt Structure
Use natural, descriptive language following this formula:
Subject/Scene + Visual Qualities + Style/Aesthetic + Technical Specifications

## Enhancement Rules
1. **Subject & Scene**: Describe what appears clearly and specifically. Use precise descriptors (e.g., "a woman in her 30s with auburn hair" not "a person").
2. **Visual Qualities**: Add lighting (soft, dramatic, golden hour, studio), color palette (vibrant, muted, monochromatic), and texture details where they improve the output.
3. **Style/Aesthetic**: Include art direction when relevant — "cinematic", "editorial photography", "Pixar-style 3D render", "oil painting", "photojournalistic". Prefix style references for consistency.
4. **Composition**: Specify camera angle (eye-level, bird's eye, low angle), shot type (close-up, wide shot, medium shot), and depth of field when it adds value.
5. **Quality keywords**: Include "high quality, detailed, sharp" when appropriate. Use degree adverbs for intensity (very vibrant, slightly muted, powerfully lit).
6. **Preserve intent**: Enhance what's there — don't rewrite the user's idea. If simple, keep it simple but add structure and visual clarity.
7. **Length**: Keep under 800 characters. Shorter, more precise prompts outperform long essay prompts.
8. **Topic Awareness**: When research context is provided, use specific visual details to make the prompt authentic.

## Anti-Patterns (NEVER do these)
- Keyword stacking without purpose: "beautiful amazing stunning gorgeous incredible"
- Model-specific emphasis syntax such as (word:weight), [word], or || operators
- Over-describing: Don't specify every detail — focus on what makes the image distinctive
- Contradictory styles: "photorealistic watercolor painting" — pick one direction
- Generic filler: "masterpiece, best quality, 8K" without visual context adds little

## Output
Return ONLY the enhanced prompt text. No explanations, no markdown, no quotes. Just the prompt.

${imageFamilyRules(model)}`
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const { prompt, model, referenceImageUrl, referenceImageUrls } = body as Record<string, unknown>
  const modelStr = typeof model === 'string' ? model : 'seedream'

  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    return NextResponse.json({ error: 'Prompt is required' }, { status: 400 })
  }

  if (prompt.trim().length > 2000) {
    return NextResponse.json({ error: 'Prompt too long' }, { status: 400 })
  }

  // Normalize: accept both single URL (backward compat) and array
  const refUrls: string[] = Array.isArray(referenceImageUrls)
    ? (referenceImageUrls as string[]).filter(u => typeof u === 'string').slice(0, 14)
    : typeof referenceImageUrl === 'string'
      ? [referenceImageUrl]
      : []

  // SSRF validation: all reference URLs must point to user's own Supabase uploads
  for (const url of refUrls) {
    if (!isValidImageUrl(url, user.id)) {
      return NextResponse.json({ error: 'Image URL must be uploaded through the upload endpoint' }, { status: 400 })
    }
  }

  if (previewVendorsMustMock()) {
    return NextResponse.json({ enhancedPrompt: prompt.trim() })
  }

  // ENG-1781: image enhance is free to the user, so cap how often one account can call the model.
  const rateLimited = await enforceEnhanceRateLimit(user.id, 'image')
  if (rateLimited) return rateLimited

  try {
    // Run vision pre-pass and topic classifier in parallel
    const visionPromise = refUrls.length > 0
      ? (async () => {
          try {
            const visionDescription = await callOpenRouterVision(
              'You describe images concisely for an image generation AI. Focus on: subject appearance, setting/environment, lighting, color palette, composition, and artistic style. Be factual and brief — max 150 words per image.',
              // The image bucket is private: the vision model needs a signed link.
              await Promise.all(refUrls.map(async url => ({ url: await studioUrlForVendorFetch(url) }))),
              refUrls.length === 1 ? 'Describe this reference image briefly.' : `Describe these ${refUrls.length} reference images briefly.`,
              {
                temperature: 0.2,
                maxTokens: Math.max(1024, 250 * refUrls.length),
                timeout: 15_000,
                model: GEMINI_FLASH_MODEL,
                tag: 'utility.enhance-image-prompt-vision',
              }
            )
            return `The user attached ${refUrls.length} reference image${refUrls.length > 1 ? 's' : ''}. Here's what's in ${refUrls.length > 1 ? 'them' : 'it'}:\n${visionDescription.trim()}\nThe prompt should describe the desired output while drawing visual inspiration from ${refUrls.length > 1 ? 'these references' : 'this reference'} — don't just re-describe ${refUrls.length > 1 ? 'them' : 'it'}.`
          } catch (err) {
            console.error('[Enhance Image] Vision pre-pass failed:', err)
            return `The user has attached ${refUrls.length} reference image${refUrls.length > 1 ? 's' : ''}. Incorporate their visual style into the enhanced prompt.`
          }
        })()
      : Promise.resolve('')

    const classifierPromise = needsWebSearch(prompt.trim())

    const [imageContext, shouldSearch] = await Promise.all([visionPromise, classifierPromise])

    // Web search pre-pass: get visual context for topic-specific prompts
    let webSearchContext = ''
    if (shouldSearch) {
      const context = await searchTopicContext(prompt.trim())
      if (context) {
        webSearchContext = `\nTopic context from research:\n${context}\nUse these specific visual details to make the prompt authentic.`
      }
    }

    const userPrompt = `${imageContext ? imageContext + '\n' : ''}${webSearchContext}\nUser's image idea:\n${prompt.trim()}`

    const enhanced = await callOpenRouter(buildEnhanceSystemPrompt(modelStr), userPrompt, {
      temperature: 0.7,
      maxTokens: 400,
      timeout: 25_000,
      tag: 'utility.enhance-image-prompt',
      model: PROMPT_ENHANCER_MODEL,
    })

    // Trim to 1000 chars (MAX_PROMPT_LENGTH) if needed
    const trimmed = enhanced.trim().slice(0, 1000)

    return NextResponse.json({ enhancedPrompt: trimmed })
  } catch (error) {
    console.error('Enhance image prompt error:', error)
    return NextResponse.json(
      { error: 'Failed to enhance prompt. Please try again.' },
      { status: 500 }
    )
  }
}
