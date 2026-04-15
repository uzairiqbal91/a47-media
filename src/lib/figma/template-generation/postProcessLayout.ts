import type { GeneratedTemplate, GeneratedLayer } from './types'

export interface PostProcessOptions {
  includeHeadline?: boolean
  includeBody?: boolean
  headlineColor?: string
  descriptionColor?: string
  headlineFontSize?: number
  descriptionFontSize?: number
  accentColor?: string
}

/**
 * Compact Instagram-style layout post-processor. The LLM sometimes drifts on
 * dark-band positioning so we snap headline/body/caption into place and apply
 * any user text-styling overrides. Pure function — mutates in place on the
 * template passed in so callers can chain it over an array.
 *
 * Constants mirror the prompt (`CRITICAL LAYOUT RULES` in
 * `template-generation-prompt.ts`). If you change one, change the other.
 */
export function postProcessLayout(
  template: GeneratedTemplate,
  options: PostProcessOptions = {},
): void {
  const MARGIN = 40
  const TEXT_WIDTH = 1000 // 1080 - 2*40
  const BAND_Y = 810
  const BAND_PADDING = 35

  const hasHeadlineOpt = options.includeHeadline !== false
  const hasBodyOpt = options.includeBody !== false
  const headlineOnly = hasHeadlineOpt && !hasBodyOpt
  const bodyOnly = !hasHeadlineOpt && hasBodyOpt

  const headline = template.layers.find(l => l.type === 'text' && /headline/i.test(l.inputName || l.name))
  const body = template.layers.find(l => l.type === 'text' && /body|description|subtitle/i.test(l.inputName || l.name))
  const caption = template.layers.find(l => l.type === 'text' && /caption|cta/i.test(l.inputName || l.name))

  if (headline && headlineOnly) {
    // HEADLINE-ONLY MODE: headline fills the entire dark band
    const targetFontSize = options.headlineFontSize || 60
    if (!headline.fontWeight || headline.fontWeight < 700) headline.fontWeight = 800
    headline.fontSize = targetFontSize
    headline.lineHeight = 1.12
    if (options.headlineColor) headline.textColor = options.headlineColor
    else if (!headline.textColor) headline.textColor = '#FFFFFF'
    headline.x = MARGIN
    headline.width = TEXT_WIDTH
    headline.height = Math.round(targetFontSize * 1.12 * 5)
    headline.y = BAND_Y + BAND_PADDING
    if (!headline.textContent) headline.textContent = 'Breaking: Major Update Announced Today'
  } else if (body && bodyOnly) {
    // BODY-ONLY MODE: body is the primary text
    const targetBodySize = options.descriptionFontSize || 44
    body.fontSize = targetBodySize
    body.fontWeight = 700
    body.lineHeight = 1.15
    if (options.descriptionColor) body.textColor = options.descriptionColor
    else if (!body.textColor) body.textColor = '#FFFFFF'
    body.x = MARGIN
    body.width = TEXT_WIDTH
    body.height = Math.round(targetBodySize * 1.15 * 5)
    body.y = BAND_Y + BAND_PADDING
    if (!body.textContent) body.textContent = 'The latest developments reveal significant changes ahead for the industry.'
  } else {
    if (headline) {
      if (!headline.fontWeight || headline.fontWeight < 700) headline.fontWeight = 800
      const targetFontSize = options.headlineFontSize || 64
      if (!headline.fontSize || headline.fontSize < 56) headline.fontSize = targetFontSize
      if (!headline.lineHeight || headline.lineHeight > 1.2) headline.lineHeight = 1.12
      if (options.headlineColor) headline.textColor = options.headlineColor
      else if (!headline.textColor) headline.textColor = '#FFFFFF'
      headline.x = MARGIN
      headline.width = TEXT_WIDTH
      const fs = headline.fontSize || targetFontSize
      headline.height = Math.round(fs * 1.12 * 3)
      if (!headline.textContent) headline.textContent = 'Breaking: Major Update Announced Today'
    }

    if (body) {
      const targetBodySize = options.descriptionFontSize || 30
      if (!body.fontSize || body.fontSize < 24) body.fontSize = targetBodySize
      if (!body.lineHeight || body.lineHeight < 1.2) body.lineHeight = 1.35
      if (options.descriptionColor) body.textColor = options.descriptionColor
      else if (!body.textColor) body.textColor = 'rgba(255,255,255,0.85)'
      body.x = MARGIN
      body.width = TEXT_WIDTH
      const fs = body.fontSize || targetBodySize
      body.height = Math.round(fs * 1.35 * 2)
      if (!body.textContent) body.textContent = 'The latest developments reveal significant changes ahead for the industry.'
    }

    if (headline && body) {
      body.textAlign = headline.textAlign || 'left'
      body.y = headline.y + headline.height
    }
  }

  // Position text block inside the dark band
  const primaryText: GeneratedLayer | undefined = headline || body
  if (primaryText) {
    const secondaryText = headline ? body : null
    const textBlockHeight =
      primaryText.height +
      (secondaryText ? secondaryText.height : 0) +
      (caption ? 10 + (caption.height || 40) : 0)
    const bottomMargin = 50
    const idealY = template.height - bottomMargin - textBlockHeight
    const minY = BAND_Y + BAND_PADDING
    if (primaryText.y < minY || primaryText.y > template.height - 200) {
      primaryText.y = Math.max(minY, idealY)
    }
    if (secondaryText) {
      secondaryText.y = primaryText.y + primaryText.height
    }
  }

  if (caption) {
    caption.x = MARGIN
    caption.width = TEXT_WIDTH
    caption.textAlign = (body || headline)?.textAlign || 'left'
    const lastText = body || headline
    if (lastText) {
      caption.y = lastText.y + lastText.height + 10
    }
  }

  // Apply accent color to accent shapes
  if (options.accentColor) {
    for (const layer of template.layers) {
      if (layer.type === 'shape' && /accent|bar|line|stripe|divider|highlight/i.test(layer.name)) {
        layer.fillColor = options.accentColor
      }
    }
  }
}
