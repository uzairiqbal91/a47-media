/**
 * ENG-2379 — proof shots. check_ad passed a "sticky test" whose hand turned palm-up, so the cup just
 * rested on top. The model describes the last frame as plain facts; code decides. The model reply is
 * mocked: no live model calls.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { formatAdCheck } from '@/lib/mcp/check-ad'

import {
  AD_REVIEW_SYSTEM,
  PROOF_PERSON_NOTE,
  PROOF_RULE,
  REEL_REVIEW_PROMPT_HASH,
  REEL_REVIEW_SYSTEM,
  SHOT_ENDS_RULE,
  adReviewPlanBlock,
  onPlanCheck,
  reviewAdVideo,
  type AdReviewBrand,
  type AdReviewPlan,
} from '../ad-review'
import { AD_CHECK_IDS_V12, AD_CHECK_LABELS, AD_CHECK_VERSION, PROOF_FAILS, adCheckIdsFor } from '../ad-review-checks'
import { proofFrameArgs, proofFrameLabel, proofFrameTimes, type ProofFrame } from '../ad-review-frames'
import { reviewPlanFromSaved } from '../ad-review-plan'
import { PROOF_NONE, plannedProofShots, proofCheck, proofClaimOf, proofReplySchema, type ProofFacts } from '../ad-review-proof'
import { shotActionsFromPrompt } from '../ad-review-trace'
import { FIX_ROUTES, PERSON_CHECKS, failingChecks } from '../auto-check-ad'
import { planAd } from '../plan-ad'

const brand: AdReviewBrand = {
  name: 'Sbeauti (test)',
  hasSavedLook: true,
  colors: { background: '#f6e9e4', foreground: '#2b1d17', accent: '#c4673f', surface: null },
  fonts: { heading: null, body: null },
  lookName: null,
  tone: null,
}

/** Shot 1 of the 25 Nov plan (`dd55ec4d-…`), word for word. */
const STICKY_ACTION =
  'Her other hand presses one nude silicone cup, sticky side down, flat onto the centre of her open palm and lets go. She slowly turns the palm to face the floor. The cup stays stuck to the centre of her palm and does not move.'

const stickyPlan: AdReviewPlan = {
  hookLine: 'Sticky bra that actually sticks!',
  shots: [
    { startSec: 0, endSec: 3, action: STICKY_ACTION, onScreen: 'Sticky bra that actually sticks!', line: null },
    { startSec: 3, endSec: 9, action: 'She smooths the bra onto a dress form, one cup at a time.', onScreen: null, line: null },
    { startSec: 9, endSec: 15, action: 'She holds the bra up beside her face and smiles.', onScreen: 'Shop now', line: null },
  ],
  captions: [{ startSec: 0, endSec: 3, text: 'Sticky bra that actually sticks!' }],
}

/** A plan with no proof shot: nothing claims to stick, last, or be waterproof. */
const plainPlan: AdReviewPlan = {
  hookLine: 'Stop ruining your morning brew',
  shots: [
    { startSec: 0, endSec: 3, action: 'A hand pours coffee into a glass. The camera holds on the pour.', onScreen: 'Stop ruining your morning brew', line: null },
    { startSec: 3, endSec: 8, action: 'The last shot: the bag sits on the counter.', onScreen: 'Shop now', line: null },
  ],
  captions: [],
}

const base = {
  brand: { pass: true, reason: 'Colours match.' },
  hook: { pass: true, reason: 'Bold claim in the first second.' },
  offer: { pass: true, reason: 'Shows "20% off".' },
  cta: { pass: true, reason: 'Ends on "Shop now".' },
  captions: { pass: true, reason: 'Text on screen throughout.' },
  payoff: { pass: true, reason: 'The dress-form steps show how to wear it.', at: '0:05' },
  audio: { verdict: 'pass', reason: 'Clear music.' },
  visual: { pass: true, reason: 'Hands and cup stay solid.', issues: [] },
  caption_match: { verdict: 'skip', reason: 'Nobody speaks.' },
  on_plan: { verdict: 'pass', reason: 'Every shot is there.', issues: [] },
  native: { verdict: 'pass', reason: 'Phone footage.' },
}

/** The facts of a proof shot's last frame, as the model gives them. */
function facts(over: Partial<ProofFacts> = {}): ProofFacts {
  return {
    shot: 1,
    at: '0:00-0:03',
    claim: 'sticks',
    lastFrameAt: '0:03',
    facing: 'down',
    product: 'below',
    samePlace: true,
    otherSupport: false,
    resultShown: true,
    seen: 'the cup hangs under her palm, which faces the floor',
    ...over,
  }
}

/** v2 (`8a6a4464-…`): the hand ends palm-up and the cup rests on top. */
const PALM_UP = facts({ facing: 'up', product: 'above', seen: 'the cup sits on top of her upturned palm' })
/** v1 (`a7a51400-…`): the cup flips onto the back of the hand. */
const BACK_OF_HAND = facts({ facing: 'down', product: 'above', samePlace: false, seen: 'the cup is stuck to the back of her raised hand' })

function completion(content: string): OpenRouterCompletion {
  return { content, finishReason: 'stop', model: 'google/gemini-4-argon', usage: null, costUsd: 0.012, requestId: 'req' } as OpenRouterCompletion
}

const frame = (shot: number, which: 'first' | 'last', atSec: number): ProofFrame => ({ shot, which, atSec, base64: 'AAAA', mimeType: 'image/jpeg' })

let dir: string
let video: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ad-proof-'))
  video = join(dir, 'ad.mp4')
  await writeFile(video, Buffer.from('not really a video'))
})
afterAll(async () => rm(dir, { recursive: true, force: true }))

async function review(reply: Record<string, unknown>, plan: AdReviewPlan | null) {
  const callModel = vi.fn().mockResolvedValue(completion(JSON.stringify({ ...base, ...reply })))
  const proofFrames = vi.fn(async (_path: string, shots: readonly { shot: number; startSec: number; endSec: number }[]) =>
    shots.flatMap((s) => [frame(s.shot, 'first', s.startSec), frame(s.shot, 'last', s.endSec - 0.15)]))
  const result = await reviewAdVideo({
    videoPath: video,
    brand,
    platform: 'tiktok',
    callModel,
    probeFile: async () => ({ durationSeconds: 15, isVideo: true, hasAudio: true }),
    motionSheets: async () => null,
    proofFrames,
    plan,
  })
  return { result, callModel, proofFrames }
}

describe('proof check list (ENG-2379)', () => {
  it('is new in version 12, so older stored results keep their checks and meaning', () => {
    expect(AD_CHECK_VERSION).toBeGreaterThanOrEqual(12)
    expect(adCheckIdsFor(12)).toEqual(AD_CHECK_IDS_V12)
    expect(AD_CHECK_IDS_V12).toContain('proof')
    expect(adCheckIdsFor(11)).not.toContain('proof')
    expect(adCheckIdsFor(11)).toContain('native')
    expect(adCheckIdsFor(12, 'reel')).not.toContain('proof')
    expect(AD_CHECK_LABELS.proof).toBe('Proof shot')
  })

  it('fails the ad, and a fail goes to a person, never a paid remake', () => {
    expect(PROOF_FAILS).toBe(true)
    expect(PERSON_CHECKS).toContain('proof')
    expect(FIX_ROUTES.proof).toBe('person')
  })
})

describe('the question', () => {
  it('asks plain facts about the last frame, never whether the shot proves the claim', () => {
    expect(AD_REVIEW_SYSTEM).toContain(PROOF_RULE)
    expect(AD_REVIEW_SYSTEM).toContain(SHOT_ENDS_RULE)
    expect(AD_REVIEW_SYSTEM).toContain('Judge fourteen things.')
    expect(PROOF_RULE).toContain('Do NOT say whether the shot proves the claim.')
    expect(AD_REVIEW_SYSTEM).toContain('"proof":{"shots":[{"shot":1')
    expect(AD_REVIEW_SYSTEM).toContain('"ends":[{"shot":1,"planned":"...","seen":"..."')
  })

  it('leaves the Reel question word for word', () => {
    expect(REEL_REVIEW_SYSTEM).not.toContain('"proof"')
    expect(REEL_REVIEW_PROMPT_HASH).toBe('23b51f600c55')
  })
})

describe('which shots are proof shots', () => {
  it('finds a sticky test, a waterproof claim and a before and after', () => {
    expect(proofClaimOf(STICKY_ACTION)).toBe('sticks')
    expect(proofClaimOf(null, 'Sticky bra that actually sticks!')).toBe('sticks')
    expect(proofClaimOf('She splashes water on the mascara. It is waterproof.')).toBe('waterproof')
    expect(proofClaimOf('Before and after one week.')).toBe('before_after')
    expect(proofClaimOf('Still perfect 12 hours later.')).toBe('lasts')
  })

  it('does not take a product name or film words for a claim', () => {
    expect(proofClaimOf('She holds up the Sbeauti sticky bra.')).toBeNull()
    expect(proofClaimOf('The camera holds on the product. The last shot is the bag.')).toBeNull()
    expect(proofClaimOf(null, null)).toBeNull()
  })

  it('counts a shot that runs on ("Shot 1 continues.") as one proof shot, ending where it really ends', () => {
    expect(plannedProofShots([
      { startSec: 0, endSec: 2, action: 'Shot 1: she presses the cup onto her palm.', onScreen: 'It actually sticks' },
      { startSec: 2, endSec: 5, action: 'Shot 1 continues.' },
      { startSec: 5, endSec: 9, action: 'Shot 2: the dress form.' },
    ])).toEqual([{ shot: 1, startSec: 0, endSec: 5, claim: 'sticks' }])
  })

  it('names proof shots in the PLAN block, and only them', () => {
    const block = adReviewPlanBlock(stickyPlan)
    expect(block).toContain('Shot 1, 0s–3s (PROOF SHOT: sticks): Her other hand presses')
    expect(block).toContain('Shot 2, 3s–9s: She smooths')
    expect(adReviewPlanBlock(plainPlan)).not.toContain('PROOF SHOT')
  })
})

describe('the plan behind a video: each shot\'s action', () => {
  it('reads each shot\'s action back from the video prompt, without the spoken line or the music', () => {
    const prompt = `Vertical 9:16, exactly 9 seconds. POV ad. 0-3s: Close on her hands. ${STICKY_ACTION} They say: "Watch this." 3-9s: She smooths the bra onto a dress form. Uses @Image 2. No speech and no voiceover: the background music.`
    expect(shotActionsFromPrompt(prompt, [{ startSec: 0, endSec: 3 }, { startSec: 3, endSec: 9 }, { startSec: 9, endSec: 12 }], ['No speech and no voiceover'])).toEqual([
      `Close on her hands. ${STICKY_ACTION}`,
      'She smooths the bra onto a dress form.',
      null,
    ])
  })

  it('gives on-plan the real action of a kept plan_ad plan, not only the beat\'s job', () => {
    const result = planAd({
      template: 'pov',
      product: 'Sbeauti sticky bra',
      hook: 'Sticky bra that actually sticks!',
      offer: '20% off',
      operatorShots: ['She presses a cup onto her open palm', 'She lays the bra on a dress form', 'She holds the bra up'],
    })
    if (!result.ok || result.plan.medium !== 'video') throw new Error('no video plan')
    const plan = reviewPlanFromSaved({ brief: { hook: 'Sticky bra that actually sticks!' }, plan: result.plan })
    expect(plan?.shots[0].action).toBe('Shot 1: She presses a cup onto her open palm.')
    expect(plan?.shots.at(-1)?.action).not.toContain('Background music')
    expect(plannedProofShots(plan!.shots)).toEqual([expect.objectContaining({ shot: 1, claim: 'sticks' })])
  })
})

describe('proofCheck: code decides from the facts', () => {
  const planned = plannedProofShots(stickyPlan.shots)

  it('fails the palm-up sticky test (v2), naming the shot, the second and the upturned palm', () => {
    const check = proofCheck({ shots: [PALM_UP] }, planned)
    expect(check.pass).toBe(false)
    expect(check.status).toBeUndefined()
    expect(check.at).toBe('0:00-0:03')
    expect(check.reason).toContain('Shot 1 does not prove it sticks or holds')
    expect(check.reason).toContain('resting on top of a surface that faces up, so gravity holds it')
    expect(check.reason).toContain('upturned palm')
    expect(check.reason).toContain('replace it with real footage before running this as a paid ad')
  })

  it('fails the cup that flipped onto the back of the hand (v1), not just a warning', () => {
    const check = proofCheck({ shots: [BACK_OF_HAND] }, planned)
    expect(check.pass).toBe(false)
    expect(check.reason).toContain('no longer on the spot it was put on')
    expect(check.reason).toContain('back of her raised hand')
  })

  it('fails when fingers hold it, when it cuts away first, or when the frame is unclear', () => {
    expect(proofCheck({ shots: [facts({ otherSupport: true })] }, planned).pass).toBe(false)
    expect(proofCheck({ shots: [facts({ resultShown: false })] }, planned).pass).toBe(false)
    expect(proofCheck({ shots: [facts({ facing: 'unclear' })] }, planned).pass).toBe(false)
    expect(proofCheck({ shots: [facts({ product: 'not_visible' })] }, planned).pass).toBe(false)
  })

  it('passes a real sticky test (palm down, cup under it), but still flags it for a person', () => {
    const check = proofCheck({ shots: [facts()] }, planned)
    expect(check).toMatchObject({ pass: true, status: 'warn', at: '0:00-0:03' })
    expect(check.reason).toContain('Shot 1 at 0:00-0:03 shows it sticks or holds')
    expect(check.reason).toContain(PROOF_PERSON_NOTE)
    // A cup stuck to a palm that faces the camera (sideways) holds too.
    expect(proofCheck({ shots: [facts({ facing: 'sideways', product: 'beside' })] }, planned).pass).toBe(true)
  })

  it('warns, never passes or fails, a planned proof shot the model did not describe', () => {
    const check = proofCheck({ shots: [] }, planned)
    expect(check).toMatchObject({ pass: true, status: 'warn' })
    expect(check.reason).toContain('was planned as proof')
    expect(proofCheck(undefined, planned)).toMatchObject({ pass: true, status: 'warn' })
  })

  it('is skipped when no shot claims proof, planned or seen', () => {
    expect(proofCheck({ shots: [] }, [])).toEqual(PROOF_NONE)
    expect(proofCheck(undefined, [])).toEqual(PROOF_NONE)
  })

  it('judges a proof shot the model found on its own, with no plan', () => {
    expect(proofCheck({ shots: [{ ...PALM_UP, shot: 0 }] }, []).pass).toBe(false)
    expect(proofCheck({ shots: [{ ...PALM_UP, shot: 0 }] }, []).reason).toContain('A proof shot does not prove')
  })

  it('warns instead of failing when the switch is off', () => {
    expect(proofCheck({ shots: [PALM_UP] }, planned, false)).toMatchObject({ pass: true, status: 'warn', whyNotFail: 'Proof is set to warn, not fail.' })
  })

  it('reads odd facts as the safe value, never as proof', () => {
    const parsed = proofReplySchema.parse({ shots: [{ shot: 1, at: '0:00-0:03', claim: 'sticks', facing: 'sort of', product: 'on', samePlace: 'yes', otherSupport: false, resultShown: true, seen: 'x' }] })
    expect(parsed?.shots[0]).toMatchObject({ facing: 'unclear', product: 'not_visible', samePlace: false })
    expect(proofCheck(parsed, planned).pass).toBe(false)
  })
})

describe('on-plan: how each shot ends', () => {
  const ends = (shot: number, matches: 'yes' | 'no' | 'unclear') => ({
    verdict: 'pass' as const,
    reason: 'Every shot is there.',
    issues: [],
    ends: [{ shot, planned: 'the palm faces the floor and the cup is still stuck to it', seen: 'her palm faces up with the cup on top', at: '0:03', matches }],
  })

  it('fails a proof shot that ends the wrong way', () => {
    const check = onPlanCheck(ends(1, 'no'), true, true, [1])
    expect(check.pass).toBe(false)
    expect(check.reason).toBe('Shot: shot 1 should end with the palm faces the floor and the cup is still stuck to it, but the last frame shows her palm faces up with the cup on top.')
    expect(check.at).toBe('0:03')
  })

  it('only warns when an ordinary shot ends the wrong way, and says nothing when it matches or is unclear', () => {
    expect(onPlanCheck(ends(2, 'no'), true, true, [1])).toMatchObject({ pass: true, status: 'warn' })
    expect(onPlanCheck(ends(1, 'yes'), true, true, [1])).toEqual({ pass: true, reason: 'Every shot is there.' })
    expect(onPlanCheck(ends(1, 'unclear'), true, true, [1])).toEqual({ pass: true, reason: 'Every shot is there.' })
  })
})

describe('reviewAdVideo with proof shots', () => {
  it('fails the 25 Nov palm-up sticky test on proof and on plan, and says to use real footage', async () => {
    const { result } = await review({
      on_plan: { verdict: 'pass', reason: 'Every shot is there.', issues: [], ends: [{ shot: 1, planned: 'the palm faces the floor, the cup stuck to it', seen: 'the palm faces up with the cup resting on top', at: '0:03', matches: 'no' }] },
      proof: { shots: [PALM_UP] },
    }, stickyPlan)
    expect(result.overall).toBe('fail')
    expect(failingChecks(result)).toEqual(['on_plan', 'proof'])
    expect(result.checks.proof.at).toBe('0:00-0:03')
    expect(result.checks.proof.reason).toContain('upturned palm')
    expect(formatAdCheck(result, 1)).toContain('real footage')
  })

  it('fails the back-of-hand render on proof even when on-plan says nothing', async () => {
    const { result } = await review({ proof: { shots: [BACK_OF_HAND] } }, stickyPlan)
    expect(result.overall).toBe('fail')
    expect(failingChecks(result)).toEqual(['proof'])
  })

  it('passes a real sticky test, with a warning that a person must look', async () => {
    const { result } = await review({ proof: { shots: [facts()] } }, stickyPlan)
    expect(result.overall).toBe('pass')
    expect(result.checks.proof).toMatchObject({ pass: true, status: 'warn' })
    expect(result.reason).toContain('Warning on proof shot')
    expect(formatAdCheck(result, 1)).toContain('Warning, proof shot:')
  })

  it('sends the proof shot\'s first and last frames at full size, last, and says so', async () => {
    const { callModel, proofFrames, result } = await review({ proof: { shots: [facts()] } }, stickyPlan)
    expect(proofFrames).toHaveBeenCalledWith(video, [{ shot: 1, startSec: 0, endSec: 3, claim: 'sticks' }], 15)
    const [, , userText, options] = callModel.mock.calls[0]
    expect(userText).toContain('PROOF FRAMES: 2 full-size picture(s)')
    expect(userText).toContain('(PROOF SHOT: sticks)')
    const labels = options.extraParts.filter((p: { type: string }) => p.type === 'text').map((p: { text: string }) => p.text)
    expect(labels).toEqual(['PROOF FRAME: shot 1, first frame, at 0.00s, full size.', 'PROOF FRAME: shot 1, last frame, at 2.85s, full size.'])
    expect(result.proofFrames).toBe(2)
  })

  it('leaves an ad with no proof shot as it was: no frames, no new words, proof skipped', async () => {
    const { result, callModel, proofFrames } = await review({}, plainPlan)
    expect(proofFrames).not.toHaveBeenCalled()
    expect(result.checks.proof).toEqual(PROOF_NONE)
    expect(result.overall).toBe('pass')
    expect(result.reason).toMatch(/^All \d+ checks passed\.$/)
    expect(result.proofFrames).toBeUndefined()
    const [, , userText] = callModel.mock.calls[0]
    expect(userText).not.toContain('PROOF')
  })

  it('leaves a video with no plan and no proof shot as it was', async () => {
    const { result } = await review({}, null)
    expect(result.checks.proof).toEqual(PROOF_NONE)
    expect(result.overall).toBe('pass')
  })
})

describe('proof frames', () => {
  it('takes the first frame at the start and the last just before the end, inside the video', () => {
    expect(proofFrameTimes([{ shot: 1, startSec: 0, endSec: 3 }, { shot: 2, startSec: 12, endSec: 20 }], 15)).toEqual([
      { shot: 1, which: 'first', atSec: 0 },
      { shot: 1, which: 'last', atSec: 2.85 },
      { shot: 2, which: 'first', atSec: 12 },
      { shot: 2, which: 'last', atSec: 14.95 },
    ])
  })

  it('grabs one full-size frame, capped at 1080 wide', () => {
    const args = proofFrameArgs('/in.mp4', '/out.jpg', 2.85)
    expect(args).toEqual(expect.arrayContaining(['-ss', '2.85', '-frames:v', '1', "scale='min(1080,iw)':-2"]))
    expect(proofFrameLabel({ shot: 1, which: 'last', atSec: 2.85 })).toBe('PROOF FRAME: shot 1, last frame, at 2.85s, full size.')
  })
})

describe('the free plan check marks proof shots up front', () => {
  it('warns on a sticky-test shot, and the plan still passes', () => {
    const result = planAd({
      template: 'pov',
      product: 'Sbeauti sticky bra',
      hook: 'Sticky bra that actually sticks!',
      offer: '20% off',
      operatorShots: ['She presses a cup onto her open palm', 'She lays the bra on a dress form', 'She holds the bra up'],
    })
    if (!result.ok || result.plan.medium !== 'video') throw new Error('no video plan')
    expect(result.plan.planCheck?.pass).toBe(true)
    expect(result.plan.planCheck?.issues).toContainEqual(expect.objectContaining({
      check: 'proof',
      severity: 'warn',
      beat: 0,
      fix: 'Film this shot for real, or look at its last frame yourself before the ad runs.',
    }))
  })

  it('says nothing about proof for an ordinary plan', () => {
    const result = planAd({ template: 'pov', product: 'Glow serum', hook: 'Look at this', offer: '20% off' })
    if (!result.ok || result.plan.medium !== 'video') throw new Error('no video plan')
    expect(result.plan.planCheck?.issues.some((issue) => issue.check === 'proof')).toBe(false)
  })
})
