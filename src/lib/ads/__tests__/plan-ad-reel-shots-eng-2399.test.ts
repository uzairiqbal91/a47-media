/**
 * ENG-2399: in a Reel, a custom shot list replaces the template's shots, in order, spread over the Reel's
 * windows (the ENG-2302 operator-shot path). The Reel's hook, rehook, send line and loop keep their own
 * words; the other windows show and say the shots' own (ENG-2381). A list that breaks a shot rule is
 * refused with the reason and no plan (ENG-2380), never swapped for the template's shots.
 */
import { describe, expect, it } from 'vitest'

import { planAd, type AdBrief, type AdPlan, type AdShot } from '../plan-ad'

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
  return prompt.match(/\d+-\d+s: .*?(?= \d+-\d+s: | Their voice| No speech|$)/g) ?? []
}

describe('a Reel follows a custom shot list (ENG-2399)', () => {
  it('a Reel planned with 5 custom shots shows those 5 shots in its timeline and beats, in order', () => {
    const before = reel()
    const plan = reel({ shots: HOW_TO })
    const rows = timeline(plan.prompt)
    expect(rows).toHaveLength(8)
    expect(rows[0]).toMatch(/^0-2s: Shot 1: Close-up\. Hands tilt the SBEAUTI sticky bra on a dress form\. Uses @Image 1\. Start mid-action\./)
    const pictures = ['Hands tilt the SBEAUTI sticky bra', 'The cup is pressed upward', 'Both cups are pushed to the centre', 'The clasp snaps shut', 'She spins in the dress']
    const firstRow = pictures.map((picture) => rows.findIndex((row) => row.includes(picture)))
    expect(firstRow.every((row) => row >= 0)).toBe(true)
    expect(firstRow).toEqual([...firstRow].sort((a, b) => a - b))
    // The template's own shots are gone.
    for (const row of timeline(before.prompt).slice(1, -1)) expect(plan.prompt).not.toContain(row.replace(/^\d+-\d+s: /, '').split('.')[1])
    // The Reel keeps its windows, its directions and its hook, rehook, send line and loop.
    expect(plan.beats.map((beat) => [beat.job, beat.startSec, beat.endSec])).toEqual(before.beats.map((beat) => [beat.job, beat.startSec, beat.endSec]))
    for (const job of ['hook', 'rehook', 'send', 'loop'] as const) {
      expect(plan.beats.find((beat) => beat.job === job)).toEqual(before.beats.find((beat) => beat.job === job))
    }
    for (const direction of ['Start mid-action.', 'A quick zoom or a new angle.', 'Hold on the finished result.', 'Ends on the same framing as the opening shot']) {
      expect(plan.prompt).toContain(direction)
    }
    // Every other window shows and says the shot it brings in: the caption is the spoken line (ENG-2381).
    const shotWords = plan.beats.filter((beat) => !['hook', 'rehook', 'send', 'loop'].includes(beat.job) && beat.onScreen)
    expect(shotWords.map((beat) => beat.onScreen)).toEqual(['1. Tilt at 45°', '2. Lift from the bottom', '4. Press and clip'])
    for (const beat of shotWords) {
      expect(beat.line).toBe(beat.onScreen)
      expect(plan.prompt).toContain(`They say: "${beat.onScreen}"`)
    }
    // A shot seen only under the Reel's own lines is still in the timeline, and notes names it.
    expect(plan.notes).toContain('The 5 shots set the timeline over the Reel’s windows, so Presenter’s own shots were not used. The hook, rehook, send line and loop keep the Reel’s own words.')
    expect(plan.notes).toContain('Shots 3 and 5 play only under the Reel’s own hook, rehook or send line, so that line is said and shown there instead of their on-screen text.')
    expect(plan.captions.map((caption) => caption.text)).toEqual(expect.arrayContaining(['1. Tilt at 45°', '2. Lift from the bottom', '4. Press and clip']))
    expect(plan.planCheck?.pass).toBe(true)
    expect(plan).not.toHaveProperty('timing')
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
    expect(plan.beats.map((beat) => beat.onScreen).filter(Boolean)).toEqual(expect.arrayContaining(['Slow drip', 'Over ice']))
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
    expect(plain.notes.join(' ')).not.toContain('shots set the timeline')
    expect(plain.prompt).not.toContain('Shot 1:')
    const automated = reel({ operatorShots: ['She peels the backing', 'She presses the cups'] })
    expect(automated.prompt).toContain('0-2s: Shot 1: She peels the backing.')
    expect(automated.beats).toEqual(plain.beats)
    expect(automated.notes).toContain('The instruction’s 2 shots set the timeline, so Presenter’s own shots were not used.')
  })
})
