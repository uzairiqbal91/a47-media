/**
 * ENG-2015 — the list of AI ad checks, by version. Pure: the browser form and the server check both
 * read it, so there is one list, not two.
 *
 * A stored result is judged only on the checks of the version that made it. Version 1 (results saved
 * before ENG-2015, with no `v`) had six checks. Version 2 adds payoff and audio quality. Version 4 adds
 * visual quality. Adding a check never turns an old stored result into a fail.
 */

export const AD_CHECK_IDS_V1 = ['brand', 'hook', 'offer', 'cta', 'length', 'captions'] as const
export const AD_CHECK_IDS_V2 = [...AD_CHECK_IDS_V1, 'payoff', 'audio'] as const
export const AD_CHECK_IDS = [...AD_CHECK_IDS_V2, 'visual'] as const
export type AdCheckId = (typeof AD_CHECK_IDS)[number]

/**
 * The version of the check list and its question wording. Bump it whenever either changes.
 * 2: payoff and audio quality added. 3: payoff reworded after the Week 45 re-run (ENG-2015).
 * 4: visual quality added, with close-together frames ("motion sheets") sent next to the video.
 * 5: visual quality told to skip recipe logic and blurred text (Week 45 re-run, ENG-2015).
 * 6: visual quality told to go frame by frame and look hardest where hands handle things.
 */
export const AD_CHECK_VERSION = 6

export const AD_CHECK_LABELS: Record<AdCheckId, string> = {
  brand: 'Brand',
  hook: 'Hook',
  offer: 'Offer',
  cta: 'Call to action',
  length: 'Length',
  captions: 'Captions',
  payoff: 'Payoff',
  audio: 'Audio quality',
  visual: 'Visual quality',
}

/**
 * Off (Ken, 11 Nov, ENG-2015): a weak payoff warns instead of failing the ad until the check is
 * tuned. On Week 45 it missed one weak payoff and failed one ad Andre kept. Set to true to fail.
 */
export const PAYOFF_FAILS = false

/**
 * Off (ENG-2015 part 2): an AI-video mistake (a hand through a bottle, a melting product, gibberish
 * text) warns instead of failing the ad, like payoff, until the Week 45 results are reviewed. Set to
 * true to fail.
 */
export const VISUAL_FAILS = false

/** The checks a stored result was judged on. A result with no `v` is version 1. */
export function adCheckIdsFor(version: unknown): readonly AdCheckId[] {
  if (typeof version !== 'number') return AD_CHECK_IDS_V1
  if (version >= 4) return AD_CHECK_IDS
  return version >= 2 ? AD_CHECK_IDS_V2 : AD_CHECK_IDS_V1
}

/** One check's state. `warn` never fails the ad; `skipped` is left out of the verdict. */
export type AdCheckStatus = 'pass' | 'warn' | 'fail' | 'skipped'

export function adCheckStatus(check: { pass?: unknown; status?: unknown } | undefined | null): AdCheckStatus {
  if (check?.status === 'skipped') return 'skipped'
  if (check?.status === 'warn') return 'warn'
  return check?.pass === true ? 'pass' : 'fail'
}
