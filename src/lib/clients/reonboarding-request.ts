import { z } from 'zod'

import {
  DIRECTION_NOTE_MAX_CHARS,
  REONBOARDING_PARTS,
  type ReonboardingPart,
} from './reonboarding-parts'

/**
 * ENG-562 — what a re-onboarding request has to look like.
 *
 * ─── Why this is not inline in the route ───
 *
 * A Next.js route file may export ONLY route handlers; a stray export breaks the build (and has,
 * in this repo). So a schema that needs its own test has to live somewhere a test can import it.
 *
 * ─── The rule that was wrong, and how it showed up ───
 *
 * The note used to be required for EVERY `quick` change. The dialog only requires it when the
 * VOICE is being rebuilt, because the voice is the only thing the note steers — rules are rebuilt
 * from the live voice guide, and the brand kit is re-read from the client's own website. So a
 * staff member who ticked only "brand kit" got a screen that let them press the button and a
 * server that refused with "Describe what is changing" — asking for a sentence that would have
 * been ignored.
 *
 * Caught on production, on the first brand-kit-only run. Two validators describing the same rule
 * in two places is how that happens; this is now the one the route uses, and the test below it
 * pins both halves of the rule.
 */
export const reonboardingRequestSchema = z
  .object({
    parts: z
      .array(z.enum(REONBOARDING_PARTS))
      .min(1, 'Choose at least one part to rebuild')
      .transform((parts) => Array.from(new Set(parts)) as ReonboardingPart[]),
    mode: z.enum(['quick', 'interview']),
    // The cap is stated on the dialog too, and both read one constant. A limit the schema enforces
    // and the screen never mentions is how an operator meets a validation error for a rule nobody
    // told them about.
    directionNote: z.string().trim().max(DIRECTION_NOTE_MAX_CHARS).optional(),
  })
  .refine(
    (body) =>
      !body.parts.includes('voice')
      || body.mode !== 'quick'
      || (body.directionNote?.length ?? 0) > 0,
    {
      message: 'Describe what is changing, or re-run the interview instead',
      path: ['directionNote'],
    },
  )

export type ReonboardingRequest = z.infer<typeof reonboardingRequestSchema>
