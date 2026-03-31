/**
 * Bridge functions to convert between CarouselSlideCopy (DB format)
 * and Layer[] (editor format used by KonvaTemplateRenderer / LayerList / LayerProperties).
 *
 * This allows the carousel editor to reuse the same figma editor components
 * while keeping carousel_copy as the source of truth in the database.
 */

import type { Layer } from '@/lib/figma/types'
import type { FigmaCanvasTemplate } from '@/lib/figma/types'
import type { CarouselSlideCopy, SlideLayerOverride } from '@/types/database'

/**
 * Convert a carousel slide + its DB template into Layer[] for the editor.
 * Merges slide content (text values, image URLs) and layer_overrides onto
 * the template's base layers.
 */
export function carouselSlideToLayers(
  slide: CarouselSlideCopy,
  template: FigmaCanvasTemplate,
): Layer[] {
  return template.layers.map(layer => {
    const override = slide.layer_overrides?.[layer.name] ?? {}

    // Determine text value: from slide.content using the layer's inputName/contentKey.
    // Only set textValue if the key actually exists in content — otherwise let the
    // template's default textContent show through (prevents blank text after template change).
    let textValue: string | undefined
    if (layer.type === 'text' && layer.inputName) {
      const contentVal = slide.content?.[layer.inputName]
      textValue = contentVal !== undefined && contentVal !== null ? String(contentVal) : undefined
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
