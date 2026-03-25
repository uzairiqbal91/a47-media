import type { DbFigmaTemplateLayer } from './types'

interface TemplateWithLayers {
  name: string
  width: number
  height: number
  layers: DbFigmaTemplateLayer[]
}

/**
 * Builds an AI-friendly text description of Figma templates for use in the copy generation prompt.
 * Extracts text layers with their constraints so AI knows what fields to fill and their limits.
 */
export function formatFigmaTemplatesForPrompt(
  assignments: { slideIndex: number; templateId: string }[],
  templatesWithLayers: Map<string, TemplateWithLayers>,
): string {
  const lines: string[] = []

  // Group assignments by template ID for deduplication
  const templateSlides = new Map<string, number[]>()
  for (const a of assignments) {
    const existing = templateSlides.get(a.templateId) || []
    existing.push(a.slideIndex + 1) // 1-indexed for AI readability
    templateSlides.set(a.templateId, existing)
  }

  lines.push('## TEMPLATE DEFINITIONS')
  lines.push('')

  for (const [templateId, slidePositions] of templateSlides) {
    const template = templatesWithLayers.get(templateId)
    if (!template) continue

    lines.push(`### Template: "${template.name}" (${template.width}×${template.height})`)
    lines.push(`Used on slide(s): ${slidePositions.join(', ')}`)
    lines.push('')

    // Extract text input layers
    const inputLayers = template.layers.filter(
      l => l.layer_type === 'text' && l.requires_input
    )

    if (inputLayers.length === 0) {
      lines.push('No text input fields (static template)')
      lines.push('')
      continue
    }

    lines.push('Text fields:')
    for (const layer of inputLayers) {
      const fieldName = layer.input_name || layer.layer_key
      const constraints: string[] = []
      if (layer.min_words) constraints.push(`min ${layer.min_words} words`)
      if (layer.max_words) constraints.push(`max ${layer.max_words} words`)
      if (layer.max_characters) constraints.push(`max ${layer.max_characters} chars`)
      const constraintStr = constraints.length > 0 ? ` (${constraints.join(', ')})` : ''
      lines.push(`  - **${fieldName}**: ${layer.name}${constraintStr}`)
    }

    // Extract image input layers
    const imageLayers = template.layers.filter(
      l => l.layer_type === 'image' && l.requires_input
    )
    if (imageLayers.length > 0) {
      lines.push(`Image fields: ${imageLayers.map(l => l.input_name || l.layer_key).join(', ')}`)
    }

    lines.push('')
  }

  // Per-slide assignment list
  lines.push('## SLIDE ASSIGNMENTS')
  lines.push('')
  for (const a of assignments) {
    const template = templatesWithLayers.get(a.templateId)
    const name = template?.name || a.templateId
    lines.push(`- Slide ${a.slideIndex + 1}: "${name}"`)
  }

  return lines.join('\n')
}

/**
 * Builds a template text limits lookup for enforceTextLimits from Figma template layers.
 * Returns Record<templateId, Record<fieldName, { min_words, max_words, max_characters }>>
 */
export function buildFigmaTemplateLimitsLookup(
  templatesWithLayers: Map<string, TemplateWithLayers>,
): Record<string, Record<string, { min_words: number; max_words: number; max_characters?: number }>> {
  const lookup: Record<string, Record<string, { min_words: number; max_words: number; max_characters?: number }>> = {}

  for (const [templateId, template] of templatesWithLayers) {
    const fields: Record<string, { min_words: number; max_words: number; max_characters?: number }> = {}

    for (const layer of template.layers) {
      if (layer.layer_type !== 'text' || !layer.requires_input) continue
      const fieldName = layer.input_name || layer.layer_key
      fields[fieldName] = {
        min_words: layer.min_words || 1,
        max_words: layer.max_words || 100,
        ...(layer.max_characters ? { max_characters: layer.max_characters } : {}),
      }
    }

    if (Object.keys(fields).length > 0) {
      lookup[templateId] = fields
    }
  }

  return lookup
}
