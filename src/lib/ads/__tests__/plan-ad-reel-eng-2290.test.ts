import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '../ad-templates'
import { briefCast, planAd, type AdBrief, type AdPlan } from '../plan-ad'

function reel(brief: Partial<AdBrief> = {}): AdPlan {
  const result = planAd({ mode: 'reel', template: 'pov', product: 'Lick & Purr kitten treats', durationSec: 16, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

/** The timed rows of the prompt: what each shot shows. */
function timeline(plan: AdPlan): string[] {
  return plan.prompt.match(/\d+-\d+s: .*?(?= \d+-\d+s: | No speech| Their voice)/g) ?? []
}

const PERSON_OR_HAND = /\b(hands?|fingers?|they|them|their|someone|person|people|faces?|skin|woman|man)\b/i

describe('"No people at all" keeps an animal the brief names as the character (ENG-2290)', () => {
  const kitten = 'No people at all. A kitten is the only character.'

  it('shows the kitten in the shots with no person or hand, on every template that had people or hands', () => {
    for (const template of AD_VIDEO_TEMPLATES.filter((t) => t.cast !== 'none')) {
      const plan = reel({ template: template.id, person: kitten })
      const rows = timeline(plan)
      expect(rows, template.id).toHaveLength(8)
      expect(rows.some((row) => /\bkitten\b/.test(row.replace(/kitten treats/g, ''))), template.id).toBe(true)
      for (const row of rows) expect(row, `${template.id}: ${row}`).not.toMatch(PERSON_OR_HAND)
      expect(plan.prompt, template.id).toContain('No people and no hands. A kitten is the only character. The same kitten in every moment.')
      expect(plan.beats.some((beat) => beat.line), template.id).toBe(false)
      expect(plan.notes.join(' '), template.id).toContain('"A kitten is the only character." was kept: the kitten is the character')
      expect(plan.notes.join(' '), template.id).not.toContain('was left out')
    }
  })

  it('never shows the same shot twice in a row with the kitten', () => {
    for (const template of AD_VIDEO_TEMPLATES.filter((t) => t.cast !== 'none')) {
      const rows = timeline(reel({ template: template.id, person: kitten })).map((row) => row.replace(/^\d+-\d+s: /, ''))
      rows.slice(1).forEach((row, index) => expect(row, `${template.id} beat ${index + 2}`).not.toBe(rows[index]))
    }
  })

  it('reads the animal, with its description, only when the brief takes the people out', () => {
    expect(briefCast('one person', kitten)).toMatchObject({ cast: 'none', animal: 'kitten', person: 'A kitten is the only character.' })
    expect(briefCast('hands only', 'A ginger cat. No people.')).toMatchObject({ cast: 'none', animal: 'ginger cat' })
    expect(briefCast('one person', 'Hands only. A puppy watches.').animal).toBeUndefined()
    expect(briefCast('one person', 'A woman with her dog').animal).toBeUndefined()
    expect(briefCast('one person', 'No people at all').animal).toBeUndefined()
  })

  it('keeps product-only shots when the brief names no animal, as before', () => {
    const plan = reel({ person: 'No people at all' })
    expect(plan.prompt).toContain('No people.')
    expect(plan.prompt).not.toContain('No people and no hands.')
    expect(timeline(plan).join(' ')).not.toMatch(/\b(paw|sniffs|whiskers)\b/)
  })
})
