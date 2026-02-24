/**
 * Centralized format configuration for the content creation wizard.
 * Single source of truth for format categories, skip logic, and refinement presets.
 */

/** All carousel format spec names */
export const CAROUSEL_FORMATS: string[] = [
  'Carousel 5',
  'Carousel 7',
  'Carousel 10',
  'Quote Card',
  'Single-page carousel',
]

/** Formats that skip the storyboard step entirely (no silent generation either) */
export const SKIP_STORYBOARD_ENTIRELY: string[] = [
  'Quote Card',
  'Single-page carousel',
]

/** Format categories that skip the explicit Step 5 storyboard (text, audio, graphics) */
export function shouldSkipStoryboard(formatCategory: string | null | undefined): boolean {
  const f = (formatCategory || '').toLowerCase()
  return f === 'text' || f === 'audio' || f === 'graphics'
}

export interface RefinementPreset {
  label: string
  instruction: string
}

/** Refinement presets by format category */
export const REFINEMENT_PRESETS_BY_CATEGORY: Record<string, RefinementPreset[]> = {
  text: [
    { label: 'Shorter', instruction: 'Make the content more concise and punchy' },
    { label: 'Longer', instruction: 'Add more depth and detail to the content' },
    { label: 'More Casual', instruction: 'Make the tone more conversational and relaxed' },
    { label: 'More Formal', instruction: 'Increase formality and professionalism' },
    { label: 'Add Data', instruction: 'Include more statistics and evidence' },
    { label: 'More Story', instruction: 'Add more narrative elements and examples' },
  ],
}

/** Get refinement presets for a format category */
export function getRefinementPresets(formatCategory: string | null | undefined): RefinementPreset[] {
  const key = (formatCategory || '').toLowerCase()
  return REFINEMENT_PRESETS_BY_CATEGORY[key] || []
}

/** Aspect ratio dimensions map — shortest edge is 2160px */
export const ASPECT_RATIO_DIMENSIONS: Record<string, { width: number; height: number }> = {
  '9:16': { width: 2160, height: 3840 },
  '1:1':  { width: 2160, height: 2160 },
  '3:4':  { width: 2160, height: 2880 },
  '4:3':  { width: 2880, height: 2160 },
  '16:9': { width: 3840, height: 2160 },
}

/** Valid aspect ratio keys */
export const VALID_ASPECT_RATIOS = Object.keys(ASPECT_RATIO_DIMENSIONS)

/** Formats that are exempt from needing a storyboard (text, audio, plus specific graphic formats) */
export function isStoryboardExempt(formatCategory: string, specName: string): boolean {
  const f = formatCategory.toLowerCase()
  return f === 'text' || f === 'audio' || SKIP_STORYBOARD_ENTIRELY.includes(specName)
}
