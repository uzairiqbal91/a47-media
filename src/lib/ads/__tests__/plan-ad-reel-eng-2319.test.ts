import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '../ad-templates'
import { planAd, type AdBrief, type AdPlan } from '../plan-ad'

function plan(brief: Partial<AdBrief>): AdPlan {
  const result = planAd({ mode: 'reel', template: 'pov', product: 'Lick & Purr kitten treats', durationSec: 16, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

const NOT_READ = 'in setting is not read'
const KITTEN = 'No people at all. A kitten is the only character.'
const settingNotes = (brief: Partial<AdBrief>) => plan(brief).notes.filter((note) => note.includes(NOT_READ))

describe('"No people at all" in setting says where to put it (ENG-2319)', () => {
  it('says the words, what the Reel still shows and the exact words for person', () => {
    expect(settingNotes({ setting: KITTEN })).toEqual([
      '"No people at all" in setting is not read: this Reel still shows a person. To plan it with no people, write "No people at all. A kitten is the only character." in person.',
    ])
    expect(settingNotes({ template: 'texture', setting: 'A sunny kitchen at 6.30am, no people' })).toEqual([
      '"no people" in setting is not read: this Reel still shows hands. To plan it with no people, write "No people at all." in person.',
    ])
    for (const setting of [KITTEN, 'A pet shop. No people.', 'Nobody on screen. A cat owner is the only character.']) {
      const fix = settingNotes({ setting })[0].match(/write "(.*)" in person\.$/)?.[1]
      const fixed = plan({ setting, person: fix })
      expect(fixed.notes.join(' '), setting).toContain('planned with no people on screen')
      expect(fixed.notes.join(' '), setting).not.toContain(NOT_READ)
      expect(/same kitten/.test(fixed.prompt), setting).toBe(setting === KITTEN)
    }
  })

  it('changes only the notes, on every template with a person or hands, and keeps the setting byte for byte', () => {
    for (const template of AD_VIDEO_TEMPLATES.filter((t) => t.cast !== 'none')) {
      for (const setting of [KITTEN, 'A cosy living room at 6.30am. No people']) {
        const place = 'A cosy den'
        const noted = plan({ template: template.id, setting })
        const line = `Setting: ${/[.]$/.test(setting) ? setting : `${setting}.`}`
        expect(noted.prompt, template.id).toContain(line)
        const plain = plan({ template: template.id, setting: place })
        expect({ ...noted, prompt: noted.prompt.replace(line, `Setting: ${place}.`), notes: noted.notes.filter((note) => !note.includes(NOT_READ)) }, template.id).toEqual(plain)
        expect(settingNotes({ template: template.id, setting }), template.id).toHaveLength(1)
      }
    }
  })

  it('notes a plain statement beside a person, "Hands only" or a person photo', () => {
    expect(settingNotes({ person: 'A barista in a green apron', setting: `A cafe. ${KITTEN}` })).toHaveLength(1)
    expect(settingNotes({ person: 'Hands only', setting: KITTEN })[0]).toContain('still shows hands')
    expect(settingNotes({ personImage: true, setting: KITTEN })).toHaveLength(1)
  })

  it('says nothing for words about the place, the product or the hands', () => {
    const person = 'A barista in a green apron'
    for (const setting of ['A cafe, no people in the background', 'An empty street with no people', 'A quiet street, no people', 'A cafe. No people except the barista.']) {
      expect(settingNotes({ person, setting }), setting).toEqual([])
    }
    for (const setting of ['No hands', 'Only the product', 'Product only. A white table.', 'A sunny kitchen', undefined]) {
      expect(settingNotes({ setting }), String(setting)).toEqual([])
    }
  })

  it('says nothing when the Reel already has no people, or in an ad', () => {
    expect(settingNotes({ person: 'No people at all', setting: KITTEN })).toEqual([])
    for (const template of AD_VIDEO_TEMPLATES.filter((t) => t.cast === 'none')) expect(settingNotes({ template: template.id, setting: KITTEN })).toEqual([])
    expect(settingNotes({ mode: 'ad', setting: KITTEN })).toEqual([])
  })
})
