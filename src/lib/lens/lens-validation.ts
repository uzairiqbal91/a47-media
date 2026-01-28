import { LensData } from '@/components/lens/StructuredLensEditor'

/**
 * Validates lens data to ensure it has meaningful content
 * @param data - The lens data to validate
 * @returns Validation result with error messages
 */
export function validateLensData(data: LensData): {
  isValid: boolean
  errors: string[]
  filledSections: number
} {
  const errors: string[] = []

  // Count sections with meaningful content (at least 50 characters)
  const MIN_SECTION_LENGTH = 50

  const sectionStatus = {
    brand_voice: (data.brand_voice?.trim() || '').length >= MIN_SECTION_LENGTH,
    target_audience: (data.target_audience?.trim() || '').length >= MIN_SECTION_LENGTH,
    topics_covered: (data.topics_covered?.trim() || '').length >= MIN_SECTION_LENGTH,
    tone_style: (data.tone_style?.trim() || '').length >= MIN_SECTION_LENGTH,
    editorial_perspective: (data.editorial_perspective?.trim() || '').length >= MIN_SECTION_LENGTH,
    content_goals: (data.content_goals?.trim() || '').length >= MIN_SECTION_LENGTH
  }

  const filledSections = Object.values(sectionStatus).filter(Boolean).length

  // Require at least 3 sections with meaningful content
  const MIN_SECTIONS_REQUIRED = 3

  if (filledSections < MIN_SECTIONS_REQUIRED) {
    errors.push(
      `Please complete at least ${MIN_SECTIONS_REQUIRED} sections with meaningful content (${MIN_SECTION_LENGTH}+ characters each). Currently ${filledSections} sections are complete.`
    )
  }

  // Check if all sections are completely empty
  if (filledSections === 0) {
    errors.push('Lens cannot be empty. Please provide content for your brand voice, audience, and topics.')
  }

  // Specific section recommendations if under requirement
  if (filledSections > 0 && filledSections < MIN_SECTIONS_REQUIRED) {
    const emptySections: string[] = []
    if (!sectionStatus.brand_voice) emptySections.push('Brand Voice & Personality')
    if (!sectionStatus.target_audience) emptySections.push('Target Audience')
    if (!sectionStatus.topics_covered) emptySections.push('Topics Covered')
    if (!sectionStatus.tone_style) emptySections.push('Tone & Style')
    if (!sectionStatus.editorial_perspective) emptySections.push('Editorial Perspective')
    if (!sectionStatus.content_goals) emptySections.push('Content Goals')

    if (emptySections.length > 0) {
      errors.push(`Consider adding content to: ${emptySections.slice(0, 3).join(', ')}`)
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    filledSections
  }
}

/**
 * Check if lens data appears to be empty or placeholder
 */
export function isLensEmpty(data: LensData | null | undefined): boolean {
  if (!data) return true

  const validation = validateLensData(data)
  return validation.filledSections === 0
}

/**
 * Check if lens data is usable (has minimum required content)
 */
export function isLensUsable(data: LensData | null | undefined): boolean {
  if (!data) return false

  const validation = validateLensData(data)
  return validation.isValid
}
