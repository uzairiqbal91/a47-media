import type { GraphicStructure } from '@/types/database'

/**
 * Arm-B (probe-decided, 2026-07-19) infographic FIELD prompt: Seedream renders a text-free branded
 * visual field and the section text is drawn sharp-side by the overlay in
 * `src/lib/content/infographic-image.ts` — "the words are drawn by the overlay, never by the model"
 * (the `render-native-graphic.ts` philosophy). The live probe (scripts/probe-seedream-infographic.ts)
 * failed Arm A on 2 of 3 text densities: headline misspellings ("Capulal") and body pseudo-text with
 * a wrong digit ("2.1%" → "21%").
 *
 * Palette precedence (R7): when the client has a brand kit, `paletteDirective` REPLACES the
 * storyboard's AI-invented `design_specs.color_palette` — the brand's real look wins over what the
 * storyboard model made up. Seedream 5.0 has no working `negative_prompt`, so stray-text suppression
 * rides in the positive prompt.
 */
export const INFOGRAPHIC_FIELD_PROMPT = (
  graphicStructure: GraphicStructure,
  articleTitle: string,
  articleSummary: string,
  ratioLabel: string,
  /** Brand palette directive from `loadClientImageBranding` — takes precedence when non-empty. */
  paletteDirective?: string,
  /** #369: the operator's free-form format/style request, when this is an agent free-form run. */
  styleGuidance?: string
): string => {
  const { visual_hierarchy, slides_or_sections, design_specs } = graphicStructure

  const motifs = slides_or_sections
    .map((s) => s.visual_description?.trim())
    .filter((v): v is string => Boolean(v))
    .slice(0, 6)

  const paletteLine = paletteDirective?.trim()
    ? paletteDirective.trim()
    : `Color palette: ${design_specs.color_palette?.join(', ') || '#1a1a2e, #e94560, #ffffff'}.`

  return `Design a single vertical editorial infographic BACKGROUND field (${ratioLabel} aspect ratio) for a news graphic about: "${articleTitle}". ${articleSummary}
${styleGuidance ? `\nREQUESTED STYLE (honor this): ${styleGuidance}\n` : ''}
COMPOSITION:
- Entry point: ${visual_hierarchy.entry_point}
- Primary focal point: ${visual_hierarchy.primary_focal_point}
- Flow direction: ${visual_hierarchy.flow_direction}
- Structure the canvas as ${Math.max(slides_or_sections.length, 2)} distinct stacked horizontal zones separated by subtle dividers, each zone a calm area of low visual complexity so text can be printed over it later.
${motifs.length ? `- Zone motifs, in order: ${motifs.join('; ')}.` : ''}

DESIGN:
- ${paletteLine}
- ${design_specs.icon_style || 'flat'} illustrative motifs and abstract shapes only.
- Clean, professional, publication-ready editorial design with generous breathing room.

ABSOLUTE RULE: the image must contain NO text of any kind — no words, letters, numbers, digits, typography, labels, captions, logos, watermarks, or UI elements. Purely abstract visual zones, icons and shapes. All wording is printed later by a separate typesetting step.`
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
