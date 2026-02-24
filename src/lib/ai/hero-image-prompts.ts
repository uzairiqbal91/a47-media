/**
 * Builds a prompt for generating an editorial illustration hero image
 * to accompany text-based content outputs.
 *
 * The image is abstract and magazine-style — no text overlay.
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

  const lensHint = lensContext
    ? `\nBRAND CONTEXT: ${lensContext}`
    : ''

  return `Create a single editorial illustration image (2880x2160 pixels, 4:3 landscape aspect ratio).

TOPIC: "${articleTitle}"
HEADLINE: "${generatedHeadline}"
KEY THEMES: ${themesText}
SUMMARY: ${articleSummary.slice(0, 500)}
${lensHint}

STYLE REQUIREMENTS:
1. Abstract editorial illustration — like a premium magazine header or newspaper feature image
2. Evocative and conceptual — capture the mood and themes, not a literal depiction
3. Bold composition with strong visual hierarchy and a clear focal point
4. Rich color palette appropriate to the subject matter
5. Professional, publication-ready quality
6. Modern and sophisticated aesthetic

STRICT CONSTRAINTS:
- Do NOT include any text, words, letters, numbers, logos, or typography in the image
- Do NOT include watermarks, signatures, or branding elements
- Do NOT include photo-realistic human faces (stylized/abstract figures are acceptable)
- The image must work as a standalone visual — no dependency on surrounding text
- Output a single cohesive image, not a collage or grid`
}
