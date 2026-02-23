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
  audio: [],
  graphics: [],
  video: [],
}

/** Get refinement presets for a format category */
export function getRefinementPresets(formatCategory: string | null | undefined): RefinementPreset[] {
  const key = (formatCategory || '').toLowerCase()
  return REFINEMENT_PRESETS_BY_CATEGORY[key] || []
}

/** @deprecated Use getRefinementPresets() instead */
export const REFINEMENT_PRESETS: RefinementPreset[] = REFINEMENT_PRESETS_BY_CATEGORY.text
