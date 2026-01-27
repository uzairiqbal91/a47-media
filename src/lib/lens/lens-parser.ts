import { LensData } from '@/components/lens/StructuredLensEditor'

/**
 * Parse markdown lens content into structured JSON
 */
export function parseMarkdownToLensData(markdown: string): LensData {
  const sections = {
    brand_voice: '',
    target_audience: '',
    topics_covered: '',
    tone_style: '',
    editorial_perspective: '',
    content_goals: ''
  }

  // Split by h1 headers and extract content
  const headerPatterns = {
    brand_voice: /# Brand Voice & Personality\s*\n([\s\S]*?)(?=\n# |$)/i,
    target_audience: /# Target Audience\s*\n([\s\S]*?)(?=\n# |$)/i,
    topics_covered: /# Topics Covered\s*\n([\s\S]*?)(?=\n# |$)/i,
    tone_style: /# Tone & Style\s*\n([\s\S]*?)(?=\n# |$)/i,
    editorial_perspective: /# Editorial Perspective\s*\n([\s\S]*?)(?=\n# |$)/i,
    content_goals: /# Content Goals\s*\n([\s\S]*?)(?=\n# |$)/i
  }

  for (const [key, pattern] of Object.entries(headerPatterns)) {
    const match = markdown.match(pattern)
    if (match && match[1]) {
      sections[key as keyof LensData] = match[1].trim()
    }
  }

  return sections
}

/**
 * Reconstruct markdown from structured lens data
 */
export function lensDataToMarkdown(data: LensData): string {
  const sections = [
    { header: '# Brand Voice & Personality', content: data.brand_voice },
    { header: '# Target Audience', content: data.target_audience },
    { header: '# Topics Covered', content: data.topics_covered },
    { header: '# Tone & Style', content: data.tone_style },
    { header: '# Editorial Perspective', content: data.editorial_perspective },
    { header: '# Content Goals', content: data.content_goals }
  ]

  return sections
    .map(({ header, content }) => {
      if (!content || content.trim().length === 0) {
        return `${header}\n\n(Not yet defined)`
      }
      return `${header}\n\n${content.trim()}`
    })
    .join('\n\n')
}

/**
 * Validate that all required sections are present and non-empty
 */
export function validateLensData(data: LensData): { isValid: boolean; missingFields: string[] } {
  const requiredFields: (keyof LensData)[] = [
    'brand_voice',
    'target_audience',
    'topics_covered',
    'tone_style',
    'editorial_perspective',
    'content_goals'
  ]

  const missingFields = requiredFields.filter(field => !data[field] || data[field].trim().length === 0)

  return {
    isValid: missingFields.length === 0,
    missingFields
  }
}
