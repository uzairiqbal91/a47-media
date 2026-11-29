import { describe, expect, it } from 'vitest'
import { REEL_BEATS, findAdTemplate } from '../ad-templates'
import { listAdLibrary, planAd, type AdBrief } from '../plan-ad'

/**
 * ENG-2008: the tutorial template. Step-by-step how-to ads (the @mo.farns instant-coffee hack) were
 * forced into Before and after. Tutorial shows the finished result first, then each step, captioned.
 */
function video(brief: AdBrief) {
  const result = planAd(brief)
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('expected a video plan')
  return result.plan
}

function rows(prompt: string): string[] {
  return prompt.match(/\d+-\d+s: .*?(?= \d+-\d+s: |$)/g) ?? []
}

const spans = (plan: ReturnType<typeof video>) => plan.beats.map((beat) => [beat.startSec, beat.endSec, beat.job])

describe('tutorial', () => {
  const brief = { template: 'tutorial', product: 'Morning Ritual instant coffee', hook: 'The only way you should make instant coffee' } as const

  it('times the beats at 15, 8 and 20 seconds, with a step caption on each step', () => {
    const plan = video({ ...brief, offer: 'Free shipping this week', cta: 'Shop now' })
    expect(spans(plan)).toEqual([[0, 3, 'hook'], [3, 6, 'demo'], [6, 9, 'demo'], [9, 12, 'proof'], [12, 15, 'cta']])
    expect(plan.captions.map((caption) => caption.text)).toEqual([
      'The only way you should make instant coffee',
      'Step one',
      'Step two',
      'Step three',
      'Free shipping this week. Shop now',
    ])
    expect(video({ ...brief, durationSec: 8 }).beats.map((beat) => beat.job)).toEqual(['hook', 'demo', 'cta'])
    expect(video({ ...brief, durationSec: 20 }).beats.at(-1)?.endSec).toBe(20)
  })

  it('opens on the brief’s claim once, keeps every step caption, and never writes a claim', () => {
    const plan = video({ ...brief, claim: 'Made with arabica beans', offer: 'Free shipping this week', cta: 'Shop now' })
    expect(plan.captions.map((caption) => caption.text)).toEqual([
      'Made with arabica beans',
      'Step one',
      'Step two',
      'Step three',
      'Free shipping this week. Shop now',
    ])
    expect(plan.prompt).not.toMatch(/\{\w+(\|[^}]*)?\}/)
  })

  it('is hands only, opens on the finished result with the product, and closes on the product', () => {
    const plan = video(brief)
    expect(plan.prompt).toContain('Only hands show. No face.')
    expect(plan.beats.every((beat) => !beat.line)).toBe(true)
    const timeline = rows(plan.prompt)
    expect(timeline[0]).toContain('The finished result first')
    expect(timeline[0]).toContain('Morning Ritual instant coffee')
    expect(timeline.at(-1)).toContain('Morning Ritual instant coffee')
  })

  it('maps onto the Reel: result, laid out, step one, the step people get wrong, the next step, finished, send, loop', () => {
    const plan = video({ ...brief, mode: 'reel', durationSec: 20 })
    expect(plan.beats.map((beat) => beat.job)).toEqual(REEL_BEATS.map((beat) => beat.job))
    const timeline = rows(plan.prompt)
    expect(timeline[1]).toContain('laid out in order')
    expect(timeline[2]).toContain('Step one')
    expect(timeline[3]).toContain('people get wrong')
    expect(timeline[5]).toContain('the same one the opening showed')
    const actions = timeline.slice(0, 7).map((row) => row.replace(/^\d+-\d+s: /, ''))
    expect(new Set(actions).size).toBe(7)
    expect(plan.captions.at(-1)?.text).toBe('Send this to someone who still does it the old way.')
  })

  it('is listed with its cast and the 20 s cap', () => {
    const listed = listAdLibrary().templates.find((template) => template.id === 'tutorial')
    expect(listed).toMatchObject({ cast: 'hands only', maxSec: 20 })
    expect(findAdTemplate('Tutorial')?.reelMiddle).toHaveLength(6)
  })
})
