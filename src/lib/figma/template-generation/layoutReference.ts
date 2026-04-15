export interface LayoutReferenceInput {
  template: {
    name: string
    width: number
    height: number
    background_color: string | null
  }
  layers: Array<{
    layer_type: string
    name: string
    input_name: string | null
    x: number
    y: number
    width: number
    height: number
    font_size: number | null
    font_weight: number | null
    fill_color: string | null
  }>
}

/**
 * Serialize a system template's structure into a text snippet the LLM can use
 * as layout inspiration. Output is clearly delimited so the model treats it as
 * reference data, not instructions.
 */
export function buildLayoutReference(input: LayoutReferenceInput): string {
  const { template, layers } = input
  const lines: string[] = []
  lines.push('LAYOUT REFERENCE (use as structural INSPIRATION — create a FRESH unique design, do NOT copy exactly):')
  lines.push(`Base: "${template.name}" — ${template.width}x${template.height}, background: ${template.background_color || 'dark'}`)
  lines.push('Layers (bottom to top):')

  layers.forEach((l, i) => {
    const desc = [
      l.layer_type,
      `"${l.input_name || l.name}"`,
      `(${l.x},${l.y} ${l.width}x${l.height})`,
    ]
    if (l.font_size) desc.push(`${l.font_size}px`)
    if (l.font_weight) desc.push(`weight:${l.font_weight}`)
    if (l.fill_color) desc.push(`fill:${l.fill_color}`)
    lines.push(`${i + 1}. ${desc.join(' ')}`)
  })

  lines.push('')
  lines.push("Use this layout structure as INSPIRATION. Create a new template that follows the same general arrangement but with the user's brand identity fully applied. Reinterpret creatively — different shapes, adjusted spacing, fresh accent positions.")

  return lines.join('\n')
}
