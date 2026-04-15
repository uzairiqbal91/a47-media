import type { GeneratedTemplate, GeneratedLayer } from './types'
import { scrubLayerAssetUrl } from './validateAssetUrl'

const VALID_LAYER_TYPES = ['text', 'image', 'overlay', 'shape', 'decorative']

/**
 * Clamp/round layer fields returned by the LLM into safe bounds and strip any
 * assetUrl that doesn't pass the SSRF allowlist. Returns a new template — never
 * mutates the input.
 */
export function sanitizeGeneratedTemplate(
  raw: GeneratedTemplate,
  index: number,
): GeneratedTemplate {
  const name = raw.name || `AI Template ${index + 1}`
  const width = raw.width || 1080
  const height = raw.height || 1350

  const layers: GeneratedLayer[] = (raw.layers || []).map(layer => {
    const layerType = VALID_LAYER_TYPES.includes(layer.type) ? layer.type : 'shape'
    // Force requiresInput for image and text layers — AI often omits it.
    const requiresInput = layerType === 'image' || layerType === 'text' ? true : !!layer.requiresInput
    const inputName = layerType === 'image'
      ? (layer.inputName || 'image')
      : (layer.inputName || undefined)

    const sanitized: GeneratedLayer = {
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
    }

    scrubLayerAssetUrl(sanitized)
    return sanitized
  })

  return {
    name,
    width,
    height,
    background: raw.background || { type: 'solid', color: '#000000' },
    layers,
  }
}
