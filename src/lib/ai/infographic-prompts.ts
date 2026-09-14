import type { BrandColorOverrides } from '@/lib/brand/brand-color-overrides'
import type { GraphicStructure } from '@/types/database'

/** A rectangle the typesetter will cover with an opaque card, in normalized canvas fractions
 *  (0–1). Fed into the field prompt as keep-calm guidance (U4). */
export interface ReservedTextZone {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Arm-B (probe-decided, 2026-07-19) infographic FIELD prompt: Seedream renders a text-free branded
 * visual field and the section text is drawn sharp-side by the overlay in
 * `src/lib/content/infographic-image.ts` — "the words are drawn by the overlay, never by the model"
 * (a philosophy the since-deleted `render-native-graphic.ts` shared). The live probe
 * (scripts/probe-seedream-infographic.ts)
 * failed Arm A on 2 of 3 text densities: headline misspellings ("Capulal") and body pseudo-text with
 * a wrong digit ("2.1%" → "21%").
 *
 * Palette precedence (R7 / ENG-636): `paletteDirective` or hand-set `color_overrides` REPLACES the
 * storyboard's AI-invented `design_specs.color_palette`. An operator/brand palette that exists must
 * be the only palette line — never fall back to navy/cyan the storyboard invented. Seedream 5.0 has
 * no working `negative_prompt`, so stray-text suppression rides in the positive prompt.
 *
 * U4 hardening: the old single-sentence "ABSOLUTE RULE: NO text" was not enough — verified outputs
 * still carried gibberish logos, badge-like marks, and literal objects (the model reads "no text"
 * as "no paragraphs" and happily draws a fake wordmark). The suppression is now explicit about
 * EVERY junk class (text fragments, logos/badges/watermarks, photorealistic literal objects), and
 * the layout's reserved text-zone rectangles are passed as keep-calm regions so detail clusters in
 * the gutters. RESIDUAL RISK (documented in the plan, KTD4): adherence is probabilistic — junk can
 * still appear in EXPOSED background areas; the opaque zone masks (U2) are the reliability backstop
 * for anything under text.
 */
export const INFOGRAPHIC_FIELD_PROMPT = (
  graphicStructure: GraphicStructure,
  articleTitle: string,
  articleSummary: string,
  ratioLabel: string,
  /** Brand palette directive from `loadClientImageBranding` — takes precedence when non-empty. */
  paletteDirective?: string,
  /** #369: the operator's free-form format/style request, when this is an agent free-form run. */
  styleGuidance?: string,
  /** U4: normalized rectangles the typesetter will cover with opaque cards — rendered into the
   *  prompt as keep-calm regions so motifs cluster in the visible gutters. */
  reservedZones?: ReservedTextZone[],
): string => {
  const { visual_hierarchy, slides_or_sections, design_specs } = graphicStructure

  const motifs = slides_or_sections
    .map((s) => s.visual_description?.trim())
    .filter((v): v is string => Boolean(v))
    .slice(0, 6)

  const paletteLine = paletteDirective?.trim()
    ? paletteDirective.trim()
    : `Color palette: ${design_specs.color_palette?.join(', ') || '#1a1a2e, #e94560, #ffffff'}.`

  const pct = (v: number) => `${Math.round(v * 100)}%`
  const zoneLines = (reservedZones ?? [])
    .map((z, i) => `- Zone ${i + 1}: vertical band y ${pct(z.y)} to ${pct(z.y + z.h)}, horizontal span x ${pct(z.x)} to ${pct(z.x + z.w)}`)
    .join('\n')

  return `Design a single vertical editorial infographic BACKGROUND field (${ratioLabel} aspect ratio) for a news graphic about: "${articleTitle}". ${articleSummary}
${styleGuidance ? `\nREQUESTED STYLE (honor this): ${styleGuidance}\n` : ''}
COMPOSITION:
- Entry point: ${visual_hierarchy.entry_point}
- Primary focal point: ${visual_hierarchy.primary_focal_point}
- Flow direction: ${visual_hierarchy.flow_direction}
- Structure the canvas as ${Math.max(slides_or_sections.length, 2)} distinct stacked horizontal zones separated by subtle dividers, each zone a calm area of low visual complexity so text can be printed over it later.
${motifs.length ? `- Zone motifs, in order (render each as a flat abstract ICON or geometric shape — never a photorealistic object): ${motifs.join('; ')}.` : ''}

DESIGN:
- ${paletteLine}
- ${design_specs.icon_style || 'flat'} illustrative motifs and abstract shapes only.
- Clean, professional, publication-ready editorial design with generous breathing room.
${zoneLines ? `
RESERVED TEXT ZONES — these bands will be covered by text cards in a later typesetting step. Keep each listed band smooth, empty and LOW-DETAIL: flat colour, soft gradient or very subtle texture only. Concentrate ALL motifs, icons, dividers and decorative detail in the gutters BETWEEN the bands, never inside them:
${zoneLines}
` : ''}
ABSOLUTE RULES — the image is a BACKGROUND ONLY. It must contain:
1. NO text of any kind, anywhere: no words, letters, numbers, digits, typography, calligraphy, handwriting, labels, captions, headlines, speech bubbles, signs, posters, book or magazine covers, newspapers, documents, receipts, tickets, screens, or UI elements.
2. NO logos, brand marks, wordmarks, monograms, badges, emblems, seals, stamps, crests, flags, watermarks, app icons, or social-media icons — not even abstract or partial ones.
3. NO photorealistic literal objects, product shots, devices, packaging, or branded items — every motif is a flat abstract icon or geometric shape, never a real-world object.
4. ONLY purely abstract visual zones, gradients, textures and flat icon shapes. All wording is printed later by a separate typesetting step.`
}

/**
 * Generates a prompt for AI image generation of an infographic.
 * Takes the approved storyboard's graphic_structure and article context.
 */
export const GENERATE_INFOGRAPHIC_PROMPT = (
  graphicStructure: GraphicStructure,
  articleTitle: string,
  articleSummary: string,
  dimensions?: { width: number; height: number; label: string },
  /** #369: the operator's free-form format/style request, when this is an agent free-form run. */
  styleGuidance?: string
): string => {
  const w = dimensions?.width ?? 1080
  const h = dimensions?.height ?? 1920
  const ratioLabel = dimensions?.label ?? '9:16'
  const { visual_hierarchy, slides_or_sections, design_specs } = graphicStructure

  const sectionsText = slides_or_sections
    .map((section, i) => {
      let text = `Section ${i + 1}: "${section.section_name}"\n`
      text += `  Headline: "${section.headline}"\n`
      if (section.body_text) text += `  Body: "${section.body_text}"\n`
      if (section.visual_description) text += `  Visual: ${section.visual_description}\n`
      if (section.layout_notes) text += `  Layout: ${section.layout_notes}`
      return text
    })
    .join('\n\n')

  const colors = design_specs.color_palette?.join(', ') || '#1a1a2e, #e94560, #ffffff'
  const typography = design_specs.typography || 'Modern sans-serif'
  const iconStyle = design_specs.icon_style || 'flat'

  return `Create a single infographic image (${w}x${h} pixels, ${ratioLabel} aspect ratio).
${styleGuidance ? `\nREQUESTED STYLE (honor this): ${styleGuidance}\n` : ''}
TOPIC: "${articleTitle}"
SUMMARY: ${articleSummary}

VISUAL LAYOUT:
- Entry point: ${visual_hierarchy.entry_point}
- Primary focal point: ${visual_hierarchy.primary_focal_point}
- Flow direction: ${visual_hierarchy.flow_direction}

CONTENT SECTIONS (render ALL of these in order):
${sectionsText}

DESIGN SPECIFICATIONS:
- Color palette: ${colors}
- Typography: ${typography}
- Icon style: ${iconStyle}
${design_specs.consistency_notes ? `- Notes: ${design_specs.consistency_notes}` : ''}

STRICT REQUIREMENTS:
1. Output a single cohesive infographic image, NOT multiple slides
2. All text must be LEGIBLE — use high contrast against backgrounds
3. Use clean, editorial design with clear visual hierarchy
4. Include section dividers, icons, or visual elements to separate content blocks
5. Headlines should be bold and prominent
6. Body text should be readable at mobile screen size
7. Leave breathing room between sections — do not cram content
8. Use the specified color palette consistently
9. The design should look professional and publication-ready
10. Render text accurately — no misspellings or garbled characters`
}

/**
 * The COMPLETE-GRAPHIC prompt (2026-07-26, operator-directed).
 *
 * ── Why this replaces the field prompt for every graphic ──
 * {@link INFOGRAPHIC_FIELD_PROMPT} asks for BACKGROUND ART ONLY — "NO text of any kind" — and
 * reserves rectangles that a sharp/satori typesetter later fills with opaque cards. That guaranteed
 * the copy was exact, on-brand and always legible, which is the right trade for an unattended
 * pipeline and was ENG-71's deliberate choice.
 *
 * It is also why an operator who attached a hand-drawn doodle got a corporate infographic: the
 * reference could only ever reach the art BEHIND the cards, and the cards themselves came from the
 * brand palette. Measured 2026-07-26 across three separate runs — the doodle is visible behind the
 * boxes in every one.
 *
 * So the graphic is now ONE image, lettering included, drawn by the image model. The operator
 * accepted the cost explicitly: an AI that draws its own words can misspell or reword them, and
 * there is no verification step and no fallback. That risk is real on unattended scheduled runs.
 *
 * ── What still comes from us ──
 * The COPY is passed verbatim and the model is told to reproduce it exactly; the palette and style
 * guidance still steer; the masthead credit is still stamped by us afterwards rather than drawn,
 * because a misspelled client name is a different order of mistake from a misspelled headline.
 */
export function hasOperatorInfographicPalette(
  paletteDirective?: string | null,
  colorOverrides?: BrandColorOverrides | null,
): boolean {
  if (paletteDirective?.trim()) return true
  return Boolean(colorOverrides && Object.keys(colorOverrides).length > 0)
}

/**
 * The single palette line for an infographic image prompt.
 *
 * Hand-set `color_overrides` beat a style-ref `paletteDirective`. `design_specs.color_palette`
 * is the storyboard model's invention and must not appear once either operator palette exists.
 */
export function resolveInfographicPaletteLine(args: {
  paletteDirective?: string | null
  colorOverrides?: BrandColorOverrides | null
  designSpecsPalette?: string[] | null
}): string | null {
  const directive = args.paletteDirective?.trim() ?? ''
  const overrides = args.colorOverrides
  const overrideValues = overrides
    ? Object.values(overrides).filter((value): value is string => Boolean(value?.trim()))
    : []

  if (overrides && Object.keys(overrides).length > 0) {
    return overrideValues.length > 0 ? `\nBrand palette: ${overrideValues.join(', ')}` : null
  }
  if (directive) return `\nBrand palette: ${directive}`

  const invented = args.designSpecsPalette ?? []
  return invented.length > 0 ? `\nPalette: ${invented.join(', ')}` : null
}

export const INFOGRAPHIC_COMPLETE_PROMPT = (
  graphicStructure: GraphicStructure,
  articleTitle: string,
  articleSummary: string,
  ratioLabel: string,
  /** Brand palette directive from `loadClientImageBranding` — takes precedence when non-empty. */
  paletteDirective?: string,
  /** The operator's free-form format/style request, when this is an agent free-form run. */
  styleGuidance?: string,
  /** Hand-set Brand Setup colours. Presence blocks the storyboard-invented palette fallback. */
  colorOverrides?: BrandColorOverrides | null,
): string => {
  const sections = graphicStructure.slides_or_sections ?? []
  const typography = graphicStructure.design_specs?.typography
  const paletteLine = resolveInfographicPaletteLine({
    paletteDirective,
    colorOverrides,
    designSpecsPalette: graphicStructure.design_specs?.color_palette,
  })

  // The copy, verbatim and numbered, so the model has no reason to invent or reorder it.
  const copyBlock = sections
    .map((s, i) => {
      const head = (s.headline ?? s.section_name ?? '').trim()
      const body = (s.body_text ?? '').trim()
      return [`${i + 1}. HEADING: ${head}`, body ? `   BODY: ${body}` : null]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n')

  return [
    `Design ONE complete ${ratioLabel} social graphic about: ${articleTitle}`,
    articleSummary ? `Context: ${articleSummary}` : null,
    '',
    'TEXT TO RENDER IN THE IMAGE — reproduce every word EXACTLY as written, spelled correctly. Do not paraphrase, translate, shorten, or add words of your own:',
    copyBlock,
    '',
    'Design requirements:',
    '- This is a FINISHED graphic, not a background. The typography IS the design: set every line above into the layout yourself.',
    '- Lay the sections out in order, top to bottom, with clear visual hierarchy and generous breathing room.',
    '- Text must be crisp, high-contrast against whatever sits behind it, and comfortably readable at phone size.',
    '- Illustration and lettering are ONE artwork. Do not paint a background and drop plain rectangles of text on top of it.',
    '- Leave the very bottom edge clear: a small masthead credit is stamped there afterwards.',
    '- No logos, wordmarks, watermarks, UI chrome, or stock-photo faces.',
    paletteLine,
    typography ? `Typography feel: ${typography}` : null,
    styleGuidance ? `\nOperator's request — this outranks the defaults above: ${styleGuidance}` : null,
    '\nIf reference images are supplied, match their style closely: linework, palette, lettering, character and composition. Reproduce the STYLE, never their words.',
  ]
    .filter((l) => l !== null)
    .join('\n')
}
