/**
 * ENG-562 — the re-onboarding vocabulary, with NO imports.
 *
 * Split out of `reonboarding.ts` and `master-lens-generator.ts` for one reason: the dialog is a
 * client component, and importing either of those modules to reach a constant would drag the
 * Supabase server client and the OpenRouter caller into the browser bundle with it. That failure
 * does not show up in `tsc`, in a unit test, or in `next dev` — only `npm run build` catches it,
 * and it has caught it in this repo before (the workflow-safe tool registry).
 *
 * So: values that BOTH the server and the browser need live here, and this file imports nothing.
 */

/**
 * The parts a re-onboarding can rebuild.
 *
 * The daily editorial routine is deliberately not one of them. It already has its own door and its
 * own start-over (ENG-560, `/w/[workspaceId]/today/setup`), and a second entrance to the same flow
 * is how the two drift apart.
 */
export const REONBOARDING_PARTS = ['voice', 'rules', 'look'] as const
export type ReonboardingPart = (typeof REONBOARDING_PARTS)[number]

export function isReonboardingPart(value: string): value is ReonboardingPart {
  return (REONBOARDING_PARTS as readonly string[]).includes(value)
}

export type ReonboardingMode = 'quick' | 'interview'

/**
 * How long a "what changed" note may be.
 *
 * The API rejects at this number and the dialog COUNTS DOWN to it, both reading this constant. A
 * cap the schema enforces and the screen never states is how an operator meets a validation error
 * for a rule nobody told them about; silently slicing the tail instead would be worse — a voice
 * guide rebuilt from half a sentence, with nothing anywhere saying so.
 *
 * Two thousand characters is several paragraphs. A direction change that genuinely needs more than
 * that is the case the interview path exists for, and the dialog says so.
 */
export const DIRECTION_NOTE_MAX_CHARS = 2_000
