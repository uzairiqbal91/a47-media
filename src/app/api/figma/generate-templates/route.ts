import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import { TEMPLATE_GENERATION_SYSTEM_PROMPT, buildTemplateGenerationUserPrompt } from '@/lib/ai/template-generation-prompt'
import { extractFontsFromText } from '@/lib/brand/known-fonts'
import {
  buildLayoutReference,
  parseGeneratedTemplates,
  sanitizeGeneratedTemplate,
  postProcessLayout,
  injectLogo,
  type BrandProfile,
  type GeneratedTemplate,
} from '@/lib/figma/template-generation'
import { consumeRateLimit } from '@/lib/rateLimit'

export const maxDuration = 60

/**
 * GET /api/figma/generate-templates?analyze=true
 * Analyzes user's brand knowledge and returns a brand profile summary.
 */
export async function GET(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const analyze = req.nextUrl.searchParams.get('analyze')
    if (analyze !== 'true') {
      return NextResponse.json({ error: 'Missing ?analyze=true parameter' }, { status: 400 })
    }

    const { data: brandKit } = await supabase
      .from('brand_kits')
      .select('colors, guidelines, avatar_url')
      .eq('publisher_id', user.id)
      .maybeSingle()

    const brandColors = brandKit?.colors as Record<string, string> | null
    const guidelines = (brandKit?.guidelines as string) || ''
    const avatarUrl = (brandKit?.avatar_url as string) || ''

    let ragContext = ''
    try {
      ragContext = await fetchBrandContext(
        'brand visual identity colors fonts typography layout style logo',
        user.id,
        { matchCount: 10, matchThreshold: 0.25, maxContextChars: 4000, timeoutMs: 8000 }
      )
    } catch {
      // RAG failure is non-critical
    }

    const colors: string[] = []
    if (brandColors) {
      for (const [, value] of Object.entries(brandColors)) {
        if (value && typeof value === 'string' && value.startsWith('#')) {
          colors.push(value)
        }
      }
    }

    let typographyDescription = ''
    let fonts: string[] = []
    if (ragContext) {
      const hexMatches = ragContext.match(/#[0-9A-Fa-f]{6}\b/g)
      if (hexMatches) {
        for (const hex of hexMatches) {
          if (!colors.includes(hex)) colors.push(hex)
        }
      }

      fonts = extractFontsFromText(ragContext)

      // Extract typography descriptions from the RAG visual-analysis JSON blob.
      // One canonical regex — loose fallback patterns produced noisy matches.
      const typoSnippets: string[] = []
      for (const match of ragContext.matchAll(/"typography"\s*:\s*"([^"]+)"/gi)) {
        const snippet = match[1]?.trim()
        if (snippet && snippet.length > 10) typoSnippets.push(snippet)
      }
      for (const match of ragContext.matchAll(/"visual_identity"\s*:\s*"([^"]+)"/gi)) {
        const snippet = match[1]?.trim()
        if (snippet && snippet.length > 10) typoSnippets.push(snippet)
      }
      if (typoSnippets.length > 0) {
        typographyDescription = typoSnippets.slice(0, 3).join('. ').slice(0, 500)
      }
    }

    const hasBrandKnowledge = colors.length > 0 || fonts.length > 0 || !!avatarUrl || !!guidelines || !!ragContext
    if (!hasBrandKnowledge) {
      return NextResponse.json({ hasBrandKnowledge: false })
    }

    let layoutStyle = 'modern and clean'
    const lowerRag = ragContext.toLowerCase()
    if (lowerRag.includes('minimalist')) layoutStyle = 'minimalist'
    else if (lowerRag.includes('bold') || lowerRag.includes('vibrant')) layoutStyle = 'bold and vibrant'
    else if (lowerRag.includes('elegant') || lowerRag.includes('luxury')) layoutStyle = 'elegant and sophisticated'

    let suggestedTone: 'bold' | 'minimal' | 'editorial' | 'playful' = 'bold'
    if (lowerRag.includes('playful') || lowerRag.includes('fun') || lowerRag.includes('friendly') || lowerRag.includes('warm')) {
      suggestedTone = 'playful'
    } else if (lowerRag.includes('editorial') || lowerRag.includes('magazine') || lowerRag.includes('premium') || lowerRag.includes('luxury')) {
      suggestedTone = 'editorial'
    } else if (lowerRag.includes('minimal') || lowerRag.includes('clean') || lowerRag.includes('simple') || lowerRag.includes('whitespace')) {
      suggestedTone = 'minimal'
    }
    if (layoutStyle === 'minimalist') suggestedTone = 'minimal'
    else if (layoutStyle === 'elegant and sophisticated') suggestedTone = 'editorial'

    return NextResponse.json({
      hasBrandKnowledge: true,
      brandProfile: {
        colors: colors.slice(0, 6),
        fonts: fonts.slice(0, 4),
        logoUrl: avatarUrl || undefined,
        layoutStyle,
        guidelines: guidelines ? guidelines.slice(0, 500) : undefined,
        typography: typographyDescription || undefined,
        suggestedTone,
      },
    })
  } catch (error) {
    console.error('[generate-templates] Analysis error:', error)
    return NextResponse.json({ error: 'Failed to analyze brand knowledge' }, { status: 500 })
  }
}

/**
 * POST /api/figma/generate-templates
 * Generates template variations using Claude Sonnet based on a brand profile.
 * Optionally accepts a baseTemplateId to use a system template as layout inspiration.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Per-user throttle: 6 generations per 5 minutes. Guards the OpenRouter
    // budget and stops tab loops. Cache stays warm within a user session.
    const rl = consumeRateLimit(`figma:generate-templates:${user.id}`, 6, 5 * 60 * 1000)
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Rate limit exceeded. Try again in ${rl.retryAfterSeconds}s.` },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
      )
    }

    const body = await req.json()
    const brandProfile = body.brandProfile as BrandProfile
    const options = body.options as {
      includeHeadline?: boolean
      includeBody?: boolean
      includeCaption?: boolean
      templateCount?: number
      contentTone?: string
      logoPosition?: string
      baseTemplateId?: string
      headlineColor?: string
      descriptionColor?: string
      headlineFontSize?: number
      descriptionFontSize?: number
      accentColor?: string
    } | undefined

    if (!brandProfile || !Array.isArray(brandProfile.colors)) {
      return NextResponse.json({ error: 'Brand profile with colors array is required' }, { status: 400 })
    }

    let layoutReference: string | undefined
    if (options?.baseTemplateId) {
      const { data: sysTpl } = await supabase
        .from('system_templates')
        .select('name, width, height, background_color')
        .eq('id', options.baseTemplateId)
        .maybeSingle()

      if (sysTpl) {
        const { data: sysLayers } = await supabase
          .from('system_template_layers')
          .select('name, layer_type, x, y, width, height, font_size, font_weight, input_name, fill_color')
          .eq('template_id', options.baseTemplateId)
          .order('layer_order')

        if (sysLayers && sysLayers.length > 0) {
          layoutReference = buildLayoutReference({ template: sysTpl, layers: sysLayers })
        }
      }
    }

    const textStyling = (options?.headlineColor || options?.descriptionColor || options?.headlineFontSize || options?.descriptionFontSize || options?.accentColor)
      ? {
          headlineColor: options?.headlineColor,
          descriptionColor: options?.descriptionColor,
          headlineFontSize: options?.headlineFontSize,
          descriptionFontSize: options?.descriptionFontSize,
          accentColor: options?.accentColor,
        }
      : undefined

    const userPrompt = buildTemplateGenerationUserPrompt(brandProfile, {
      ...options,
      layoutReference,
      textStyling,
    })

    const response = await callOpenRouter(
      TEMPLATE_GENERATION_SYSTEM_PROMPT,
      userPrompt,
      {
        temperature: 0.8,
        // 12288 leaves headroom above the 8192 floor that caused silent
        // truncation + jsonrepair drops in the carousel pipeline (see CLAUDE.md).
        maxTokens: 12288,
        responseFormat: { type: 'json_object' },
      },
    )

    const parsed = parseGeneratedTemplates(response)
    if (!parsed) {
      console.error('[generate-templates] Failed to parse AI response:', response.slice(0, 500))
      return NextResponse.json({ error: 'Failed to generate templates — AI returned invalid format' }, { status: 500 })
    }

    const maxTemplates = options?.templateCount || 3
    const validated: GeneratedTemplate[] = parsed
      .slice(0, maxTemplates)
      .map((t, idx) => sanitizeGeneratedTemplate(t, idx))

    for (const template of validated) {
      postProcessLayout(template, options || {})
      if (brandProfile.logoUrl) {
        injectLogo(template, brandProfile.logoUrl, options?.logoPosition)
      }
    }

    return NextResponse.json({ templates: validated })
  } catch (error) {
    console.error('[generate-templates] Generation error:', error)
    return NextResponse.json({ error: 'Failed to generate templates' }, { status: 500 })
  }
}
