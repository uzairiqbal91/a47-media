/**
 * Typed extractor over the `brand_documents.metadata.document_analysis` JSON
 * blob. The upstream analyzer returns a loose shape that has grown over time —
 * centralize the narrowing here so route handlers don't each reimplement it.
 */

export interface ExtractedBrandSignals {
  colors: string[]
  guidelineParts: string[]
}

const HEX6 = /^#[0-9A-Fa-f]{6}$/

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function pushHexColors(target: string[], value: unknown): void {
  if (!Array.isArray(value)) return
  for (const c of value) {
    if (typeof c === 'string' && HEX6.test(c) && !target.includes(c)) {
      target.push(c)
    }
  }
}

function pushStringIf(target: string[], label: string, value: unknown, minLength = 5): void {
  if (typeof value === 'string' && value.length > minLength) {
    target.push(`${label}: ${value}`)
  }
}

function pushStringArrayIf(target: string[], label: string, value: unknown, separator = ', '): void {
  if (Array.isArray(value) && value.length > 0) {
    const strs = value.filter((v): v is string => typeof v === 'string')
    if (strs.length > 0) target.push(`${label}: ${strs.join(separator)}`)
  }
}

/**
 * Narrow and extract color + guideline signals from a single brand document's
 * metadata. Silently ignores any unexpected shape.
 */
export function extractDocumentSignals(metadata: unknown): ExtractedBrandSignals {
  const colors: string[] = []
  const guidelineParts: string[] = []

  if (!isRecord(metadata)) return { colors, guidelineParts }
  const analysis = metadata.document_analysis
  if (!isRecord(analysis)) return { colors, guidelineParts }

  const visual = analysis.visual_analysis
  if (isRecord(visual)) {
    pushHexColors(colors, visual.brand_colors)
    pushHexColors(colors, visual.dominant_colors)

    const signals = visual.visual_brand_signals
    if (isRecord(signals)) {
      pushHexColors(colors, signals.dominant_colors)
    }

    pushStringIf(guidelineParts, 'Typography', visual.typography)
    pushStringIf(guidelineParts, 'Layout', visual.layout_style)
    pushStringIf(guidelineParts, 'Mood & Tone', visual.mood_and_tone)
    pushStringIf(guidelineParts, 'Brand Personality', visual.brand_personality)
    pushStringIf(guidelineParts, 'Logos & Icons', visual.logos_and_icons)
    pushStringIf(guidelineParts, 'Imagery Style', visual.imagery_style)
    pushStringArrayIf(guidelineParts, 'Style Keywords', visual.style_keywords)
  }

  const synthesis = analysis.synthesis
  if (isRecord(synthesis)) {
    const brandElements = synthesis.brand_elements
    if (isRecord(brandElements)) {
      if (typeof brandElements.visual_identity === 'string') {
        guidelineParts.push(`Visual Identity: ${brandElements.visual_identity}`)
      }
      if (typeof brandElements.voice_and_tone === 'string') {
        guidelineParts.push(`Voice & Tone: ${brandElements.voice_and_tone}`)
      }
      if (typeof brandElements.key_messaging === 'string') {
        guidelineParts.push(`Key Messaging: ${brandElements.key_messaging}`)
      }
      if (typeof brandElements.target_audience === 'string') {
        guidelineParts.push(`Target Audience: ${brandElements.target_audience}`)
      }
    }

    pushStringArrayIf(guidelineParts, 'Personality Traits', synthesis.brand_personality_traits)
    pushStringIf(guidelineParts, 'Style Direction', synthesis.style_direction)

    if (Array.isArray(synthesis.recommendations) && synthesis.recommendations.length > 0) {
      const recs = synthesis.recommendations.filter((v): v is string => typeof v === 'string')
      if (recs.length > 0) {
        guidelineParts.push(`Recommendations:\n${recs.map(r => `- ${r}`).join('\n')}`)
      }
    }
  }

  return { colors, guidelineParts }
}
