/**
 * ENG-995 — the brand end card: one follow line, in the deck's own look, said once.
 *
 * Production, 1 Oct (A47 social posts, Design 1): the end card read "Who's watching with you?" twice,
 * once in each of the two cards its style's Ending shows, under a cover in another look. The writer
 * was asked for a question plus a follow line, and the painter filled every box the Ending offered
 * with them. The words are now fixed — "Follow <brand> for more" and nothing else — so there is one
 * message to paint, and a set with no Ending of its own paints the card in its cover's look
 * (`carousel-reference-manifest.ts`), not a middle slide's.
 */

/** Said when the writer did not name the brand in the follow line's own words. */
export const END_CARD_FALLBACK_HEADLINE = 'Follow us for more'

/** The brand's name inside the follow line: a name, never a sentence. */
const END_CARD_BRAND_MAX_WORDS = 4
const END_CARD_BRAND_MAX_CHARS = 32
/** A non-English follow line, as the writer wrote it in the deck's language: one short line. */
const END_CARD_LOCAL_MAX_WORDS = 10
const FOLLOW_LINE = /^\s*follow\s+(.+?)\s+for\s+more\s*[.!]?\s*$/i

/**
 * ENG-995 — the seam where a deck gets the brand end card: the operator's request
 * (`format_intent.end_card`, from chat) or, ENG-997, the brand's "End every carousel with a follow
 * slide" switch (`brand_kits.always_end_card`, `loadBrandEndCardSetting`), so every reader of the
 * decision changes together. Callers pass the setting only for a carousel, and keep their own limits
 * (two or more slides; never on an exact-copy deck, ENG-975). A count the operator stated counts the
 * card, as a chat ask's target_slides does (review round 2: a card on top broke the 10-slide ceiling
 * and the exact match to a selected reference set of that count).
 */
export function brandEndCardAsked(
  intent: { endCard?: true } | null | undefined,
  setting?: { always?: boolean } | null,
): boolean {
  return intent?.endCard === true || setting?.always === true
}

const nameTokens = (value: string) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * The brand name in a follow line ("Follow A47 for more" → "A47"), or null when the line is not one,
 * names more than a brand, or names someone other than this client (review round 1: a news writer
 * told "the publisher's name" may name the article's outlet — "Follow Reuters for more"). The name
 * must be words of one of the client's own names ("A47" of "A47 social posts"); with none known, no
 * name passes.
 */
export function endCardBrandName(headline: string, brandNames: readonly string[] = []): string | null {
  const brand = FOLLOW_LINE.exec(headline)?.[1]?.trim().replace(/^@/, '')
  if (!brand) return null
  if (brand.length > END_CARD_BRAND_MAX_CHARS) return null
  if (brand.split(/\s+/).length > END_CARD_BRAND_MAX_WORDS) return null
  // Review round 2 — the opening words of a name the client goes by ("A47" of "A47 social posts"),
  // never a stray word from the middle of the workspace's label ("Follow posts for more").
  const words = nameTokens(brand)
  const ours = words.length > 0 && brandNames.some((name) => {
    const known = nameTokens(name)
    return words.length <= known.length && words.every((word, index) => known[index] === word)
  })
  return ours ? brand : null
}

/**
 * Does this slide read as the writer's own end card, not a story slide? Short, no figures, and on an
 * English deck a follow line (review round 2: "Follow the money" over a figure is a story slide; a
 * Malay "Ikuti A47…" is judged by its shape alone).
 */
export function readsAsEndCard(
  slide: { headline?: unknown; body?: unknown },
  options: { english?: boolean; brandNames?: readonly string[] } = {},
): boolean {
  const headline = typeof slide.headline === 'string' ? slide.headline.trim() : ''
  const body = typeof slide.body === 'string' ? slide.body.trim() : ''
  const text = `${headline} ${body}`
  // A figure is the story's; the client's own name may carry one ("A47", "Torchlight 10").
  const brandTokens = new Set((options.brandNames ?? []).flatMap(nameTokens))
  if (nameTokens(text).some((token) => /^\d+$/.test(token) && !brandTokens.has(token))) return false
  if (headline.split(/\s+/).length > END_CARD_LOCAL_MAX_WORDS) return false
  // Review round 3 — another language: a headline alone, so a short story slide is never taken for it.
  return options.english === false ? body === '' : /\bfollow\b/i.test(text)
}

export interface BrandEndCardCopy {
  headline: string
  highlight_phrase: string
  body: string
  secondary_body: string
  eyebrow: string
}

/**
 * The end card's words, whatever else the writer returned: no body, no second block, no eyebrow — one
 * message, painted once. On an English deck the line is "Follow <brand> for more" when the writer named
 * this client that way (the brand highlighted), else {@link END_CARD_FALLBACK_HEADLINE}. On any other
 * deck the writer's own short follow line stands, in the deck's language (review round 1: an English
 * line on a Malay deck is the ENG-688 defect again). ENG-997 — with a handle stored in Brand Setup, an
 * English card reads "Follow @<handle> for more" (the handle highlighted).
 */
export function brandEndCardCopy(
  written: { headline?: unknown; body?: unknown },
  options: { brandNames?: readonly string[]; english?: boolean; handle?: string | null } = {},
): BrandEndCardCopy {
  const headline = typeof written.headline === 'string' ? written.headline.replace(/\s+/g, ' ').trim() : ''
  const empty = { body: '', secondary_body: '', eyebrow: '' }
  // ENG-997 — the account Brand Setup names (`brand_kits.end_card_handle`), stored without the @.
  const handle = options.handle ? `@${options.handle.replace(/^@/, '')}` : ''
  if (options.english === false) {
    // Review round 2 — the writer's own short line, from the headline or else the body it put it in.
    const body = typeof written.body === 'string' ? written.body.replace(/\s+/g, ' ').trim() : ''
    const local = [headline, body].find((line) => line && line.split(' ').length <= END_CARD_LOCAL_MAX_WORDS)
    // Review round 3 — never a card with no words: the handle, else the client's own name, neither of
    // which needs translation.
    const name = handle || (options.brandNames?.[0]?.split(/\s+/)[0] ?? '')
    return { headline: local ?? name, highlight_phrase: local ? '' : name, ...empty }
  }
  // ENG-997 — a stored handle is the account to follow, whatever the writer named.
  if (handle) return { headline: `Follow ${handle} for more`, highlight_phrase: handle, ...empty }
  const brand = endCardBrandName(headline, options.brandNames)
  return {
    headline: brand ? `Follow ${brand} for more` : END_CARD_FALLBACK_HEADLINE,
    highlight_phrase: brand ?? '',
    ...empty,
  }
}
