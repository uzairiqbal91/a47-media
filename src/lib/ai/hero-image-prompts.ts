import { clampToBoundary } from '@/lib/brand/brand-brief'

/**
 * Builds a prompt for generating an editorial illustration hero image
 * to accompany text-based content outputs.
 *
 * Rendered by Seedream 5.0 (see `renderHeroImageBytes`) — a diffusion model, so the
 * prompt is a concise, text-free scene description kept under Seedream's ~1000-char
 * practical limit, NOT a long structured brief. The image is abstract and
 * magazine-style with no text baked in (the native carousel path feeds Seedream the
 * same way: a short scene prompt, no template text).
 */
export function buildHeroImagePrompt(
  articleTitle: string,
  articleSummary: string,
  generatedHeadline: string,
  keyThemes: string[],
  /**
   * A short VISUAL descriptor — palette, mood, photography style, composition — from
   * {@link buildVisualBrief}. NOT the House Lens markdown: this used to be
   * `lensDataToMarkdown(...)` sliced to 160 chars, which handed a diffusion model the
   * `# Brand Voice & Personality` heading plus a fragment of the first sentence, cut
   * mid-word. Editorial voice is not actionable by an image model; `visual_identity` is,
   * and the carousel renderer already conditions on the same four fields.
   */
  visualBrief?: string
): string {
  const themesText = keyThemes.length > 0
    ? keyThemes.slice(0, 5).join(', ')
    : 'news, current events'
  // Bounded so the art direction and the brand hint can never be crowded out by a long headline.
  // Unbounded, a 600-char title alone consumed the whole budget and everything after it was cut.
  const topic = clampToBoundary((generatedHeadline || articleTitle || 'Untitled').trim(), 160)
  const lensHint = visualBrief?.trim()
    ? ` Brand look: ${clampToBoundary(visualBrief, 220)}.`
    : ''

  const head =
    `Abstract editorial illustration for a premium magazine feature. ` +
    `Topic: ${topic}. Themes: ${themesText}.`
  const tail =
    ` Conceptual and evocative — capture the mood and themes, not a literal depiction. ` +
    `Bold composition, strong visual hierarchy, a single clear focal point, a rich palette ` +
    `appropriate to the subject, modern and sophisticated, publication-ready. ` +
    `No text, words, letters, numbers, logos, watermarks, or typography anywhere in the image. ` +
    `No photorealistic human faces (stylized or abstract figures are acceptable). ` +
    `A single cohesive image, not a collage or grid.` +
    lensHint

  // Seedream's practical prompt limit is ~1000 chars.
  //
  // THE SUMMARY ABSORBS THE OVERRUN, NOT THE TAIL. A flat `prompt.slice(0, 980)` cut whatever
  // happened to be last — which, after this change, is the brand hint: a live run came back
  // ending `Brand look: palette #ff0000 #ffffff #000000 #4169e1; serious a`. The instruction we
  // just went to the trouble of supplying was the first thing sacrificed, mid-word.
  //
  // So the fixed direction and the brand hint are budgeted first and always survive whole, and
  // the variable-length article context gets whatever remains (at a word boundary, never
  // mid-word). A long headline can still leave no room for context — that is the right thing to
  // drop, since the topic and the brand look both survive it.
  const MAX = 980
  const remaining = MAX - head.length - tail.length - ' Context: .'.length
  const summary =
    remaining > 40 ? clampToBoundary(articleSummary.trim(), Math.min(260, remaining)) : ''

  const prompt = head + (summary ? ` Context: ${summary}.` : '') + tail
  return prompt.length > MAX ? clampToBoundary(prompt, MAX) : prompt
}
