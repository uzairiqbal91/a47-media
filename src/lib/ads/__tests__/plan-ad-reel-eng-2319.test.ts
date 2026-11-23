import { describe, expect, it } from 'vitest'

import { AD_VIDEO_TEMPLATES } from '../ad-templates'
import { planAd, type AdBrief, type AdPlan } from '../plan-ad'

function plan(brief: Partial<AdBrief>): AdPlan {
  const result = planAd({ mode: 'reel', template: 'pov', product: 'Lick & Purr kitten treats', durationSec: 16, ...brief })
  if (!result.ok) throw new Error(result.error)
  if (result.plan.medium !== 'video') throw new Error('image plan')
  return result.plan
}

const KITTEN = 'No people at all. A kitten is the only character.'
const FOLLOWED = /planned with no people on screen/
const WHERE_TO_PUT_IT = /write .* in person/

describe('"No people at all" in setting (ENG-2319)', () => {
  it('plans the same Reel as the same words in person, on every template that shows a person or hands', () => {
    for (const template of AD_VIDEO_TEMPLATES.filter((t) => t.cast !== 'none')) {
      expect(plan({ template: template.id, setting: KITTEN }), template.id).toEqual(plan({ template: template.id, person: KITTEN }))
    }
    const { prompt, missing, notes } = plan({ setting: KITTEN })
    expect(prompt).toContain('No people and no hands. A kitten is the only character. The same kitten in every moment.')
    expect(prompt).not.toMatch(/Same face and clothes|A person in their twenties|They say/)
    expect(prompt).not.toMatch(/\b(a|two|their) hands?\b|fingers?/i)
    expect(missing).not.toContain('person')
    expect(notes.join(' ')).toMatch(FOLLOWED)
  })

  it('keeps the place in setting and takes only the no-people words and the animal out of it', () => {
    for (const setting of [
      `A sunny kitchen, morning light. ${KITTEN}`,
      `${KITTEN} A sunny kitchen, morning light.`,
      'No people at all, a kitten is the only character. A sunny kitchen, morning light.',
      'A sunny kitchen, morning light, a kitten on the rug, no people.',
      'A sunny kitchen, morning light. No people, only a kitten.',
      'A sunny kitchen, morning light. No people, except for a kitten.',
      'A sunny kitchen, morning light. No people. The only character is a kitten.',
    ]) {
      const { prompt, notes } = plan({ setting })
      expect(prompt, setting).toContain('Setting: A sunny kitchen, morning light.')
      expect(prompt, setting).toMatch(/No people and no hands\. .*kitten.* The same kitten in every moment\./)
      expect(notes.join(' '), setting).toMatch(FOLLOWED)
    }
  })

  it('reads an animal in setting only as the character, never as part of the place', () => {
    for (const place of ['A pet shop', 'A cat cafe', 'A fish market at dawn', 'A shelf with a dog bowl']) {
      const { prompt } = plan({ product: 'Everflask bottle', setting: `${place}. No people.` })
      expect(prompt).toContain(`Setting: ${place}.`)
      expect(prompt).toContain(' No people. ')
      expect(prompt).not.toMatch(/Same face and clothes|in every moment/)
      expect(prompt).not.toContain('no hands')
    }
  })

  it('joins a "No speech" in person', () => {
    const { notes, prompt } = plan({ person: 'No speech', setting: KITTEN })
    expect(notes.join(' ')).toContain('no people on screen and no one speaking')
    expect(prompt).toContain('The same kitten in every moment.')
  })

  it('lets person, "Hands only" or a person photo win, and says where no people goes', () => {
    const described = plan({ person: 'A barista in a green apron', setting: `A cafe. ${KITTEN}` })
    expect(described.prompt).toContain('A barista in a green apron. Same face and clothes in every moment.')
    expect(described.prompt).toContain('Setting: A cafe.')
    expect(described.prompt).not.toMatch(/no people/i)
    expect(described.notes.join(' ')).toMatch(WHERE_TO_PUT_IT)

    for (const template of ['pov', 'texture']) {
      const hands = plan({ template, person: 'Hands only', setting: KITTEN })
      expect(hands.prompt, template).toContain('Only hands show. No face.')
      expect(hands.notes.join(' '), template).toMatch(WHERE_TO_PUT_IT)
    }

    const photo = plan({ personImage: true, setting: KITTEN })
    expect(photo.prompt).toContain('@Image 1 supplies the person’s face and clothes.')
    expect(photo.notes.join(' ')).toMatch(WHERE_TO_PUT_IT)
  })

  it('leaves incidental words about an empty place alone when person says who is on camera', () => {
    const person = 'A barista in a green apron'
    for (const setting of ['A cafe, no people in the background', 'An empty street with no people', 'A quiet street, no people', 'A cafe. No people except the barista.']) {
      const { prompt, notes } = plan({ person, setting })
      expect(prompt, setting).toContain(`Setting: ${setting.replace(/\.$/, '')}.`)
      expect(prompt, setting).toContain(`${person}. Same face and clothes in every moment.`)
      expect(notes.join(' '), setting).not.toMatch(/no people/i)
    }
  })

  it('does not take the person out for an aside about the place or a setting that keeps someone, but says where to put it', () => {
    for (const setting of ['A quiet street, no people', 'A cafe. No people, except the barista.', 'A cafe. No people, just one barista.', 'No people at all. A woman sips tea.', 'No people. The barista is the only character.']) {
      const { prompt, notes } = plan({ setting })
      expect(prompt, setting).toContain('Same face and clothes in every moment.')
      expect(prompt, setting).toContain(`Setting: ${setting}`)
      expect(notes.join(' '), setting).toMatch(WHERE_TO_PUT_IT)
      expect(notes.join(' '), setting).not.toMatch(FOLLOWED)
    }
    for (const setting of ['An empty street with no people', 'No people in the background', 'No people except the barista']) {
      expect(plan({ setting }).prompt, setting).toContain('Same face and clothes in every moment.')
    }
  })

  it('changes nothing for a template with no people of its own, or in an ad', () => {
    expect(plan({ template: 'motion', setting: KITTEN }).prompt).toContain(`Setting: ${KITTEN}`)
    const ad = plan({ mode: 'ad', setting: KITTEN })
    expect(ad.prompt).toContain(`Setting: ${KITTEN}`)
    expect(ad.prompt).toContain('Same face and clothes in every moment.')
    expect(plan({ mode: 'ad', person: KITTEN }).prompt).toContain('Same face and clothes in every moment.')
  })
})
