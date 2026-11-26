import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES, adReelLines, findAdTemplate } from '../ad-templates'
import { adPlanCaptions, planAd, type AdBrief, type AdPlan } from '../plan-ad'

function reel(brief: Partial<AdBrief> = {}): AdPlan {
  const result = planAd({ mode: 'reel', template: 'texture', product: 'Kettle & Co cold brew', hook: 'Cold brew, the slow way', ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

describe('planAd in reel mode (ENG-2037)', () => {
  it('plans the second-by-second Reel at 15 s: hook by 2 s, promise, rehook, payoff, send line, loop', () => {
    const plan = reel()
    expect(plan.mode).toBe('reel')
    expect(plan.durationSec).toBe(15)
    expect(plan.beats.map((beat) => beat.job)).toEqual(['hook', 'promise', 'demo', 'rehook', 'demo', 'payoff', 'send', 'loop'])
    expect(plan.beats[0]).toMatchObject({ startSec: 0, endSec: 2, onScreen: 'Cold brew, the slow way' })
    expect(plan.beats.find((beat) => beat.job === 'promise')?.endSec).toBeLessThanOrEqual(5)
    expect(plan.beats.at(-1)?.endSec).toBe(15)
  })

  it('never lets a beat run longer than 3 s, so something changes every 3 to 5 seconds', () => {
    for (const durationSec of [15, 18, 20]) {
      const plan = reel({ durationSec })
      for (const beat of plan.beats) expect(beat.endSec - beat.startSec).toBeLessThanOrEqual(3)
    }
  })

  it('never shows the same template shot twice in a row, on any video template', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      const rows = reel({ template: template.id }).prompt.match(/\d+-\d+s: [^.]+\. [^.]+\./g) ?? []
      const shots = rows.map((row) => row.replace(/^\d+-\d+s: /, ''))
      expect(shots).toHaveLength(8)
      shots.slice(1).forEach((shot, index) => expect(shot, `${template.id} beat ${index + 2}`).not.toBe(shots[index]))
    }
  })

  it('has no offer or shop line, ends on the send line and says so when offer or cta were given', () => {
    const plan = reel({ offer: 'Free shipping', cta: 'Shop now' })
    expect(plan.beats.some((beat) => beat.job === 'offer' || beat.job === 'cta')).toBe(false)
    expect(plan.captions.map((caption) => caption.text).join(' ')).not.toMatch(/Free shipping|Shop now/)
    expect(plan.prompt).not.toMatch(/Free shipping|Shop now/)
    // ENG-2072: the stand-in send line is the template's own.
    expect(plan.captions.at(-1)?.text).toBe(adReelLines(findAdTemplate('texture')!).send)
    expect(plan.notes).toContain('A Reel has no offer or shop line, so offer and cta were not used. It ends on the send line.')
    expect(plan.missing).not.toContain('offer')
    expect(plan.missing).not.toContain('cta')
  })

  it('uses the brief’s promise, rehook and send lines, and lists the ones it had to stand in for', () => {
    const own = reel({ promise: 'Watch the foam rise', rehook: 'Now the bit nobody does', send: 'Send this to your coffee friend' })
    expect(own.captions.map((caption) => caption.text)).toEqual([
      'Cold brew, the slow way',
      'Watch the foam rise',
      'Now the bit nobody does',
      'Send this to your coffee friend',
    ])
    expect(own.missing).toEqual(['problem'])
    expect(reel().missing).toEqual(['problem', 'promise', 'rehook', 'send'])
  })

  it('ends on the opening shot so the last frame loops into the first', () => {
    const plan = reel()
    expect(plan.prompt).toMatch(/14-15s: Extreme macro\. Ends on the same framing as the opening shot/)
  })

  it('speaks the Reel lines on a template with someone on camera, and stays wordless without one', () => {
    const talking = reel({ template: 'talking-head', promise: 'Watch the last one' })
    expect(talking.beats.find((beat) => beat.job === 'promise')?.line).toBe('Watch the last one.')
    expect(talking.prompt).toContain('They say: "Watch the last one."')
    expect(reel().beats.some((beat) => beat.line)).toBe(false)
  })

  it('keeps a Reel to 15–20 s and says when it moved the length', () => {
    expect(reel({ durationSec: 30 })).toMatchObject({ durationSec: 20, startVideo: { duration: 20 } })
    expect(reel({ durationSec: 30 }).notes).toContain('A Reel runs 15 to 20 s. 30 s was planned at 20 s.')
    expect(reel({ durationSec: 8 }).durationSec).toBe(15)
  })

  it('makes each custom shot a beat, and refuses shots that break a rule (ENG-2399)', () => {
    const plan = reel({ shots: [{ startSec: 0, endSec: 15, action: 'A pour of {product}', camera: 'Close-up' }] })
    expect(plan.notes).toContain('The 1 shots are the Reel’s beats, fitted to the 14 s before its loop, so Texture’s own shots were not used. The hook opens the first shot, the rehook goes mid-Reel and the send line closes the last shot.')
    expect(plan.prompt).toContain('0-14s: Shot 1: Close-up. A pour of Kettle & Co cold brew.')
    expect(plan.beats.map((beat) => beat.job)).toEqual(['hook', 'loop'])
    expect(plan).not.toHaveProperty('timing')
    expect(planAd({ mode: 'reel', template: 'texture', product: 'Kettle & Co cold brew', shots: [{ startSec: 0, endSec: 15, action: 'A pour', camera: 'Close-up' }] })).toEqual({
      ok: false,
      error: 'The 1 shots were not planned: no shot in the first 3 seconds shows the product or the result. Fix that and call plan_ad again. Nothing was planned or quoted.',
    })
  })

  it('refuses the image template, which has no timeline', () => {
    expect(planAd({ mode: 'reel', template: 'image', product: 'Kettle & Co cold brew' })).toEqual({
      ok: false,
      error: 'A Reel is a video. Pick a video template, not image.',
    })
  })

  it('plans every video template as a Reel', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      const plan = reel({ template: template.id })
      expect(plan.beats).toHaveLength(8)
      expect(plan.prompt).toContain(`${template.name} Reel for Kettle & Co cold brew`)
    }
  })

  it('lists the same captions adPlanCaptions would burn', () => {
    const plan = reel()
    expect(plan.captions).toEqual(
      adPlanCaptions(plan.beats).map(({ startSec, endSec, text }) => ({ startSec, endSec, text })),
    )
  })

  it('leaves an ad plan without a mode field', () => {
    const result = planAd({ template: 'texture', product: 'Kettle & Co cold brew' })
    expect(result.ok && result.plan).not.toHaveProperty('mode')
  })
})
