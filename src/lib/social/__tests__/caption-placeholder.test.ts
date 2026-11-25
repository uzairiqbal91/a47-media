/** ENG-2344: a blank nobody filled in is found; real brackets in real captions are not one. */
import { describe, expect, it } from 'vitest'
import { captionPlaceholder } from '@/lib/social/caption-placeholder'

describe('ENG-2344 captionPlaceholder', () => {
  it.each([
    // Production, Stem & Sunday e9ec6d08.
    ['This week’s stems: [stem names]. Trim the ends.', '[stem names]'],
    // The old writer, on the live Stem & Sunday instruction.
    ['This week’s Sunday Bouquet is filled with [stems].', '[stems]'],
    ['This week’s Sunday Bouquet: [stems not provided].', '[stems not provided]'],
    ['[Anchor phrase] You know the spiral.', '[Anchor phrase]'],
    ['Meet {{product_name}}? No, {product name}.', '{product name}'],
    ['Now in <colour>.', '<colour>'],
    ['Find us at [insert address].', '[insert address]'],
    ['Say hi to [your name].', '[your name]'],
    ['Opens [TBD].', '[TBD]'],
    ['Insert product name here.', 'Insert product name here'],
  ])('%s', (caption, blank) => {
    expect(captionPlaceholder(caption)).toBe(blank)
  })

  it.each([
    'The Everyday Linen Shirt in Chalk.\n\nSave it or send it to someone.',
    'Listen from [12:57] and again at [14:08].',
    'Sources: [Edoxi, October 5, 2026], [Dima Tools, September 30, 2026]',
    '"We told [the government] in May," she said of [the company].',
    'New drop [link in bio]. [sound on] [ad] [paid link]',
    'Read more: [our price](https://example.com)',
    'We <3 Sundays > Mondays. Email <hello@example.com>.',
    'Trim, water, rest […] and repeat [sic].',
  ])('not a blank: %s', (caption) => {
    expect(captionPlaceholder(caption)).toBeNull()
  })
})
