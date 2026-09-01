/**
 * ENG-421 U5 (R1, R5, R28) — what the intake accepts, and what it refuses.
 *
 * ONE module for both sides. The screen uses it to disable the button and say why; the route uses
 * it to refuse the same request. A stale page whose approver was revoked since it loaded, or any
 * caller bypassing the UI, hits the identical rules — and the operator reads the identical
 * sentence, rather than a friendly hint on the screen and a machine code from the server.
 *
 * NO IMPORTS beyond types. A client component renders these strings, so anything pulled in here is
 * bundled with it — the same rule `onboarding-copy.ts` and `brand-setup-copy.ts` state.
 */

/** Unchanged from `SampleStep` (KD6): three samples, a hundred characters each. */
export const MIN_SAMPLES = 3
export const MIN_SAMPLE_CHARS = 100

export interface IntakeSubmission {
  samples: string[]
  regulated: boolean
  jurisdiction: string | null
  /** How many un-revoked compliance approvers this workspace has. */
  approverCount: number
}

export interface IntakeBlocker {
  /** Machine-readable, for the route's response and for tests that must not match on prose. */
  code: 'not_enough_samples' | 'regulated_without_jurisdiction' | 'regulated_without_approver'
  /** What the operator reads. Names the missing thing, never "invalid input". */
  message: string
}

/** How many of the supplied samples actually clear the bar. */
export function validSampleCount(samples: readonly string[]): number {
  return samples.filter((s) => s.trim().length >= MIN_SAMPLE_CHARS).length
}

/**
 * Everything standing between this intake and a submitted one.
 *
 * Returns ALL of them, not the first. An operator who fixes the sample count only to be told about
 * the approver has been made to do the work twice, and the second refusal reads as the form moving
 * the goalposts.
 */
export function intakeBlockers(submission: IntakeSubmission): IntakeBlocker[] {
  const blockers: IntakeBlocker[] = []

  const valid = validSampleCount(submission.samples)
  if (valid < MIN_SAMPLES) {
    blockers.push({
      code: 'not_enough_samples',
      message:
        `We need ${MIN_SAMPLES} pieces of the client's own writing, each at least `
        + `${MIN_SAMPLE_CHARS} characters. You have ${valid} so far — this is what the system `
        + `listens to in order to learn how they write.`,
    })
  }

  if (submission.regulated) {
    if (!submission.jurisdiction || submission.jurisdiction.trim().length === 0) {
      blockers.push({
        code: 'regulated_without_jurisdiction',
        message: 'A regulated client needs a country and a regulator before you can continue.',
      })
    }
    if (submission.approverCount === 0) {
      // ENG-288's silence, made loud. Daman Markets was marked regulated with zero approvers,
      // generated 19 articles over five days, and every one was correctly and INVISIBLY
      // unpublishable — the only symptom a per-piece `not_approved` error that read like a one-off.
      // The old behaviour here was a console.warn nobody was going to read.
      blockers.push({
        code: 'regulated_without_approver',
        message:
          'This client is marked regulated but nobody is appointed to approve their work, so '
          + 'nothing written for them could be published. Appoint a compliance approver first.',
      })
    }
  }

  return blockers
}

/** Plain-language labels for the intake. Every one is written for a client to read (KD1, R5). */
export const INTAKE_COPY = {
  title: 'Tell us about this client',
  lede:
    'Two minutes of typing. Everything after this happens on its own — you will watch it build on '
    + 'the next screen.',

  languagesLabel: 'Languages they publish in',
  languagesHelp:
    'Each piece is written once, in one language. English is always available. Pick a main '
    + 'language for anything the system writes automatically.',

  websiteLabel: 'Their website',
  websiteHelp:
    'We read it for their colours, typefaces and logo, and for facts about the company. Leave it '
    + 'blank if they do not have one.',

  instagramLabel: 'Their Instagram',
  instagramHelp:
    'We mirror recent posts to learn their visual style. Leave it blank if they do not have one.',

  regulatedLabel: 'This client is regulated',
  regulatedHelp:
    'Financial services and anything else under a regulator. Turning this on applies that '
    + 'regulator’s rules to everything written for them.',

  samplesLabel: 'Three pieces of their writing',
  samplesHelp:
    'Paste articles, newsletters, posts — whatever sounds most like them. This is the only '
    + 'thing that teaches the system their voice, so pick pieces they are proud of.',

  submit: 'Start building',
  submitting: 'Starting…',

  /** What the operator is told the submit will do. R2: no further clicks after this one. */
  submitNote:
    'Submitting reads their website and Instagram, writes a first draft of their voice, and '
    + 'prepares the interview questions — all on its own. You can close the tab.',
} as const
