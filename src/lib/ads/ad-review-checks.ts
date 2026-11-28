/**
 * ENG-2015 — the list of AI ad checks, by version. Pure: the browser form and the server check both
 * read it, so there is one list, not two.
 *
 * A stored result is judged only on the checks of the version that made it. Version 1 (results saved
 * before ENG-2015, with no `v`) had six checks. Version 2 adds payoff and audio quality. Version 4 adds
 * visual quality. Version 7 adds caption accuracy (ENG-2135). Version 9 adds product match (ENG-2260).
 * Version 10 adds on-plan (ENG-2261). Version 11 adds feels native (ENG-2262). Version 12 adds proof
 * (ENG-2379). Version 13 adds claims agree (ENG-2226).
 * Adding a check never turns an old stored result into a fail.
 *
 * ENG-2037 — Reel mode (`mode: 'reel'`, from version 8) checks an organic Reel instead of a paid ad.
 * It drops offer and call to action, keeps the shared checks (brand, hook, length, captions, payoff,
 * audio quality, visual quality and caption accuracy) and adds promise, pacing, send line and loop.
 * A result with no `mode` is an ad.
 */
import type { AdMode } from './ad-templates'

export const AD_CHECK_IDS_V1 = ['brand', 'hook', 'offer', 'cta', 'length', 'captions'] as const
export const AD_CHECK_IDS_V2 = [...AD_CHECK_IDS_V1, 'payoff', 'audio'] as const
export const AD_CHECK_IDS_V4 = [...AD_CHECK_IDS_V2, 'visual'] as const
export const AD_CHECK_IDS_V7 = [...AD_CHECK_IDS_V4, 'caption_match'] as const
export const AD_CHECK_IDS_V9 = [...AD_CHECK_IDS_V7, 'product_match'] as const
export const AD_CHECK_IDS_V10 = [...AD_CHECK_IDS_V9, 'on_plan'] as const
export const AD_CHECK_IDS_V11 = [...AD_CHECK_IDS_V10, 'native'] as const
export const AD_CHECK_IDS_V12 = [...AD_CHECK_IDS_V11, 'proof'] as const
export const AD_CHECK_IDS = [...AD_CHECK_IDS_V12, 'claims'] as const
export type AdCheckId = (typeof AD_CHECK_IDS)[number]

/**
 * ENG-2037 — the Reel checks. The ids `promise`, `pacing`, `send` and `loop` are also the ones the
 * free plan check (ENG-2015 part 4) reports, so a plan miss and a video miss name the same check.
 */
export const REEL_CHECK_IDS = [
  'brand', 'hook', 'promise', 'pacing', 'payoff', 'send', 'loop', 'length', 'captions', 'audio', 'visual',
  'caption_match',
] as const
export type ReelCheckId = (typeof REEL_CHECK_IDS)[number]
/** Any check either mode runs. */
export type AnyCheckId = AdCheckId | ReelCheckId

/**
 * The version of the check list and its question wording. Bump it whenever either changes.
 * 2: payoff and audio quality added. 3: payoff reworded after the Week 45 re-run (ENG-2015).
 * 4: visual quality added, with close-together frames ("motion sheets") sent next to the video.
 * 5: visual quality told to skip recipe logic and blurred text (Week 45 re-run, ENG-2015).
 * 6: visual quality told to go frame by frame and look hardest where hands handle things.
 * 7: caption accuracy added: captions match the spoken words and show while they are said (ENG-2135).
 * 8: Reel mode added (ENG-2037), with Andre's 14 Nov Reel hook and captions rules. The ad question
 *    is version 7's, word for word, so an ad result reads the same checks as version 7.
 * 9: product match added to the ad question (ENG-2260): the product on screen against its product
 *    photo. The Reel question is version 8's, word for word.
 * 10: on-plan added to the ad question (ENG-2261): the video against its saved plan (hook line, shots,
 *     lessons and bans in force). The Reel question is still version 8's, word for word.
 * 11: feels native added to the ad question (ENG-2262): plastic skin, a glossy stock look, an ad that
 *     looks like every other AI ad. It only ever warns. The Reel question is still version 8's.
 * 12: proof added to the ad question (ENG-2379): a shot that claims to prove something (it sticks, it
 *     is waterproof, a before and after) is described as plain facts about its last frame, and code
 *     decides. On-plan also asks whether each planned shot ends the way the plan says. The Reel
 *     question is still version 8's.
 * 13: claims agree added to the ad question (ENG-2226): every price, discount, number and promise the
 *     ad states, on screen or spoken, and each pair that disagrees. A conflict fails the ad while
 *     `CLAIMS_FAILS` is on (since 28 Nov; it warned before). The Reel question is still version 8's.
 */
export const AD_CHECK_VERSION = 13

/** The first version that can carry `mode: 'reel'`. */
export const REEL_CHECK_VERSION = 8

export const AD_CHECK_LABELS: Record<AnyCheckId, string> = {
  brand: 'Brand',
  hook: 'Hook',
  offer: 'Offer',
  cta: 'Call to action',
  length: 'Length',
  captions: 'Captions',
  payoff: 'Payoff',
  audio: 'Audio quality',
  visual: 'Visual quality',
  caption_match: 'Caption accuracy',
  product_match: 'Product match',
  on_plan: 'On plan',
  native: 'Feels native',
  proof: 'Proof shot',
  claims: 'Claims agree',
  promise: 'Promise',
  pacing: 'Pacing',
  send: 'Send line',
  loop: 'Loop',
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

/**
 * Off (ENG-2135): captions that show other words than the speech, or that lead the speech by about
 * 1 second, warn instead of failing the ad until a staging run on an ad with known caption drift
 * proves the check. The question itself treats that lead as a fail. Those times are instructions
 * to the vision model, not a measurement of the caption track against speech timestamps. The model
 * watches about one frame a second, so say the lead is a fail rather than "about 1 second either
 * way", which let a 1 to 2 second lead pass. Set to true to fail the ad.
 */
export const CAPTION_MATCH_FAILS = false

/**
 * On (ENG-2260): a product whose label, logo, shape or colour clearly differs from its product photo
 * fails the ad. With no product photo the check is skipped, never guessed. Set to false to warn.
 */
export const PRODUCT_MATCH_FAILS = true

/**
 * On (ENG-2261): a video that never says (or shows) its plan's hook line, or that breaks one of the
 * brand's bans, fails the ad. A missed shot, a shot far off its time or a lesson not followed only
 * warns. A video with no saved plan is skipped. Set to false to make every miss warn.
 */
export const ON_PLAN_FAILS = true

/**
 * On (ENG-2379): a proof shot whose last frame does not show the claim (the product resting on an
 * upturned palm, held by fingers, moved off its spot, or a cut before the result) fails the ad. A proof
 * shot that shows the claim still warns: a person must look. No proof shot: skipped. Set to false to warn.
 */
export const PROOF_FAILS = true

/**
 * On (Andre, 28 Nov, ENG-2226): two of the ad's own claims that disagree ("50% off" on screen, the full
 * price said) fail the ad. The ad is blocked and held for a person (`PERSON_CHECKS`), never remade
 * with paid credits: the wrong price comes from the brief or the plan, and a remake would say it again.
 * It warned first; Ken's 27 Nov known-answer run flagged exactly the wrong-price ad. Set to false to warn.
 */
export const CLAIMS_FAILS = true

/*
 * ENG-2037, Reel mode only. Off (Ken, 11 Nov: warn first): each new Reel check warns instead of
 * failing the Reel until the Reel test set (Andre's 15 Reels) proves it. Set one to true to fail.
 */
/** No promise of what the viewer gets by 5 seconds. */
export const PROMISE_FAILS = false
/** A stretch of more than 5 seconds where nothing changes. */
export const PACING_FAILS = false
/** No "send this to…" line near the end. */
export const SEND_FAILS = false
/** The last frame does not lead back into the first. */
export const LOOP_FAILS = false
/**
 * Off (Andre, 11 Nov): a Reel outside 15–20 s only warns. He kept six Reels outside that range; his
 * one length complaint was a Reel that drags, which pacing catches.
 */
export const REEL_LENGTH_FAILS = false
/**
 * Off (Andre, 11 Nov): a Reel whose only ask is "comment KEYWORD" warns, even when `SEND_FAILS` is on.
 * He kept the "comment CROISSANT" Reel.
 */
export const COMMENT_KEYWORD_FAILS = false

/** The checks a stored result was judged on. A result with no `v` is version 1; one with no `mode` is an ad. */
export function adCheckIdsFor(version: unknown, mode?: unknown): readonly AnyCheckId[] {
  if (mode === 'reel' && typeof version === 'number' && version >= REEL_CHECK_VERSION) return REEL_CHECK_IDS
  if (typeof version !== 'number') return AD_CHECK_IDS_V1
  if (version >= 13) return AD_CHECK_IDS
  if (version >= 12) return AD_CHECK_IDS_V12
  if (version >= 11) return AD_CHECK_IDS_V11
  if (version >= 10) return AD_CHECK_IDS_V10
  if (version >= 9) return AD_CHECK_IDS_V9
  if (version >= 7) return AD_CHECK_IDS_V7
  if (version >= 4) return AD_CHECK_IDS_V4
  return version >= 2 ? AD_CHECK_IDS_V2 : AD_CHECK_IDS_V1
}

/** The checks a mode runs today, in the order they are reported. */
export function checkIdsForMode(mode: AdMode = 'ad'): readonly AnyCheckId[] {
  return mode === 'reel' ? REEL_CHECK_IDS : AD_CHECK_IDS
}

/** One check's state. `warn` never fails the ad; `skipped` is left out of the verdict. */
export type AdCheckStatus = 'pass' | 'warn' | 'fail' | 'skipped'

export function adCheckStatus(check: { pass?: unknown; status?: unknown } | undefined | null): AdCheckStatus {
  if (check?.status === 'skipped') return 'skipped'
  if (check?.status === 'warn') return 'warn'
  return check?.pass === true ? 'pass' : 'fail'
}
