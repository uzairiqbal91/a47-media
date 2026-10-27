/**
 * ENG-1528 — a piece written from a client idea is never clean: the check only lists for the person
 * who approves it what nothing backs — figures, brand-claim words, and the names / dates the own-copy
 * check found — and with no text it says so.
 */
import { describe, expect, it } from 'vitest'

import { clientIdeaClaims, withoutBrandNames } from '../client-idea-claims'
import { ownCopyUnsupportedClaims } from '../own-copy'

const now = new Date('2026-10-21T00:00:00Z')
const base = { ideaClaims: [] as string[], writtenClaims: [] as string[], supportingResearch: '', confirmedFacts: '', sources: [], now }

describe('clientIdeaClaims', () => {
  it('flags a figure the writer added that no confirmed fact carries, and not one that is confirmed', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'Torchlight employs 42 field engineers. Each lantern costs RM 85 to build.',
      confirmedFacts: '- Torchlight employs 42 field engineers across Sabah and Sarawak.',
    })
    expect(record.status).toBe('flagged')
    expect(record.claims.join(' ')).toMatch(/85/)
    expect(record.claims.join(' ')).not.toMatch(/42/)
  })

  it('ENG-1578 — a script\'s section headings are not claims; a name the body uses, and a dated heading, still are', () => {
    const written = [
      'The Lounge Is the Product',
      '## Spot',
      'Most people walk past the lounge.',
      '## Explain',
      'Jamal Rahman built it for the night shift.',
      '## Joke',
      'Even the coffee clocks in.',
      '## Takeaway in 2027',
      'Come by.',
    ].join('\n')
    const record = clientIdeaClaims({ ...base, written, writtenClaims: ['Spot', 'Explain', 'Joke', 'Takeaway', 'Jamal Rahman', '2027'] })
    expect(record.claims).not.toEqual(expect.arrayContaining(['Spot']))
    expect(record.claims).not.toContain('Explain')
    expect(record.claims).not.toContain('Joke')
    expect(record.claims).not.toContain('Takeaway')
    expect(record.claims).toEqual(expect.arrayContaining(['Jamal Rahman', '2027']))
  })

  it('ENG-1596 — words of a long title-case heading are not claims; the body\'s names, days and times still are (prod 91fe9118)', () => {
    const written = [
      'The airline lounge is the ad',
      '## Spot: The Lounge Took Over the Ad',
      'Picture the lounge at 7:12 on a Tuesday morning, with the Prosecco already poured.',
      '## Explain: The Flight Became the Free Sample',
      'The flight is the free sample and the lounge is the product. One traveller compared the queue to the Eiffel Tower.',
      '## Joke: The Prosecco Industrial Complex',
      'Somewhere between Mecca and the gate, someone is still refilling the Prosecco.',
      '## Takeaway: Price the Product You Are Actually Buying',
      'Price what you are actually buying.',
    ].join('\n')
    const writtenClaims = ['Spot', 'Explain', 'Joke', 'Takeaway', 'Flight', 'Became', 'Free', 'Sample', 'Lounge', 'Took', 'Ad', 'Eiffel', 'Tower', '7:12', 'Mecca', 'Tuesday', 'Prosecco', 'Industrial', 'Complex', 'Product', 'Actually', 'Buying']
    const record = clientIdeaClaims({ ...base, written, writtenClaims })
    expect(record.claims).toEqual(['Eiffel Tower', '7:12', 'Mecca', 'Tuesday', 'Prosecco'])
    expect(record.status).toBe('flagged')
  })

  it('ENG-1596 — a name only ever in title-case headings is not listed (a capital there says nothing); one the body or a sentence-case heading uses stays, and a heading figure stays', () => {
    const headingOnly = ['The Lounge Is the Product', '## Why Khazanah Backed the Lounge', 'The fund put money in.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: headingOnly, writtenClaims: ['Khazanah'] }).claims).toEqual([])
    const inBody = ['The Lounge Is the Product', '## Why Khazanah Backed the Lounge', 'Khazanah put money in.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: inBody, writtenClaims: ['Khazanah'] }).claims).toEqual(['Khazanah'])
    const sentenceCase = ['The Lounge Is the Product', '## Spot: why we backed Khazanah', 'The fund put money in.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: sentenceCase, writtenClaims: ['Spot', 'Khazanah'] }).claims).toEqual(['Khazanah'])
    const figure = ['The Lounge Is the Product', '## The Lounge Opened at 7:12 With 300 Seats', 'Come by.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: figure, writtenClaims: ['7:12'] }).claims).toEqual(expect.arrayContaining(['7:12', '300']))
  })

  it('ENG-1596 — joins two names side by side in the body ("Eiffel Tower"), never words that only meet in a heading', () => {
    const written = ['A trip', '## Eiffel Tower Lounge', 'We met Jamal near the Eiffel Tower. Rahman came later.'].join('\n')
    const record = clientIdeaClaims({ ...base, written, writtenClaims: ['Eiffel', 'Tower', 'Lounge', 'Jamal', 'Rahman'] })
    expect(record.claims).toEqual(['Eiffel Tower', 'Jamal', 'Rahman'])
  })

  it('ENG-1596 (staging 02b1ad27) — the title is a heading too: its words, repeated in a "## Spot:" heading, are not claims', () => {
    const title = 'How We Pick the School'
    const body = '## Spot: How We Pick the School\n\nA child sits down with homework after dark. The question is not which school applied first.\n\nTorchlight uses the LAMP method to decide where a lantern goes.\n\nFirst: Listen. The process begins with the head teacher’s account of the school’s evening study conditions.\n\nSecond: Assess. The team records how many evening study hours are lost.\n\nThird: Map. The nearest charging point is identified. A lantern needs a practical charging arrangement.\n\nOnly then comes Power. The classroom receives a lantern after the first three steps are complete.\n\nTorchlight reached its 1,000th school in 2025.\n\nThe process is not a first-come system. It documents learning time, local conditions and the capacity to keep the lantern in use.'
    const record = clientIdeaClaims({
      ...base,
      written: [title, body].join('\n'),
      writtenClaims: ['1,000th', '2025', 'Pick', 'School', 'LAMP', 'Power'],
      brandNames: ['Torchlight 10'],
    })
    expect(record.claims).toEqual(['1,000th', '2025', 'LAMP', 'Power'])
  })

  it('ENG-1596 (staging d6c9eb60) — a word only in a title-case title is not a claim, as in a title-case heading; plurals of a lower-case word are ordinary', () => {
    const title = 'How Schools Are Selected'
    const body = '## Spot: How We Pick the School\n\nA school gets a lantern after four steps, not one request.\n\nFirst, Torchlight 10 listens to the head teacher. The process begins with the school’s account of its needs.\n\nNext, it assesses how many evening study hours are lost. The focus is study time before equipment arrives.\n\nThen, it maps the nearest charging point. A classroom is not powered until that practical question is documented.\n\nOnly then does Torchlight 10 power the classroom. The lantern is the fourth step, not the first.\n\nTorchlight 10 reached its 1,000th school in 2025. [Figure and date pending human verification.]\n\nThe selection process is not a count of requests. It is four documented steps before a classroom gets light.'
    const record = clientIdeaClaims({
      ...base,
      written: [title, body].join('\n'),
      writtenClaims: ['1,000th', '2025', 'Schools', 'Selected'],
      brandNames: ['Torchlight 10'],
    })
    expect(record.claims).toEqual(['1,000th', '2025'])
    // "Schools" at a sentence start is ordinary when the piece says "school" in lower case (and back).
    expect(clientIdeaClaims({ ...base, written: 'A trip\nSchools wait for light. Each school applies.', writtenClaims: ['Schools'] }).claims).toEqual([])
    expect(clientIdeaClaims({ ...base, written: 'A trip\nCity grants help. Two cities applied.', writtenClaims: ['City'] }).claims).toEqual([])
    expect(clientIdeaClaims({ ...base, written: 'A trip\nBoxes arrive. One box is late.', writtenClaims: ['Boxes'] }).claims).toEqual([])
    // A short word keeps its "s" (review): "Wes" is no plural of "we".
    expect(clientIdeaClaims({ ...base, written: 'A trip\nWes leads the team. Then we visit.', writtenClaims: ['Wes'] }).claims).toEqual(['Wes'])
  })

  it('ENG-1596 — a word only in a title-case title or headings is not listed; a body name used mid-sentence, a figure, a sentence-case title and a sentence on the first line keep theirs', () => {
    const titleOnly = ['Khazanah Backs the Lantern Drive', 'The fund put money in this year.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: titleOnly, writtenClaims: ['Khazanah'] }).claims).toEqual([])
    const titleAndBody = ['Khazanah Backs the Lantern Drive', 'The fund, Khazanah, put money in.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: titleAndBody, writtenClaims: ['Khazanah'] }).claims).toEqual(['Khazanah'])
    const titleFigure = ['Lanterns Reach 300 Schools', 'Come by.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: titleFigure }).claims).toEqual(['300'])
    const noTitle = ['Meet Jamal Rahman.', 'He runs the night class.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: noTitle, writtenClaims: ['Jamal', 'Rahman'] }).claims).toEqual(['Jamal Rahman'])
    const exclaimed = ['Meet Jamal Rahman!', 'He runs the night class.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: exclaimed, writtenClaims: ['Jamal', 'Rahman'] }).claims).toEqual(['Jamal Rahman'])
    const sentenceTitle = ['Why we backed Khazanah', '## Spot: Why We Backed Khazanah', 'The fund put money in.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: sentenceTitle, writtenClaims: ['Khazanah'] }).claims).toEqual(['Khazanah'])
  })

  it('ENG-1596 — a name a title-case heading repeats stays when the body uses it mid-sentence ("Then Will said yes")', () => {
    const written = ['A trip', '## Meet Will at the Door', 'We will see. Then Will said yes.'].join('\n')
    expect(clientIdeaClaims({ ...base, written, writtenClaims: ['Will'] }).claims).toEqual(['Will'])
  })

  it('ENG-1596 (review) — small words in a title-case heading, a short sentence-case heading, a chain, a date and a repeat', () => {
    const smallWords = ['A trip', '## Takeaway: Price the Product You Are Buying from Them', 'Come by.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: smallWords, writtenClaims: ['Takeaway', 'Price', 'Product', 'You', 'Are', 'Buying', 'Them'] }).claims).toEqual([])
    const shortSentenceCase = ['A trip', '## Why we met Khazanah at Dubai', 'Come by.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: shortSentenceCase, writtenClaims: ['Khazanah', 'Dubai'] }).claims).toEqual(['Khazanah', 'Dubai'])
    const chain = ['A trip', 'We saw the Eiffel Tower. Later the Tower Lounge was full.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: chain, writtenClaims: ['Eiffel', 'Tower', 'Lounge'] }).claims).toEqual(['Eiffel Tower', 'Lounge'])
    const date = ['A trip', 'The fund told Reuters Tuesday it would invest.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: date, writtenClaims: ['Reuters', 'Tuesday'] }).claims).toEqual(['Reuters', 'Tuesday'])
    const repeat = ['A trip', 'We met Jamal Rahman.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: repeat, ideaClaims: ['Jamal'], writtenClaims: ['Jamal', 'Rahman'] }).claims).toEqual(['Jamal Rahman'])
  })

  it('flags a brand-claim word ("best") even with no figure', () => {
    const record = clientIdeaClaims({ ...base, written: "Torchlight makes Malaysia's best school lanterns." })
    expect(record.status).toBe('flagged')
  })

  it('keeps the idea\'s claims the piece carries and the written piece\'s own-copy claims (names, dates) on the list', () => {
    const record = clientIdeaClaims({ ...base, written: 'We reached our 1,000th school.', ideaClaims: ['1,000th'], writtenClaims: ['Aminah'] })
    expect(record.claims).toEqual(['1,000th', 'Aminah'])
  })

  it('drops the idea\'s claims the piece left out — its format words are noise (staging 142034af: "60-second")', () => {
    const record = clientIdeaClaims({ ...base, written: 'We start with one school and the teacher.', ideaClaims: ['60-second', 'ENG-1528'] })
    expect(record.claims).toEqual([])
    expect(record.status).toBe('review')
  })

  it('never reads the brand\'s own name as a figure ("Torchlight 10", "Torchlight 10’s")', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'Torchlight 10’s team listens first. Torchlight 10 lights 40 schools a year.',
      brandNames: ['Torchlight 10'],
    })
    expect(record.claims).toEqual(['40'])
  })

  it('nothing found is still a person\'s call, never clean', () => {
    expect(clientIdeaClaims({ ...base, written: 'We start with one school and the teacher.' }).status).toBe('review')
  })

  it('no text is unchecked', () => {
    expect(clientIdeaClaims({ ...base, written: '  ' }).status).toBe('unchecked')
  })
})

describe('clientIdeaClaims — a name that holds the brand\'s (review of the first cut)', () => {
  it('keeps "Torchlight 10 Foundation" from the idea when the piece carries it', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'The Torchlight 10 Foundation pays for the lanterns.',
      ideaClaims: ['Torchlight 10 Foundation', '10’s'],
      brandNames: ['Torchlight 10'],
    })
    expect(record.claims).toEqual(['Torchlight 10 Foundation'])
  })
})

describe('clientIdeaClaims — ordinary words with a capital (staging 8d1451c2)', () => {
  it('drops "Classroom", "Gets", "Power", "Assess", "Map" that the piece or the idea use in lower case, and keeps a real name', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'Before a Classroom Gets Power\nFirst, listen. Next, assess the hours. Then map the charging point and power the classroom. Each school follows Listen, Assess, Map, Power. Aminah leads it.',
      idea: 'How we choose which school gets a lantern.',
      writtenClaims: ['Classroom', 'Gets', 'Power', 'Assess', 'Map', 'Aminah'],
    })
    expect(record.claims).toEqual(['Aminah'])
  })

  it('keeps a month ("May") and a name used mid-sentence ("Will"), whatever lower-case "may" / "will" there is (review)', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'A new lantern\nThe school may open in May. We asked Will, and he will help.',
      writtenClaims: ['May', 'Will'],
    })
    expect(record.claims).toEqual(['May', 'Will'])
  })

  it('never drops a brand-claim word the figure check found, capitalised or not', () => {
    const record = clientIdeaClaims({ ...base, written: 'Best lanterns in Sabah. We make the best lanterns.', writtenClaims: ['Best'] })
    expect(record.status).toBe('flagged')
    expect(record.claims.some((claim) => /best/i.test(claim))).toBe(true)
  })
})

describe('ENG-1651 — the read-aloud script from a saved idea (prod 25 Oct, e992a91d)', () => {
  // The piece's title and body as written, its bold section labels included (the pipeline now takes
  // them out of a read-aloud body; the check must not list them either way).
  const written = [
    'Why Banks Turned Lounges Into the Product',
    'If you have walked through an airport lately, you have probably noticed something weird.',
    '',
    '**The Spot**',
    '',
    'You have the gate area: crowded seats, loud announcements. Then there is the lounge: quieter chairs, food, Wi-Fi, and the vague promise that you are a person with their life together.',
    '',
    '**The Explain**',
    '',
    'A lounge is tangible. You walk through a door, sit down, grab a snack, and immediately think, “Okay, maybe this annual fee is doing something.”',
    '',
    'The useful question is not, "Does this card give me lounge access?"',
    '',
    '**The Joke**',
    '',
    'Honestly, respect. I also enjoy being marketed to through tiny sandwiches.',
    '',
    '**The Takeaway**',
    '',
    'If the answer is no, you may be buying a very expensive place to eat scrambled eggs near Gate B12.',
  ].join('\n')

  it('lists only "Gate B12" — never the section labels, "Okay" opening a quote, or "Wi-Fi"', () => {
    const writtenClaims = ownCopyUnsupportedClaims({ draft: written, supportingResearch: '' }, [])
    const record = clientIdeaClaims({ ...base, written, writtenClaims })
    // A gate number can be a real detail to check, so it stays listed.
    expect(record.claims).toEqual(['Gate', 'B12'])
    expect(record.status).toBe('flagged')
  })

  it('a bold label line is a heading like "## Spot": its words are not claims; the same name in the body still is', () => {
    const labelled = ['A trip', '**Why Khazanah Backed It**', 'The fund put money in.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: labelled, writtenClaims: ['Khazanah'] }).claims).toEqual([])
    const inBody = ['A trip', '**Why Khazanah Backed It**', 'The fund, Khazanah, put money in.'].join('\n')
    expect(clientIdeaClaims({ ...base, written: inBody, writtenClaims: ['Khazanah'] }).claims).toEqual(['Khazanah'])
  })
})

describe('withoutBrandNames', () => {
  it('blanks the whole name and its possessive, ignoring case, and nothing inside another word', () => {
    expect(withoutBrandNames('torchlight 10’s team and Torchlight 100 rivals', ['Torchlight 10'])).toBe('  team and Torchlight 100 rivals')
  })
})
