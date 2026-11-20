import { describe, expect, it } from 'vitest'
import { REEL_BEATS, findAdTemplate } from '../ad-templates'
import { listAdLibrary, planAd, type AdBrief } from '../plan-ad'

/**
 * ENG-2072: the storytime and routine templates. Beats and Reel mapping follow
 * `04_Design/Video-Guideline_Default-Structures_v1_2026-11-17.md` §4.1 and §4.2 (signed by Fish, 17 Nov 2026).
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

describe('storytime', () => {
  const brief = { template: 'storytime', product: 'Tuna Lick Treats', person: 'A ginger tabby cat', problem: 'the closed carrier', hook: 'This cat hates the carrier.' } as const

  it('times the signed beats at 15, 8 and 30 seconds', () => {
    expect(spans(video({ ...brief, offer: 'Free tube this week', cta: 'Shop now' }))).toEqual([
      [0, 3, 'hook'], [3, 6, 'demo'], [6, 10, 'problem'], [10, 13, 'proof'], [13, 15, 'cta'],
    ])
    expect(video({ ...brief, durationSec: 8 }).beats.map((beat) => beat.job)).toEqual(['hook', 'problem', 'proof', 'cta'])
    expect(spans(video({ ...brief, durationSec: 30 }))).toEqual([
      [0, 3, 'hook'], [3, 8, 'demo'], [8, 14, 'problem'], [14, 19, 'demo'], [19, 24, 'proof'], [24, 27, 'offer'], [27, 30, 'cta'],
    ])
  })

  it('is wordless: a character on screen, no spoken line, the character described once', () => {
    for (const mode of ['ad', 'reel'] as const) {
      const plan = video({ ...brief, mode })
      expect(plan.beats.every((beat) => !beat.line), mode).toBe(true)
      expect(plan.prompt, mode).not.toContain('They say:')
      expect(plan.prompt, mode).toContain('A ginger tabby cat. The one character of the story, with the same look in every shot. One place.')
      expect(plan.prompt, mode).not.toContain('Same face and clothes')
    }
  })

  it('reads cleanly with no problem in the brief, and captions the conflict when there is one', () => {
    const bare = video({ template: 'storytime', product: 'Everflask bottle' })
    expect(bare.prompt).toContain('Something gets in the character’s way. The character stops.')
    expect(video(brief).captions.map((caption) => caption.text)).toContain('The closed carrier')
  })

  it('shows the product in the first 3 seconds and at the close', () => {
    const timeline = rows(video(brief).prompt)
    expect(timeline[0]).toContain('Tuna Lick Treats')
    expect(timeline.at(-1)).toContain('Tuna Lick Treats')
  })

  it('maps onto the Reel: character, want, journey, conflict, the turn, resolution, send, loop', () => {
    const plan = video({ ...brief, mode: 'reel', durationSec: 20 })
    expect(plan.beats.map((beat) => beat.job)).toEqual(REEL_BEATS.map((beat) => beat.job))
    const timeline = rows(plan.prompt)
    expect(timeline).toHaveLength(8)
    expect(timeline[0]).toContain('already mid-action')
    expect(timeline[1]).toContain('fixes on what they want')
    expect(timeline[2]).toContain('first try falls short')
    expect(timeline[3]).toContain('way: the closed carrier. The character stops.')
    expect(timeline[4]).toContain('Tuna Lick Treats comes in')
    expect(timeline[5]).toContain('gets what they wanted')
    expect(timeline[6]).toContain('settles beside')
    // The loop ends on the opening framing and repeats no action.
    expect(timeline[7]).toContain('Handheld close-up on the character.')
    expect(timeline[7]).not.toContain('mid-action')
  })
})

describe('routine', () => {
  const brief = { template: 'routine', product: 'Kettle & Co Cold Brew', hook: 'The 6 am cold brew' } as const

  it('times the signed beats at 15, 8 and 30 seconds, with a numbered step caption on each step', () => {
    const plan = video({ ...brief, offer: '2 for 1 this week', cta: 'Shop now' })
    expect(spans(plan)).toEqual([[0, 3, 'hook'], [3, 6, 'demo'], [6, 9, 'demo'], [9, 12, 'demo'], [12, 15, 'cta']])
    expect(plan.captions.map((caption) => caption.text)).toEqual(['The 6 am cold brew', 'Step one', 'Step two', 'Step three', '2 for 1 this week. Shop now'])
    expect(spans(video({ ...brief, durationSec: 8 }))).toEqual([[0, 2, 'hook'], [2, 4, 'demo'], [4, 6, 'demo'], [6, 8, 'cta']])
    expect(spans(video({ ...brief, durationSec: 30 }))).toEqual([
      [0, 3, 'hook'], [3, 8, 'demo'], [8, 13, 'demo'], [13, 18, 'demo'], [18, 22, 'demo'], [22, 26, 'proof'], [26, 30, 'cta'],
    ])
  })

  it('is hands only, with one framing for every step', () => {
    const plan = video(brief)
    expect(plan.prompt).toContain('Only hands show. No face.')
    expect(plan.beats.every((beat) => !beat.line)).toBe(true)
    const timeline = rows(plan.prompt)
    for (const row of timeline.slice(1)) expect(row).toMatch(/[Tt]he same (top-down )?framing/)
  })

  it('maps onto the Reel: open, the routine laid out, three steps, finished, send, with no shot twice', () => {
    const plan = video({ ...brief, mode: 'reel', durationSec: 18 })
    const timeline = rows(plan.prompt)
    expect(timeline[1]).toContain('laid out in order')
    expect(timeline[2]).toContain('Step one')
    expect(timeline[3]).toContain('Step two')
    expect(timeline[4]).toContain('Step three')
    expect(timeline[5]).toContain('finished result sits beside')
    const actions = timeline.slice(0, 7).map((row) => row.replace(/^\d+-\d+s: /, ''))
    expect(new Set(actions).size).toBe(7)
  })
})

describe('the library lists both', () => {
  it('with their cast, 30 s limit and the mid-action hook pattern', () => {
    const templates = listAdLibrary().templates
    expect(templates.find((template) => template.id === 'storytime')).toMatchObject({ cast: 'one person', maxSec: 30, hookPatterns: ['H8'] })
    expect(templates.find((template) => template.id === 'routine')).toMatchObject({ cast: 'hands only', maxSec: 30, hookPatterns: ['H8'] })
    for (const id of ['storytime', 'routine']) expect(findAdTemplate(id)?.reelMiddle, id).toHaveLength(6)
  })
})
