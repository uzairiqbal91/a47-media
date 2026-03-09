import type { DocumentVisualAnalysis, DocumentSynthesis } from '@/types/brand-rag'

/**
 * Build text chunks from document analysis results for vector storage.
 * Shared between the standalone analyze route and the inline process route.
 */
export function buildAnalysisChunks(
  fileName: string,
  synthesis: DocumentSynthesis | null,
  visualAnalysis: DocumentVisualAnalysis | null
): string[] {
  const chunks: string[] = []

  if (synthesis?.summary) {
    chunks.push(`[Document Analysis: ${fileName}]\nSummary: ${synthesis.summary}`)
  }
  if (synthesis?.key_insights && synthesis.key_insights.length > 0) {
    chunks.push(`[Key Insights: ${fileName}]\n${synthesis.key_insights.map(ins => `- ${ins}`).join('\n')}`)
  }
  if (synthesis?.brand_elements) {
    const be = synthesis.brand_elements
    const parts: string[] = []
    if (be.voice_and_tone && be.voice_and_tone !== 'Not applicable') parts.push(`Voice & Tone: ${be.voice_and_tone}`)
    if (be.visual_identity && be.visual_identity !== 'Not applicable') parts.push(`Visual Identity: ${be.visual_identity}`)
    if (be.key_messaging && be.key_messaging !== 'Not applicable') parts.push(`Key Messaging: ${be.key_messaging}`)
    if (be.target_audience && be.target_audience !== 'Not applicable') parts.push(`Target Audience: ${be.target_audience}`)
    if (parts.length > 0) {
      chunks.push(`[Brand Elements: ${fileName}]\n${parts.join('\n')}`)
    }
  }
  if (visualAnalysis) {
    const vaParts: string[] = []
    if (visualAnalysis.description) vaParts.push(`Description: ${visualAnalysis.description}`)
    if (visualAnalysis.content_summary) vaParts.push(`Content Summary: ${visualAnalysis.content_summary}`)
    if (visualAnalysis.brand_colors && visualAnalysis.brand_colors.length > 0) vaParts.push(`Brand Colors: ${visualAnalysis.brand_colors.join(', ')}`)
    if (visualAnalysis.color_analysis) vaParts.push(`Color Analysis: ${visualAnalysis.color_analysis}`)
    if (visualAnalysis.typography) vaParts.push(`Typography: ${visualAnalysis.typography}`)
    if (visualAnalysis.logos_and_icons) vaParts.push(`Logos & Icons: ${visualAnalysis.logos_and_icons}`)
    if (visualAnalysis.layout_style) vaParts.push(`Layout: ${visualAnalysis.layout_style}`)
    if (visualAnalysis.imagery_style) vaParts.push(`Imagery Style: ${visualAnalysis.imagery_style}`)
    if (visualAnalysis.mood_and_tone) vaParts.push(`Mood & Tone: ${visualAnalysis.mood_and_tone}`)
    if (visualAnalysis.brand_personality) vaParts.push(`Brand Personality: ${visualAnalysis.brand_personality}`)
    if (visualAnalysis.emotional_impact) vaParts.push(`Emotional Impact: ${visualAnalysis.emotional_impact}`)
    if (visualAnalysis.key_text_detected && visualAnalysis.key_text_detected.length > 0) vaParts.push(`Key Text: ${visualAnalysis.key_text_detected.join(', ')}`)
    if (visualAnalysis.style_keywords && visualAnalysis.style_keywords.length > 0) vaParts.push(`Style Keywords: ${visualAnalysis.style_keywords.join(', ')}`)
    if (visualAnalysis.suggested_use_cases) vaParts.push(`Suggested Use Cases: ${visualAnalysis.suggested_use_cases}`)
    if (vaParts.length > 0) {
      chunks.push(`[Visual Analysis: ${fileName}]\n${vaParts.join('\n')}`)
    }
  }
  if (synthesis?.brand_personality_traits && synthesis.brand_personality_traits.length > 0 || synthesis?.style_direction) {
    const sdParts: string[] = []
    if (synthesis?.brand_personality_traits && synthesis.brand_personality_traits.length > 0) sdParts.push(`Brand Personality Traits: ${synthesis.brand_personality_traits.join(', ')}`)
    if (synthesis?.style_direction) sdParts.push(`Style Direction: ${synthesis.style_direction}`)
    if (sdParts.length > 0) {
      chunks.push(`[Brand Style & Personality: ${fileName}]\n${sdParts.join('\n')}`)
    }
  }
  if (synthesis?.recommendations && synthesis.recommendations.length > 0) {
    chunks.push(`[Recommendations: ${fileName}]\n${synthesis.recommendations.map(r => `- ${r}`).join('\n')}`)
  }
  if (synthesis?.actionable_takeaways && synthesis.actionable_takeaways.length > 0) {
    chunks.push(`[Takeaways: ${fileName}]\n${synthesis.actionable_takeaways.map(t => `- ${t}`).join('\n')}`)
  }

  return chunks
}
