import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse } from '@/lib/ai/openrouter'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import { TEMPLATE_GENERATION_SYSTEM_PROMPT, buildTemplateGenerationUserPrompt } from '@/lib/ai/template-generation-prompt'

export const maxDuration = 60

interface BrandProfile {
  colors: string[]
  fonts: string[]
  logoUrl?: string
  layoutStyle?: string
  guidelines?: string
  typography?: string
}

interface GeneratedLayer {
  name: string
  type: string
  x: number
  y: number
  width: number
  height: number
  opacity?: number
  requiresInput?: boolean
  inputName?: string
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  textColor?: string
  textAlign?: string
  lineHeight?: number
  fillColor?: string
  borderRadius?: number
  gradientStops?: { position: number; color: string }[]
  textContent?: string
  assetUrl?: string
  maxWords?: number
  maxCharacters?: number
  rotation?: number
}

interface GeneratedTemplate {
  name: string
  width: number
  height: number
  background?: { type: string; color?: string }
  layers: GeneratedLayer[]
}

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

    // 1. Fetch brand kit (colors, guidelines, avatar)
    const { data: brandKit } = await supabase
      .from('brand_kits')
      .select('colors, guidelines, avatar_url')
      .eq('publisher_id', user.id)
      .single()

    const brandColors = brandKit?.colors as Record<string, string> | null
    const guidelines = (brandKit?.guidelines as string) || ''
    const avatarUrl = (brandKit?.avatar_url as string) || ''

    // 2. Fetch brand knowledge from RAG (visual analysis, brand elements)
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

    // 3. Extract brand profile
    const colors: string[] = []
    const fonts: string[] = []

    // Extract colors from brand kit
    if (brandColors) {
      for (const [, value] of Object.entries(brandColors)) {
        if (value && typeof value === 'string' && value.startsWith('#')) {
          colors.push(value)
        }
      }
    }

    // Extract colors, fonts, and typography from RAG context
    let typographyDescription = ''
    if (ragContext) {
      // Find hex colors in RAG content
      const hexMatches = ragContext.match(/#[0-9A-Fa-f]{6}\b/g)
      if (hexMatches) {
        for (const hex of hexMatches) {
          if (!colors.includes(hex)) colors.push(hex)
        }
      }

      // Find font names in RAG content — broad matching
      const knownFonts = [
        'Inter', 'Montserrat', 'Playfair Display', 'Roboto', 'Poppins', 'Lato',
        'Open Sans', 'Raleway', 'Merriweather', 'Source Sans', 'Source Sans Pro',
        'DM Sans', 'DM Serif Display', 'Plus Jakarta Sans', 'Nunito', 'Nunito Sans',
        'Oswald', 'Bebas Neue', 'Work Sans', 'Barlow', 'Barlow Condensed',
        'Manrope', 'Space Grotesk', 'Outfit', 'Sora', 'Rubik', 'Lexend',
        'IBM Plex Sans', 'Archivo', 'Quicksand', 'Cabin', 'Mulish',
        'Noto Sans', 'PT Sans', 'Ubuntu', 'Fira Sans', 'Karla',
        'Josefin Sans', 'Comfortaa', 'Exo 2', 'Titillium Web',
        'Libre Baskerville', 'Crimson Text', 'Georgia', 'Lora',
        'Anton', 'Righteous', 'Passion One', 'Alfa Slab One',
        'Arial', 'Helvetica', 'Futura', 'Avenir', 'Gotham', 'Proxima Nova',
      ]
      for (const font of knownFonts) {
        if (ragContext.includes(font) && !fonts.includes(font)) {
          fonts.push(font)
        }
      }

      // Also match "font-family: X" and "typeface: X" patterns
      const fontPatterns = [
        /(?:font[- ]?family|typeface|font)[:\s]*["']?([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/gi,
      ]
      for (const pattern of fontPatterns) {
        let match
        while ((match = pattern.exec(ragContext)) !== null) {
          const fontName = match[1]?.trim()
          if (fontName && fontName.length > 2 && fontName.length < 40 && !fonts.includes(fontName)) {
            fonts.push(fontName)
          }
        }
      }

      // Extract typography descriptions from RAG (visual analysis contains "typography" field)
      const typoPatterns = [
        /"typography"\s*:\s*"([^"]+)"/gi,
        /typography[:\s]+([^"}{,\n]+)/gi,
        /font[s]?\s+(?:are|include|used|style)[:\s]+([^.}{,\n]+)/gi,
        /"visual_identity"\s*:\s*"([^"]+)"/gi,
      ]
      const typoSnippets: string[] = []
      for (const pattern of typoPatterns) {
        let match
        while ((match = pattern.exec(ragContext)) !== null) {
          const snippet = match[1]?.trim()
          if (snippet && snippet.length > 10) {
            typoSnippets.push(snippet)
          }
        }
      }
      if (typoSnippets.length > 0) {
        typographyDescription = typoSnippets.slice(0, 3).join('. ').slice(0, 500)
      }
    }

    // Check if we have any brand knowledge at all
    const hasBrandKnowledge = colors.length > 0 || fonts.length > 0 || !!avatarUrl || !!guidelines || !!ragContext

    if (!hasBrandKnowledge) {
      return NextResponse.json({ hasBrandKnowledge: false })
    }

    // Determine layout style from RAG content
    let layoutStyle = 'modern and clean'
    if (ragContext.toLowerCase().includes('minimalist')) layoutStyle = 'minimalist'
    else if (ragContext.toLowerCase().includes('bold') || ragContext.toLowerCase().includes('vibrant')) layoutStyle = 'bold and vibrant'
    else if (ragContext.toLowerCase().includes('elegant') || ragContext.toLowerCase().includes('luxury')) layoutStyle = 'elegant and sophisticated'

    // Detect suggested content tone from brand knowledge
    let suggestedTone: 'bold' | 'minimal' | 'editorial' | 'playful' = 'bold'
    if (ragContext) {
      const lower = ragContext.toLowerCase()
      if (lower.includes('playful') || lower.includes('fun') || lower.includes('friendly') || lower.includes('warm')) {
        suggestedTone = 'playful'
      } else if (lower.includes('editorial') || lower.includes('magazine') || lower.includes('premium') || lower.includes('luxury')) {
        suggestedTone = 'editorial'
      } else if (lower.includes('minimal') || lower.includes('clean') || lower.includes('simple') || lower.includes('whitespace')) {
        suggestedTone = 'minimal'
      }
    }
    // Also derive from layoutStyle
    if (layoutStyle === 'minimalist') suggestedTone = 'minimal'
    else if (layoutStyle === 'elegant and sophisticated') suggestedTone = 'editorial'

    const brandProfile = {
      colors: colors.slice(0, 6), // Limit to 6 most relevant colors
      fonts: fonts.slice(0, 4),
      logoUrl: avatarUrl || undefined,
      layoutStyle,
      guidelines: guidelines ? guidelines.slice(0, 500) : undefined,
      typography: typographyDescription || undefined,
      suggestedTone,
    }

    return NextResponse.json({
      hasBrandKnowledge: true,
      brandProfile,
    })
  } catch (error) {
    console.error('[generate-templates] Analysis error:', error)
    return NextResponse.json({ error: 'Failed to analyze brand knowledge' }, { status: 500 })
  }
}

/**
 * POST /api/figma/generate-templates
 * Generates template variations using AI based on brand profile.
 * Optionally accepts a baseTemplateId to use a system template as layout inspiration.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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

    if (!brandProfile || !brandProfile.colors) {
      return NextResponse.json({ error: 'Brand profile with colors is required' }, { status: 400 })
    }

    // If a base template is specified, fetch its structure as layout reference
    let layoutReference: string | undefined
    if (options?.baseTemplateId) {
      const { data: sysTpl } = await supabase
        .from('system_templates')
        .select('name, width, height, background_color')
        .eq('id', options.baseTemplateId)
        .single()

      if (sysTpl) {
        const { data: sysLayers } = await supabase
          .from('system_template_layers')
          .select('name, layer_type, x, y, width, height, font_size, font_weight, input_name, fill_color')
          .eq('template_id', options.baseTemplateId)
          .order('layer_order')

        if (sysLayers && sysLayers.length > 0) {
          const lines = [`LAYOUT REFERENCE (use as structural INSPIRATION — create a FRESH unique design, do NOT copy exactly):`]
          lines.push(`Base: "${sysTpl.name}" — ${sysTpl.width}x${sysTpl.height}, background: ${sysTpl.background_color || 'dark'}`)
          lines.push('Layers (bottom to top):')
          for (let i = 0; i < sysLayers.length; i++) {
            const l = sysLayers[i]
            const desc = [`${l.layer_type}`]
            desc.push(`"${l.input_name || l.name}"`)
            desc.push(`(${l.x},${l.y} ${l.width}x${l.height})`)
            if (l.font_size) desc.push(`${l.font_size}px`)
            if (l.font_weight) desc.push(`weight:${l.font_weight}`)
            if (l.fill_color) desc.push(`fill:${l.fill_color}`)
            lines.push(`${i + 1}. ${desc.join(' ')}`)
          }
          lines.push('\nUse this layout structure as INSPIRATION. Create a new template that follows the same general arrangement but with the user\'s brand identity fully applied. Reinterpret creatively — different shapes, adjusted spacing, fresh accent positions.')
          layoutReference = lines.join('\n')
        }
      }
    }

    // Build text styling options
    const textStyling = (options?.headlineColor || options?.descriptionColor || options?.headlineFontSize || options?.descriptionFontSize || options?.accentColor)
      ? {
          headlineColor: options?.headlineColor,
          descriptionColor: options?.descriptionColor,
          headlineFontSize: options?.headlineFontSize,
          descriptionFontSize: options?.descriptionFontSize,
          accentColor: options?.accentColor,
        }
      : undefined

    // Call AI to generate templates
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
        maxTokens: 8192, // Large JSON output needs space
        responseFormat: { type: 'json_object' },
      }
    )

    // Parse the AI response
    let templates = parseAIResponse<GeneratedTemplate[]>(response)

    // If response is wrapped in an object (e.g. { "templates": [...] }), unwrap
    if (templates && !Array.isArray(templates) && typeof templates === 'object') {
      const obj = templates as Record<string, unknown>
      if (Array.isArray(obj.templates)) {
        templates = obj.templates as GeneratedTemplate[]
      } else {
        // Try to find any array value
        const arrVal = Object.values(obj).find(v => Array.isArray(v))
        if (arrVal) templates = arrVal as GeneratedTemplate[]
      }
    }

    if (!templates || !Array.isArray(templates) || templates.length === 0) {
      console.error('[generate-templates] Failed to parse AI response:', response.slice(0, 500))
      return NextResponse.json({ error: 'Failed to generate templates — AI returned invalid format' }, { status: 500 })
    }

    // Validate and sanitize each template
    const maxTemplates = options?.templateCount || 3
    const validated = templates.slice(0, maxTemplates).map((t, idx) => {
      const name = t.name || `AI Template ${idx + 1}`
      const width = t.width || 1080
      const height = t.height || 1350

      const layers = (t.layers || []).map((layer: GeneratedLayer) => {
        const layerType = ['text', 'image', 'overlay', 'shape', 'decorative'].includes(layer.type) ? layer.type : 'shape'
        // Force requiresInput for image and text layers — AI may omit it
        const requiresInput = layerType === 'image' || layerType === 'text' ? true : !!layer.requiresInput
        // Force inputName for image layers
        const inputName = layerType === 'image' ? (layer.inputName || 'image') : (layer.inputName || undefined)
        return {
        name: layer.name || 'Layer',
        type: layerType,
        x: Math.max(0, Math.round(layer.x || 0)),
        y: Math.max(0, Math.round(layer.y || 0)),
        width: Math.min(width * 2, Math.max(1, Math.round(layer.width || 100))),
        height: Math.min(height * 2, Math.max(1, Math.round(layer.height || 100))),
        opacity: Math.max(0, Math.min(1, layer.opacity ?? 1)),
        requiresInput,
        inputName,
        fontFamily: layer.fontFamily || undefined,
        fontWeight: layer.fontWeight || undefined,
        fontSize: layer.fontSize ? Math.max(8, Math.min(200, layer.fontSize)) : undefined,
        textColor: layer.textColor || undefined,
        textAlign: ['left', 'center', 'right'].includes(layer.textAlign || '') ? layer.textAlign : undefined,
        lineHeight: layer.lineHeight || undefined,
        fillColor: layer.fillColor || undefined,
        borderRadius: layer.borderRadius || undefined,
        gradientStops: layer.gradientStops || undefined,
        textContent: layer.textContent || undefined,
        assetUrl: layer.assetUrl || undefined,
        maxWords: layer.maxWords || undefined,
        maxCharacters: layer.maxCharacters || undefined,
        rotation: layer.rotation || undefined,
      }})

      return {
        name,
        width,
        height,
        background: t.background || { type: 'solid', color: '#000000' },
        layers,
      }
    })

    // Post-process: enforce compact Instagram-style layout
    const MARGIN = 40
    const TEXT_WIDTH = 1000 // 1080 - 2*40

    // Detect mode: headline-only, body-only, or both
    const hasHeadlineOpt = options?.includeHeadline !== false
    const hasBodyOpt = options?.includeBody !== false
    const headlineOnly = hasHeadlineOpt && !hasBodyOpt
    const bodyOnly = !hasHeadlineOpt && hasBodyOpt

    for (const template of validated) {
      const headline = template.layers.find(l => l.type === 'text' && /headline/i.test(l.inputName || l.name))
      const body = template.layers.find(l => l.type === 'text' && /body|description|subtitle/i.test(l.inputName || l.name))
      const caption = template.layers.find(l => l.type === 'text' && /caption|cta/i.test(l.inputName || l.name))

      // Dark band: ensure a shape behind text area (y=810, h=540)
      const BAND_Y = 810
      const BAND_H = 540
      const BAND_PADDING = 35

      if (headline && headlineOnly) {
        // HEADLINE-ONLY MODE: headline fills the entire dark band
        const targetFontSize = options?.headlineFontSize || 60
        if (!headline.fontWeight || headline.fontWeight < 700) headline.fontWeight = 800
        headline.fontSize = targetFontSize
        headline.lineHeight = 1.12
        if (options?.headlineColor) headline.textColor = options.headlineColor
        else if (!headline.textColor) headline.textColor = '#FFFFFF'
        headline.x = MARGIN
        headline.width = TEXT_WIDTH
        // Fill the dark band: 5 lines of wrapped text
        headline.height = Math.round(targetFontSize * 1.12 * 5)
        headline.y = BAND_Y + BAND_PADDING
        if (!headline.textContent) headline.textContent = 'Pakistan Seeks Around $4 Billion from China After UAE Demands Its Money Back'
      } else if (body && bodyOnly) {
        // BODY-ONLY MODE: body becomes the primary text, fills the dark band
        const targetBodySize = options?.descriptionFontSize || 44
        body.fontSize = targetBodySize
        body.fontWeight = 700
        body.lineHeight = 1.15
        if (options?.descriptionColor) body.textColor = options.descriptionColor
        else if (!body.textColor) body.textColor = '#FFFFFF'
        body.x = MARGIN
        body.width = TEXT_WIDTH
        // Fill the dark band: 5 lines
        body.height = Math.round(targetBodySize * 1.15 * 5)
        body.y = BAND_Y + BAND_PADDING
        if (!body.textContent) body.textContent = 'The latest developments reveal significant changes ahead for the industry and its key stakeholders around the world.'
      } else {
        // HEADLINE + BODY MODE: both present
        if (headline) {
          if (!headline.fontWeight || headline.fontWeight < 700) headline.fontWeight = 800
          const targetFontSize = options?.headlineFontSize || 64
          if (!headline.fontSize || headline.fontSize < 56) headline.fontSize = targetFontSize
          if (!headline.lineHeight || headline.lineHeight > 1.2) headline.lineHeight = 1.12
          if (options?.headlineColor) headline.textColor = options.headlineColor
          else if (!headline.textColor) headline.textColor = '#FFFFFF'
          headline.x = MARGIN
          headline.width = TEXT_WIDTH
          // 3 lines for headline
          const fs = headline.fontSize || targetFontSize
          headline.height = Math.round(fs * 1.12 * 3)
          if (!headline.textContent) headline.textContent = 'Breaking: Major Update Announced Today by Officials'
        }

        if (body) {
          const targetBodySize = options?.descriptionFontSize || 30
          if (!body.fontSize || body.fontSize < 24) body.fontSize = targetBodySize
          if (!body.lineHeight || body.lineHeight < 1.2) body.lineHeight = 1.35
          if (options?.descriptionColor) body.textColor = options.descriptionColor
          else if (!body.textColor) body.textColor = 'rgba(255,255,255,0.85)'
          body.x = MARGIN
          body.width = TEXT_WIDTH
          // 2 lines for body
          const fs = body.fontSize || targetBodySize
          body.height = Math.round(fs * 1.35 * 2)
          if (!body.textContent) body.textContent = 'The latest developments reveal significant changes ahead for the industry.'
        }

        // Align and position — zero gap
        if (headline && body) {
          body.textAlign = headline.textAlign || 'left'
          body.y = headline.y + headline.height
        }
      }

      // Position text block inside dark band (bottom portion of canvas)
      const primaryText = headline || body
      if (primaryText) {
        const secondaryText = headline ? body : null
        const textBlockHeight = primaryText.height + (secondaryText ? secondaryText.height : 0) + (caption ? 10 + (caption.height || 40) : 0)
        const bottomMargin = 50
        // Position text so block ends near bottom of canvas
        const idealY = template.height - bottomMargin - textBlockHeight
        // Must be inside the dark band area
        const minY = BAND_Y + BAND_PADDING
        if (primaryText.y < minY || primaryText.y > template.height - 200) {
          primaryText.y = Math.max(minY, idealY)
        }
        // Reposition secondary text
        if (secondaryText) {
          secondaryText.y = primaryText.y + primaryText.height
        }
      }

      // Caption right below last text element
      if (caption) {
        caption.x = MARGIN
        caption.width = TEXT_WIDTH
        caption.textAlign = (body || headline)?.textAlign || 'left'
        const lastText = body || headline
        if (lastText) {
          caption.y = lastText.y + lastText.height + 10
        }
      }

      // Apply accent color to shape layers that are accent bars/lines/decorative shapes
      if (options?.accentColor) {
        for (const layer of template.layers) {
          if (layer.type === 'shape' && /accent|bar|line|stripe|divider|highlight/i.test(layer.name)) {
            layer.fillColor = options.accentColor
          }
        }
      }
    }

    // Post-process: inject actual logo URL and position into decorative logo layers
    if (brandProfile.logoUrl) {
      const pos = options?.logoPosition || 'bottom-left'
      const logoSize = 80
      const margin = 40

      for (const template of validated) {
        // Calculate x,y based on position
        const w = template.width
        const h = template.height
        let lx = margin
        let ly = h - margin - logoSize
        if (pos.includes('right')) lx = w - margin - logoSize
        else if (!pos.includes('left')) lx = Math.round((w - logoSize) / 2) // center
        if (pos.includes('top')) ly = margin
        else if (!pos.includes('bottom')) ly = Math.round((h - logoSize) / 2) // center

        let foundLogo = false
        for (const layer of template.layers) {
          if (layer.type === 'decorative' && /logo/i.test(layer.name)) {
            layer.assetUrl = brandProfile.logoUrl
            layer.x = lx
            layer.y = ly
            layer.width = logoSize
            layer.height = logoSize
            foundLogo = true
          }
        }

        // If AI didn't create a logo layer, add one
        if (!foundLogo) {
          template.layers.push({
            name: 'Logo',
            type: 'decorative',
            x: lx,
            y: ly,
            width: logoSize,
            height: logoSize,
            opacity: 1,
            requiresInput: false,
            inputName: undefined,
            fontFamily: undefined,
            fontWeight: undefined,
            fontSize: undefined,
            textColor: undefined,
            textAlign: undefined,
            lineHeight: undefined,
            fillColor: undefined,
            borderRadius: undefined,
            gradientStops: undefined,
            textContent: undefined,
            assetUrl: brandProfile.logoUrl,
            maxWords: undefined,
            maxCharacters: undefined,
            rotation: undefined,
          })
        }
      }
    }

    return NextResponse.json({ templates: validated })
  } catch (error) {
    console.error('[generate-templates] Generation error:', error)
    return NextResponse.json({ error: 'Failed to generate templates' }, { status: 500 })
  }
}
