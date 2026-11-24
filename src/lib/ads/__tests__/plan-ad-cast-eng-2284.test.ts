import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '../ad-templates'
import { planAd, type AdBrief, type AdPlan } from '../plan-ad'

const BRIEF: AdBrief = {
  template: 'pov',
  product: 'Proof & Crumb sourdough loaf',
  goal: 'sales',
  hook: 'you forgot breakfast again',
  problem: 'the fridge is empty',
  offer: '20% off this week',
  durationSec: 15,
}

function plan(brief: Partial<AdBrief>): AdPlan {
  const result = planAd({ ...BRIEF, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/**
 * The prompt's shots, one per beat, from the timeline ("0-2s: …"), up to the sound line. "First person" is a
 * camera angle (the viewer's eyes), not someone on screen, so it is taken out before the checks.
 */
const shotsOf = (prompt: string) =>
  prompt
    .split(/ No speech and no voiceover| They say:/)[0]
    .split(/(?=\b\d+-\d+s: )/)
    .filter((part) => /^\d+-\d+s: /.test(part))
    .map((part) => part.replace(/\bfirst person\b/gi, 'POV'))

const FACE = /\b(faces?|same face|medium shot|they|them|their|someone|person|smiles?|to the camera)\b/i
const ANYONE = /\b(hands?|fingers?|fingertips?|faces?|they|them|their|someone|person)\b/i

describe('plan_ad cast option (ENG-2284)', () => {
  for (const template of ['pov', 'versus']) {
    it(`${template} with cast "hands only" has no face, no person and no "same face" line`, () => {
      const result = plan({ template, cast: 'hands only' })
      expect(result.prompt).toContain('Only hands show. No face.')
      expect(result.prompt).not.toContain('Same face and clothes')
      for (const shot of shotsOf(result.prompt)) expect(shot, `${template}: ${shot}`).not.toMatch(FACE)
      expect(result.beats.every((beat) => !beat.line)).toBe(true)
      expect(result.prompt).not.toContain('They say:')
      expect(result.notes.join(' ')).toContain('cast "hands only" was asked, so this ad is planned with only hands on screen')
    })

    it(`${template} with cast "none" shows only the product`, () => {
      const result = plan({ template, cast: 'none' })
      expect(result.prompt).toContain('No people.')
      expect(result.prompt).not.toContain('Same face and clothes')
      for (const shot of shotsOf(result.prompt)) expect(shot, `${template}: ${shot}`).not.toMatch(ANYONE)
    })
  }

  it('shows a silenced versus line on screen instead, so the message is kept', () => {
    const silent = plan({ template: 'versus', cast: 'hands only' })
    expect(silent.beats.find((beat) => beat.job === 'problem')?.onScreen).toBe('This one? The fridge is empty.')
    expect(silent.beats.find((beat) => beat.job === 'hook')?.onScreen).toBe('You forgot breakfast again')
    expect(silent.notes.join(' ')).toContain('and no one speaking. Lines that had no caption of their own are shown on screen instead.')
  })

  it('leaves out the person and the person image', () => {
    const result = plan({ template: 'versus', cast: 'hands only', person: 'A woman in her 30s', personImage: true, productImage: true })
    expect(result.prompt).not.toContain('A woman in her 30s')
    expect(result.prompt).toContain('@Image 1 (Proof & Crumb sourdough loaf) supplies the product.')
    expect(result.prompt).not.toContain('supplies the person')
    expect(result.notes).toContain('personImage was not used: this ad shows no face. Pass only the product image id as reference_image.')
    expect(result.notes).toContain('"A woman in her 30s" was left out: cast "hands only" shows no person.')
  })

  it('never widens a cast, and says so', () => {
    const texture = plan({ template: 'texture', cast: 'one person' })
    expect(texture.prompt).toBe(plan({ template: 'texture' }).prompt)
    expect(texture.notes).toContain('cast "one person" was not used: Texture shows only hands at most, and a cast is never widened.')
    expect(plan({ template: 'pov', cast: 'one person' }).prompt).toBe(plan({ template: 'pov' }).prompt)
  })

  it('changes nothing when cast is unset, on every video template', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      const result = plan({ template: template.id })
      expect(result.notes.join(' '), template.id).not.toMatch(/cast "/)
    }
  })

  it('refuses a hook pattern that needs a face once the cast has none', () => {
    const result = planAd({ ...BRIEF, template: 'versus', cast: 'hands only', hookPattern: 'H4' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('cast "hands only" puts no one on camera.')
  })

  it('narrows a Reel too, alongside "Hands only" in person', () => {
    const reel = plan({ mode: 'reel', template: 'pov', cast: 'hands only', durationSec: 16 })
    expect(reel.prompt).toContain('Only hands show. No face.')
    expect(reel.prompt).not.toContain('Same face and clothes')
    expect(reel.notes.join(' ')).toContain('The brief says "cast: hands only", so this Reel is planned with only hands on screen')
    const fromText = plan({ mode: 'reel', template: 'pov', person: 'Hands only.', durationSec: 16 })
    expect(plan({ mode: 'reel', template: 'pov', person: 'Hands only.', cast: 'hands only', durationSec: 16 }).prompt).toBe(fromText.prompt)
    // The narrower of the two wins: no people beats hands only.
    expect(plan({ mode: 'reel', template: 'pov', person: 'Hands only.', cast: 'none', durationSec: 16 }).prompt).toContain('No people.')
  })
})
