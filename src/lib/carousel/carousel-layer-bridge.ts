/**
 * Bridge functions to convert between CarouselSlideCopy (DB format)
 * and Layer[] (editor format used by KonvaTemplateRenderer / LayerList / LayerProperties).
 *
 * This allows the carousel editor to reuse the same figma editor components
 * while keeping carousel_copy as the source of truth in the database.
 */

import type { Layer, DbFigmaTemplateLayer } from '@/lib/figma/types'
import type { FigmaCanvasTemplate } from '@/lib/figma/types'
import type { CarouselSlideCopy, SlideLayerOverride } from '@/types/database'
import { normalizeFigmaSlideContent } from '@/lib/figma/content-mapper'

/**
 * Convert a carousel slide + its DB template into Layer[] for the editor.
 * Merges slide content (text values, image URLs) and layer_overrides onto
 * the template's base layers.
 *
 * Applies the same smart text placement as FigmaSlideDisplay:
 * for exactly 2 text input layers, shorter text → visually prominent layer
 * (fillColor layer first, then bigger font layer). This ensures the edit
 * screen matches the display view.
 */
export function carouselSlideToLayers(
  slide: CarouselSlideCopy,
  template: FigmaCanvasTemplate,
): Layer[] {
  // Normalize content field names to match template layer inputNames
  // (same normalization as FigmaSlideDisplay — handles body→subtitle, title→headline, etc.)
  const inputLayers = template.layers
    .filter(l => l.inputName)
    .map(l => ({
      input_name: l.inputName!,
      requires_input: true,
      layer_type: l.type,
    } as unknown as DbFigmaTemplateLayer))
  const content = normalizeFigmaSlideContent(slide.content || {}, inputLayers)

  // Detect end slides — same logic as render-figma-slides/route.ts
  const isEndSlide = /end[_\s-]?slide/i.test(template.name)

  // For end slides, override content so CTA text layers keep template defaults:
  // - headline: always use template default ("FOLLOW US FOR MORE NEWS & STORIES")
  // - subtitle: map from cta_text if AI didn't provide subtitle directly
  if (isEndSlide) {
    for (const layer of template.layers) {
      if (layer.type === 'text' && layer.inputName) {
        if (layer.inputName === 'headline' && layer.textContent) {
          // Force template default ("FOLLOW US FOR MORE NEWS & STORIES")
          content[layer.inputName] = layer.textContent
        } else if (layer.inputName === 'subtitle') {
          // AI generates story-specific CTA in "cta_text" — prefer it over subtitle
          let ctaText = content['cta_text'] || content['subtitle'] || ''
          // Ensure CTA is at least 2 lines (~8+ words) for visual balance
          if (ctaText && ctaText.split(/\s+/).length < 8) {
            ctaText = ctaText.replace(/\.?\s*$/, '') + ' and stay updated on the latest stories'
          }
          content['subtitle'] = ctaText
        }
      }
    }
  }

  // First pass: collect text layers with inputName and their content values
  // (includes all text layers with inputName, not just requiresInput — matches FigmaSlideDisplay)
  const textInputEntries: { layerIdx: number; layer: Layer; content: string }[] = []
  for (let i = 0; i < template.layers.length; i++) {
    const layer = template.layers[i]
    if (layer.type === 'text' && layer.inputName) {
      const val = content[layer.inputName]
      if (val !== undefined && val !== null && String(val).length > 0) {
        textInputEntries.push({ layerIdx: i, layer, content: String(val) })
      }
    }
  }

  // Check if all entries matched their layer's exact inputName — if so, skip smart swap.
  // (prevents swapping: e.g., credit="A47 News" would get swapped into the headline position
  //  by the length-based heuristic because it's shorter)
  const allExactMatch = textInputEntries.every(e =>
    e.layer.inputName && content[e.layer.inputName] === e.content
  )

  // Smart placement: for exactly 2 text layers where keys didn't match directly,
  // assign shorter text to the visually prominent layer (fillColor or bigger font).
  let textSwapMap: Record<string, string> | null = null
  if (textInputEntries.length === 2 && !allExactMatch) {
    const [a, b] = textInputEntries
    const [shorter, longer] = a.content.length <= b.content.length
      ? [a.content, b.content]
      : [b.content, a.content]

    const withFill = textInputEntries.find(e => e.layer.fillColor)
    const withoutFill = textInputEntries.find(e => !e.layer.fillColor)

    if (withFill && withoutFill) {
      // Colored container = headline (shorter text) position
      textSwapMap = {
        [withFill.layer.id]: shorter,
        [withoutFill.layer.id]: longer,
      }
    } else {
      // No fillColor → bigger font = headline (shorter text) position
      const bigger = a.layer.fontSize! >= (b.layer.fontSize || 0) ? a : b
      const smaller = bigger === a ? b : a
      textSwapMap = {
        [bigger.layer.id]: shorter,
        [smaller.layer.id]: longer,
      }
    }
  }

  return template.layers.map(layer => {
    const override = slide.layer_overrides?.[layer.name] ?? {}

    // Determine text value: use smart placement if available, else direct inputName mapping.
    // Blank out unmatched text layers when slide content exists (prevents template placeholder text).
    let textValue: string | undefined
    if (layer.type === 'text' && layer.inputName) {
      if (textSwapMap && textSwapMap[layer.id] !== undefined) {
        textValue = textSwapMap[layer.id]
      } else {
        const contentVal = content[layer.inputName]
        textValue = contentVal !== undefined && contentVal !== null ? String(contentVal) : undefined
      }
    }
    // If at least one text entry matched and this input layer didn't get a value, blank it out
    // to prevent template placeholder text (e.g. "A47 News") from showing.
    // Only blank layers WITH inputName — static/CTA layers (no inputName) keep their textContent.
    // Only blank when textInputEntries matched — end slides with no matched text keep CTA text.
    if (layer.type === 'text' && layer.inputName && textValue === undefined && textInputEntries.length > 0) {
      textValue = ''
    }

    return {
      ...layer,
      // Apply position/size overrides
      x: override.x ?? layer.x,
      y: override.y ?? layer.y,
      width: override.width ?? layer.width,
      height: override.height ?? layer.height,
      // Apply text content from slide
      textContent: textValue ?? layer.textContent,
      // Keep template's original assetUrl intact (mask/clip PNG for Figma templates).
      // User's image_url is provided via the `values` map in CarouselEditor,
      // so the renderer treats it as a user input image (cover-cropped, not stretched).
      // Apply style overrides
      fontSize: override.fontSize ?? layer.fontSize,
      fontFamily: override.fontFamily ?? layer.fontFamily,
      fontWeight: override.fontWeight ? Number(override.fontWeight) : layer.fontWeight,
      textColor: override.color ?? layer.textColor,
      textAlign: override.textAlign ?? layer.textAlign,
      lineHeight: override.lineHeight ?? layer.lineHeight,
      opacity: override.opacity ?? layer.opacity,
      // Apply visibility
      visible: override.hidden ? false : (layer.visible ?? true),
    }
  })
}

/**
 * Extract changes from the editor's Layer[] back into CarouselSlideCopy format.
 * Compares each layer against the template baseline to generate minimal overrides.
 */
export function layersToCarouselSlide(
  layers: Layer[],
  existingSlide: CarouselSlideCopy,
  template: FigmaCanvasTemplate,
): CarouselSlideCopy {
  const newContent: Record<string, string> = { ...existingSlide.content }
  const newWordCounts: Record<string, number> = { ...existingSlide.word_counts }
  const newOverrides: Record<string, SlideLayerOverride> = {}
  let newImageUrl = existingSlide.image_url

  for (const layer of layers) {
    const baseLayer = template.layers.find(l => l.id === layer.id)
    if (!baseLayer) continue

    // Extract text content changes
    if (layer.type === 'text' && layer.inputName && layer.textContent !== undefined) {
      newContent[layer.inputName] = layer.textContent
      newWordCounts[layer.inputName] = countWords(layer.textContent)
    }

    // Image URL is managed via the values map in CarouselEditor, not via layer.assetUrl.
    // layer.assetUrl holds the template's mask/clip asset — do not extract it as user image.

    // Build layer override (only changed properties)
    const override: SlideLayerOverride = {}
    if (layer.x !== baseLayer.x) override.x = layer.x
    if (layer.y !== baseLayer.y) override.y = layer.y
    if (layer.width !== baseLayer.width) override.width = layer.width
    if (layer.height !== baseLayer.height) override.height = layer.height
    if (layer.fontSize !== baseLayer.fontSize) override.fontSize = layer.fontSize
    if (layer.opacity !== baseLayer.opacity) override.opacity = layer.opacity
    if ((layer.visible === false) !== (baseLayer.visible === false)) override.hidden = layer.visible === false
    if (layer.fontFamily !== baseLayer.fontFamily) override.fontFamily = layer.fontFamily
    if (layer.fontWeight !== baseLayer.fontWeight) override.fontWeight = String(layer.fontWeight)
    if (layer.textColor !== baseLayer.textColor) override.color = layer.textColor
    if (layer.textAlign !== baseLayer.textAlign) override.textAlign = layer.textAlign
    if (layer.lineHeight !== baseLayer.lineHeight) override.lineHeight = layer.lineHeight

    if (Object.keys(override).length > 0) {
      newOverrides[layer.name] = override
    }
  }

  return {
    ...existingSlide,
    content: newContent,
    word_counts: newWordCounts,
    image_url: newImageUrl,
    layer_overrides: Object.keys(newOverrides).length > 0 ? newOverrides : existingSlide.layer_overrides,
  }
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}
