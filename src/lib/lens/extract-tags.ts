import type { LensData } from '@/components/lens/StructuredLensEditor'

/**
 * Section tags stored alongside lens data in json_payload
 */
export interface SectionTags {
  brand_voice: string[]
  target_audience: string[]
  topics_covered: string[]
  tone_style: string[]
  editorial_perspective: string[]
  content_goals: string[]
}

const MAX_TAGS_PER_SECTION = 3
const MAX_TAG_LENGTH = 30

// Common English stop words to filter out
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be',
  'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
  'would', 'could', 'should', 'may', 'might', 'can', 'shall', 'must',
  'it', 'its', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'they',
  'them', 'their', 'this', 'that', 'these', 'those', 'what', 'which',
  'who', 'whom', 'how', 'when', 'where', 'why', 'not', 'no', 'so',
  'if', 'then', 'than', 'too', 'very', 'just', 'about', 'also', 'more',
  'some', 'any', 'each', 'all', 'both', 'such', 'into', 'over', 'after',
  'before', 'between', 'through', 'during', 'without', 'within', 'along',
  'following', 'across', 'behind', 'beyond', 'like', 'up', 'out', 'off',
  'down', 'here', 'there', 'well', 'back', 'still', 'much', 'even',
  'new', 'want', 'because', 'while', 'make', 'etc', 'e.g', 'i.e',
])

/**
 * Tone option labels from the Q&A wizard radio grid.
 * Maps internal value to display label.
 */
const TONE_LABELS: Record<string, string> = {
  professional: 'Professional & Authoritative',
  conversational: 'Conversational & Friendly',
  analytical: 'Analytical & Data-Driven',
  inspiring: 'Inspiring & Motivational',
  educational: 'Educational & Informative',
  witty: 'Witty & Engaging',
}

/**
 * Extract 2-3 keyword tags from a text string.
 * Pure function — works on both server and client.
 */
export function extractTagsFromText(text: string): string[] {
  if (!text || text.trim().length < 10) return []

  const cleaned = text.trim()

  // Try splitting on commas/newlines first (common for list-like input)
  const listItems = cleaned.split(/[,\n]+/).map(s => s.trim()).filter(s => s.length > 2)
  if (listItems.length >= 2 && listItems.every(item => item.split(/\s+/).length <= 5)) {
    return listItems
      .slice(0, MAX_TAGS_PER_SECTION)
      .map(item => truncateTag(capitalizeFirst(item)))
  }

  // Extract meaningful phrases using bigrams and trigrams
  const sentences = cleaned.split(/[.!?]+/).filter(s => s.trim().length > 0)
  const phrases: Map<string, number> = new Map()

  for (let si = 0; si < sentences.length; si++) {
    const words = sentences[si]
      .trim()
      .replace(/[()[\]{}"'`]/g, '')
      .split(/\s+/)
      .filter(w => w.length > 2 && !STOP_WORDS.has(w.toLowerCase()))

    // Score individual meaningful words
    for (const word of words) {
      const normalized = word.toLowerCase().replace(/[^a-z0-9-]/g, '')
      if (normalized.length < 3) continue
      const positionBonus = si === 0 ? 2 : 1
      phrases.set(normalized, (phrases.get(normalized) || 0) + positionBonus)
    }

    // Score bigrams (two-word phrases)
    for (let i = 0; i < words.length - 1; i++) {
      const bigram = `${words[i]} ${words[i + 1]}`.toLowerCase().replace(/[^a-z0-9\s-]/g, '')
      if (bigram.split(' ').some(w => STOP_WORDS.has(w))) continue
      const positionBonus = si === 0 ? 3 : 1.5
      phrases.set(bigram, (phrases.get(bigram) || 0) + positionBonus)
    }
  }

  // Sort by score descending, prefer multi-word phrases
  const sorted = Array.from(phrases.entries())
    .sort((a, b) => {
      const multiWordBonus = (s: string) => s.includes(' ') ? 2 : 0
      return (b[1] + multiWordBonus(b[0])) - (a[1] + multiWordBonus(a[0]))
    })

  // Deduplicate: skip phrases that are substrings of already-selected tags
  const tags: string[] = []
  for (const [phrase] of sorted) {
    if (tags.length >= MAX_TAGS_PER_SECTION) break
    const capitalized = capitalizeFirst(phrase)
    if (tags.some(t => t.toLowerCase().includes(phrase) || phrase.includes(t.toLowerCase()))) continue
    tags.push(truncateTag(capitalized))
  }

  return tags
}

/**
 * Extract tags for a tone value from the Q&A wizard.
 * Uses the label directly since it's already a structured selection.
 */
export function extractToneTag(toneValue: string): string[] {
  if (!toneValue) return []
  const label = TONE_LABELS[toneValue]
  if (label) return [truncateTag(label)]
  return [truncateTag(capitalizeFirst(toneValue))]
}

/**
 * Extract all section tags from LensData.
 * Used as server-side fallback for lenses without stored AI tags.
 */
export function extractAllSectionTags(lensData: LensData): SectionTags {
  return {
    brand_voice: extractTagsFromText(lensData.brand_voice),
    target_audience: extractTagsFromText(lensData.target_audience),
    topics_covered: extractTagsFromText(lensData.topics_covered),
    tone_style: extractTagsFromText(lensData.tone_style),
    editorial_perspective: extractTagsFromText(lensData.editorial_perspective),
    content_goals: extractTagsFromText(lensData.content_goals),
  }
}

/**
 * Get section tags from a json_payload, falling back to client-side extraction.
 */
export function getSectionTags(jsonPayload: any): SectionTags | null {
  if (!jsonPayload) return null

  // Prefer stored AI-polished tags
  if (jsonPayload.section_tags) {
    return jsonPayload.section_tags as SectionTags
  }

  // Fallback: extract from lens content
  const lensData: LensData = {
    brand_voice: jsonPayload.brand_voice || '',
    target_audience: jsonPayload.target_audience || '',
    topics_covered: jsonPayload.topics_covered || '',
    tone_style: jsonPayload.tone_style || '',
    editorial_perspective: jsonPayload.editorial_perspective || '',
    content_goals: jsonPayload.content_goals || '',
  }

  return extractAllSectionTags(lensData)
}

function truncateTag(tag: string): string {
  if (tag.length <= MAX_TAG_LENGTH) return tag
  return tag.substring(0, MAX_TAG_LENGTH - 1).trim() + '\u2026'
}

function capitalizeFirst(str: string): string {
  if (!str) return str
  return str.charAt(0).toUpperCase() + str.slice(1)
}
