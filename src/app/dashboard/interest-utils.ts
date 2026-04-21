import { PRESET_CATEGORIES } from '@/components/settings/HybridInterestsSelector'
import type { WizardArticle } from '@/types/wizard'

/**
 * Maps each of the 18 preset interest labels to the matching news.category values
 * in the Supabase news table. Categories not listed here have no direct match
 * and rely on topic_tags classification instead.
 */
export const INTEREST_TO_CATEGORY_MAP: Record<string, string[]> = {
  'Politics': ['Politics'],
  'Business': ['Business', 'Money & Work', 'Economy'],
  'Technology': ['Tech'],
  'Sports': ['Sports'],
  'Arts & Culture': ['Culture'],
  'World': ['World'],
  'Cryptocurrency': ['Crypto'],
  'Lifestyle': ['Life & Society'],
  // These have no direct news.category match — served via topic_tags only:
  // Science, Health, Climate & Environment, Opinion, Education,
  // Real Estate, Food & Dining, Travel, Fashion, Automotive
}

/**
 * Splits a user's interests array into preset vs. custom interests,
 * and produces the flattened array of news.category values for preset interests.
 */
export function splitInterests(interests: string[]): {
  presetInterests: string[]
  customInterests: string[]
  mappedCategories: string[]
} {
  const presetLower = PRESET_CATEGORIES.map(p => p.toLowerCase())

  const presetInterests: string[] = []
  const customInterests: string[] = []

  for (const interest of interests) {
    if (presetLower.includes(interest.toLowerCase())) {
      presetInterests.push(interest)
    } else {
      customInterests.push(interest)
    }
  }

  // Flatten preset interests into their mapped news.category values
  const mappedCategories: string[] = []
  for (const preset of presetInterests) {
    // Find the canonical preset name (case-insensitive)
    const canonical = PRESET_CATEGORIES.find(
      p => p.toLowerCase() === preset.toLowerCase()
    )
    if (canonical && INTEREST_TO_CATEGORY_MAP[canonical]) {
      mappedCategories.push(...INTEREST_TO_CATEGORY_MAP[canonical])
    }
  }

  return { presetInterests, customInterests, mappedCategories }
}

/**
 * Sanitizes an interest string for safe interpolation into PostgREST filter syntax.
 * Strips characters that are PostgREST operators: , { } ( ) .
 */
export function sanitizeInterestForFilter(interest: string): string {
  return interest.replace(/[,{}().]/g, '').trim()
}

/**
 * Client-side mirror of the server's "matchedArticles" OR filter:
 *   category IN mappedCategories  OR  topic_tags OVERLAPS lowercased interests.
 * Used to partition search results into For You / More Stories tiers.
 */
export function isInterestMatch(article: WizardArticle, interests: string[]): boolean {
  if (interests.length === 0) return false
  const { mappedCategories, customInterests, presetInterests } = splitInterests(interests)

  if (article.category && mappedCategories.includes(article.category)) {
    return true
  }

  if (article.topic_tags && article.topic_tags.length > 0) {
    const tagTargets = new Set(
      [...presetInterests, ...customInterests].map((i) => i.toLowerCase()),
    )
    if (article.topic_tags.some((t) => tagTargets.has(t.toLowerCase()))) {
      return true
    }
  }

  return false
}
