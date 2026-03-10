import type { DocumentVisualAnalysis, DocumentSynthesis } from '@/types/brand-rag'

/**
 * Build text chunks from document analysis results for vector storage.
 * Shared between the standalone analyze route and the inline process route.
 *
 * Each chunk is prefixed with [Section: FileName] for context when retrieved via RAG search.
 * All analysis chunks get stored with chunk_type='analysis' metadata to distinguish
 * them from raw extracted text chunks (chunk_type='content').
 *
 * Handles both standard document analysis AND social media post analysis
 * (which returns different visual analysis fields like products_detected, visual_brand_signals).
 */
export function buildAnalysisChunks(
  fileName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  synthesis: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  visualAnalysis: any
): string[] {
  const chunks: string[] = []

  if (!synthesis && !visualAnalysis) return chunks

  // --- Synthesis sections (works for document, social profile, and social post) ---
  if (synthesis) {
    if (synthesis.summary) {
      chunks.push(`[Document Analysis: ${fileName}]\nSummary: ${synthesis.summary}`)
    }
    if (synthesis.document_type) {
      chunks.push(`[Document Type: ${fileName}]\nType: ${synthesis.document_type}`)
    }
    if (Array.isArray(synthesis.key_topics) && synthesis.key_topics.length > 0) {
      chunks.push(`[Key Topics: ${fileName}]\n${synthesis.key_topics.map((t: string) => `- ${t}`).join('\n')}`)
    }
    if (Array.isArray(synthesis.key_insights) && synthesis.key_insights.length > 0) {
      chunks.push(`[Key Insights: ${fileName}]\n${synthesis.key_insights.map((ins: string) => `- ${ins}`).join('\n')}`)
    }
    if (synthesis.brand_elements) {
      const be = synthesis.brand_elements
      const parts: string[] = []
      if (be.voice_and_tone && be.voice_and_tone !== 'Not applicable') parts.push(`Voice & Tone: ${be.voice_and_tone}`)
      if (be.visual_identity && be.visual_identity !== 'Not applicable') parts.push(`Visual Identity: ${be.visual_identity}`)
      if (be.key_messaging && be.key_messaging !== 'Not applicable') parts.push(`Key Messaging: ${be.key_messaging}`)
      if (be.target_audience && be.target_audience !== 'Not applicable') parts.push(`Target Audience: ${be.target_audience}`)
      if (be.music_and_sound) parts.push(`Music & Sound: ${be.music_and_sound}`)
      if (be.verbal_identity) parts.push(`Verbal Identity: ${be.verbal_identity}`)
      if (parts.length > 0) {
        chunks.push(`[Brand Elements: ${fileName}]\n${parts.join('\n')}`)
      }
    }
    if (synthesis.content_structure) {
      const cs = typeof synthesis.content_structure === 'string'
        ? synthesis.content_structure
        : JSON.stringify(synthesis.content_structure)
      chunks.push(`[Content Structure: ${fileName}]\n${cs}`)
    }
    if (Array.isArray(synthesis.brand_personality_traits) && synthesis.brand_personality_traits.length > 0 || synthesis.style_direction) {
      const sdParts: string[] = []
      if (Array.isArray(synthesis.brand_personality_traits) && synthesis.brand_personality_traits.length > 0) {
        sdParts.push(`Brand Personality Traits: ${synthesis.brand_personality_traits.join(', ')}`)
      }
      if (synthesis.style_direction) sdParts.push(`Style Direction: ${synthesis.style_direction}`)
      if (sdParts.length > 0) {
        chunks.push(`[Brand Style & Personality: ${fileName}]\n${sdParts.join('\n')}`)
      }
    }
    if (Array.isArray(synthesis.recommendations) && synthesis.recommendations.length > 0) {
      chunks.push(`[Recommendations: ${fileName}]\n${synthesis.recommendations.map((r: string) => `- ${r}`).join('\n')}`)
    }
    if (Array.isArray(synthesis.actionable_takeaways) && synthesis.actionable_takeaways.length > 0) {
      chunks.push(`[Takeaways: ${fileName}]\n${synthesis.actionable_takeaways.map((t: string) => `- ${t}`).join('\n')}`)
    }
  }

  // --- Visual Analysis sections ---
  if (visualAnalysis) {
    // Standard document visual analysis fields
    const stdParts: string[] = []
    if (visualAnalysis.description) stdParts.push(`Description: ${visualAnalysis.description}`)
    if (visualAnalysis.content_summary) stdParts.push(`Content Summary: ${visualAnalysis.content_summary}`)
    if (Array.isArray(visualAnalysis.brand_colors) && visualAnalysis.brand_colors.length > 0) stdParts.push(`Brand Colors: ${visualAnalysis.brand_colors.join(', ')}`)
    if (visualAnalysis.color_analysis) stdParts.push(`Color Analysis: ${visualAnalysis.color_analysis}`)
    if (visualAnalysis.typography) stdParts.push(`Typography: ${visualAnalysis.typography}`)
    if (visualAnalysis.logos_and_icons) stdParts.push(`Logos & Icons: ${visualAnalysis.logos_and_icons}`)
    if (visualAnalysis.layout_style) stdParts.push(`Layout: ${visualAnalysis.layout_style}`)
    if (visualAnalysis.imagery_style) stdParts.push(`Imagery Style: ${visualAnalysis.imagery_style}`)
    if (visualAnalysis.visual_hierarchy) stdParts.push(`Visual Hierarchy: ${visualAnalysis.visual_hierarchy}`)
    if (visualAnalysis.mood_and_tone) stdParts.push(`Mood & Tone: ${visualAnalysis.mood_and_tone}`)
    if (visualAnalysis.brand_personality) stdParts.push(`Brand Personality: ${visualAnalysis.brand_personality}`)
    if (visualAnalysis.emotional_impact) stdParts.push(`Emotional Impact: ${visualAnalysis.emotional_impact}`)
    if (Array.isArray(visualAnalysis.key_text_detected) && visualAnalysis.key_text_detected.length > 0) stdParts.push(`Key Text: ${visualAnalysis.key_text_detected.join(', ')}`)
    if (Array.isArray(visualAnalysis.style_keywords) && visualAnalysis.style_keywords.length > 0) stdParts.push(`Style Keywords: ${visualAnalysis.style_keywords.join(', ')}`)
    if (visualAnalysis.suggested_use_cases) stdParts.push(`Suggested Use Cases: ${visualAnalysis.suggested_use_cases}`)

    // Social post visual analysis fields (from SOCIAL_POST_VISION_PROMPT)
    if (visualAnalysis.post_type) stdParts.push(`Post Type: ${visualAnalysis.post_type}`)
    if (visualAnalysis.visual_mood) stdParts.push(`Visual Mood: ${visualAnalysis.visual_mood}`)
    if (visualAnalysis.target_audience_signal) stdParts.push(`Target Audience Signal: ${visualAnalysis.target_audience_signal}`)
    if (visualAnalysis.content_strategy_signal) stdParts.push(`Content Strategy: ${visualAnalysis.content_strategy_signal}`)

    // Products detected in social posts
    if (Array.isArray(visualAnalysis.products_detected) && visualAnalysis.products_detected.length > 0) {
      const productLines = visualAnalysis.products_detected.map((p: { product?: string; category?: string; how_presented?: string; presentation_style?: string }) =>
        `- ${p.product || 'Unknown'} (${p.category || 'other'}): ${p.how_presented || ''} [${p.presentation_style || ''}]`
      )
      stdParts.push(`Products Detected:\n${productLines.join('\n')}`)
    }

    // Visual brand signals from social posts
    if (visualAnalysis.visual_brand_signals) {
      const vbs = visualAnalysis.visual_brand_signals
      if (Array.isArray(vbs.dominant_colors) && vbs.dominant_colors.length > 0) stdParts.push(`Dominant Colors: ${vbs.dominant_colors.join(', ')}`)
      if (vbs.color_mood) stdParts.push(`Color Mood: ${vbs.color_mood}`)
      if (vbs.content_format) stdParts.push(`Content Format: ${vbs.content_format}`)
      if (vbs.photography_style) stdParts.push(`Photography Style: ${vbs.photography_style}`)
      if (vbs.lighting) stdParts.push(`Lighting: ${vbs.lighting}`)
      if (vbs.composition) stdParts.push(`Composition: ${vbs.composition}`)
      if (Array.isArray(vbs.text_overlays) && vbs.text_overlays.length > 0) stdParts.push(`Text Overlays: ${vbs.text_overlays.join(', ')}`)
      if (vbs.brand_marks) stdParts.push(`Brand Marks: ${vbs.brand_marks}`)
    }

    // Key observations and actionable insights from social post vision
    if (Array.isArray(visualAnalysis.key_observations) && visualAnalysis.key_observations.length > 0) {
      stdParts.push(`Key Observations:\n${visualAnalysis.key_observations.map((o: string) => `- ${o}`).join('\n')}`)
    }
    if (Array.isArray(visualAnalysis.actionable_insights) && visualAnalysis.actionable_insights.length > 0) {
      stdParts.push(`Actionable Insights:\n${visualAnalysis.actionable_insights.map((i: string) => `- ${i}`).join('\n')}`)
    }

    if (stdParts.length > 0) {
      chunks.push(`[Visual Analysis: ${fileName}]\n${stdParts.join('\n')}`)
    }
  }

  return chunks
}
