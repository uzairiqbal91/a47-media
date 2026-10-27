/**
 * ENG-1546 — the topic tags a style set can carry.
 *
 * The fixed list is the one Andre named for the MVP. A brand may also keep its own tags.
 * Suggestions are computed here and are not written onto the set; accepting them is a separate
 * write (`setStyleSetTags` in `style-set-gallery.ts`).
 */

export const STYLE_SET_TOPIC_TAGS = [
  'Breaking',
  'Serious news',
  'Uplifting',
  'Sports',
  'Business & markets',
  'Tech',
  'Explainer',
  'Opinion',
  'Lifestyle',
  'Entertainment',
  'Data & numbers',
  'Promo',
] as const

export type StyleSetTopicTag = (typeof STYLE_SET_TOPIC_TAGS)[number]

export const STYLE_SET_TAG_MAX = 8
export const STYLE_SET_CUSTOM_TAG_MAX = 40

export class StyleSetTagError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 | 503 = 400) {
    super(message)
    this.name = 'StyleSetTagError'
  }
}

/** The fixed tag, when `value` is that tag in any capitalisation. */
export function canonicalStyleTag(value: string): StyleSetTopicTag | null {
  const trimmed = value.trim().replace(/\s+/g, ' ')
  if (!trimmed) return null
  return STYLE_SET_TOPIC_TAGS.find((tag) => tag.toLowerCase() === trimmed.toLowerCase()) ?? null
}

/**
 * The list a person accepted. Fixed tags are stored in their canonical spelling. Anything else
 * is the person's own tag. Duplicates collapse. This does not read or write the database.
 */
export function normalizeStyleSetTags(input: unknown): string[] {
  if (!Array.isArray(input)) throw new StyleSetTagError('Tags are a list')
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of input) {
    if (typeof item !== 'string') throw new StyleSetTagError('Each tag is text')
    const trimmed = item.trim().replace(/\s+/g, ' ')
    if (!trimmed) continue
    const fixed = canonicalStyleTag(trimmed)
    const tag = fixed ?? trimmed
    if (!fixed) {
      if (tag.length > STYLE_SET_CUSTOM_TAG_MAX) {
        throw new StyleSetTagError('A custom tag is at most 40 characters')
      }
      if (!/^[\p{L}\p{N}][\p{L}\p{N} &'.,+-]*$/u.test(tag)) {
        throw new StyleSetTagError('A custom tag uses letters, numbers, and simple punctuation')
      }
    }
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  if (out.length > STYLE_SET_TAG_MAX) throw new StyleSetTagError(`A style set has at most ${STYLE_SET_TAG_MAX} tags`)
  return out
}

const SUGGESTION_CUES: ReadonlyArray<{ tag: StyleSetTopicTag; words: readonly string[] }> = [
  { tag: 'Breaking', words: ['breaking', 'just in', 'developing'] },
  { tag: 'Serious news', words: ['politics', 'election', 'serious', 'climate', 'health', 'healthcare', 'science', 'conflict'] },
  { tag: 'Uplifting', words: ['uplifting', 'heartwarming', 'good news', 'hopeful'] },
  { tag: 'Sports', words: ['sport', 'sports', 'football', 'cricket', 'match', 'league', 'goal'] },
  { tag: 'Business & markets', words: ['business', 'market', 'markets', 'marketing', 'stock', 'finance', 'economy', 'crypto'] },
  { tag: 'Tech', words: ['tech', 'technology', 'software', 'startup', 'artificial intelligence', 'ai', 'fintech'] },
  { tag: 'Explainer', words: ['explainer', 'how it', 'guide', 'education'] },
  { tag: 'Opinion', words: ['opinion', 'commentary', 'column', 'editorial'] },
  { tag: 'Lifestyle', words: ['lifestyle', 'food', 'travel', 'fashion', 'wellness'] },
  { tag: 'Entertainment', words: ['entertainment', 'film', 'music', 'celebrity', 'culture'] },
  { tag: 'Data & numbers', words: ['data', 'numbers', 'chart', 'statistic'] },
  { tag: 'Promo', words: ['promo', 'promotion', 'launch', 'campaign', 'offer'] },
]

// ENG-1718 — a cue is a whole word (or its plural), not a piece of one: "Roads and Transport
// Authority" held "sport" and a traffic story was made in the Sports set; "update" holds "data".
const CUE_PATTERNS: ReadonlyMap<string, RegExp> = new Map(
  SUGGESTION_CUES.flatMap((cue) => cue.words).map((word) => [
    word,
    new RegExp(`(?<![a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es)?(?![a-z0-9])`),
  ]),
)

/**
 * Tags the generator offers for a set. Pure: nothing is stored. The person accepts a list
 * separately, and only that write lands on `topic_tags`.
 */
export function suggestStyleSetTags(input: {
  name?: string | null
  mood?: string | null
  notes?: string | null
}): string[] {
  const haystack = [input.name, input.mood, input.notes].filter((part) => typeof part === 'string' && part.trim()).join(' ').toLowerCase()
  if (!haystack) return []
  const tags: string[] = []
  for (const cue of SUGGESTION_CUES) {
    if (cue.words.some((word) => CUE_PATTERNS.get(word)!.test(haystack))) tags.push(cue.tag)
  }
  return tags.slice(0, STYLE_SET_TAG_MAX)
}

/**
 * Article-classifier labels (`politics`, `sports`, …) onto this fixed list.
 * Open-vocabulary tags that are not a style-set tag are left out: a country name is not a set tag.
 */
const CLASSIFIER_TO_STYLE_TAG: Readonly<Record<string, StyleSetTopicTag>> = {
  sports: 'Sports',
  business: 'Business & markets',
  cryptocurrency: 'Business & markets',
  'real estate': 'Business & markets',
  technology: 'Tech',
  opinion: 'Opinion',
  lifestyle: 'Lifestyle',
  'food & dining': 'Lifestyle',
  travel: 'Lifestyle',
  fashion: 'Lifestyle',
  'arts & culture': 'Entertainment',
  politics: 'Serious news',
  world: 'Serious news',
  'climate & environment': 'Serious news',
  science: 'Serious news',
  health: 'Serious news',
  education: 'Explainer',
}

export function styleTagsFromArticleTopics(topics: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of topics) {
    if (typeof raw !== 'string') continue
    const key = raw.trim().toLowerCase()
    const mapped = CLASSIFIER_TO_STYLE_TAG[key] ?? canonicalStyleTag(raw)
    if (!mapped || seen.has(mapped)) continue
    seen.add(mapped)
    out.push(mapped)
  }
  return out
}
