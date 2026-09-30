/**
 * ENG-890 follow-up — a caveat slide that names OUR source. Staging piece d82c2c5d (29 Sept, one
 * stored source: uzdaily.uz, "… — UzDaily.uz") shipped two slides and a caption spent on what that
 * source does not provide. The writer called it "UzDaily.uz" and "the account", never "the supplied
 * report", so the meta-source check matched none of them.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  compileCarouselGenerationCopyContracts,
  coverHeadlineIsCaveat,
  evaluateCarouselCopyContract,
  type CarouselGenerationCopyContract,
} from '@/lib/content/carousel-copy-fit'
import {
  CAROUSEL_SOURCE_NAMES_MAX,
  carouselSourceNames,
  caveatClauses,
  coverHeadlineWithoutCaveat,
  isCaveatCopy,
  ourSourceAbsenceClauses,
  readCarouselCopyMeaning,
  serializeCarouselCopyMeaning,
  type CarouselCopyMeaningPolicy,
} from '@/lib/content/carousel-copy-meaning'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { MAX_CITED_SET_SIZE } from '@/lib/content/source-budget'

/** d82c2c5d's one stored source (`content_outputs.sources`), its excerpt aside. */
const UZDAILY_SOURCE = {
  url: 'https://www.uzdaily.uz/en/alex-matrsson-kazakhstan-and-abu-dhabi-are-building-a-strategic-bridge-on-the-sidelines-of-the-18th-brics-summit-in-new-delhi-india/',
  final_url: 'https://www.uzdaily.uz/en/alex-matrsson-kazakhstan-and-abu-dhabi-are-building-a-strategic-bridge-on-the-sidelines-of-the-18th-brics-summit-in-new-delhi-india/',
  title: 'Alex Matrsson: Kazakhstan and Abu Dhabi Are Building a Strategic Bridge on the Sidelines of the 18th BRICS Summit in New Delhi, India — UzDaily.uz',
  source_name: 'uzdaily.uz',
}
/** d82c2c5d's topic text and article title: the story's own words (PR #1266 review, finding 2). */
const D82_STORY = ['UAE business news major operational impact', 'Kazakhstan–UAE Projects Put Operational Delivery in Focus']
const SOURCE_NAMES = carouselSourceNames([UZDAILY_SOURCE], { storyTexts: D82_STORY })

/** What d82c2c5d shipped, verbatim. */
const SLIDE_3_BODY = 'UzDaily.uz provides no project values, completion dates or quantified trade targets. The reported review followed Sheikh Khaled’s visit to Astana, where bilateral documents were signed. Those documents and the project discussions are the reported activity.'
const SLIDE_4_BODY = 'The meeting reviewed project progress. The account documents no gains in production, freight movement, technology deployment or agricultural processing. For UAE businesses, the distinction is between projects discussed and operational activity verified.'
const CAPTION = 'Kazakhstan and Abu Dhabi reviewed investment projects in energy, transport and logistics, IT and agriculture. The account provides no project values, completion dates or quantified trade targets. It documents a progress review, not verified gains in production or trade.'

const D82_DECK = [
  { headline: 'Kazakhstan and Abu Dhabi reviewed investment projects at a September 12 meeting in New Delhi', body: '' },
  { headline: 'Four sectors', body: 'UzDaily.uz reports that the leaders reviewed projects in energy, transport and logistics, information technology, and agriculture. For UAE businesses, the operational significance depends on whether these projects produce capacity and trade activity.' },
  { headline: 'Delivery metrics', body: SLIDE_3_BODY },
  { headline: 'Review versus delivery', body: SLIDE_4_BODY },
] as const

describe('the names our stored sources go by (carouselSourceNames)', () => {
  it('reads d82c2c5d\'s source: its name, its host and its title\'s outlet are one name', () => {
    expect(SOURCE_NAMES).toEqual(['uzdaily.uz'])
  })

  it('keeps a title\'s outlet only when its words spell the host — never a section or an event', () => {
    expect(carouselSourceNames([
      { url: 'https://www.kdnuggets.com/guide', title: 'Anthropic’s Complete Guide to Claude Skills Building - KDnuggets', source_name: 'kdnuggets.com' },
      { url: 'https://www.thestar.com.my/business/x', title: 'Top Glove profit rises | The Star', source_name: 'thestar.com.my' },
      { url: 'https://aws.amazon.com/blogs/x', title: 'How Wipro PARI accelerates PLC code generation | Artificial Intelligence', source_name: 'aws.amazon.com' },
      { url: 'https://deadline.com/2026/09/x', title: 'Director Talk AI: “It’s Important To Get In The Driver’s Seat” – Zurich Summit', source_name: 'deadline.com' },
    ])).toEqual(['kdnuggets.com', 'KDnuggets', 'thestar.com.my', 'The Star', 'aws.amazon.com', 'deadline.com'])
  })

  it('leaves a press release out: its outlet is the company in the story', () => {
    expect(carouselSourceNames([
      { url: 'https://acme.com/news/jobs', title: 'Acme restructures | Acme', source_name: 'acme.com', source_class: 'press_release' },
    ])).toEqual([])
    expect(carouselSourceNames(undefined)).toEqual([])
  })

  it('PR #1266 review, finding 2 — leaves out a name the story itself carries: a company\'s own page is a party', () => {
    const topGlovePage = { url: 'https://www.topglove.com/news/q3-results', title: 'Q3 FY2026 results | Top Glove', source_name: 'topglove.com' }
    const story = ['Top Glove latest quarterly profit and capacity outlook', 'Top Glove FY2026 Results: Profit Growth and Capacity Outlook']
    const probe = 'Top Glove does not specify when the new lines will start.'
    expect(carouselSourceNames([topGlovePage])).toEqual(['topglove.com', 'Top Glove'])
    expect(isCaveatCopy(probe, { sourceNames: carouselSourceNames([topGlovePage]) })).toBe(true)
    const names = carouselSourceNames([topGlovePage], { storyTexts: story })
    expect(names).toEqual(['topglove.com'])
    expect(isCaveatCopy(probe, { sourceNames: names })).toBe(false)
    // Whole words, case aside: "Anthropic" leaves on "anthropic’s new model", never on "Anthropics".
    const anthropicPage = { url: 'https://www.anthropic.com/news/x', title: 'Introducing a model | Anthropic', source_name: 'anthropic.com' }
    expect(carouselSourceNames([anthropicPage], { storyTexts: ['anthropic’s new model'] })).toEqual(['anthropic.com'])
    expect(carouselSourceNames([anthropicPage], { storyTexts: ['Anthropics of the deep'] })).toEqual(['anthropic.com', 'Anthropic'])
    // d82c2c5d's outlet is not in its story's words, so it stays.
    expect(SOURCE_NAMES).toEqual(['uzdaily.uz'])
  })

  it('PR #1266 review, finding 4 — keeps every name of a full cited set', () => {
    const sources = Array.from({ length: MAX_CITED_SET_SIZE }, (_, index) => ({
      url: `https://www.outlet${index}.com/story`,
      final_url: `https://amp.outlet${index}.com/story`,
      title: `A story | Outlet${index} Daily`,
      source_name: `Outlet ${index}`,
    }))
    const names = carouselSourceNames(sources)
    expect(CAROUSEL_SOURCE_NAMES_MAX).toBe(MAX_CITED_SET_SIZE * 4)
    expect(names).toHaveLength(MAX_CITED_SET_SIZE * 4)
    const last = MAX_CITED_SET_SIZE - 1
    expect(names.slice(-4)).toEqual([`Outlet ${last}`, `outlet${last}.com`, `amp.outlet${last}.com`, `Outlet${last} Daily`])
    // …and all of them survive being stored and read back.
    expect(readCarouselCopyMeaning(serializeCarouselCopyMeaning({ totalSlides: 4, sourceNames: names }), 4)?.sourceNames).toEqual(names)
  })
})

describe('what d82c2c5d shipped is a caveat', () => {
  it.each([
    ['slide 3 body — the outlet by name', SLIDE_3_BODY],
    ['slide 4 body — "the account"', SLIDE_4_BODY],
    // The rule only: production never checks the caption (there is no caption repair path).
    ['the caption\'s sentence, read by the rule alone', CAPTION],
  ])('%s', (_label, text) => {
    expect(isCaveatCopy(text, { sourceNames: SOURCE_NAMES })).toBe(true)
  })

  it('the outlet by name needs the run\'s source names: without them it is somebody else\'s outlet', () => {
    expect(isCaveatCopy(SLIDE_3_BODY)).toBe(false)
    expect(isCaveatCopy(SLIDE_3_BODY, { sourceNames: ['reuters.com', 'Reuters'] })).toBe(false)
  })

  it('flags the clause that says it, not its neighbours', () => {
    expect(ourSourceAbsenceClauses(SLIDE_3_BODY, SOURCE_NAMES)).toEqual([0])
    expect(ourSourceAbsenceClauses(SLIDE_4_BODY, SOURCE_NAMES)).toEqual([1])
  })

  it('the deck contract flags slides 3 and 4, and only those', () => {
    const meaning: CarouselCopyMeaningPolicy = { totalSlides: 4, painted: true, language: 'en', sourceNames: SOURCE_NAMES }
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 4, { meaning })
    const flagged = D82_DECK.map((slide, index) => evaluateCarouselCopyContract(
      slideAt(contracts[index], slide.headline, slide.body),
      DEFAULT_CAROUSEL_STYLE_PROFILE,
      [],
      meaning,
    ).reasons.includes('caveat_slide'))
    expect(flagged).toEqual([false, false, true, true])
  })
})

describe('our source, however the writer names it', () => {
  it.each([
    ['its possessive and a document noun', 'UzDaily.uz’s report does not specify completion dates.'],
    ['"the <outlet> interview"', 'The UzDaily.uz interview gives no figures for the projects.'],
    ['a document noun with its adjective', 'The available account does not detail how the participants are using it.'],
    ['a document noun, plural', 'The reports do not give a comparable figure from before its introduction.'],
    ['a predicate joined to the subject (prod 6e833e89)', 'The report describes the features, but gives no evidence of their performance in customer deployments.'],
    ['after a contrast', 'The leaders reviewed four sectors, but the article gives no project values.'],
    ['"the cited reports" (prod 2cd761e6)', 'Concerts are planned. The cited reports don\'t name performers, so you can\'t pick a show date yet.'],
    ['an informational verb, whatever follows', 'The article names no suspects.'],
    // PR #1266 review, finding 1 — the meta verbs prod actually shipped.
    ['prod 5014be91 slide 6 — "does not establish"', 'The report does not establish whether company proceeds will create local jobs or expand supply chains.'],
    ['prod 67437752 slide 6 — "does not attribute"', 'An Atwater-Magnific executive and the director of Gods Don\'t Give Gifts were also part of the reported discussion. The summary does not attribute individual remarks to them.'],
    ['prod 67437752 slide 7 — "does not identify"', 'Deadline\'s account emphasized getting “in the driver’s seat.” The available summary does not identify which participant used that phrase or establish specific tools, applications or boundaries.'],
    ['"does not substantiate"', 'The article does not substantiate the savings claim.'],
    // Found re-measuring with the wider verbs: a plural summary, "identifies no", "the supplied research".
    ['prod 67437752 slide 8 — "the available summaries"', 'The available summaries do not establish endorsed AI practices or any resulting production or financing commitments.'],
    ['prod 4c19a49d slide 4 — "identifies no"', 'The supplied excerpt identifies no AI tools or production stages discussed at the summit.'],
    ['prod 41380754 slide 2 — "the supplied research"', 'DigitalDubai.ai asserts a four-tier UAE AI Act effective March 2026. The supplied research does not substantiate that act as an enacted general law.'],
  ])('%s', (_label, text) => {
    expect(isCaveatCopy(text, { sourceNames: SOURCE_NAMES })).toBe(true)
  })
})

describe('a reported absence stays news (the review rounds\' lookalikes)', () => {
  const ours = [...SOURCE_NAMES, 'gulfnews.com', 'Gulf News', 'anthropic.com', 'Anthropic']
  it.each([
    'Terms of the deal were not disclosed.',
    'The company statement did not say how many jobs will be cut.',
    'Police said the cause is unclear.',
    'Tokayev did not name a figure.',
    // Reuters is not one of our sources, in either tense.
    'Reuters did not say when the talks would resume.',
    'Reuters does not say when the talks will resume.',
    // A possessed report is theirs, in either tense.
    'The ministry\'s report did not specify a timeline.',
    'The ministry\'s report does not specify a timeline.',
    // The past tense narrates a party — even one that is our source (prod research prose, 29 Sept).
    'The State Department provided no immediate comment.',
    'The company reported no change to its revenue guidance.',
    'UzDaily.uz reported no casualties.',
    'The report did not name the companies involved.',
    // A supply verb whose object is a product or an event, not information.
    'Unlike OpenAI’s Code Interpreter, Anthropic does not provide hosted virtual machines.',
    'The coverage does not include flood damage.',
    'Gulf News reports no injuries in the fire.',
    'Anthropic provides no-code tools for small teams.',
    // Our source as the one reporting a fact.
    'UzDaily.uz reports that the leaders reviewed projects in energy, transport and logistics.',
  ])('%s', (text) => {
    expect(isCaveatCopy(text, { sourceNames: ours })).toBe(false)
  })

  describe('PR #1266 review, finding 3 — a no-comma predicate past an embedded clause is somebody else\'s', () => {
    const reuters = ['reuters.com', 'Reuters']
    it.each([
      'Reuters reports that the ministry cut rates and gives no guidance.',
      'The report names the minister who cut rates and gives no reason.',
    ])('%s', (text) => {
      expect(isCaveatCopy(text, { sourceNames: reuters })).toBe(false)
    })

    it('the subject\'s own joined predicate still counts', () => {
      expect(isCaveatCopy('Reuters reports the rate cut and gives no guidance.', { sourceNames: reuters })).toBe(true)
      expect(isCaveatCopy('The report describes the features, but gives no evidence of their performance.', { sourceNames: reuters })).toBe(true)
    })
  })

  describe('PR #1266 review, round 2 — after ", but" the verb is the main subject\'s, whatever the clause before holds', () => {
    it.each([
      ['a complementizer "that" (the d82c2c5d shape)', 'UzDaily.uz reports that the leaders reviewed projects, but gives no project values.'],
      ['"says that"', 'The report says that profits rose, but gives no figures for the quarter.'],
      ['a determiner "that"', 'The account describes that visit, but documents no gains in production.'],
      ['a relative "that"', 'The article describes a plan that would add 500 jobs, but gives no timeline.'],
      ['Reuters\' own gap, when Reuters is ours', 'Reuters reports that the ministry cut rates, but gives no guidance.'],
    ])('%s', (_label, text) => {
      expect(isCaveatCopy(text, { sourceNames: [...SOURCE_NAMES, 'reuters.com', 'Reuters'] })).toBe(true)
    })
  })
})

describe('PR #1266 review, round 2 — a sentence ends after a closing quote only when a new sentence starts', () => {
  it('prod 67437752 slide 7 still splits after “…seat.” and is flagged', () => {
    const text = 'Deadline\'s account emphasized getting “in the driver’s seat.” The available summary does not identify which participant used that phrase.'
    // (…and the relative "which" splits too, as it always has.)
    expect(caveatClauses(text)).toEqual([
      'Deadline\'s account emphasized getting “in the driver’s seat.”',
      'The available summary does not identify',
      'which participant used that phrase.',
    ])
    expect(isCaveatCopy(text, { sourceNames: ['deadline.com'] })).toBe(true)
  })

  it('a quote its speaker follows stays whole, and stays attributed', () => {
    const text = '“Capacity is not actual output!” he said.'
    expect(caveatClauses(text)).toEqual([text])
    expect(isCaveatCopy(text)).toBe(false)
  })
})

describe('the cover (the stricter rule) catches a named-source absence too', () => {
  const meaning: CarouselCopyMeaningPolicy = { totalSlides: 4, painted: true, language: 'en', sourceNames: SOURCE_NAMES }
  const cover = 'Kazakhstan and Abu Dhabi review joint projects, but UzDaily.uz gives no project values'

  it('is a caveat cover, flagged by the contract and routed to the cover repair', () => {
    const [contract] = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 4, { meaning })
    const { reasons } = evaluateCarouselCopyContract(slideAt(contract, cover), DEFAULT_CAROUSEL_STYLE_PROFILE, [], meaning)
    expect(reasons).toContain('caveat_slide')
    expect(coverHeadlineIsCaveat({ headline: cover, position: 1 }, reasons, meaning)).toBe(true)
    // Without the source names the policy carries, the cover is not read as a caveat.
    expect(coverHeadlineIsCaveat({ headline: cover, position: 1 }, reasons, { ...meaning, sourceNames: [] })).toBe(false)
  })

  it('its last resort cuts the named-source clause', () => {
    expect(coverHeadlineWithoutCaveat(cover, meaning)).toBe('Kazakhstan and Abu Dhabi review joint projects')
    expect(coverHeadlineWithoutCaveat('Kazakhstan and Abu Dhabi review joint projects, but the account gives no figures', meaning))
      .toBe('Kazakhstan and Abu Dhabi review joint projects')
  })
})

describe('the plumbing: the policy carries the names to every reader', () => {
  it('stored once by the deck pass and read back by the layered render', () => {
    const stored = serializeCarouselCopyMeaning({ totalSlides: 4, painted: true, language: 'en', sourceNames: SOURCE_NAMES })
    expect(stored.sourceNames).toEqual(['uzdaily.uz'])
    expect(readCarouselCopyMeaning(stored, 4)?.sourceNames).toEqual(['uzdaily.uz'])
  })

  it('an empty list is stored; a deck stored before the names has none, and is told apart', () => {
    expect(serializeCarouselCopyMeaning({ totalSlides: 4, sourceNames: [] }).sourceNames).toEqual([])
    expect(readCarouselCopyMeaning({ version: 1, totalSlides: 4, sourceNames: [] }, 4)?.sourceNames).toEqual([])
    expect(readCarouselCopyMeaning({ version: 1, totalSlides: 4 }, 4)).not.toHaveProperty('sourceNames')
  })

  it('is clamped on read — carousel_copy is edited from the browser', () => {
    const read = readCarouselCopyMeaning({ version: 1, sourceNames: [42, 'ok', ' uzdaily.uz ', 'x'.repeat(200), ...Array(60).fill('name')] }, 4)
    expect(read?.sourceNames?.[0]).toBe('uzdaily.uz')
    expect(read?.sourceNames?.[1]).toBe('x'.repeat(80))
    expect(read?.sourceNames).toHaveLength(CAROUSEL_SOURCE_NAMES_MAX)
  })

  it('the layered render reads the stored names, else the article\'s sources the deck pass read them from', () => {
    const source = readFileSync(join(__dirname, '../render-html-carousel.ts'), 'utf8')
    expect(source).toContain('sourceNames: storedMeaning.sourceNames\n          ?? carouselSourceNames(normalizeSources(news.sources), { storyTexts: [...(storedMeaning.topicTexts ?? []), news.title] }),')
  })

  it('the pipeline builds them from the array it stores as content_outputs.sources', () => {
    const source = readFileSync(join(__dirname, '../../automation/pipeline.ts'), 'utf8')
    expect(source).toContain('sourceNames: carouselSourceNames(provenanceSources, { storyTexts: [...carouselDeckTopicTexts, news?.title] }),')
  })
})

function slideAt(contract: CarouselGenerationCopyContract, headline: string, body = ''): CarouselRenderSlide {
  return {
    position: contract.position,
    kind: contract.kind,
    headline,
    body,
    styleArchetypeId: contract.archetypeId,
    styleArchetypeRole: contract.archetypeRole,
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  }
}
