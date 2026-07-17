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
  lensContext?: string
): string {
  const themesText = keyThemes.length > 0
    ? keyThemes.slice(0, 5).join(', ')
    : 'news, current events'
  const topic = (generatedHeadline || articleTitle || 'Untitled').trim()
  const summary = articleSummary.trim().slice(0, 260)
  const lensHint = lensContext?.trim()
    ? ` Brand mood: ${lensContext.trim().slice(0, 160)}.`
    : ''

  const prompt =
    `Abstract editorial illustration for a premium magazine feature. ` +
    `Topic: ${topic}. Themes: ${themesText}.` +
    (summary ? ` Context: ${summary}.` : '') +
    ` Conceptual and evocative — capture the mood and themes, not a literal depiction. ` +
    `Bold composition, strong visual hierarchy, a single clear focal point, a rich palette ` +
    `appropriate to the subject, modern and sophisticated, publication-ready. ` +
    `No text, words, letters, numbers, logos, watermarks, or typography anywhere in the image. ` +
    `No photorealistic human faces (stylized or abstract figures are acceptable). ` +
    `A single cohesive image, not a collage or grid.` +
    lensHint

  // Seedream's practical prompt limit is ~1000 chars; keep well under it.
  return prompt.length > 980 ? prompt.slice(0, 980).trim() : prompt
}
