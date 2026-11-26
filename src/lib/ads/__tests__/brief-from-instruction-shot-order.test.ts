import { describe, expect, it } from 'vitest'
import { briefFromInstruction, instructionBriefSystemPrompt } from '@/lib/ads/brief-from-instruction'

/**
 * ENG-2345: Vale & Loom's Reel (production 46c6caea) planned the hem first, "Open on the fabric" second, and
 * a shot of hands folding made from a limit. The ticket's wording of the brief.
 */
const VALE_AND_LOOM = 'Instagram only. One 15 second Reel for Vale & Loom. One hem moving on a rail, no model. Side light. '
  + 'Open on the fabric. Hands folding only, or garments on a rail. No prices.'

const briefOf = async (reply: object, instruction: string) => {
  const result = await briefFromInstruction(instruction, { mode: 'reel', call: async () => JSON.stringify(reply) })
  if (!result.ok) throw new Error(result.reason)
  return result.brief
}
const shotsOf = async (shots: string[], instruction = VALE_AND_LOOM) => (await briefOf({ shots }, instruction)).shots

describe('ENG-2345 shots in the order the instruction asks for', () => {
  it('Vale & Loom: the fabric is shot 1 and the hands rule is no shot', async () => {
    expect(await shotsOf(['Hem on a rail', 'Open on the fabric', 'Hands folding'])).toEqual(['The fabric', 'Hem on a rail'])
    expect(await shotsOf(['Hem on a rail', 'The fabric', 'Garments on a rail'])).toEqual(['The fabric', 'Hem on a rail'])
  })

  it('moves the shot the instruction opens on to first when the reply dropped the lead-in', async () => {
    expect(await shotsOf(['One hem moving on a rail', 'The fabric'])).toEqual(['The fabric', 'One hem moving on a rail'])
    expect(await shotsOf(['Hem on a rail', 'Close-up of the fabric'])).toEqual(['Close-up of the fabric', 'Hem on a rail'])
  })

  it('moves the shot to end on to last, and strips "End on" / "Finish on"', async () => {
    const candle = 'Reel for Low Light. Finish on the full ceramic vessel in the room. Show the wick. Start with the light on a mineral surface.'
    expect(await shotsOf(['Full ceramic vessel in the room', 'Show the wick', 'Light on a mineral surface'], candle))
      .toEqual(['Light on a mineral surface', 'Show the wick', 'Full ceramic vessel in the room'])
    expect(await shotsOf(['End on the finished bowl', 'Sift', 'Pour'], 'Sift, pour, whisk.')).toEqual(['Sift', 'Pour', 'The finished bowl'])
    expect(await shotsOf(['Begin with: the empty bowl', 'Whisk'], 'Whisk it.')).toEqual(['The empty bowl', 'Whisk'])
  })

  it('leaves the order alone when the phrase matches no shot, or two shots equally', async () => {
    expect(await shotsOf(['Sift the matcha', 'Pour the water'], 'Open on the hook. Sift, then pour.')).toEqual(['Sift the matcha', 'Pour the water'])
    expect(await shotsOf(['The red scarf', 'The blue scarf'], 'Two scarves. Start with the scarf.')).toEqual(['The red scarf', 'The blue scarf'])
    // Already in order: unchanged (Slow Green).
    expect(await shotsOf(['Sift the matcha', 'Pour the water', 'Whisk', 'The finished bowl'], 'One shot per step: sift, pour, whisk. End on the finished bowl.'))
      .toEqual(['Sift the matcha', 'Pour the water', 'Whisk', 'The finished bowl'])
  })

  it('never reads a send line, a quoted line or a "never open on" as a shot to move', async () => {
    const shots = ['Sift the matcha', 'Save the bowl']
    expect(await shotsOf(shots, 'Sift, then the bowl. End with: Save the bowl.')).toEqual(shots)
    expect(await shotsOf(['Pour it at camp', 'Sift the matcha'], 'Open with "Sift the matcha." Then pour it at camp.')).toEqual(['Pour it at camp', 'Sift the matcha'])
    expect(await shotsOf(['Pour the water', 'The face'], 'Never open on the face. Pour the water.')).toEqual(['Pour the water', 'The face'])
  })

  it('keeps a shot whose words a limit shares with another sentence, or a limit that names shots', async () => {
    expect(await shotsOf(['Hands pour the tea', 'Hands'], 'Hands only. Hands pour the tea. Show the hands close.')).toEqual(['Hands pour the tea', 'Hands'])
    expect(await shotsOf(['The product'], 'Shots: the product only, on marble.')).toEqual(['The product'])
    expect(await shotsOf(['Only the product rotating'], 'Only the product, rotating slowly.')).toEqual(['Only the product rotating'])
  })

  it('review of #2800: an action or object followed by "only" is a shot, not a limit', async () => {
    expect(await shotsOf(['Sift', 'Pour', 'Whisk'], 'Sift, pour and whisk only.')).toEqual(['Sift', 'Pour', 'Whisk'])
    expect(await shotsOf(['Candle on a shelf', 'Wick lit'], 'Candle on a shelf only, no people. Wick lit.')).toEqual(['Candle on a shelf', 'Wick lit'])
    expect(await shotsOf(['Close-up of the label', 'Pour'], 'Close-up of the label only, no price tag. Pour.')).toEqual(['Close-up of the label', 'Pour'])
    expect(await shotsOf(['Pour the oat milk only', 'Bowl'], 'Pour the oat milk only, no cream. Bowl.')).toEqual(['Pour the oat milk only', 'Bowl'])
    // A cast limit is still no shot; one that would leave no shot at all keeps the reply's shots.
    expect(await shotsOf(['Feet and hands', 'Lace the shoe'], 'Feet and hands only. Lace the shoe.')).toEqual(['Lace the shoe'])
    expect(await shotsOf(['Hands'], 'Hands only.')).toEqual(['Hands'])
  })

  it('review of #2800: no false openers', async () => {
    const lid = ['The box on the table', 'Hands lift the lid']
    expect(await shotsOf(lid, 'The box on the table. Open it with both hands, then hands lift the lid.')).toEqual(lid)
    expect(await shotsOf(['Pour the milk', 'The bowl'], 'Pour the milk. Caption: start with the bowl emoji.')).toEqual(['Pour the milk', 'The bowl'])
    const face = ['Pour the water', 'The face']
    for (const instruction of ['Avoid opening on the face. Pour the water.', 'Don\'t ever open on the face. Pour the water.']) {
      expect(await shotsOf(face, instruction), instruction).toEqual(face)
    }
    const logo = ['The bowl', 'The logo']
    for (const instruction of ['Rather than start with the logo, show the bowl.', 'No need to start with the logo. The bowl.']) {
      expect(await shotsOf(logo, instruction), instruction).toEqual(logo)
    }
  })

  it('review of #2800: the place in a shot with a lead-in or a limit is still the setting', async () => {
    expect((await briefOf({ shots: ['Open on the kitchen table', 'Pour'] }, 'Open on the kitchen table. Pour.')).setting).toBe('on the kitchen table')
    const limited = await briefOf({ shots: ['Hands in the kitchen', 'The fabric'] }, 'Hands only, in the kitchen. Open on the fabric.')
    expect(limited.shots).toEqual(['The fabric'])
    expect(limited.setting).toBe('in the kitchen')
  })

  it('review of #2800: a shot to end on survives the six-shot cut, and stemming is even', async () => {
    const seven = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'End on the folded scarf']
    expect(await shotsOf(seven, 'Seven steps.')).toEqual(['One', 'Two', 'Three', 'Four', 'Five', 'The folded scarf'])
    expect(await shotsOf(['Coffee at night', 'Mornings on the porch'], 'Open on the morning light.')).toEqual(['Mornings on the porch', 'Coffee at night'])
  })

  it('tells the model the open-on and end-on rule, and that a limit is not a shot', () => {
    const system = instructionBriefSystemPrompt()
    expect(system).toMatch(/shots: the shots in the order the instruction asks for/)
    expect(system).toMatch(/open on, start with or begin with is the first shot/)
    expect(system).toMatch(/end on or finish on is the last/)
    expect(system).toContain('"Open on the fabric." is the shot "The fabric"')
    expect(system).toContain('"Hands folding only, or garments on a rail"')
    expect(system).toMatch(/never in shots/)
  })
})
