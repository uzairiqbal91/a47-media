import type { DbFigmaTemplateLayer, Layer, LayerType } from './types'

/**
 * Map a raw `figma_template_layers` row to the frontend `Layer` shape.
 * Shared by TemplateCard, TemplatePicker, and any other inline renderer.
 */
export function mapDbLayer(lr: DbFigmaTemplateLayer): Layer {
  const type: LayerType = (['text', 'image', 'decorative', 'overlay', 'shape'].includes(lr.layer_type)
    ? lr.layer_type
    : 'decorative') as LayerType

  return {
    id: lr.layer_key,
    name: lr.name,
    type,
    x: lr.x,
    y: lr.y,
    width: lr.width,
    height: lr.height,
    opacity: lr.opacity,
    fillColor: lr.fill_color || undefined,
    textColor: lr.text_color || undefined,
    fontFamily: lr.font_family || undefined,
    fontWeight: lr.font_weight || undefined,
    fontSize: lr.font_size || undefined,
    textAlign: (lr.text_align as Layer['textAlign']) || undefined,
    lineHeight: lr.line_height || undefined,
    gradientStops: lr.gradient_stops || undefined,
    assetUrl: lr.asset_url || undefined,
    inputName: lr.input_name || undefined,
    borderRadius: lr.border_radius || undefined,
    requiresInput: lr.requires_input ?? false,
    textContent: lr.text_content || undefined,
    rotation: lr.rotation ?? undefined,
    visible: lr.visible ?? true,
  }
}

/** Sort helper used by callers that receive unsorted layer rows. */
export function sortByLayerOrder(rows: DbFigmaTemplateLayer[]): DbFigmaTemplateLayer[] {
  return [...rows].sort((a, b) => a.layer_order - b.layer_order)
}
