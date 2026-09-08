/**
 * Produce a complete shorter draft instead of silently clipping the opening of a long caption.
 * Sources and required fragments bypass the model and are reattached verbatim. Invalid rewrites
 * fall back to deterministic clipping. Nothing is posted; the operator reviews the returned text.
 */
import { callOpenRouter } from '@/lib/ai/openrouter'
import { CAPTION_FIT_MODEL, NO_REASONING } from '@/lib/ai/text-models'
import {
  captionLength,
  fitCaption,
  platformCaptionLimit,
  splitSourcesTail,
} from '@/lib/social/fit-caption'

const URL_PATTERN = /\b(?:(?:https?:\/\/|www\.)\S+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?:\/\S*)?)/gi

const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  x: 'X',
  youtube: 'YouTube',
}

export interface CaptionRewrite {
  text: string
  limit: number
  /** Original caption length in the platform's units. */
  length: number
  /**
   * `unchanged` — it already fitted, nothing was done.
   * `rewritten` — the model wrote a shorter caption and it passed every check.
   * `clipped`   — the rewrite was unusable or unavailable; this is `fitCaption`'s output.
   */
  method: 'unchanged' | 'rewritten' | 'clipped'
  /** Whether a sources block was held out and reattached. */
  keptSources: boolean
  /** A sources block existed but could not fit. */
  droppedSources: boolean
  /** Why the rewrite was not used when `method` is `clipped`. */
  fallbackReason?: 'model_unavailable' | 'still_too_long' | 'invented_link' | 'empty'
}

function urlsIn(text: string): Set<string> {
  URL_PATTERN.lastIndex = 0
  return new Set(Array.from(text.matchAll(URL_PATTERN), (match) => normalizeUrl(match[0])))
}

function normalizeUrl(raw: string): string {
  const cleaned = raw.replace(/[.,;:)\]}]+$/, '')
  try {
    const parsed = new URL(/^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`)
    return `${parsed.hostname.toLowerCase()}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return cleaned
  }
}

function systemPrompt(budget: number, platform: string | null | undefined): string {
  const platformName = PLATFORM_NAMES[String(platform ?? '').toLowerCase()] ?? 'this platform'
  return [
    `You rewrite social captions to fit a hard character limit.`,
    `Rewrite the caption for ${platformName} in ${budget} characters or fewer.`,
    ``,
    `Rules:`,
    `- Keep the main point, the specific facts, and the numbers. Do not add any fact, figure, name,`,
    `  quote or claim that is not in the original.`,
    `- Never invent a link, URL or handle. If the original has no link, the rewrite has none.`,
    `- Keep the original's language and tone. Do not add hashtags or emoji that were not there.`,
    `- It must read as a complete post, not a summary of one. No trailing ellipsis.`,
    `- Return ONLY the rewritten caption. No preamble, no quotes around it, no explanation.`,
  ].join('\n')
}

/**
 * Rewrite `input` to fit `platform`'s caption limit, falling back to a clean clip.
 *
 * `preserveFragments` are strings that must survive word-for-word. Each one is removed from the
 * text the model sees and re-attached afterwards; a fragment the caller passes that is not actually
 * present in the input is ignored rather than injected.
 */
export async function rewriteCaptionToFit(params: {
  input: string
  platform: string | null | undefined
  overrideLimit?: number
  preserveFragments?: string[]
}): Promise<CaptionRewrite> {
  const { input, platform } = params
  const limit = params.overrideLimit ?? platformCaptionLimit(platform)
  const text = input.trim()
  const length = captionLength(text, platform)

  if (length <= limit) {
    return { text, limit, length, method: 'unchanged', keptSources: false, droppedSources: false }
  }

  const clipped = fitCaption(text, platform, limit)
  const fallback = (fallbackReason: CaptionRewrite['fallbackReason']): CaptionRewrite => ({
    text: clipped.text,
    limit,
    length,
    method: 'clipped',
    keptSources: clipped.keptSources,
    droppedSources: clipped.droppedSources,
    fallbackReason,
  })

  // Hold back everything that must ship verbatim, so the model cannot paraphrase it.
  const { body, tail } = splitSourcesTail(text)
  const protectedLines = [...new Set(params.preserveFragments ?? [])]
    .filter((fragment) => fragment.trim() !== '' && body.includes(fragment))
  let rewritable = body
  for (const fragment of protectedLines) rewritable = rewritable.replace(fragment, '').trim()

  const heldCost = [tail ? `\n\n${tail}` : '', ...protectedLines.map((f) => `\n${f}`)]
    .reduce((sum, part) => sum + (part ? captionLength(part, platform) : 0), 0)
  const budget = limit - heldCost
  if (budget < 40 || rewritable.trim() === '') return fallback('still_too_long')

  let response: unknown
  try {
    response = await callOpenRouter(
      systemPrompt(budget, platform),
      rewritable,
      {
        temperature: 0.3,
        maxTokens: 600,
        timeout: 20_000,
        maxRetries: 1,
        tag: 'utility.caption-fit',
        // ENG-571 — 11 of 12 usable against Sonnet 4.5's 2 of 12, and 17-0 on the reading. Thinking
        // off is load-bearing: this is a 600-token budget and a reasoning model spends it thinking,
        // which is exactly how `gemini-3.8-flash` returned 12 captions cut off mid-word here.
        model: CAPTION_FIT_MODEL,
        reasoning: NO_REASONING,
      },
    )
  } catch {
    return fallback('model_unavailable')
  }
  if (typeof response !== 'string') return fallback('model_unavailable')

  const candidate = response.trim().replace(/^["'“]|["'”]$/g, '').trim()
  if (candidate === '') return fallback('empty')

  const originalUrls = urlsIn(rewritable)
  const invented = [...urlsIn(candidate)].filter((url) => !originalUrls.has(url))
  if (invented.length > 0) return fallback('invented_link')

  const assembled = [candidate, ...protectedLines].join('\n') + (tail ? `\n\n${tail}` : '')
  if (captionLength(assembled, platform) > limit) return fallback('still_too_long')
  return {
    text: assembled,
    limit,
    length,
    method: 'rewritten',
    keptSources: tail !== '',
    droppedSources: false,
  }
}
