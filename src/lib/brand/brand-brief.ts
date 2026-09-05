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

/**
 * What an EDITORIAL GUIDELINE may spend in a small prompt slot, in characters. DERIVED, never a
 * bare literal (the same KTD3 rule the lens bounds follow).
 *
 * ─── Why this exists, and why it is not the lens-brief budget ───
 *
 * ENG-481 round 2 wired the client's rules into the video storyboard and reached for
 * `LENS_BRIEF_MAX_CHARS`, the nearest bound to hand. That budget is derived from the longest live
 * lens CARD SUMMARY (632 chars) — an artifact purpose-built to be tiny — and a rulebook is not
 * that. Measured on prod 2026-09-03, every live editorial guideline is between 3,160 and 4,531
 * characters:
 *
 *     SELECT length(v.rendered_generation_markdown)
 *       FROM editorial_guideline_versions v
 *       JOIN editorial_guidelines g ON g.id = v.editorial_guideline_id
 *       JOIN client_workspaces w ON w.id = g.client_workspace_id
 *      WHERE w.archived_at IS NULL AND v.rendered_generation_markdown IS NOT NULL;
 *
 * So the lens budget delivered roughly the first fifth of every client's rules while the Brand
 * Setup page told the operator that video scripts read them. A partial read presented as a whole
 * one is the exact defect ENG-481 exists to remove, so the bound is anchored to the thing being
 * bounded: the longest live guideline, plus the same growth headroom the lens bounds use. Every
 * live guideline therefore passes through WHOLE, and the clamp is a defensive ceiling rather than
 * a routine truncation.
 *
 * It CLAMPS rather than throws, unlike the lens document bound: a video must not fail because a
 * client wrote a long rulebook.
 */
export const LONGEST_LIVE_GUIDELINE_CHARS = 4531

/** Same growth headroom convention as the lens bounds. */
export const GUIDELINE_HEADROOM = 1.5

export const GUIDELINE_SLOT_MAX_CHARS = Math.ceil(
  LONGEST_LIVE_GUIDELINE_CHARS * GUIDELINE_HEADROOM,
)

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
