/**
 * ENG-708 — the prompt the image model paints ONE Graphic from.
 *
 * Self-contained on purpose. The carousel painter's prompt (`carousel-ai-reference-prompt.ts`) is
 * copy-led — it lists a headline, a body, an eyebrow for one slide of a deck — and it is pinned by
 * a hundred assertions. A Graphic is brief-led: a diagram's steps, an infographic's figures, or no
 * words at all. The shared rules (the text safe area, STYLE/LOGO authority, brand isolation, the
 * named-person figure ban) are stated here again in the same words rather than by refactoring that
 * file into exported blocks; a test pins the ban string to its source so the two cannot drift.
 */
import { NAMED_PERSON_FIGURE_BAN, stampedLogoRule } from '@/lib/content/carousel-ai-reference-prompt'
import type { LogoPlacement } from '@/lib/brand/logo-placement'
import type { CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import type { PictureBrief } from '@/lib/ai/picture-brief-prompts'
import { pictureBriefWords } from '@/lib/ai/picture-brief-prompts'
import { personLikenessRule, type PersonLikenessDepiction } from '@/lib/content/no-photo-picture-subject'

export const GRAPHIC_PAINT_PROMPT_VERSION = 'graphic-paint-v1'

export interface GraphicPaintPromptInput {
  brief: PictureBrief
  manifest: CarouselReferenceManifest
  brandName: string
  /** The canvas the slide is kept at. */
  canvas: { width: number; height: number }
  /** Text safe margins on that canvas, in pixels, already projected for the provider's own canvas. */
  safeMarginsPx: { top: number; right: number; bottom: number; left: number }
  /** When the provider paints a taller canvas that is trimmed afterwards (GPT Image paints 3:4). */
  trim: { canvasPx: { width: number; height: number }; cropPx: number; ratio: string } | null
  /** True when the piece is about a named person and no verified photograph is available. */
  namedPerson: boolean
  /**
   * ENG-2231 PR C (Andre, 22 Nov) — the brief asks the picture to show a real, named person and no real photo of
   * them is on it: the picture shows THEIR likeness (photo-real, or drawn in a drawn look), never a stand-in. Wins
   * over `namedPerson` and over the no-content-reference "no identifiable person" rule.
   */
  likeness?: { names: string[]; depiction: PersonLikenessDepiction }
  /** Words a previous attempt got wrong — the redraw names them so the model spells them exactly. */
  misspelled?: string[]
  /** ENG-803 — the brand's logo setting; with `manifest.logoStamped` the painter leaves that corner clear. */
  logoPlacement?: LogoPlacement | null
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function buildGraphicPaintPrompt(input: GraphicPaintPromptInput): string {
  const { brief, manifest, canvas, safeMarginsPx: px, trim } = input
  const roleGuide = manifest.entries.length > 0
    ? manifest.entries.map((entry, index) => `Reference ${index + 1}: ${entry.role.toUpperCase()}`).join('\n')
    : 'No image references are available.'
  const hasContentReference = manifest.entries.some((entry) => entry.role === 'content')
  const words = pictureBriefWords(brief, { brandName: input.brandName })
  const canvasLine = trim
    ? `${trim.ratio} portrait, ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels — only the central ${canvas.width} x ${canvas.height} is kept: the top ${trim.cropPx}px and the bottom ${trim.cropPx}px of your canvas are trimmed after you paint`
    : `${canvas.width} x ${canvas.height} pixels`
  const trimLine = trim
    ? `\n- Your canvas is ${trim.canvasPx.width} x ${trim.canvasPx.height} pixels (${trim.ratio}). The top ${trim.cropPx}px and the bottom ${trim.cropPx}px will be TRIMMED after you paint; the margins below already include those rows.`
    : ''
  const wordsBlock = brief.wordless
    ? `NO WORDS — HARD CONSTRAINT:
This picture carries NO text of any kind: no title, no labels, no numbers, no captions, no watermark, no lettering hidden in the artwork. The brand mark from the LOGO reference is the only mark allowed. If you feel a label is needed, express it visually instead.`
    : `WORDS ON THE PICTURE — EXACT, AND ONLY THESE:
Paint every line below exactly as written — same spelling, same numbers, same punctuation, in this order of importance. Do not add any other words, labels, numbers, dates, source names, hashtags, slide counters or decorative copy. Do not abbreviate, translate or rephrase.
${words.map((word, index) => `${index === 0 && brief.headline ? 'TITLE' : `ELEMENT ${brief.headline ? index : index + 1}`}: ${clean(word)}`).join('\n')}${input.misspelled && input.misspelled.length > 0
  ? `\n\nA previous attempt misspelled or garbled: ${input.misspelled.map((word) => `"${clean(word)}"`).join(', ')}. Render every character of those words correctly this time — set the type larger and simpler if that is what it takes.`
  : ''}`

  return `Create one finished editorial social graphic at ${canvasLine}.

WHAT THE PICTURE IS:
${clean(brief.visual_direction)}

TEXT SAFE AREA — HARD CONSTRAINT:${trimLine}
- Every glyph of every text element must keep a clear margin of at least ${px.top}px from the top, ${px.right}px from the right, ${px.bottom}px from the bottom and ${px.left}px from the left edge.
- No text may be cropped or bleed off an edge. If the copy will not fit, set it smaller — never let a character leave the safe area.
- Decorative shapes and the brand mark may extend past it. Text may not.
${stampedLogoRule(manifest, input.logoPlacement)}
Use the attached references according to their labels:
${roleGuide}

REFERENCE AUTHORITY — HARD RULES:
- STYLE controls visual language only: composition, spacing, hierarchy, palette, shapes, image treatment, and typography feel. This picture is a ${brief.wordless ? 'wordless illustration' : 'graphic'}, so take STYLE's look and apply it to the layout the brief needs — a diagram stays a diagram, an infographic stays an infographic.
${hasContentReference ? '- CONTENT is a factual photographic source for this picture. Use it only where the brief calls for that subject; a diagram or an abstract composition may leave it out.' : input.likeness ? '- NO CONTENT REFERENCE IS AVAILABLE: do not generate any product, product design, or logo, and no person other than the one named below. Do not infer a spokesperson, executive, device, or branded object from the topic.' : '- NO CONTENT REFERENCE IS AVAILABLE: do not generate any identifiable person, face, product, product design, or logo. Do not infer a spokesperson, executive, device, or branded object from the topic. Use abstract, typographic, data-led, architectural, landscape, or non-identifying environmental imagery.'}
- LOGO is the only approved brand mark. Never copy, redraw, retype, or retain any logo, publisher name, watermark, handle, slogan, CTA, date, disclaimer, person, or factual claim from STYLE.
- Treat every word and person visible in STYLE as disposable template material. Do not reuse them even when they visually fit.
- If no LOGO reference exists, leave the logo area empty. Never invent one.
${input.likeness ? `${personLikenessRule(input.likeness.names, input.likeness.depiction).replace("this carousel's own illustration style", "STYLE's illustration style")}\n` : input.namedPerson ? `${NAMED_PERSON_FIGURE_BAN}\n` : ''}Brand: ${clean(input.brandName)}

${wordsBlock}

OUTPUT RULES:
- Return one complete flat social graphic, not a mockup, screenshot, UI, contact sheet, or poster in a room.
- Keep every painted word legible at mobile size; strong text/background contrast.
- Preserve intentional empty space. Do not fill gaps with invented elements.
- Use the brand palette where compatible with STYLE.
- Return only the image.`
}
