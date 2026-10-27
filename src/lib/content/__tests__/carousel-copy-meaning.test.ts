/**
 * ENG-890 — the deterministic meaning checks, on the production strings that shipped (27–29 Sept
 * 2026), the owner's own good example, and the cases the PR #1241 review found.
 */
import { describe, expect, it } from 'vitest'

import {
  carouselTopicTexts,
  coverHeadlineFloorWords,
  coverHeadlineStandsAlone,
  extractStoryboardBeats,
  appearsUnquotedIn,
  claimsCarriedBy,
  isOperatorWordsText,
  markOperatorWordFields,
  readOperatorWordFields,
  headlineHasFiniteVerb,
  headlineIsFragmented,
  headlineIsTopicKeywords,
  isCaveatCopy,
  isQuotedInArticle,
  isSingleCardDeck,
  operatorClaimsUnsupported,
  readCarouselCopyMeaning,
  serializeCarouselCopyMeaning,
} from '@/lib/content/carousel-copy-meaning'

describe('coverHeadlineStandsAlone — the owner\'s test for a cover', () => {
  it.each([
    'SA clinch', // n=10, Myco single card
    'Stokes', // 27 Sept, Sonnet era
    'Hasmah dies', // andre-trungphan
    'Papar builds big', // n=16
    'Spoof calls blocked', // n=13
    'Company proceeds', // Aurum n=27 s3
  ])('%s does not stand alone', (headline) => {
    expect(coverHeadlineStandsAlone(headline)).toBe(false)
  })

  it.each([
    'England clear Stokes to play', // the owner's example
    'Malaysia blocked 101 million scam calls in six months', // n=13's plan headline
    'Bavuma and Miller centuries seal ODI series for South Africa', // n=10's plan headline
    "Papar's first five-star hotel to bring 700 jobs by 2027", // n=16's plan headline
    'What changes on Monday morning after you list?', // n=28's hook
    'Rates held at record high',
    'Paramount wins the Warner bid',
  ])('%s stands alone', (headline) => {
    expect(coverHeadlineStandsAlone(headline)).toBe(true)
  })

  it('round 2, finding 1/13 — no grammar test: a storytelling noun phrase stands alone', () => {
    expect(coverHeadlineStandsAlone("The quiet founder behind Malaysia's ice cream empire")).toBe(true)
    expect(coverHeadlineStandsAlone('Big day for Pakistan')).toBe(true)
  })

  it('a clipped fragment does not', () => {
    expect(coverHeadlineStandsAlone('Bavuma and Miller seal the')).toBe(false)
    expect(coverHeadlineStandsAlone('South Africa seal the series…')).toBe(false)
    expect(coverHeadlineStandsAlone('What changed after listing:')).toBe(false)
  })

  it.each([
    ['ms', 'Harga minyak sawit naik ke paras tertinggi'],
    ['ms', 'Pengasas yang membina empayar ais krim'],
    ['fr', 'La BCE maintient ses taux directeurs'],
    ['fr', "Le fondateur discret derrière l'empire de la glace"],
  ])('%s: %s stands alone — never judged by English word lists', (language, headline) => {
    expect(coverHeadlineStandsAlone(headline, { language })).toBe(true)
  })

  it('a Malay cover ending on "dan" is not clipped — only English endings are English', () => {
    expect(coverHeadlineStandsAlone('Bursa Malaysia dan pasaran ACE of', { language: 'ms' })).toBe(true)
  })

  it('zh: counted in characters, not spaces — 8 or more stand alone', () => {
    expect(coverHeadlineStandsAlone('马来西亚央行维持利率不变', { language: 'zh' })).toBe(true)
    expect(coverHeadlineStandsAlone('央行降息', { language: 'zh' })).toBe(false)
    // Script-detected too, when the deck's language is not stated.
    expect(coverHeadlineStandsAlone('马来西亚央行维持利率不变')).toBe(true)
  })
})

describe('headlineIsTopicKeywords (RC3) — the research query painted as the cover', () => {
  // The four prod keyword covers, each identical to its run's protected topic (prod DB, 28–29 Sept).
  const N1 = 'Abdul Jebbar PB Hotpack Dubai entrepreneur journey founding packaging business'
  const N7 = 'AI adoption in marketing workflows, human judgment and strategic skills'
  const N28 = 'Malaysia listed company post IPO ongoing disclosure financial reporting investor relations board governance founder CEO responsibilities'
  const N35 = 'Abuzaid Shaikh founder CEO Bellavierre Real Estate Dubai career journey'

  it.each([N1, N7, N28, N35])('flags %s against its own research query', (cover) => {
    expect(headlineIsTopicKeywords(cover, [cover])).toBe(true)
  })

  it('never flags without a research query to compare against', () => {
    expect(headlineIsTopicKeywords(N28, [])).toBe(false)
  })

  // The review's confirmed false positives: good covers that overlap their article's title.
  it.each([
    ['Malaysia blocked 101 million scam calls', 'Malaysia blocked 101 million scam calls in 2025, MCMC says'],
    ['Myco Sports signs Malaysian striker Faisal Halim', 'Myco Sports signs Malaysian striker Faisal Halim'],
    ['Bavuma, Miller centuries seal South Africa ODI series', 'Bavuma Miller centuries South Africa ODI series'],
    ['South Africa Seal ODI Series as Australia’s Middle Order Struggles Again', 'South Africa Seal ODI Series as Australia’s Middle Order Struggles Again'],
  ])('passes a real headline, even when the query is the same words: %s', (cover, topic) => {
    expect(headlineIsTopicKeywords(cover, [topic])).toBe(false)
  })

  it('a short cover is the stands-alone test\'s job, not this one', () => {
    expect(headlineIsTopicKeywords('Malaysia listed company IPO', ['Malaysia listed company IPO'])).toBe(false)
  })

  it('round 2, finding 1 — on a non-English deck only the query copied verbatim is keywords', () => {
    const topic = 'syarikat tersenarai Bursa Malaysia pelaporan kewangan tadbir urus'
    expect(headlineIsTopicKeywords(topic, [topic], { language: 'ms' })).toBe(true)
    expect(headlineIsTopicKeywords('Syarikat tersenarai perlu melapor setiap suku tahun', [topic], { language: 'ms' })).toBe(false)
    expect(headlineIsTopicKeywords('马来西亚上市公司财务报告', ['马来西亚上市公司财务报告'], { language: 'zh' })).toBe(true)
  })

  it('compares only the research query: the protected topic, else the article\'s search keyword', () => {
    expect(carouselTopicTexts('  the query  ', 'keyword')).toEqual(['the query'])
    expect(carouselTopicTexts(null, 'keyword')).toEqual(['keyword'])
    expect(carouselTopicTexts('', '')).toEqual([])
  })
})

describe('headlineHasFiniteVerb (finding 11) — the nouns keyword strings are made of are not verbs', () => {
  it.each([
    'AI adoption in marketing workflows', // "marketing": an -ing noun
    'Malaysia listed company post IPO reporting', // "listed" before a noun, "post" after a singular noun
    'Dubai entrepreneur journey founding packaging business',
    'Startup funding round investor relations',
  ])('%s has none', (text) => {
    expect(headlineHasFiniteVerb(text)).toBe(false)
  })

  it.each([
    'Malaysia blocked 101 million scam calls',
    'Myco Sports signs Malaysian striker',
    'Bavuma, Miller centuries seal the series',
    'England clear Stokes to play',
    'Maybank announced record profit for the third quarter',
    'Rates held at record high',
    'The bank will cut rates',
  ])('%s has one', (text) => {
    expect(headlineHasFiniteVerb(text)).toBe(true)
  })
})

describe('headlineIsFragmented (RC8)', () => {
  it('flags "Oiltek listed. Now what?" (n=8) and leaves one headline alone', () => {
    expect(headlineIsFragmented('Oiltek listed. Now what?')).toBe(true)
    expect(headlineIsFragmented('Oiltek listed in 2022 and is now building biodiesel plants')).toBe(false)
  })
})

describe('isCaveatCopy (RC5; round 3, finding 11) — only an EXPLICIT reference to OUR research materials', () => {
  it.each([
    'The supplied report does not establish whether company proceeds will create local jobs or expand supply chains.',
    'The supplied excerpt does not specify the date.',
    'The provided sources do not say how many jobs the plant will create.',
    'The available information does not specify the price.',
    'The research does not confirm the launch date.',
    'The sources we were given do not say when the plant opens.',
    'Future revenue is not quantified in the supplied sources.',
    'Whether the deal closes is unclear from the available reports.',
    'The provided article is silent on the buyer.',
    // PR #1266 review, finding 1 — prod 5014be91 slide 6: "the report" was OUR one source (The Edge's
    // IPO Watch), not somebody else's document; a present-tense absence with it as the subject is
    // a caveat (`ourSourceAbsenceClauses`).
    'The report does not establish whether company proceeds will create local jobs or expand supply chains.',
  ])('%s', (text) => {
    expect(isCaveatCopy(text)).toBe(true)
  })

  it.each([
    'Terms of the deal were not disclosed.',
    'The cause of the crash is still unclear, police said',
    'The company statement did not say how many jobs will be cut.',
    'The release does not give a launch date.',
    'The filing does not detail the buyers.',
    // Round 3, finding 11 — someone's audit report, unnamed sources: news. (A bare "the report" as the
    // subject of a present-tense absence is ours since PR #1266 — see the list above.)
    'The report did not say who approved the payments.',
    'The audit report does not say who approved the payments.',
    'Sources did not say when the deal would close.',
    'The sources do not say how many jobs the plant will create.',
    'How the agent got in remains unclear.',
    'The central bank did not raise rates on Thursday.',
    'Oiltek reports three segments across refining and renewables.',
    'South Africa made 365 for nine before dismissing Australia for 333.',
  ])('a reported fact passes: %s', (text) => {
    expect(isCaveatCopy(text)).toBe(false)
  })
})

describe('isQuotedInArticle (RC6, finding 5)', () => {
  const article = 'Butterfield makes beverage ingredients. Its chief executive said: "We will use the money to build a second plant," adding more. The minister called it ‘a turning point for the industry’ on Tuesday. It isn’t over, fans say of the ’90s revival.'

  it('narration is not a quote, even verbatim', () => {
    expect(isQuotedInArticle('Butterfield makes beverage ingredients', article)).toBe(false)
  })

  it('words inside double quotation marks are', () => {
    expect(isQuotedInArticle('We will use the money to build a second plant', article)).toBe(true)
  })

  it('words inside single curly quotes are, and apostrophes never open or close a quote', () => {
    expect(isQuotedInArticle('a turning point for the industry', article)).toBe(true)
    expect(isQuotedInArticle('t over, fans say of the', article)).toBe(false)
  })

  it('round 2, finding 5 — narration is found WITHOUT quotation marks; a quote is not; unknown words are neither', () => {
    expect(appearsUnquotedIn('Butterfield makes beverage ingredients', article)).toBe(true)
    expect(appearsUnquotedIn('We will use the money to build a second plant', article)).toBe(false)
    expect(appearsUnquotedIn('Stokes is fit for the third Test', article)).toBe(false)
  })

  it('a passage in quotation marks in the operator\'s own draft counts too', () => {
    const draft = 'Slide 3: “Listing is the start, not the finish line.”'
    expect(isQuotedInArticle('Listing is the start, not the finish line', article)).toBe(false)
    expect(isQuotedInArticle('Listing is the start, not the finish line', article, draft)).toBe(true)
  })
})

describe('isOperatorWordsText (round 3, finding 2) — five words in a row, or 60% in copied phrases, with three content words', () => {
  const copy = 'Slide 1 — HOOK\n“AI isn’t replacing marketers.\nIt’s replacing marketers who refuse to adapt.”\nOiltek builds refinery plants for palm oil mills across the region.'

  it('five or more consecutive words from the draft', () => {
    expect(isOperatorWordsText('It’s replacing marketers who refuse to adapt', copy)).toBe(true)
    expect(isOperatorWordsText('Here is the thing: it’s replacing marketers who refuse to change.', copy)).toBe(true)
  })

  it('or most of a short field inside phrases copied from it', () => {
    expect(isOperatorWordsText('AI isn’t replacing marketers.', copy)).toBe(true)
    expect(isOperatorWordsText('Oiltek builds refinery plants', copy)).toBe(true)
  })

  it('never a one- or two-word cover, a stock phrase, or a substring of a word', () => {
    expect(isOperatorWordsText('Oiltek', copy)).toBe(false)
    expect(isOperatorWordsText('Oiltek builds', copy)).toBe(false)
    expect(isOperatorWordsText('placing marketers who', copy)).toBe(false)
    expect(isOperatorWordsText('AI accelerates work. Humans decide what matters.', copy)).toBe(false)
    // Three words in a row from the draft, but a small share of a long field and too few content words.
    expect(isOperatorWordsText('Across the region, palm oil prices rose for a third week as buyers returned to the market.', 'Mills across the region are busy.')).toBe(false)
  })

  it('a slide is marked once, field by field; the stored mark is validated on read', () => {
    expect(markOperatorWordFields(
      { headline: 'AI isn’t replacing marketers.', body: 'Budgets moved to video in 2025.', secondaryBody: 'Oiltek builds refinery plants' },
      copy,
    )).toEqual(['headline', 'secondaryBody'])
    expect(markOperatorWordFields({ headline: 'AI isn’t replacing marketers.' }, undefined)).toEqual([])
    expect(readOperatorWordFields(['body', 'caption', 7])).toEqual(['body'])
    expect(readOperatorWordFields('headline')).toEqual([])
  })
})

describe('operatorClaimsUnsupported (finding 12; round 2, finding 6) — read from the DRAFT', () => {
  const draft = 'You\'ve probably driven past three listed companies today.\nOne of them started in 1987 with a single van in Klang.'
  const article = 'Butterfield plans to raise RM72 million on the ACE Market in October.'

  it('names the figures and names in the operator\'s draft that the research does not contain', () => {
    expect(operatorClaimsUnsupported(draft, article)).toEqual(['1987', 'Klang'])
  })

  it('a slide is flagged only for the claims it actually carries', () => {
    const claims = operatorClaimsUnsupported(draft, article)
    expect(claimsCarriedBy('It began in 1987 with one van.', claims)).toEqual(['1987'])
    expect(claimsCarriedBy('Three listed companies, one drive.', claims)).toEqual([])
  })

  it('no draft, no claims', () => {
    expect(operatorClaimsUnsupported(undefined, article)).toEqual([])
  })

  it('round 3, finding 5 — apostrophes are read the same way on both sides; "I\'m" is never a name', () => {
    const research = 'Oiltek’s shares rose 4% after the listing. “I’m proud of the team,” its founder said.'
    expect(operatorClaimsUnsupported("Then Oiltek's shares rose. I'm told the founder was proud.", research)).toEqual([])
    expect(operatorClaimsUnsupported('Then Oiltek’s shares rose. Later I’m sure Maybank will follow.', 'Oiltek shares rose.')).toEqual(['Maybank'])
    expect(claimsCarriedBy('Maybank’s turn is next.', ['Maybank'])).toEqual(['Maybank'])
  })

  it('ENG-1622 — the auxiliary verb opening a quoted question is no name; a name opening a quote still is', () => {
    expect(operatorClaimsUnsupported('The useful question is not, “Does this card give me lounge access?”', 'Lounge access comes with some cards.')).toEqual([])
    expect(operatorClaimsUnsupported('So ask yourself, "Should I pay the fee?" and then, "Did it pay off?"', 'Card fees vary.')).toEqual([])
    expect(operatorClaimsUnsupported('Their pitch was simple, “Maybank pays for the lounge.”', 'Banks pay for lounges.')).toEqual(['Maybank'])
  })

  it('ENG-1651 — an interjection opening a quote is no name; a name later in the quote, or outside it, still counts', () => {
    // Prod 25 Oct (e992a91d): "Okay" was listed as a name to check.
    expect(operatorClaimsUnsupported('You sit down and immediately think, “Okay, maybe this annual fee is doing something.”', 'Lounges come with cards.')).toEqual([])
    expect(operatorClaimsUnsupported('She laughed and said "Honestly, who pays for this?" before boarding.', 'Lounges come with cards.')).toEqual([])
    expect(operatorClaimsUnsupported('He said, ‘Maybe the fee pays off.’', 'Card fees vary.')).toEqual([])
    // A quote opener, then a real name inside the same quote: the name is still caught.
    expect(operatorClaimsUnsupported('She thought, “Okay, Maybank pays for the lounge.”', 'Banks pay for lounges.')).toEqual(['Maybank'])
    expect(operatorClaimsUnsupported('Their pitch was simple, “Pay with Maybank and relax.”', 'Banks pay for lounges.')).toEqual(['Maybank'])
    expect(operatorClaimsUnsupported('They called it “the lounge” at Maybank.', 'Banks pay for lounges.')).toEqual(['Maybank'])
    // Figures and dates in a quote are claims wherever they sit.
    expect(operatorClaimsUnsupported('He said, “300 lounges opened in May.”', 'Lounges opened.')).toEqual(['300', 'May'])
  })

  it('ENG-1651 — an everyday capitalised term ("Wi-Fi") is no name; a real name beside it still is', () => {
    expect(operatorClaimsUnsupported('Then there is the lounge: quieter chairs, food, Wi-Fi, and a TV in the corner.', 'Lounges have chairs.')).toEqual([])
    expect(operatorClaimsUnsupported('The lounge has free Wi-Fi from Maxis.', 'Lounges have chairs.')).toEqual(['Maxis'])
  })
})

describe('floors', () => {
  it('4 words for a cover, 5 for a single card; the plan\'s headline guides meaning, not length', () => {
    expect(coverHeadlineFloorWords({ totalSlides: 5 })).toBe(4)
    expect(coverHeadlineFloorWords({ totalSlides: 2, endCard: true })).toBe(5)
    expect(coverHeadlineFloorWords({ totalSlides: 1 })).toBe(5)
    expect(coverHeadlineFloorWords({ totalSlides: 2, endCard: true, plannedHeadline: 'Bavuma and Miller centuries seal ODI series for South Africa' })).toBe(5)
    expect(isSingleCardDeck({ totalSlides: 2 })).toBe(false)
  })
})

describe('extractStoryboardBeats (RC4, finding 13)', () => {
  it('places each beat by its own slide_number', () => {
    const beats = extractStoryboardBeats({
      graphic_structure: {
        slides_or_sections: [
          { slide_number: 2, section_name: 'The reporting rhythm', headline: 'Quarterly results, every quarter', body_text: 'Bursa wants them within two months.' },
          { slide_number: 1, section_name: 'Hook', headline: 'What changes on Monday morning after you list?' },
          { slide_number: 4, section_name: 'The team' },
        ],
      },
    }, 5)
    expect(beats).toEqual([
      'Hook: What changes on Monday morning after you list?',
      'The reporting rhythm: Quarterly results, every quarter — Bursa wants them within two months.',
      undefined,
      'The team',
    ])
  })

  it('a storyboard planned for more slides lends only the positions the deck has; the rest fall back', () => {
    const sections = Array.from({ length: 7 }, (_, index) => ({ section_name: `Beat ${index + 1}` }))
    expect(extractStoryboardBeats({ graphic_structure: { slides_or_sections: sections } }, 4)).toEqual(['Beat 1', 'Beat 2', 'Beat 3', 'Beat 4'])
  })

  it('an unreadable storyboard gives no beats, never a throw', () => {
    expect(extractStoryboardBeats(null)).toEqual([])
    expect(extractStoryboardBeats({ graphic_structure: { slides_or_sections: 'x' } })).toEqual([])
  })
})

describe('the persisted policy (finding 15)', () => {
  it('round-trips, without the operator\'s draft', () => {
    const stored = serializeCarouselCopyMeaning({ totalSlides: 5, painted: true, plannedHeadline: 'Plan', topicTexts: ['query'], operatorCopy: 'draft', language: 'ms' })
    expect(stored).not.toHaveProperty('operatorCopy')
    expect(readCarouselCopyMeaning(stored, 5)).toEqual({ totalSlides: 5, endCard: false, painted: true, plannedHeadline: 'Plan', topicTexts: ['query'], language: 'ms' })
    expect(readCarouselCopyMeaning({ ...stored, language: 'not a language code!' }, 5)).not.toHaveProperty('language')
  })

  it('is clamped on read — carousel_copy is edited from the browser', () => {
    const read = readCarouselCopyMeaning({ version: 1, painted: 'yes', endCard: true, plannedHeadline: 'x'.repeat(900), topicTexts: [42, 'q', 'r', 's'] }, 1)
    expect(read).toEqual({ totalSlides: 1, endCard: false, painted: false, plannedHeadline: 'x'.repeat(400), topicTexts: ['q', 'r'] })
    expect(readCarouselCopyMeaning({ painted: true }, 5)).toBeUndefined()
    expect(readCarouselCopyMeaning('nope', 5)).toBeUndefined()
  })
})
