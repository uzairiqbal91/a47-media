/**
 * ENG-2302: an automation's own shots become the video's timeline. They replace the template's shots in
 * each timed window, for an ad and for a Reel; the windows, captions, spoken lines and the Reel's
 * directions stay. Without them the plan is exactly what it was.
 */
import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '../ad-templates'
import { planAd, type AdBrief, type AdPlan } from '../plan-ad'

const STEM_AND_SUNDAY = ['The ribbon is tied', 'The tag turns to camera', 'The bouquet opens']

function plan(brief: Partial<AdBrief> = {}): AdPlan {
  const result = planAd({ template: 'texture', product: 'The Sunday Bouquet', productImage: true, durationSec: 15, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/** The timed rows of the prompt. */
function timeline(prompt: string): string[] {
  return prompt.match(/\d+-\d+s: .*?(?= \d+-\d+s: | No speech| Their voice| Continuous speech|$)/g) ?? []
}

/** Where each shot is first shown, by row. */
function firstRows(rows: readonly string[], shots: readonly string[]): number[] {
  return shots.map((shot) => rows.findIndex((row) => row.includes(`: ${shot}.`)))
}

describe('the instruction\'s shots set the timeline (ENG-2302)', () => {
  it('a 15 s texture Reel shows the three shots in order across 0-15 s and keeps the Reel\'s own lines', () => {
    const before = plan({ mode: 'reel' })
    const after = plan({ mode: 'reel', operatorShots: STEM_AND_SUNDAY })
    const rows = timeline(after.prompt)
    expect(rows).toHaveLength(8)
    expect(rows[0]).toBe('0-2s: Shot 1: The ribbon is tied. Start mid-action. No logo, no empty shot.')
    expect(rows.at(-1)).toMatch(/^14-15s: Ends on the same framing as the opening shot/)
    const first = firstRows(rows, STEM_AND_SUNDAY)
    expect(first.every((row) => row >= 0)).toBe(true)
    expect(first).toEqual([...first].sort((a, b) => a - b))
    // The template's own shots are gone.
    expect(after.prompt).not.toContain('A fingertip presses into the surface')
    expect(after.prompt).not.toContain('Light rakes across')
    expect(after.prompt).not.toContain('Shot order:')
    // The Reel's structure, sound and no-text lines stay.
    for (const line of ['Something changes every 2 to 3 seconds', 'A new angle.', 'The best moment of the video', 'Hold on the finished result.', 'No speech and no voiceover', 'No subtitles or on-screen text.', '@Image 1 (The Sunday Bouquet) supplies the product.']) {
      expect(after.prompt).toContain(line)
    }
    // Captions, their timing, the length and the video settings are unchanged.
    expect(after.beats).toEqual(before.beats)
    expect(after.captions).toEqual(before.captions)
    expect(after.startVideo).toEqual(before.startVideo)
    expect(after.notes.join(' ')).toContain('The instruction’s 3 shots set the timeline')
  })

  it('an ad shows the shots in order over its own windows, with its beats and captions unchanged', () => {
    const before = plan()
    const after = plan({ operatorShots: STEM_AND_SUNDAY })
    const rows = timeline(after.prompt)
    expect(rows.map((row) => row.split(':')[0])).toEqual(timeline(before.prompt).map((row) => row.split(':')[0]))
    expect(rows[0]).toBe('0-3s: Shot 1: The ribbon is tied.')
    expect(firstRows(rows, STEM_AND_SUNDAY)).toEqual([0, 1, 3])
    expect(after.prompt).not.toContain('A fingertip presses into the surface')
    expect(after.prompt).not.toContain('A hand picks up')
    expect(after.prompt).not.toContain('Shot order:')
    expect(after.prompt).toContain('No subtitles or on-screen text.')
    expect(after.beats).toEqual(before.beats)
    expect(after.captions).toEqual(before.captions)
    expect(after.startVideo).toEqual(before.startVideo)
  })

  it('a speaking ad keeps every spoken line and still shows every shot', () => {
    const shots = ['She opens the jar', 'She smooths it on', 'She smiles at the mirror', 'The jar on the shelf']
    const before = plan({ template: 'talking-head', product: 'Glow Serum', person: 'A woman in her thirties' })
    const after = plan({ template: 'talking-head', product: 'Glow Serum', person: 'A woman in her thirties', operatorShots: shots })
    expect(after.beats).toEqual(before.beats)
    const said = (prompt: string) => prompt.match(/They say: "[^"]*"/g) ?? []
    expect(said(after.prompt)).toEqual(said(before.prompt))
    const first = firstRows(timeline(after.prompt), shots)
    expect(first.every((row) => row >= 0)).toBe(true)
    expect(first).toEqual([...first].sort((a, b) => a - b))
  })

  it('more shots than windows share a window, in order', () => {
    const shots = ['One', 'Two', 'Three', 'Four', 'Five', 'Six']
    const after = plan({ durationSec: 6, operatorShots: shots })
    const rows = timeline(after.prompt)
    expect(rows.length).toBeLessThan(shots.length)
    expect(rows.join(' ')).toMatch(/Shot 1: One\..*Shot 2: Two\..*Shot 3: Three\..*Shot 4: Four\..*Shot 5: Five\..*Shot 6: Six\./)
  })

  it('without shots every plan is exactly what it was, for an ad and a Reel on every video template', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      for (const mode of ['ad', 'reel'] as const) {
        const brief: Partial<AdBrief> = { template: template.id, mode }
        expect(plan({ ...brief, operatorShots: [] }), `${template.id} ${mode}`).toEqual(plan(brief))
        expect(plan({ ...brief, operatorShots: ['  ', ''] }), `${template.id} ${mode}`).toEqual(plan(brief))
      }
    }
  })
})
