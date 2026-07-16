/**
 * The content languages the onboarding Basics step offers, and their display names for the agent
 * prompt — ONE source so the picker (OnboardingBasicsStep) and the "WRITE IN X" prompt directive
 * (workspace-context) can never drift. Server- and client-safe (no runtime deps).
 *
 * (Distinct from Story Studio's `LANGUAGE_LABELS`, which is a different set keyed to its own
 * `StoryLanguage` enum — the two products pick languages independently.)
 */
export const CONTENT_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'ms', label: 'Malay' },
  { value: 'zh', label: 'Chinese' },
  { value: 'ta', label: 'Tamil' },
  { value: 'ar', label: 'Arabic' },
  { value: 'ur', label: 'Urdu' },
  { value: 'hi', label: 'Hindi' },
  { value: 'id', label: 'Indonesian' },
  { value: 'bn', label: 'Bengali' },
  { value: 'fr', label: 'French' },
  { value: 'es', label: 'Spanish' },
]

/** code → display name, derived from CONTENT_LANGUAGES (the picker and the prompt read the same map). */
export const CONTENT_LANGUAGE_NAMES: Record<string, string> = Object.fromEntries(
  CONTENT_LANGUAGES.map((l) => [l.value, l.label]),
)
