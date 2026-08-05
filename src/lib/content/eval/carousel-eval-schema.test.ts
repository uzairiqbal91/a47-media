import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { parseCarouselEvalCorpus } from './carousel-eval-schema'

const article = {
  id: 'free-ai-subscriptions',
  articleUrl:
    'https://www.thestar.com.my/news/education/2026/07/28/govt-to-offer-free-ai-subscriptions-for-100000-youths-says-pm',
  articleTitle: 'Govt to offer free AI subscriptions for 100,000 youths, says PM',
  articleSummary: 'Malaysia will offer free AI subscriptions to eligible youths.',
}

describe('carousel evaluation corpus', () => {
  it('parses the checked-in five-account pilot fixture', () => {
    const fixture = JSON.parse(
      readFileSync(resolve(process.cwd(), 'tests/fixtures/carousel-eval/pilot.json'), 'utf8'),
    )
    const corpus = parseCarouselEvalCorpus(fixture)

    expect(corpus.accounts).toHaveLength(5)
    expect(
      corpus.accounts.flatMap((account) =>
        account.selectedStyle.status === 'available'
          ? [account.selectedStyle.expectedSlideCount]
          : [],
      ),
    ).toEqual([2, 16, 5, 7])
  })

  it('accepts an available positional style contract', () => {
    const corpus = parseCarouselEvalCorpus({
      version: 1,
      capturedAt: '2026-07-30T09:52:00.000Z',
      captureProvider: 'apify/instagram-profile-scraper',
      accounts: [
        {
          id: 'evolving-ai',
          instagramHandle: 'evolving.ai',
          selectedStyle: {
            status: 'available',
            postUrl: 'https://www.instagram.com/p/DbYMX39AFJn/',
            capturedAt: '2026-07-29T13:12:14.000Z',
            expectedSlideCount: 2,
          },
          cases: [article],
        },
      ],
    })

    expect(corpus.accounts[0].selectedStyle).toMatchObject({
      status: 'available',
      expectedSlideCount: 2,
    })
  })

  it('records a missing recent carousel instead of silently substituting a format', () => {
    const corpus = parseCarouselEvalCorpus({
      version: 1,
      capturedAt: '2026-07-30T09:52:00.000Z',
      captureProvider: 'apify/instagram-profile-scraper',
      accounts: [
        {
          id: 'interesting-engineering',
          instagramHandle: 'interestingengineering',
          selectedStyle: {
            status: 'unavailable',
            reasonCode: 'no_recent_carousel',
            inspectedPostCount: 12,
          },
          cases: [article],
        },
      ],
    })

    expect(corpus.accounts[0].selectedStyle).toEqual({
      status: 'unavailable',
      reasonCode: 'no_recent_carousel',
      inspectedPostCount: 12,
    })
  })

  it('rejects a zero-slide available style', () => {
    expect(() =>
      parseCarouselEvalCorpus({
        version: 1,
        capturedAt: '2026-07-30T09:52:00.000Z',
        captureProvider: 'apify/instagram-profile-scraper',
        accounts: [
          {
            id: 'broken',
            instagramHandle: 'broken',
            selectedStyle: {
              status: 'available',
              postUrl: 'https://www.instagram.com/p/example/',
              capturedAt: '2026-07-30T09:52:00.000Z',
              expectedSlideCount: 0,
            },
            cases: [article],
          },
        ],
      }),
    ).toThrow()
  })
})
