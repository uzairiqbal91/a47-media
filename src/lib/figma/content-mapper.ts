import type { FigmaCanvasTemplate, DbFigmaTemplateLayer } from './types'

/**
 * Maps wizard-generated content fields to Figma template input variables.
 *
 * For carousel content: each slide's fields are mapped by matching variable names.
 * For graphic content: top-level fields are mapped by matching variable names.
 *
 * The matching is flexible: tries exact match first, then common aliases.
 */
export function mapContentToTemplateInputs(
  content: Record<string, any>,
  template: FigmaCanvasTemplate,
): Record<string, string> {
  const inputs: Record<string, string> = {}
  const inputLayers = template.layers.filter(l => l.requiresInput)

  for (const layer of inputLayers) {
    const varName = (layer.inputName || layer.id).toLowerCase()

    // Try direct match from content fields
    const directValue = findValueByKey(content, varName)
    if (directValue) {
      // Store under layer.id — that's the key KonvaTemplateRenderer uses for lookup
      inputs[layer.id] = directValue
      continue
    }

    // Try common aliases
    const aliases = getAliases(varName)
    for (const alias of aliases) {
      const aliasValue = findValueByKey(content, alias)
      if (aliasValue) {
        inputs[layer.id] = aliasValue
        break
      }
    }
  }

  return inputs
}

/**
 * Maps a single carousel slide's content to template inputs.
 */
export function mapSlideToTemplateInputs(
  slide: Record<string, any>,
  template: FigmaCanvasTemplate,
): Record<string, string> {
  return mapContentToTemplateInputs(slide, template)
}

/**
 * Search for a value in a content object by key (case-insensitive, underscore-tolerant).
 */
function findValueByKey(obj: Record<string, any>, key: string): string | undefined {
  const normalizedKey = key.toLowerCase().replace(/[_\s-]/g, '')

  for (const [k, v] of Object.entries(obj)) {
    const normalizedObjKey = k.toLowerCase().replace(/[_\s-]/g, '')
    if (normalizedObjKey === normalizedKey && typeof v === 'string') {
      return v
    }
  }

  return undefined
}

/**
 * Returns common aliases for template variable names.
 */
function getAliases(varName: string): string[] {
  const aliasMap: Record<string, string[]> = {
    headline: ['title', 'heading', 'main_text', 'slide_title'],
    subheadline: ['subtitle', 'sub_heading', 'description', 'sub_text'],
    body: ['content', 'text', 'body_text', 'copy', 'paragraph'],
    cta: ['call_to_action', 'button_text', 'action'],
    image: ['image_url', 'photo', 'background_image', 'bg_image'],
    author: ['author_name', 'byline', 'writer'],
    source: ['source_name', 'publication', 'outlet'],
    date: ['publish_date', 'created_at', 'timestamp'],
    category: ['topic', 'tag', 'section'],
    quote: ['quote_text', 'blockquote', 'pull_quote'],
    stat: ['statistic', 'number', 'data_point', 'metric'],
  }

  return aliasMap[varName] || []
}

/**
 * Normalizes AI-generated slide content field names to match template layer input_name values.
 *
 * Two-pass matching:
 * 1. Exact match (case-insensitive, underscore/space/dash-tolerant)
 * 2. Alias matching using the shared getAliases() system
 *
 * Non-text fields (like image_url) are preserved as-is.
 */
export function normalizeFigmaSlideContent(
  slideContent: Record<string, string>,
  templateLayers: DbFigmaTemplateLayer[]
): Record<string, string> {
  const expectedNames = templateLayers
    .filter(l => l.requires_input && l.input_name)
    .map(l => l.input_name!)

  const normalized: Record<string, string> = {}
  const usedKeys = new Set<string>()

  // First pass: exact matches (case-insensitive, separator-tolerant)
  for (const [key, value] of Object.entries(slideContent)) {
    const keyNorm = key.toLowerCase().replace(/[_\s-]/g, '')
    const match = expectedNames.find(name =>
      name.toLowerCase().replace(/[_\s-]/g, '') === keyNorm
    )
    if (match) {
      normalized[match] = value
      usedKeys.add(key)
    }
  }

  // Second pass: alias matching for unmatched template fields
  for (const expectedName of expectedNames) {
    if (normalized[expectedName]) continue
    const aliases = getAliases(expectedName.toLowerCase())

    for (const [key, value] of Object.entries(slideContent)) {
      if (usedKeys.has(key)) continue
      const keyNorm = key.toLowerCase().replace(/[_\s-]/g, '')

      // Check if content key matches an alias of the expected template field
      if (aliases.some(a => a.replace(/[_\s-]/g, '') === keyNorm)) {
        normalized[expectedName] = value
        usedKeys.add(key)
        break
      }

      // Reverse: content key's aliases might match the expected template field
      const keyAliases = getAliases(keyNorm)
      const expectedNorm = expectedName.toLowerCase().replace(/[_\s-]/g, '')
      if (keyAliases.some(a => a.replace(/[_\s-]/g, '') === expectedNorm)) {
        normalized[expectedName] = value
        usedKeys.add(key)
        break
      }
    }
  }

  // Preserve unmatched fields (e.g. image_url, position, template_id)
  for (const [key, value] of Object.entries(slideContent)) {
    if (!usedKeys.has(key) && !normalized[key]) {
      normalized[key] = value
    }
  }

  return normalized
}
