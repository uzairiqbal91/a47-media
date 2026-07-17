import type { GraphicStructure } from '@/types/database'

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
