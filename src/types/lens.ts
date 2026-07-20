/**
 * The structured House Lens data shape (six brand-voice sections).
 *
 * Previously co-located with the retired standalone lens editor UI
 * (`src/components/lens/StructuredLensEditor`); relocated here when that UI was
 * removed (plan 2026-07-20-003) since the lens data layer — parser, validator,
 * and the client-onboarding print flow — still depends on it.
 */
export interface LensData {
  brand_voice: string
  target_audience: string
  topics_covered: string
  tone_style: string
  editorial_perspective: string
  content_goals: string
}
