import type { RulesReviewState } from './rules-review-state'
import type { BrandSoundSummary } from './brand-setup-summary'
import type { VisualIdentity } from '@/lib/ingest/visual-identity'
import type { BrandColorOverrides } from '@/lib/brand/brand-color-overrides'
import {
  LOOK_HAND_SET_DETAIL,
  LOOK_UNSET_DETAIL,
  LOOK_UNSET_HEADLINE,
  RULES_NEVER_REVIEWED,
  RULES_REBUILDING,
  RULES_REGENERATED_SINCE_REVIEW,
  RULES_REVIEWED_CURRENT,
  RULES_REVIEW_UNKNOWN,
  WRITING_RULES_CONFIRMED_OLDER,
  WRITING_RULES_UNCONFIRMED,
} from './brand-setup-copy'

/**
 * ENG-481 — the one answer the Brand Setup overview exists to give: what is set, what needs
 * attention, what is missing. Pure, so the four cards and the meter line cannot disagree with each
 * other, and so a test can pin every sentence to the state that produces it.
 *
 * ─── Four states, and `unknown` is its own ───
 *
 *   set        something is saved and in force
 *   attention  saved, but a person owes it a look (an unchecked rulebook, an unagreed limit)
 *   unset      nothing saved yet
 *   unknown    the read did not complete — never folded into `unset`, because "we could not
 *              check" and "nothing is there" call for different actions
 *
 * ─── The Rules card reads the same state the Rules screen shows ───
 *
 * `RulesReviewState` is what `RulesReviewNotice` renders on the Rules screen. The card consumes
 * it rather than re-deriving from raw rows, so the pill on the overview and the notice one click
 * deeper describe the same fact in the same words (`brand-setup-copy.ts`).
 */

export type BrandSectionId = 'voice' | 'rules' | 'look' | 'sound'

export type BrandSectionState = 'set' | 'attention' | 'unset' | 'unknown'

export interface BrandSectionStatus {
  id: BrandSectionId
  state: BrandSectionState
  /** One line, the card's first sentence. */
  headline: string
  /** One or two sentences under it. Empty string renders nothing. */
  detail: string
}

export interface BrandSetupStatus {
  sections: [BrandSectionStatus, BrandSectionStatus, BrandSectionStatus, BrandSectionStatus]
  setCount: number
  attentionCount: number
}

export interface BrandSetupStatusInput {
  /** `isWorkspaceUnlocked` — a held draft is only a draft on a LIVE workspace. */
  live: boolean
  masterLens: { versionNumber: number; isDefinitive: boolean; definitiveVersionNumber: number | null } | null
  rulesReview: RulesReviewState
  visualIdentity: VisualIdentity | null
  /** The logo the website read persisted. */
  logoUrl: string | null
  websiteUrl: string | null
  /**
   * ENG-634 — operator colour roles from Brand Colors. Status only; generation is ENG-473.
   * Null / empty means none saved.
   */
  colorOverrides: BrandColorOverrides | null
  /** ENG-634 — a usable `brand_kit_assets` row with `kind = logo`. Not `website_signal.logoUrl`. */
  hasUploadedLogo: boolean
  /** Null when the read failed — the Sound card must not claim "not set" over a failed read. */
  sound: BrandSoundSummary | null
}

export function deriveBrandSetupStatus(input: BrandSetupStatusInput): BrandSetupStatus {
  const sections: BrandSetupStatus['sections'] = [
    voiceStatus(input.masterLens, input.live),
    rulesStatus(input.rulesReview),
    lookStatus(input),
    soundStatus(input.sound),
  ]
  return {
    sections,
    setCount: sections.filter((s) => s.state === 'set').length,
    attentionCount: sections.filter((s) => s.state === 'attention').length,
  }
}

function voiceStatus(lens: BrandSetupStatusInput['masterLens'], live: boolean): BrandSectionStatus {
  if (!lens) {
    return {
      id: 'voice',
      state: 'unset',
      headline: 'No voice guide yet.',
      detail: 'It is built from the interview during onboarding.',
    }
  }
  if (lens.isDefinitive) {
    return {
      id: 'voice',
      state: 'set',
      headline: `Version ${lens.versionNumber} · the writer uses this.`,
      detail: '',
    }
  }
  // ENG-481 round 2 — on a live workspace an unpromoted current version is a draft held for the
  // lens review. It needs a person: run the review, or apply without one.
  if (live) {
    return {
      id: 'voice',
      state: 'attention',
      headline: `Version ${lens.versionNumber} · draft awaiting review.`,
      detail:
        lens.definitiveVersionNumber !== null
          ? `The writer keeps version ${lens.definitiveVersionNumber} until the review is applied.`
          : 'The writer keeps the previous version until the review is applied.',
    }
  }
  return {
    id: 'voice',
    state: 'set',
    headline: `Version ${lens.versionNumber} · saved.`,
    detail: 'Nothing reaches the writer until this client goes live.',
  }
}

function rulesStatus(review: RulesReviewState): BrandSectionStatus {
  const g = review.guideline
  switch (g.kind) {
    case 'absent':
      return {
        id: 'rules',
        state: 'unset',
        headline: 'No rules yet.',
        detail: 'Refresh builds them from the voice guide.',
      }
    case 'unknown':
      return { id: 'rules', state: 'unknown', headline: 'Could not check.', detail: RULES_REVIEW_UNKNOWN }
    case 'rebuilding':
      return { id: 'rules', state: 'attention', headline: 'Being rebuilt.', detail: RULES_REBUILDING }
    case 'never_reviewed':
      return {
        id: 'rules',
        state: 'attention',
        headline: 'Nobody has checked these yet.',
        detail: RULES_NEVER_REVIEWED,
      }
    case 'regenerated_since_review':
      return {
        id: 'rules',
        state: 'attention',
        headline: 'Rebuilt since last checked.',
        detail: RULES_REGENERATED_SINCE_REVIEW,
      }
    case 'reviewed_current':
      return writingRulesStatus(review.writingRules)
  }
}

/** Only reached once the rulebook itself is checked — the limits are the second question. */
function writingRulesStatus(w: RulesReviewState['writingRules']): BrandSectionStatus {
  switch (w.kind) {
    case 'unconfirmed':
      return {
        id: 'rules',
        state: 'attention',
        headline: 'Writing limits not agreed.',
        detail: WRITING_RULES_UNCONFIRMED,
      }
    case 'confirmed_older_version':
      return {
        id: 'rules',
        state: 'set',
        headline: 'Checked and in force.',
        detail: WRITING_RULES_CONFIRMED_OLDER,
      }
    case 'confirmed_current':
    case 'unknown':
      return { id: 'rules', state: 'set', headline: 'Checked and in force.', detail: RULES_REVIEWED_CURRENT }
  }
}

function lookStatus(input: BrandSetupStatusInput): BrandSectionStatus {
  const visual = input.visualIdentity
  const logoUrl = input.logoUrl
  const websiteUrl = input.websiteUrl
  const fonts = visual?.website_signal?.fonts ?? []
  const palette = visual?.palette ?? []
  const overrideCount = countColorOverrides(input.colorOverrides)
  const scraped =
    Boolean(logoUrl) ||
    palette.length > 0 ||
    fonts.length > 0 ||
    Boolean(visual?.typography || visual?.mood || visual?.composition || visual?.photography_style)
  const styled = styleAssignmentCount(visual) > 0
  const handed = overrideCount > 0 || input.hasUploadedLogo || styled

  if (!scraped && !handed) {
    return {
      id: 'look',
      state: 'unset',
      headline: LOOK_UNSET_HEADLINE,
      detail: LOOK_UNSET_DETAIL,
    }
  }

  const parts: string[] = []
  if (fonts.length > 0) parts.push(fonts.slice(0, 2).join(' · '))
  if (palette.length > 0) parts.push(`${palette.length} colour${palette.length === 1 ? '' : 's'}`)
  else if (overrideCount > 0) parts.push(`${overrideCount} colour${overrideCount === 1 ? '' : 's'}`)
  if (logoUrl || input.hasUploadedLogo) parts.push('logo')
  if (styled && !scraped) parts.push('styles')

  return {
    id: 'look',
    state: 'set',
    headline: parts.join(' · ') || (scraped ? 'Read.' : 'Set.'),
    detail: scraped
      ? websiteUrl
        ? `Read from ${hostOf(websiteUrl)}.`
        : 'Read from their sources.'
      : LOOK_HAND_SET_DETAIL,
  }
}

function countColorOverrides(overrides: BrandColorOverrides | null): number {
  if (!overrides) return 0
  return Object.values(overrides).filter((value) => typeof value === 'string' && value.length > 0).length
}

/**
 * Cover / Content / Ending roles live on the jsonb blob as `style_reference_assignments`
 * (not on the Zod schema). Selected asset ids are the typed field.
 */
function styleAssignmentCount(visual: VisualIdentity | null): number {
  if (!visual) return 0
  const ids = visual.style_reference_asset_ids?.length ?? 0
  const raw = (visual as { style_reference_assignments?: unknown }).style_reference_assignments
  const assigned = Array.isArray(raw) ? raw.length : 0
  return Math.max(ids, assigned)
}

function soundStatus(sound: BrandSoundSummary | null): BrandSectionStatus {
  if (!sound) {
    return {
      id: 'sound',
      state: 'unknown',
      headline: 'Could not check.',
      detail: 'We could not read the voice settings just now. Refresh to try again.',
    }
  }
  const narration = sound.narrationVoice
  const clone = sound.clonedVoice

  // ENG-481 PR 2 — ONE brand voice reads everything. This card used to describe two settings
  // ("X narrates videos, Y narrates audio"), which is now false in both directions: a clone is no
  // longer audio-only, and a catalogue voice is no longer video-only.
  //
  // A clone wins when both columns are somehow set, matching `resolveWorkspaceBrandVoice`'s own
  // tiebreak — the card must never name a voice the renderer will not use.
  if (clone) {
    return {
      id: 'sound',
      state: 'set',
      headline: `${clone.name} reads every video and every audio piece.`,
      detail: clone.status === 'ready'
        ? ''
        : 'This cloned voice is not ready yet, so pieces use the stock narrator until it is.',
    }
  }
  if (narration) {
    return {
      id: 'sound',
      state: 'set',
      headline: `${narration.name} reads every video and every audio piece.`,
      detail: '',
    }
  }
  return {
    id: 'sound',
    state: 'unset',
    headline: 'No voice chosen.',
    detail: 'Videos and audio use the stock narrator until you choose one.',
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url.includes('://') ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
