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
    // Review of c8fe6a884: each of these passed. Every one is the only blank in its caption.
    ['Meet {{product_name}}.', '{{product_name}}'],
    ['Meet {{ x }}.', '{{ x }}'],
    ['Meet {product name}.', '{product name}'],
    ['Meet {productName}.', '{productName}'],
    ['This week: [stem_names].', '[stem_names]'],
    ['With [this week’s stems], tied.', '[this week’s stems]'],
    ['With [the stem names].', '[the stem names]'],
    ['With [Stem 1] and [Stem 2].', '[Stem 1]'],
    ['With [stem names.]', '[stem names.]'],
    ['Opens:\nTBD', 'TBD'],
    ['Colour [colour TBC].', '[colour TBC]'],
    ['With [this week’s flowers].', '[this week’s flowers]'],
    ['In [describe the colour].', '[describe the colour]'],
    ['Only [price in RM].', '[price in RM]'],
    ['Meet [name of product].', '[name of product]'],
    ['Beli [nama produk] hari ini.', '[nama produk]'],
    ['Now in <colour>.', '<colour>'],
    ['Find us at [insert address].', '[insert address]'],
    ['Say hi to [your name].', '[your name]'],
    ['Only [your price].', '[your price]'],
    ['Only [product price] or [price].', '[product price]'],
    ['Opens [TBD].', '[TBD]'],
    ['Tap [link here].', '[link here]'],
    ['Insert product name here.', 'Insert product name here'],
  ])('%s', (caption, blank) => {
    expect(captionPlaceholder(caption)).toBe(blank)
  })

  it.each([
    'The Everyday Linen Shirt in Chalk.\n\nSave it or send it to someone.',
    // Production carousels.
    'Listen from [12:57] and again at [14:08] and [00:09].',
    'Sources: [Edoxi, October 5, 2026], [Dima Tools, September 30, 2026]',
    'Dates: TBA. Winter Garden at Al Habtoor Palace is open.',
    'We are not allowed to insert any mitigating factors. This is your insight.',
    '"We told [the government] in May," she said of [the company] and [the] [oil price].',
    'New drop [link in bio]. [sound on] [ad] [paid link]',
    'Read more: [our price](https://example.com)',
    'We <3 Sundays > Mondays. Email <hello@example.com>.',
    'Trim, water, rest […] and repeat [sic]. [1] [2]',
    // Review of c8fe6a884: these were refused.
    '[Swipe for more details]',
    '[Full story here]',
    '[Independence Day] A long weekend.',
    '[New colours] are in.',
    '[Your turn] Tell us below.',
    '[Enter now] [Add to cart] [More details] [Details]',
    // Re-review of d37755693: these were refused.
    '[Size 8]',
    '[Number 1] seller',
    '[Fact 1] Linen creases.',
    '[New flavours]',
    '[3 ingredients]',
    '[Event details]',
    '[Launch day]',
    '[Mother’s Day]',
    '[Trump’s company]',
    '[Harga runtuh]',
    'Venue TBD, doors at 7.',
    '[Price] RM 30 [Date] 5 October',
  ])('not a blank: %s', (caption) => {
    expect(captionPlaceholder(caption)).toBeNull()
  })
})
