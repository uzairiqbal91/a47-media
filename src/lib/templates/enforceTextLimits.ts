import type { TemplateForAI } from './getTemplatesForCarousel'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface FieldLimits {
  min_words: number
  max_words: number
  max_characters?: number
}

export type TemplateLimitsLookup = Record<
  string, // template_id
  Record<string, FieldLimits> // field_name → limits
>

interface Violation {
  position: number
  field: string
  original: string
  enforced: string
  reason: string
}

interface Slide {
  position: number
  template_id: string
  content: Record<string, string>
  word_counts?: Record<string, number>
  [key: string]: unknown
}

export interface EnforcementResult {
  slides: Slide[]
  violations: Violation[]
}

// Fields that must never be trimmed
const SKIP_FIELDS = new Set(['credit'])

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Count words in a string (split on whitespace). */
function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/**
 * Smart-trim text to fit within `maxChars`.
 *
 * Strategy:
 * 1. Try to cut at the last sentence boundary (`. `) that fits.
 * 2. If no sentence boundary fits, cut at the last word boundary and append `.`
 */
function trimToCharLimit(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text

  // Strategy 1: find last sentence end that fits
  const sentenceEndRegex = /\.\s|\.$/g
  let lastGoodEnd = -1
  let match: RegExpExecArray | null

  while ((match = sentenceEndRegex.exec(text)) !== null) {
    const cutPoint = match.index + 1
    if (cutPoint <= maxChars) {
      lastGoodEnd = cutPoint
    } else {
      break
    }
  }

  if (lastGoodEnd > 0) {
    return text.slice(0, lastGoodEnd).trim()
  }

  // Strategy 2: cut at last word boundary, append period
  const truncated = text.slice(0, maxChars)
  const lastSpace = truncated.lastIndexOf(' ')
  if (lastSpace > 0) {
    const wordCut = truncated.slice(0, lastSpace).trim()
    // Remove trailing punctuation that would look odd before our period
    const cleaned = wordCut.replace(/[,;:\-\u2013\u2014]$/, '').trim()
    return cleaned + '.'
  }

  // Absolute fallback: hard cut (should never happen with real text)
  return truncated.trim()
}

/**
 * Trim text to fit within `maxWords`.
 */
function trimToWordLimit(text: string, maxWords: number): string {
  const words = text.trim().split(/\s+/)
  if (words.length <= maxWords) return text

  // Try sentence boundary within word limit
  const limited = words.slice(0, maxWords).join(' ')
  const lastPeriod = limited.lastIndexOf('.')
  if (lastPeriod > 0) {
    return limited.slice(0, lastPeriod + 1).trim()
  }

  // Otherwise just cut at word boundary and append period
  const cleaned = limited.replace(/[,;:\-\u2013\u2014]$/, '').trim()
  return cleaned.endsWith('.') ? cleaned : cleaned + '.'
}

// ---------------------------------------------------------------------------
// Main enforcement function
// ---------------------------------------------------------------------------

/**
 * Validates and smart-trims carousel copy fields against template text limits.
 * Returns a new slides array with enforced text + a list of violations found.
 *
 * Priority order: sentence completeness > max_characters > max_words
 */
export function enforceTextLimits(
  carouselCopy: { slides: Slide[] },
  templateLimitsLookup: TemplateLimitsLookup
): EnforcementResult {
  const violations: Violation[] = []

  const enforcedSlides = carouselCopy.slides.map((slide) => {
    const limits = templateLimitsLookup[slide.template_id]
    if (!limits) return slide

    const newContent = { ...slide.content }
    const newWordCounts = { ...(slide.word_counts || {}) }
    let modified = false

    for (const [field, value] of Object.entries(newContent)) {
      if (SKIP_FIELDS.has(field)) continue
      if (typeof value !== 'string' || !value) continue

      const fieldLimits = limits[field]
      if (!fieldLimits) continue

      let enforced = value

      // Check max_characters first (higher priority)
      if (fieldLimits.max_characters && enforced.length > fieldLimits.max_characters) {
        enforced = trimToCharLimit(enforced, fieldLimits.max_characters)
        violations.push({
          position: slide.position,
          field,
          original: value,
          enforced,
          reason: `Exceeded max_characters (${value.length}/${fieldLimits.max_characters})`,
        })
        modified = true
      }

      // Check max_words second
      const wordCount = countWords(enforced)
      if (wordCount > fieldLimits.max_words) {
        const beforeWordTrim = enforced
        enforced = trimToWordLimit(enforced, fieldLimits.max_words)
        if (beforeWordTrim === value) {
          violations.push({
            position: slide.position,
            field,
            original: value,
            enforced,
            reason: `Exceeded max_words (${wordCount}/${fieldLimits.max_words})`,
          })
        }
        modified = true
      }

      if (modified) {
        newContent[field] = enforced
        newWordCounts[field] = countWords(enforced)
      }
    }

    if (modified) {
      return { ...slide, content: newContent, word_counts: newWordCounts }
    }
    return slide
  })

  return { slides: enforcedSlides, violations }
}

// ---------------------------------------------------------------------------
// Shared helper: build template limits lookup from TemplateForAI[]
// ---------------------------------------------------------------------------

/**
 * Builds a per-template, per-field limits lookup from the templates array.
 * Used by both the content route and the automation pipeline.
 */
export function buildTemplateLimitsLookup(templates: TemplateForAI[]): TemplateLimitsLookup {
  const lookup: TemplateLimitsLookup = {}
  for (const t of templates) {
    lookup[t.id] = {}
    for (const [field, limit] of Object.entries(t.text_limits)) {
      const l = limit as { min: number; max: number; max_characters?: number }
      lookup[t.id][field] = {
        min_words: l.min,
        max_words: l.max,
        ...(l.max_characters ? { max_characters: l.max_characters } : {}),
      }
    }
  }
  return lookup
}
