import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES, findAdTemplate } from '../ad-templates'
import { briefCast, planAd, type AdBrief, type AdPlan } from '../plan-ad'
import { PLAN_CHECK_CAPTION_SHARE } from '../plan-check'

function reel(brief: Partial<AdBrief> = {}): AdPlan {
  const result = planAd({ mode: 'reel', template: 'pov', product: 'Everflask bottle', hook: 'pov: your coffee is still hot at 4pm', durationSec: 16, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/** The timed rows of the prompt: what each shot shows. */
function timeline(plan: AdPlan): string[] {
  return plan.prompt.match(/\d+-\d+s: .*?(?= \d+-\d+s: | No speech| Their voice)/g) ?? []
}

const captioned = (plan: AdPlan) => plan.beats.filter((beat) => beat.onScreen).reduce((sum, beat) => sum + beat.endSec - beat.startSec, 0)

describe('Reel mode respects the brief (ENG-2137)', () => {
  it('plans the Everflask POV with "No speech. Hands only.": it passes the plan check, no one speaks and no face is asked for', () => {
    const plan = reel({ person: 'No speech. Hands only.' })
    expect(plan.planCheck?.pass).toBe(true)
    expect(plan.beats.some((beat) => beat.line)).toBe(false)
    expect(plan.prompt).not.toMatch(/They say/)
    expect(plan.prompt).not.toMatch(/Same face/)
    expect(plan.prompt).not.toMatch(/No speech\. Hands only\./)
    expect(plan.prompt).toContain('Only hands show. No face.')
    expect(plan.prompt).toContain('No speech and no voiceover')
    expect(plan.missing).not.toContain('person')
    expect(plan.notes.join(' ')).toMatch(/only hands on screen and no one speaking/)
  })

  it('shows no hand or person in any shot when the brief says "No people at all", on every video template', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      const plan = reel({ template: template.id, product: 'Lick & Purr kitten treats', person: 'No people at all' })
      expect(plan.prompt, template.id).toContain('No people.')
      expect(timeline(plan), template.id).toHaveLength(8)
      for (const row of timeline(plan)) {
        expect(row, `${template.id}: ${row}`).not.toMatch(/\b(hands?|fingers?|they|them|their|someone|person|people|faces?|skin)\b/i)
      }
      expect(plan.beats.some((beat) => beat.line), template.id).toBe(false)
    }
  })

  it('never shows the same shot twice in a row once people are taken out', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      const rows = timeline(reel({ template: template.id, person: 'No people at all' })).map((row) => row.replace(/^\d+-\d+s: /, ''))
      rows.slice(1).forEach((row, index) => expect(row, `${template.id} beat ${index + 2}`).not.toBe(rows[index]))
    }
  })

  it('uses the setting the brief names instead of the style’s, in a Reel and in an ad', () => {
    const plan = reel({ template: 'motion', setting: 'A golden-hour campsite by a lake' })
    expect(plan.prompt).toContain('Setting: A golden-hour campsite by a lake.')
    expect(plan.prompt).not.toMatch(/a street, a shopfront or a park|seamless backdrop/i)
    const ad = planAd({ template: 'motion', product: 'Hush Patch', setting: 'A golden-hour campsite by a lake' })
    if (!ad.ok || ad.plan.medium !== 'video') throw new Error('no ad plan')
    expect(ad.plan.prompt).toContain('Setting: A golden-hour campsite by a lake.')
  })

  it('captions most of every Reel, with or without a problem in the brief', () => {
    for (const template of AD_VIDEO_TEMPLATES) {
      for (const durationSec of [15, 16, 20]) {
        for (const problem of [undefined, 'cold coffee by noon']) {
          const plan = reel({ template: template.id, durationSec, problem })
          expect(captioned(plan), `${template.id} ${durationSec}s ${problem ?? 'no problem'}`).toBeGreaterThan(plan.durationSec * PLAN_CHECK_CAPTION_SHARE)
          expect(plan.planCheck?.issues.filter((issue) => issue.check === 'captions' && issue.severity === 'fail') ?? [], template.id).toEqual([])
        }
      }
    }
  })

  it('shows the brief’s problem on screen after the promise', () => {
    const plan = reel({ problem: 'cold coffee by noon', person: 'No speech. Hands only.' })
    const demo = plan.beats.find((beat) => beat.job === 'demo')
    expect(demo?.onScreen).toBe('Cold coffee by noon')
    expect(plan.captions.map((caption) => caption.text)).toContain('Cold coffee by noon')
  })

  it('holds a caption over the next beat as one caption, not a repeat', () => {
    const plan = reel({ person: 'No speech. Hands only.' })
    const texts = plan.captions.map((caption) => caption.text)
    expect(new Set(texts).size).toBe(texts.length)
    expect(plan.captions[1]).toMatchObject({ startSec: 2, endSec: 6, text: 'You know this moment.' })
  })

  it('keeps the person a brief describes, minus the speech line, and never widens a cast', () => {
    const plan = reel({ template: 'talking-head', person: 'A woman in her thirties in a denim jacket. No speech.' })
    expect(plan.prompt).toContain('A woman in her thirties in a denim jacket. Same face and clothes in every moment.')
    expect(plan.beats.some((beat) => beat.line)).toBe(false)
    expect(briefCast('none', 'Hands only').cast).toBe('none')
    expect(briefCast('hands only', 'No people at all').cast).toBe('none')
    expect(briefCast('one person', 'A man in a cap').cast).toBe('one person')
    expect(briefCast('one person', 'A man in a cap').speech).toBe(true)
  })

  it('leaves a Reel with no such words in the brief as it was', () => {
    const plan = reel({ person: 'A barista in a green apron' })
    expect(plan.prompt).toContain('Same face and clothes in every moment.')
    expect(plan.notes.join(' ')).not.toMatch(/The brief says/)
    expect(findAdTemplate('pov')?.cast).toBe('one person')
  })

  // ENG-2281 review of ENG-2137.
  it('asks for no face, medium shot or look to camera in any shot of a hands-only Reel, on every template with a person', () => {
    for (const template of AD_VIDEO_TEMPLATES.filter((t) => t.cast === 'one person' || t.cast === 'two people')) {
      const plan = reel({ template: template.id, person: 'Hands only' })
      expect(plan.prompt, template.id).toContain('Only hands show. No face.')
      for (const row of timeline(plan)) {
        expect(row, `${template.id}: ${row}`).not.toMatch(/\b(faces?|grin|smiles?|eyebrow|wide-eyed|shrug|front camera|medium shot|(to|at) the camera)\b/i)
        if (/\b(they|them|their|someone|person)\b/i.test(row)) expect(row, `${template.id}: ${row}`).toMatch(/\b(hands?|fingers?|first person)\b/i)
      }
    }
  })

  it('takes "the character" out of a storytime Reel with no people, and says what it left out', () => {
    const plan = reel({ template: 'storytime', person: 'A barista in a green apron. No people.' })
    for (const row of timeline(plan)) expect(row).not.toMatch(/character/i)
    expect(plan.notes.join(' ')).toContain('"A barista in a green apron." was left out')
  })

  // ENG-2290: an animal the brief names is kept as the character instead.
  it('keeps the ginger cat of a storytime Reel with no people', () => {
    const plan = reel({ template: 'storytime', person: 'A ginger cat. No people.' })
    for (const row of timeline(plan)) expect(row).not.toMatch(/character/i)
    expect(timeline(plan).join(' ')).toMatch(/The ginger cat/)
    expect(plan.notes.join(' ')).toContain('"A ginger cat." was kept')
  })

  it('keeps the description when the cast words share its sentence, and reads cast words only as an instruction', () => {
    const comma = reel({ template: 'talking-head', person: 'A woman in her thirties in a denim jacket, no speech' })
    expect(comma.prompt).toContain('A woman in her thirties in a denim jacket. Same face and clothes in every moment.')
    expect(comma.missing).not.toContain('person')
    expect(comma.beats.some((beat) => beat.line)).toBe(false)

    const silent = reel({ template: 'talking-head', person: 'A silent, thoughtful barista' })
    expect(silent.beats.some((beat) => beat.line)).toBe(true)
    expect(silent.prompt).toContain('A silent, thoughtful barista.')
    expect(briefCast('one person', 'Product only in the opening, then a woman explains it')).toMatchObject({ cast: 'one person', speech: true })
    expect(briefCast('one person', 'No speech or voiceover, hands only')).toMatchObject({ cast: 'hands only', speech: false, person: '' })
  })

  it('drops template lines that promise a face once the cast is narrowed', () => {
    const plan = reel({ template: 'reaction', person: 'No people at all' })
    expect(plan.captions.map((caption) => caption.text).join(' ')).not.toMatch(/face|react/i)
  })

  it('says personImage is not used when a narrowed Reel numbers the product @Image 1', () => {
    const plan = reel({ template: 'talking-head', person: 'Hands only', personImage: true, productImage: true })
    expect(plan.prompt).toContain('@Image 1 (Everflask bottle) supplies the product')
    expect(plan.notes.join(' ')).toContain('Pass only the product image id as reference_image')
  })
})
