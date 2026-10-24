/**
 * ENG-1527 — the brand's rules as a reel caption needs them: the Rules' red lines and "things we never
 * do", from the same rendered guideline the article writer reads (`BrandIdentity.editorialGuideline`).
 *
 * Reel copy used to read `brand_kits.guidelines`, a retired free-text field that is empty for almost
 * every client — so reel captions followed no rules at all. Only the two strict categories ride: the
 * caption prompt is short, and these are the lines a caption can break. PURE.
 */
import { extractStrictGuidelineRules } from '@/lib/content/writer-prompt-signals'

export function reelBrandRules(renderedGuideline: string | null | undefined): string | null {
  const rules = extractStrictGuidelineRules(renderedGuideline)
  const parts = [
    rules.redLines.judged ? `Red lines:\n${rules.redLines.judged}` : null,
    rules.neverDo.judged ? `Things we never do:\n${rules.neverDo.judged}` : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join('\n\n') : null
}
