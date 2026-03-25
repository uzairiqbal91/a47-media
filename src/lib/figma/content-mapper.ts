import type { FigmaCanvasTemplate } from './types'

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
