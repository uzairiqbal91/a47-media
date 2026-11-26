/**
 * ENG-2399: in a Reel, each custom shot is one beat, in order, fitted to the time before the loop. The
 * Reel's hook, rehook and send line are laid over the shots they fall on, and every shot keeps its own
 * words (ENG-2381: its caption, said on a spoken Reel). The loop still returns to the opening framing.
 * A list that breaks a shot rule is refused with the reason and no plan (ENG-2380).
 */
import { describe, expect, it } from 'vitest'

import { planAd, type AdBrief, type AdPlan, type AdShot } from '../plan-ad'
import { REEL_NO_ON_SCREEN_TEXT_NOTE, withBrandReelRules } from '../reel-brand-rules'

const HOW_TO: AdShot[] = [
  { startSec: 0, endSec: 2, camera: 'Close-up', action: 'Hands tilt the {product} on a dress form', onScreen: '1. Tilt at 45°', image: 'product' },
  { startSec: 2, endSec: 4, camera: 'Close-up', action: 'The cup is pressed upward', onScreen: '2. Lift from the bottom' },
  { startSec: 4, endSec: 6, camera: 'Medium shot', action: 'Both cups are pushed to the centre', onScreen: '3. Push to the centre' },
  { startSec: 6, endSec: 8, camera: 'Macro', action: 'The clasp snaps shut', onScreen: '4. Press and clip' },
  { startSec: 8, endSec: 10, camera: 'Wide shot', action: 'She spins in the dress, the {product} hidden', onScreen: 'No straps needed', image: 'product' },
]

const BRIEF: AdBrief = {
  mode: 'reel',
  template: 'presenter',
  product: 'SBEAUTI sticky bra',
  hook: 'The bra that stays put',
  person: 'A woman in her twenties',
  productImage: true,
  sourceText: 'Tilt the adhesive bra at a 45-degree angle.',
}

function reel(brief: Partial<AdBrief> = {}): AdPlan {
  const result = planAd({ ...BRIEF, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/** The timed rows of the prompt. */
function timeline(prompt: string): string[] {
  return prompt.match(/\d+(?:\.\d+)?-\d+(?:\.\d+)?s: .*?(?= \d+(?:\.\d+)?-\d+(?:\.\d+)?s: | Their voice| No speech|$)/g) ?? []
}

describe('a Reel follows a custom shot list (ENG-2399)', () => {
  it('a Reel planned with 5 custom shots has 5 shot beats, each with its own words, then the loop', () => {
    const plan = reel({ shots: HOW_TO })
    expect(plan.beats).toEqual([
      { startSec: 0, endSec: 2.8, job: 'hook', line: 'The bra that stays put. 1. Tilt at 45°', onScreen: 'The bra that stays put. 1. Tilt at 45°' },
      { startSec: 2.8, endSec: 5.6, job: 'rehook', line: 'The third one is the one. 2. Lift from the bottom', onScreen: 'The third one is the one. 2. Lift from the bottom' },
      { startSec: 5.6, endSec: 8.4, job: 'demo', line: '3. Push to the centre', onScreen: '3. Push to the centre' },
      { startSec: 8.4, endSec: 11.2, job: 'payoff', line: '4. Press and clip', onScreen: '4. Press and clip' },
      { startSec: 11.2, endSec: 14, job: 'send', line: 'No straps needed. Send this to someone still deciding.', onScreen: 'No straps needed. Send this to someone still deciding.' },
      { startSec: 14, endSec: 15, job: 'loop' },
    ])
    // The hook, rehook and send line are the Reel's own (the presenter template's Reel lines here).
    const before = reel()
    for (const job of ['hook', 'rehook', 'send'] as const) {
      const own = before.beats.find((beat) => beat.job === job)?.line ?? ''
      expect(own).not.toBe('')
      expect(plan.beats.find((beat) => beat.job === job)?.line).toContain(own)
    }
    const rows = timeline(plan.prompt)
    expect(rows).toEqual([
      '0-2.8s: Shot 1: Close-up. Hands tilt the SBEAUTI sticky bra on a dress form. Uses @Image 1. Start mid-action. No logo, no empty shot. They say: "The bra that stays put. 1. Tilt at 45°"',
      '2.8-5.6s: Shot 2: Close-up. The cup is pressed upward. A quick zoom or a new angle. They say: "The third one is the one. 2. Lift from the bottom"',
      '5.6-8.4s: Shot 3: Medium shot. Both cups are pushed to the centre. They say: "3. Push to the centre"',
      '8.4-11.2s: Shot 4: Macro. The clasp snaps shut. The best moment of the video, the one the promise set up. A zoom or a sound lands on it. They say: "4. Press and clip"',
      '11.2-14s: Shot 5: Wide shot. She spins in the dress, the SBEAUTI sticky bra hidden. Uses @Image 1. Hold on the finished result. They say: "No straps needed. Send this to someone still deciding."',
      '14-15s: Ends on the same framing as the opening shot, so the end runs straight back into the start.',
    ])
    // The template's own shots are gone.
    for (const row of timeline(before.prompt).slice(1, -1)) expect(plan.prompt).not.toContain(row.replace(/^\d+-\d+s: /, '').split('.')[1])
    expect(plan.notes).toContain('The 5 shots are the Reel’s beats, fitted to the 14 s before its loop, so Presenter’s own shots were not used. The hook, rehook and send line are laid over the shots they fall on.')
    expect(plan.captions.map((caption) => caption.text)).toHaveLength(5)
    expect(plan.missing).not.toContain('promise')
    expect(plan.planCheck?.pass).toBe(true)
    expect(plan).not.toHaveProperty('timing')
  })

  it('lays a promise the brief gives over the shot it falls on', () => {
    const plan = reel({ shots: HOW_TO, promise: 'Four steps, no straps' })
    expect(plan.beats[0]).toMatchObject({ job: 'hook', line: 'The bra that stays put. Four steps, no straps. 1. Tilt at 45°' })
    expect(plan.missing).not.toContain('promise')
  })

  it('with the brand\'s "Reels: no on-screen text" on, nothing is burned in and the spoken lines stay (ENG-2364)', () => {
    const plan = reel({ shots: HOW_TO })
    const brand = withBrandReelRules(plan, { noOnScreenText: true })
    expect(brand.beats.some((beat) => beat.onScreen)).toBe(false)
    expect(brand.captions).toEqual([])
    expect(brand.beats.map((beat) => beat.line)).toEqual(plan.beats.map((beat) => beat.line))
    expect(brand.beats).toHaveLength(6)
    expect(brand.notes).toContain(REEL_NO_ON_SCREEN_TEXT_NOTE)
  })

  it('a silent Reel shows the shots\' captions and says nothing', () => {
    const shots: AdShot[] = [
      { startSec: 0, endSec: 3, camera: 'Macro', action: 'Cold brew drips into the {product} glass', onScreen: 'Slow drip', image: 'product' },
      { startSec: 3, endSec: 6, camera: 'Close-up', action: 'Ice cracks under the pour', onScreen: 'Over ice' },
      { startSec: 6, endSec: 9, camera: 'Overhead', action: 'The {product} bottle on the counter', onScreen: 'Ready in the fridge', image: 'product' },
    ]
    const plan = reel({ template: 'texture', product: 'Kettle & Co cold brew', hook: 'Cold brew, the slow way', person: undefined, sourceText: undefined, shots })
    expect(plan.beats.some((beat) => beat.line)).toBe(false)
    const rows = timeline(plan.prompt)
    expect(rows.join(' ')).toMatch(/Shot 1: Macro\. Cold brew drips.*Shot 2: Close-up\. Ice cracks.*Shot 3: Overhead\. The Kettle & Co cold brew bottle/)
    expect(plan.beats.map((beat) => beat.onScreen)).toEqual([
      'Cold brew, the slow way. Slow drip',
      'Look closer. Over ice',
      'Ready in the fridge. Send this to someone who finds this satisfying.',
      undefined,
    ])
  })

  it('refuses a shot list that breaks a rule, naming the shot and the word, with no plan', () => {
    const bad = HOW_TO.map((shot, i) => (i === 1 ? { ...shot, onScreen: 'Lasts 72 hours' } : shot))
    expect(planAd({ ...BRIEF, shots: bad })).toEqual({
      ok: false,
      error: 'The 5 shots were not planned: shot 2 says "72", a number, price, rating or proof word that is not from the brief or sourceText. Fix that and call plan_ad again. Nothing was planned or quoted.',
    })
    const gap = HOW_TO.map((shot, i) => (i === 2 ? { ...shot, startSec: 5 } : shot))
    const refused = planAd({ ...BRIEF, shots: gap })
    expect(refused.ok).toBe(false)
    expect(!refused.ok && refused.error).toContain('shots 2 and 3 leave a gap or overlap')
    // The 45° is allowed only because the brand's own steps state it.
    const noSource = planAd({ ...BRIEF, sourceText: undefined, shots: HOW_TO })
    expect(!noSource.ok && noSource.error).toContain('shot 1 says "45°"')
  })

  it('custom shots win over an automation\'s shots, with a note', () => {
    const plan = reel({ shots: HOW_TO, operatorShots: ['The ribbon is tied', 'The bouquet opens'] })
    expect(plan.prompt).not.toContain('The ribbon is tied')
    expect(plan.prompt).toContain('Shot 1: Close-up. Hands tilt the SBEAUTI sticky bra')
    expect(plan.notes).toContain('The measured shots set the timeline, so the instruction’s shots were not used.')
  })

  it('a Reel with no shots is unchanged, and an automation\'s shots still set its timeline', () => {
    const plain = reel()
    expect(plain.notes.join(' ')).not.toContain('shots are the Reel’s beats')
    expect(plain.prompt).not.toContain('Shot 1:')
    expect(plain.beats).toHaveLength(8)
    const automated = reel({ operatorShots: ['She peels the backing', 'She presses the cups'] })
    expect(automated.prompt).toContain('0-2s: Shot 1: She peels the backing.')
    expect(automated.beats).toEqual(plain.beats)
    expect(automated.notes).toContain('The instruction’s 2 shots set the timeline, so Presenter’s own shots were not used.')
  })
})
