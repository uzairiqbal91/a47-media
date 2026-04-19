/**
 * End-slide CTA overrides shared across server render, client display, and editor bridge.
 *
 * End slides (last slide in a carousel) use the template's default headline
 * ("FOLLOW US FOR MORE NEWS & STORIES") and a story-specific CTA that the AI
 * generates into `cta_text`. Short CTAs are padded so the subtitle visually
 * balances the layout (2 lines ≈ 8+ words).
 *
 * Keep the name regex, min-word threshold, and fallback suffix here — they must
 * stay identical across render-figma-slides, FigmaSlideDisplay, and
 * carousel-layer-bridge, or output will drift.
 */

const END_SLIDE_NAME_REGEX = /end[_\s-]?slide/i
const CTA_MIN_WORDS = 8
const CTA_FALLBACK_SUFFIX = ' and stay updated on the latest stories'

export function isEndSlide(templateName: string): boolean {
  return END_SLIDE_NAME_REGEX.test(templateName)
}

export function padCta(cta: string): string {
  if (!cta) return cta
  if (cta.split(/\s+/).length >= CTA_MIN_WORDS) return cta
  return cta.replace(/\.?\s*$/, '') + CTA_FALLBACK_SUFFIX
}

type EndSlideLayerShape = {
  type: string
  inputName?: string | null
  textContent?: string | null
}

type EndSlideTemplateShape = {
  name: string
  layers: readonly EndSlideLayerShape[]
}

/**
 * Returns a copy of `content` with end-slide CTA fields overridden:
 *   - headline → template default (`layer.textContent`)
 *   - subtitle → padded value of `cta_text` ?? `subtitle` ?? template default
 *
 * For non-end-slide templates, returns `content` unchanged (same reference).
 */
export function applyEndSlideOverrides(
  template: EndSlideTemplateShape,
  content: Record<string, string>,
): Record<string, string> {
  if (!isEndSlide(template.name)) return content

  const result = { ...content }
  for (const layer of template.layers) {
    if (layer.type !== 'text' || !layer.inputName) continue

    if (layer.inputName === 'headline' && layer.textContent) {
      result.headline = layer.textContent
    } else if (layer.inputName === 'subtitle') {
      result.subtitle = padCta(result.cta_text || result.subtitle || layer.textContent || '')
    }
  }
  return result
}
