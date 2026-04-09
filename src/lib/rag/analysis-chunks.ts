import type { DocumentVisualAnalysis, DocumentSynthesis, SocialPostVisualAnalysis } from '@/types/brand-rag'
import { chunkText, type Chunk } from './chunker'

/** Map [Header: fileName] patterns to section type slugs for vector metadata. */
export const SECTION_TYPE_MAP: Record<string, string> = {
  'document analysis': 'summary',
  'document type': 'summary',
  'key topics': 'key_topics',
  'key insights': 'key_insights',
  'brand elements': 'brand_elements',
  'content structure': 'summary',
  'brand style & personality': 'brand_elements',
  'recommendations': 'recommendations',
  'takeaways': 'takeaways',
  'visual analysis': 'visual_analysis',
  'visual recreation prompt': 'visual_prompt',
  'video recreation prompt': 'visual_prompt',
}

/**
 * Extract a section type slug from a `[Header: fileName]` prefix.
 * Known headers map to canonical slugs; unknown headers are sanitized and capped at 50 chars.
 */
export function extractSectionType(text: string): string | undefined {
  const match = text.match(/^\[([^\]:]+?)(?::|\])/)
  if (!match) return undefined
  const header = match[1].trim().toLowerCase()
  if (SECTION_TYPE_MAP[header]) return SECTION_TYPE_MAP[header]
  const slug = header.replace(/[^a-z0-9_\s]/g, '').replace(/\s+/g, '_').slice(0, 50)
  return slug || 'other'
}

/**
 * Smart-chunk analysis text blocks for vector storage.
 * Sections under 1200 chars are kept as single chunks; larger ones are split.
 * Each chunk gets a section_type derived from its `[Header: ...]` prefix.
 */
const ANALYSIS_SPLIT_THRESHOLD = 1200

export function smartChunkAnalysisTexts(
  analysisChunks: string[],
  sourceFile: string
): Chunk[] {
  const allChunks: Chunk[] = []
  let chunkIdx = 0

  for (const text of analysisChunks) {
    const sectionType = extractSectionType(text)

    if (text.length <= ANALYSIS_SPLIT_THRESHOLD) {
      allChunks.push({
        content: text,
        metadata: { chunk_index: chunkIdx, char_start: 0, char_end: text.length, source_file: sourceFile, section_type: sectionType },
      })
      chunkIdx++
    } else {
      const subChunks = chunkText(text, { chunkSize: 1000, chunkOverlap: 100, sourceFile })
      for (const sub of subChunks) {
        sub.metadata.chunk_index = chunkIdx
        sub.metadata.section_type = sectionType
        allChunks.push(sub)
        chunkIdx++
      }
    }
  }

  return allChunks
}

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
  synthesis: DocumentSynthesis | null,
  visualAnalysis: DocumentVisualAnalysis | SocialPostVisualAnalysis | null,
  recreationPrompts?: { image_prompt?: string; video_prompt?: string } | null,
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
      chunks.push(`[Key Topics: ${fileName}]\n${synthesis.key_topics.map(t => `- ${t}`).join('\n')}`)
    }
    if (Array.isArray(synthesis.key_insights) && synthesis.key_insights.length > 0) {
      chunks.push(`[Key Insights: ${fileName}]\n${synthesis.key_insights.map(ins => `- ${ins}`).join('\n')}`)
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
      chunks.push(`[Recommendations: ${fileName}]\n${synthesis.recommendations.map(r => `- ${r}`).join('\n')}`)
    }
    if (Array.isArray(synthesis.actionable_takeaways) && synthesis.actionable_takeaways.length > 0) {
      chunks.push(`[Takeaways: ${fileName}]\n${synthesis.actionable_takeaways.map(t => `- ${t}`).join('\n')}`)
    }
  }

  // --- Visual Analysis sections ---
  if (visualAnalysis) {
    const stdParts: string[] = []

    // Standard document visual analysis fields (shared across types)
    if ('description' in visualAnalysis && visualAnalysis.description) stdParts.push(`Description: ${visualAnalysis.description}`)
    if ('content_summary' in visualAnalysis && visualAnalysis.content_summary) stdParts.push(`Content Summary: ${visualAnalysis.content_summary}`)
    if ('brand_colors' in visualAnalysis && Array.isArray(visualAnalysis.brand_colors) && visualAnalysis.brand_colors.length > 0) stdParts.push(`Brand Colors: ${visualAnalysis.brand_colors.join(', ')}`)
    if ('color_analysis' in visualAnalysis && visualAnalysis.color_analysis) stdParts.push(`Color Analysis: ${visualAnalysis.color_analysis}`)
    if ('typography' in visualAnalysis && visualAnalysis.typography) stdParts.push(`Typography: ${visualAnalysis.typography}`)
    if ('logos_and_icons' in visualAnalysis && visualAnalysis.logos_and_icons) stdParts.push(`Logos & Icons: ${visualAnalysis.logos_and_icons}`)
    if ('layout_style' in visualAnalysis && visualAnalysis.layout_style) stdParts.push(`Layout: ${visualAnalysis.layout_style}`)
    if ('imagery_style' in visualAnalysis && visualAnalysis.imagery_style) stdParts.push(`Imagery Style: ${visualAnalysis.imagery_style}`)
    if ('visual_hierarchy' in visualAnalysis && visualAnalysis.visual_hierarchy) stdParts.push(`Visual Hierarchy: ${visualAnalysis.visual_hierarchy}`)
    if ('mood_and_tone' in visualAnalysis && visualAnalysis.mood_and_tone) stdParts.push(`Mood & Tone: ${visualAnalysis.mood_and_tone}`)
    if ('brand_personality' in visualAnalysis && visualAnalysis.brand_personality) stdParts.push(`Brand Personality: ${visualAnalysis.brand_personality}`)
    if ('emotional_impact' in visualAnalysis && visualAnalysis.emotional_impact) stdParts.push(`Emotional Impact: ${visualAnalysis.emotional_impact}`)
    if ('key_text_detected' in visualAnalysis && Array.isArray(visualAnalysis.key_text_detected) && visualAnalysis.key_text_detected.length > 0) stdParts.push(`Key Text: ${visualAnalysis.key_text_detected.join(', ')}`)
    if ('style_keywords' in visualAnalysis && Array.isArray(visualAnalysis.style_keywords) && visualAnalysis.style_keywords.length > 0) stdParts.push(`Style Keywords: ${visualAnalysis.style_keywords.join(', ')}`)
    if ('suggested_use_cases' in visualAnalysis && visualAnalysis.suggested_use_cases) stdParts.push(`Suggested Use Cases: ${visualAnalysis.suggested_use_cases}`)

    // Social post visual analysis fields (from SOCIAL_POST_VISION_PROMPT)
    if ('post_type' in visualAnalysis && visualAnalysis.post_type) stdParts.push(`Post Type: ${visualAnalysis.post_type}`)
    if ('visual_mood' in visualAnalysis && visualAnalysis.visual_mood) stdParts.push(`Visual Mood: ${visualAnalysis.visual_mood}`)
    if ('target_audience_signal' in visualAnalysis && visualAnalysis.target_audience_signal) stdParts.push(`Target Audience Signal: ${visualAnalysis.target_audience_signal}`)
    if ('content_strategy_signal' in visualAnalysis && visualAnalysis.content_strategy_signal) stdParts.push(`Content Strategy: ${visualAnalysis.content_strategy_signal}`)

    // Products detected in social posts
    if ('products_detected' in visualAnalysis && Array.isArray(visualAnalysis.products_detected) && visualAnalysis.products_detected.length > 0) {
      const productLines = visualAnalysis.products_detected.map(p =>
        `- ${p.product || 'Unknown'} (${p.category || 'other'}): ${p.how_presented || ''} [${p.presentation_style || ''}]`
      )
      stdParts.push(`Products Detected:\n${productLines.join('\n')}`)
    }

    // Visual brand signals from social posts
    if ('visual_brand_signals' in visualAnalysis && visualAnalysis.visual_brand_signals) {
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
    if ('key_observations' in visualAnalysis && Array.isArray(visualAnalysis.key_observations) && visualAnalysis.key_observations.length > 0) {
      stdParts.push(`Key Observations:\n${visualAnalysis.key_observations.map(o => `- ${o}`).join('\n')}`)
    }
    if ('actionable_insights' in visualAnalysis && Array.isArray(visualAnalysis.actionable_insights) && visualAnalysis.actionable_insights.length > 0) {
      stdParts.push(`Actionable Insights:\n${visualAnalysis.actionable_insights.map(i => `- ${i}`).join('\n')}`)
    }

    if (stdParts.length > 0) {
      chunks.push(`[Visual Analysis: ${fileName}]\n${stdParts.join('\n')}`)
    }
  }

  // --- Recreation Prompts (generated from visual analysis) ---
  if (recreationPrompts) {
    if (recreationPrompts.image_prompt) {
      chunks.push(`[Visual Recreation Prompt: ${fileName}]\n${recreationPrompts.image_prompt}`)
    }
    if (recreationPrompts.video_prompt) {
      chunks.push(`[Video Recreation Prompt: ${fileName}]\n${recreationPrompts.video_prompt}`)
    }
  }

  return chunks
}
