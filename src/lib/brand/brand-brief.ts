/**
 * Compact brand descriptors for prompt slots with a SMALL character budget.
 *
 * ─── Why this exists ───
 *
 * The hero/in-body illustration prompt's `Brand mood:` hint (160 chars) was fed
 * `lensDataToMarkdown(...)`, so it received the first 160 characters of a ~8,000-char
 * markdown document: the `# Brand Voice & Personality` heading plus a fragment of the
 * first sentence, cut mid-word. It never failed loudly — a missing brand mood produces
 * generic output, not an error — which is why it survived so long.
 *
 * `visual_identity` is the vision pass over the client's own posts and is already what the
 * carousel renderer conditions on. The bug was reaching for the wrong field, not a missing one.
 *
 * The brand-VOICE sibling (`buildBrandVoiceBrief`, the video storyboard's `<BRAND_VOICE>`
 * slot) moved to `src/lib/lens/lens-brief.ts` as `buildLensVoiceBrief` (U13 · ENG-257): the
 * voice brief is LENS material and now derives from the shared assembly under a derived
 * budget, next to the assembly it reads through. This module keeps the VISUAL brief — its
 * input is `brand_kits.visual_identity`, not the lens — and `clampToBoundary`, which both
 * modules cut with.
 *
 * ─── Truncation is at a boundary, never mid-word ───
 *
 * A budget-limited slot has to cut somewhere. `clampToBoundary` cuts at the last line, sentence
 * or word break inside the budget, because a fragment like "The publication prese" is worse than
 * a shorter complete phrase — it reads to the model as a corrupted instruction rather than a
 * short one.
 */

/** The visual-identity fields the image hint reads. */
export interface BrandBriefVisualIdentity {
  palette?: unknown
  mood?: unknown
  photography_style?: unknown
  composition?: unknown
}

/** Trim to `max` chars at the last line / sentence / word boundary inside the budget. */
export function clampToBoundary(text: string, max: number): string {
  const s = text.trim()
  if (s.length <= max) return s
  const window = s.slice(0, max)
  for (const re of [/\n(?=[^\n]*$)/, /[.!?](?=[^.!?]*$)/, /\s(?=\S*$)/]) {
    const m = window.search(re)
    if (m > max * 0.5) {
      // `search` returns the index of the break itself; keep the sentence-ending punctuation.
      return window.slice(0, re.source.startsWith('[.!?]') ? m + 1 : m).trim()
    }
  }
  return window.trim()
}

/**
 * The one string-or-empty normaliser the brief builders share: a string is trimmed, anything
 * else becomes `''`. Exported because `lens-brief.ts` walks the same unknown-typed payload
 * shapes — two byte-identical private copies is how KTD10's copy-drift starts.
 */
export function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * A short VISUAL brief for a diffusion-model prompt (the article hero and in-body images).
 *
 * Editorial voice was never the right input here — a diffusion model cannot act on "the
 * publication presents itself as an institutional voice", and spending a 160-char budget on the
 * opening of a markdown document wastes it entirely. `visual_identity` holds palette, mood,
 * photography style and composition in exactly the register an image model can use, and the
 * carousel renderer already conditions on the same four fields via `paletteDirective`.
 *
 * Returns `''` (not null) — the caller concatenates it into a prompt string.
 */
export function buildVisualBrief(
  visualIdentity: BrandBriefVisualIdentity | null | undefined,
  maxChars = 220,
): string {
  if (!visualIdentity) return ''
  const parts: string[] = []

  const palette = Array.isArray(visualIdentity.palette)
    ? visualIdentity.palette
        .filter((c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c))
        .slice(0, 4)
    : []
  if (palette.length) parts.push(`palette ${palette.join(' ')}`)
  if (str(visualIdentity.mood)) parts.push(str(visualIdentity.mood))
  if (str(visualIdentity.photography_style)) parts.push(str(visualIdentity.photography_style))
  if (str(visualIdentity.composition)) parts.push(str(visualIdentity.composition))

  if (parts.length === 0) return ''
  return clampToBoundary(parts.join('; '), maxChars)
}
