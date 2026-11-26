/**
 * ENG-2381: with custom shots, plan_ad spoke the template's filler instead of the shots' own captions:
 * "Three: ." (an empty offer), "Hold it up beside your face" (a stage direction) and "You use it once"
 * (heard as a single-use claim). The repro is the 25 Nov Sbeauti sticky bra how-to on the presenter.
 */
import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '@/lib/ads/ad-templates'
import { AD_HOOK_PATTERN_IDS } from '@/lib/ads/ad-hooks'
import { planAd, renumberSpokenLines, type AdBrief, type AdPlan, type AdShot } from '@/lib/ads/plan-ad'
import { captionMatchesLine, checkAdPlan, emptyPlaceholderIn } from '@/lib/ads/plan-check'

const CAPTIONS = ['Tilt it', 'Lift from the bottom', 'Push to the centre', 'Press and clip', 'No straps needed', 'Shop on TikTok Shop & Amazon']

const STICKY_BRA_SHOTS: AdShot[] = [
  { startSec: 0, endSec: 2.5, camera: 'Close-up', action: 'Hands on a dress form tilt one cup of {product}', onScreen: 'Tilt it', image: 'product' },
  { startSec: 2.5, endSec: 5, camera: 'Close-up', action: 'The cup is pressed upward', onScreen: 'Lift from the bottom' },
  { startSec: 5, endSec: 7.5, camera: 'Close-up', action: 'Both cups are pushed to the centre', onScreen: 'Push to the centre' },
  { startSec: 7.5, endSec: 10, camera: 'Macro', action: 'The clasp snaps shut', onScreen: 'Press and clip' },
  { startSec: 10, endSec: 12.5, camera: 'Medium shot', action: 'She spins in the dress', onScreen: 'No straps needed' },
  { startSec: 12.5, endSec: 15, camera: 'Close-up', action: 'She holds {product} up to the camera', onScreen: 'Shop on TikTok Shop & Amazon', image: 'product' },
]

const STICKY_BRA: AdBrief = {
  template: 'presenter',
  product: 'SBEAUTI sticky bra',
  hook: 'Sticky bra that actually sticks!',
  cta: 'Shop on TikTok Shop & Amazon',
  productImage: true,
  shots: STICKY_BRA_SHOTS,
}

function video(brief: AdBrief): AdPlan {
  const result = planAd(brief)
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/** Everything a viewer could hear or read, and everything the video model is told to say. */
const spokenText = (plan: AdPlan) => [...plan.beats.flatMap((beat) => [beat.line ?? '', beat.onScreen ?? '']), plan.prompt].join('\n')

const STAGE_DIRECTIONS = /hold it up beside your face|turn it toward the light|keep it in your hand|open it and show it/i
const EMPTY_NUMBER = /\b(?:One|Two|Three):\s*(?:[.!?"]|$)/

describe('custom shots say their own words (ENG-2381)', () => {
  it('plans the repro brief with spoken lines equal to the shot captions', () => {
    const plan = video(STICKY_BRA)
    expect(plan.timing?.source).toBe('shots')
    expect(plan.beats.map((beat) => beat.onScreen)).toEqual(CAPTIONS)
    expect(plan.beats.map((beat) => beat.line)).toEqual(CAPTIONS)
    for (const caption of CAPTIONS) expect(plan.prompt).toContain(`They say: "${caption}"`)
    const text = spokenText(plan)
    expect(text.toLowerCase()).not.toContain('you use it once')
    expect(text).not.toMatch(EMPTY_NUMBER)
    expect(text).not.toMatch(STAGE_DIRECTIONS)
    expect(plan.planCheck?.issues.filter((issue) => issue.check === 'caption_match')).toEqual([])
  })

  it('says a shot’s own line when it gives one, and keeps its caption', () => {
    const shots = STICKY_BRA_SHOTS.map((shot, index) => (index === 1 ? { ...shot, line: 'Now lift it from the bottom' } : shot))
    const plan = video({ ...STICKY_BRA, shots })
    expect(plan.beats[1]).toMatchObject({ onScreen: 'Lift from the bottom', line: 'Now lift it from the bottom' })
    // Every caption word is said, so it still matches.
    expect(plan.planCheck?.issues.filter((issue) => issue.check === 'caption_match')).toEqual([])
  })

  it('fails the plan check when a shot’s line does not match its caption', () => {
    const shots = STICKY_BRA_SHOTS.map((shot, index) => (index === 4 ? { ...shot, line: 'Wear it all night' } : shot))
    const plan = video({ ...STICKY_BRA, shots })
    expect(plan.beats[4].line).toBe('Wear it all night')
    expect(plan.planCheck?.pass).toBe(false)
    expect(plan.planCheck?.issues).toContainEqual(expect.objectContaining({ check: 'caption_match', severity: 'fail', beat: 4 }))
  })

  it('does not say a line with a number or proof word the brief did not give; it says the caption', () => {
    const shots = STICKY_BRA_SHOTS.map((shot, index) => (index === 4 ? { ...shot, line: 'Reusable up to 3 times' } : shot))
    const plan = video({ ...STICKY_BRA, shots })
    expect(plan.beats[4].line).toBe('No straps needed')
    expect(plan.notes).toContain('Shot 5’s line states a number, price, rating or proof word that is not from the brief, so its caption is said instead.')
  })

  it('fills placeholders in a shot’s line', () => {
    const shots = STICKY_BRA_SHOTS.map((shot, index) => (index === 5 ? { ...shot, line: '{cta}' } : shot))
    expect(video({ ...STICKY_BRA, shots }).beats[5].line).toBe('Shop on TikTok Shop & Amazon')
  })
})

describe('no plan says template filler that is wrong or empty (ENG-2381)', () => {
  const briefs: AdBrief[] = [
    { template: 'x', product: 'Cedar soap' },
    { template: 'x', product: 'Cedar soap', hook: 'Look.', cta: 'Shop now' },
    { template: 'x', product: 'Cedar soap', problem: 'dry hands', hook: 'Look.', offer: 'A free tin this week', claim: 'Nothing but cedar and oil', cta: 'Shop now' },
    { ...STICKY_BRA, template: 'x' },
  ]

  it('never says "you use it once", an empty numbered line or a stage direction, on any template, length, brief or hook pattern', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      for (const durationSec of [6, 10, 15, 20, 30]) {
        for (const brief of briefs) {
          for (const hookPattern of [undefined, ...AD_HOOK_PATTERN_IDS]) {
            const result = planAd({ ...brief, template: template.id, durationSec, hookPattern })
            if (!result.ok || result.plan.medium !== 'video') continue
            const label = `${template.id} ${durationSec}s ${hookPattern ?? 'own hook'}`
            const text = spokenText(result.plan)
            expect(text.toLowerCase(), label).not.toContain('you use it once')
            expect(text, label).not.toMatch(EMPTY_NUMBER)
            const lines = result.plan.beats.map((beat) => beat.line ?? '').join('\n')
            expect(lines, label).not.toMatch(STAGE_DIRECTIONS)
          }
        }
      }
    }
  })

  it('reads naturally on the presenter with no offer: numbered lines count from One, none dangles', () => {
    for (const durationSec of [10, 15, 20, 30]) {
      for (const brief of briefs.slice(0, 2)) {
        const plan = video({ ...brief, template: 'presenter', durationSec })
        const numbers = plan.beats.flatMap((beat) => beat.line?.match(/^(One|Two|Three):/)?.[1] ?? [])
        expect(numbers, `${durationSec}s`).not.toHaveLength(1)
        expect(numbers, `${durationSec}s`).toEqual(['One', 'Two', 'Three'].slice(0, numbers.length))
      }
    }
  })

  it('renumbers kept lines and drops the number from a lone one', () => {
    expect(renumberSpokenLines([{ line: 'Hi.' }, { line: 'Two: look at this.' }]).map((beat) => beat.line)).toEqual(['Hi.', 'Look at this.'])
    expect(renumberSpokenLines([{ line: 'Two: a.' }, { line: 'Three: b.' }]).map((beat) => beat.line)).toEqual(['One: a.', 'Two: b.'])
    expect(renumberSpokenLines([{ line: 'No numbers.' }, {}])).toEqual([{ line: 'No numbers.' }, {}])
  })
})

describe('the plan check catches mismatched and empty lines (ENG-2381)', () => {
  const base = video({ template: 'reveal', product: 'Cedar soap', problem: 'dry hands', hook: 'Look at this bar.', offer: 'A free tin this week.', cta: 'Shop now' })

  it('matches a caption to its spoken line by words', () => {
    expect(captionMatchesLine('Tilt it', 'Tilt it.')).toBe(true)
    expect(captionMatchesLine('Shop now.', 'Take a closer look, then shop now.')).toBe(true)
    expect(captionMatchesLine('No straps needed', 'You use it once, then take a closer look.')).toBe(false)
    expect(captionMatchesLine('Here’s how', "Here's how you use it.")).toBe(true)
  })

  it('finds an empty placeholder', () => {
    expect(emptyPlaceholderIn('Three: .')).toBe('Three:')
    expect(emptyPlaceholderIn('Look. Two:')).toBe('Two:')
    expect(emptyPlaceholderIn('A free {offer}')).toBe('{offer}')
    expect(emptyPlaceholderIn('Two: look at this.')).toBeNull()
  })

  it('fails a spoken line with no caption match and a spoken empty placeholder', () => {
    const plan: AdPlan = {
      ...base,
      beats: [
        { startSec: 0, endSec: 3, job: 'hook', line: 'Look at this bar.', onScreen: 'Look at this bar.' },
        { startSec: 3, endSec: 6, job: 'demo', line: 'You use it once, then take a closer look.', onScreen: 'No straps needed' },
        { startSec: 6, endSec: 9, job: 'offer', line: 'Three: .', onScreen: 'A free tin this week.' },
        { startSec: 9, endSec: 15, job: 'cta', line: 'Shop now.', onScreen: 'Shop now.' },
      ],
    }
    const { planCheck } = checkAdPlan(plan, { offer: 'A free tin this week.' })
    expect(planCheck.pass).toBe(false)
    expect(planCheck.issues).toContainEqual(expect.objectContaining({ check: 'caption_match', severity: 'fail', at: '0:03–0:06', beat: 1 }))
    expect(planCheck.issues).toContainEqual(expect.objectContaining({ check: 'caption_match', severity: 'fail', at: '0:06–0:09', beat: 2, problem: expect.stringContaining('empty placeholder') }))
  })
})
