/**
 * @vitest-environment node
 *
 * ENG-2070 item 7: make_ad opens each ad on a line written in the brand's voice, shows it in the
 * quote, starts exactly that line, never charges twice on a retried yes, and gives a calm brand the
 * calm look in its own colours.
 */
import { describe, expect, it, vi } from 'vitest'
import type { AdHookRequest } from '@/lib/ads/ad-hook-writer'
import { chooseAdBriefs, planAdSet, withBenefitLines, type AdProductFacts } from '@/lib/ads/ads-from-product-link'
import { HOOKS_REWRITTEN, QUOTE_REF_NEEDED, makeAd, type AdVoiceLook, type MakeAdDeps } from '@/lib/mcp/make-ad'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'

const PRODUCT_URL = 'https://www.allbirds.com/products/mens-tree-runners'
const IMAGE = 'https://www.allbirds.com/runner.png'
const WORKSPACE = '33333333-3333-4333-8333-333333333333'
/** plan-ad's generic fallback, which a product-link ad no longer opens on. */
const OLD_FALLBACK = 'Wait, you need to see this.'

const SHOES: AdProductFacts = {
  product: "Men's Tree Runner",
  category: 'footwear',
  imageUrl: IMAGE,
  person: 'A person in a grey sweater',
  pageNote: 'Light sneakers for walking all day.',
}

const CALM_LOOK: AdVoiceLook = {
  voice: { sound: 'Calm, plain and friendly. A little dry.', audience: 'City walkers', avoid: 'No hype, no exclamation marks.' },
  palette: ['#1a1a1a', '#f4f2ee'],
}

type Started = { input: McpVideoStartInput }

function harness(options: {
  facts?: AdProductFacts
  look?: AdVoiceLook | null
  lines?: (string | null)[][]
  claim?: string
  replay?: boolean
  benefits?: string[][]
} = {}) {
  const starts: Started[] = []
  const seenKeys = new Map<string, string>()
  const lines = [...(options.lines ?? [['Most people walk in this completely wrong…']])]
  const writeHooks = vi.fn(async (request: AdHookRequest) => {
    const next = lines.shift() ?? request.slots.map(() => null)
    return {
      hooks: request.slots.map((_slot, index) => next[index] ?? null),
      benefits: request.slots.map((_slot, index) => options.benefits?.[index] ?? []),
    }
  })
  const saveCaptions = vi.fn(async () => {})
  const queueCheck = vi.fn(async () => true)
  const deps: MakeAdDeps = {
    readFacts: vi.fn(async () => ({ ok: true as const, facts: options.facts ?? SHOES })),
    chooseBrand: async () => ({ ok: true, workspaceId: WORKSPACE, name: 'Launch Check' }),
    loadBrand: vi.fn(async () => ({ colours: ['#000000', '#666666', '#3B82F6'], ...(options.claim ? { claim: options.claim } : {}) })),
    loadVoice: vi.fn(async () => (options.look === undefined ? CALM_LOOK : options.look)),
    writeHooks,
    startOne: vi.fn(async (_publisher: string, input: McpVideoStartInput) => {
      starts.push({ input })
      const key = input.idempotencyKey ?? ''
      const prior = seenKeys.get(key)
      if (prior || options.replay) {
        return {
          text: 'This video already started. No new charge.',
          item: { id: prior ?? 'g-old', type: 'video', status: 'processing', title: input.prompt } as never,
          replayed: true,
        }
      }
      const id = `g-${starts.length}`
      seenKeys.set(key, id)
      return { text: 'Video started.', item: { id, type: 'video', status: 'processing', title: input.prompt } as never }
    }),
    saveCaptions,
    saveProductImage: vi.fn(async () => ({ ok: true as const, id: '22222222-2222-4222-8222-222222222222' })),
    saveWorkspace: vi.fn(async () => {}),
    queueCheck,
    autoCheckMode: () => 'check' as const,
  }
  return { deps, starts, writeHooks, saveCaptions, queueCheck }
}

function quoted(text: string): { cents: number; hooks: string[]; quoteRef: string } {
  const cents = /confirmedUsageCents: (\d+)/.exec(text)
  const hooks = /hooks: (\[.*?\])\./.exec(text)
  const ref = /quoteRef: ([0-9a-f]{16})\./.exec(text)
  if (!cents || !hooks || !ref) throw new Error(`no quote in: ${text}`)
  return { cents: Number(cents[1]), hooks: JSON.parse(hooks[1]!) as string[], quoteRef: ref[1]! }
}

describe('make_ad opening line (ENG-2070)', () => {
  it('quotes the written line, and the yes starts that line without writing again', async () => {
    const { deps, starts, writeHooks, saveCaptions } = harness()
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)
    expect(quote.text).toContain('Opening line: "Most people walk in this completely wrong…".')
    const { cents, hooks } = quoted(quote.text)
    expect(hooks).toEqual(['Most people walk in this completely wrong…'])
    expect(quote.text).not.toContain(OLD_FALLBACK)

    // The quote showed no middle lines, so the yes passes none back and nothing is written again.
    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, benefits: [[]] }, deps)
    expect(started.text).toContain('Started 1 ad.')
    expect(writeHooks).toHaveBeenCalledTimes(1)
    expect(starts).toHaveLength(1)
    const [, , beats] = saveCaptions.mock.calls[0] as unknown as [string, string, { text: string }[]]
    expect(beats[0]?.text).toBe('Most people walk in this completely wrong…')
  })

  it('uses the line the person asked for instead, when it passes the checks', async () => {
    const { deps, saveCaptions } = harness()
    const { cents } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks: ['This took me way too long to realize…'] }, deps)
    const [, , beats] = saveCaptions.mock.calls[0] as unknown as [string, string, { text: string }[]]
    expect(beats[0]?.text).toBe('This took me way too long to realize…')
  })

  it('refuses a passed-back line that invents a fact, with a fresh quote and no charge', async () => {
    const { deps, starts } = harness({ lines: [['Unpopular opinion, but…'], ['This looks simple, but it is not…']] })
    const { cents } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    const again = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks: ['I tested this for 30 days'] }, deps)
    expect(again.text).toContain(HOOKS_REWRITTEN)
    expect(quoted(again.text).hooks).toEqual(['This looks simple, but it is not…'])
    expect(starts).toHaveLength(0)
  })

  it('a retried yes reuses the first start, even when the page read words the person differently', async () => {
    const first = harness()
    const { cents, hooks, quoteRef } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, first.deps)).text)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, quoteRef, fromChat: true }, first.deps)
    first.deps.readFacts = vi.fn(async () => ({ ok: true as const, facts: { ...SHOES, person: 'A different person, worded again' } }))
    const retry = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, quoteRef, fromChat: true }, first.deps)
    expect(first.starts).toHaveLength(2)
    expect(first.starts[1]?.input.idempotencyKey).toBe(first.starts[0]?.input.idempotencyKey)
    expect(retry.text).toContain('Already started 1 ad. No new charge.')
    expect(retry.text).not.toContain('This used')
    // The saves are safe to repeat, and run again in case the first attempt stopped before them.
    expect(first.saveCaptions).toHaveBeenCalledTimes(2)
  })

  it('a retry that drops or adds the lines is still the same ad', async () => {
    const { deps, starts } = harness({ lines: [['Unpopular opinion, but…'], ['I learned this the hard way…'], ['This looks simple, but it is not…']] })
    const { cents, hooks, quoteRef } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, quoteRef }, deps)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, quoteRef, hooks }, deps)
    expect(starts[1]?.input.idempotencyKey).toBe(starts[0]?.input.idempotencyKey)
  })

  it('a new quote is a new ad, with its own key', async () => {
    const { deps, starts } = harness({ lines: [['Unpopular opinion, but…'], ['Unpopular opinion, but…']] })
    const one = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    const two = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    expect(two.quoteRef).not.toBe(one.quoteRef)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: one.cents, hooks: one.hooks, quoteRef: one.quoteRef, fromChat: true }, deps)
    const second = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: two.cents, hooks: two.hooks, quoteRef: two.quoteRef, fromChat: true }, deps)
    expect(starts[1]?.input.idempotencyKey).not.toBe(starts[0]?.input.idempotencyKey)
    expect(second.text).toContain('Started 1 ad.')
  })

  it('a chat yes without the quote reference gets a fresh quote and no charge', async () => {
    const { deps, starts } = harness({ lines: [['Unpopular opinion, but…'], ['Unpopular opinion, but…']] })
    const { cents, hooks } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    const again = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, fromChat: true }, deps)
    expect(again.text).toContain(QUOTE_REF_NEEDED)
    expect(quoted(again.text).quoteRef).toMatch(/^[0-9a-f]{16}$/)
    expect(starts).toHaveLength(0)
  })

  it('the plain product line can always be passed back, numbers and all', async () => {
    const serum: AdProductFacts = { ...SHOES, category: 'skincare', product: 'The Ordinary Niacinamide 10% + Zinc 1% Serum for Oily Skin 30ml' }
    const { deps, starts } = harness({ facts: serum, lines: [[null]] })
    const { cents, hooks, quoteRef } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, quoteRef, fromChat: true }, deps)
    expect(started.text).toContain('Started 1 ad.')
    expect(starts).toHaveLength(1)
  })

  it('without lines passed back (an automation), a retry keeps the same key though a new line is written', async () => {
    const { deps, starts } = harness({ lines: [['Unpopular opinion, but…'], ['I learned this the hard way…']] })
    const cents = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, harness().deps)).text).cents
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, idempotencyKey: 'automation-run-1' }, deps)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, idempotencyKey: 'automation-run-1' }, deps)
    expect(starts[1]?.input.idempotencyKey).toBe(starts[0]?.input.idempotencyKey)
  })

  it('ENG-2243: a start refused by the videos-at-once limit is passed back as that, and its retry keeps the key', async () => {
    const { deps, starts } = harness()
    const cents = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, harness().deps)).text).cents
    const busy = vi.mocked(deps.startOne!)
    busy.mockResolvedValueOnce({
      text: 'You already have 2 videos generating. Please wait for one to finish.',
      error: true,
      videoLimit: true,
    })
    const refused = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, idempotencyKey: 'automation-run-1' }, deps)
    expect(refused).toMatchObject({ error: true, videoLimit: true })
    expect(refused.text).toContain('Please wait for one to finish.')
    const retried = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, idempotencyKey: 'automation-run-1' }, deps)
    expect(retried.text).toContain('Started 1 ad.')
    expect(starts).toHaveLength(1)
    expect(busy.mock.calls[1]?.[1].idempotencyKey).toBe(busy.mock.calls[0]?.[1].idempotencyKey)
  })

  it('a line that was not written falls back to the product name, or to the brand claim when there is one', async () => {
    const plain = harness({ lines: [[null]] })
    expect(quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, plain.deps)).text).hooks).toEqual(["Men's Tree Runner."])
    const claimed = harness({ lines: [[null]], claim: 'Made with eucalyptus fibre.' })
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL }, claimed.deps)
    const { cents, hooks } = quoted(quote.text)
    expect(hooks).toEqual(['Made with eucalyptus fibre.'])
    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks }, claimed.deps)
    expect(started.text).toContain('Started 1 ad.')
    const [, , beats] = claimed.saveCaptions.mock.calls[0] as unknown as [string, string, { text: string }[]]
    expect(beats[0]?.text).toBe('Made with eucalyptus fibre.')
  })

  it('writes one line per ad in a set of three', async () => {
    const { deps } = harness({ lines: [['Unpopular opinion, but…', 'I learned this the hard way…', 'This looks simple, but it is not…']] })
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL, count: 3 }, deps)
    expect(quote.text).toContain('Opening lines: 1. "Unpopular opinion, but…" 2. "I learned this the hard way…" 3. "This looks simple, but it is not…".')
  })

  it('a Reel keeps its own plan and writes no line', async () => {
    const { deps, writeHooks } = harness()
    deps.lookupActor = vi.fn(async () => ({ role: 'staff' as const }))
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel' }, deps)
    expect(quote.text).toContain('This Reel would use')
    expect(quote.text).not.toContain('Opening line')
    expect(writeHooks).not.toHaveBeenCalled()
  })
})

describe('make_ad look for a calm brand (ENG-2070)', () => {
  it('a calm voice gets clean-studio, no bold colour, and the colours the check grades', async () => {
    const { deps, starts } = harness()
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)
    expect(quote.text).toContain('Template: reveal.')
    expect(quote.text).toContain('Style: clean-studio.')
    const { cents, hooks } = quoted(quote.text)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks }, deps)
    const prompt = starts[0]?.input.prompt ?? ''
    expect(prompt).not.toMatch(/bold brand colour|bold colour/)
    expect(prompt).toContain('calm backdrop in the brand’s own colour')
    expect(prompt).toContain('#1a1a1a, #f4f2ee')
    expect(prompt).not.toContain('#3B82F6')
  })

  it('a loud voice, or no voice, keeps bold-motion and the kit colours', async () => {
    const loud = harness({ look: { voice: { sound: 'Bold, playful and cheeky.' }, palette: [] } })
    expect((await makeAd('publisher', { productUrl: PRODUCT_URL }, loud.deps)).text).toContain('Style: bold-motion.')
    const none = harness({ look: null })
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL }, none.deps)
    expect(quote.text).toContain('Style: bold-motion.')
    const { cents, hooks } = quoted(quote.text)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks }, none.deps)
    expect(none.starts[0]?.input.prompt).toContain('#000000, #666666, #3B82F6')
  })

  it('a style the person named is kept, calm voice or not', async () => {
    const { deps } = harness()
    expect((await makeAd('publisher', { productUrl: PRODUCT_URL, style: 'bold-motion' }, deps)).text).toContain('Style: bold-motion.')
  })
})

describe('make_ad middle lines (ENG-2132)', () => {
  const PAGE = "Men's Tree Runner. Breathable shoes made with eucalyptus tree fibre. Machine washable."
  const WITH_PAGE: AdProductFacts = { ...SHOES, pageText: PAGE }
  const LINES = [['Made with eucalyptus tree fibre', 'Machine washable']]

  type Beat = { role: string; startSec: number; endSec: number; text: string }
  function beatsOf(saveCaptions: ReturnType<typeof harness>['saveCaptions']): Beat[] {
    return (saveCaptions.mock.calls[0] as unknown as [string, string, Beat[]])[2]
  }

  it('quotes the middle lines, and the yes captions every shot from the hook to the call to action', async () => {
    const { deps, saveCaptions, writeHooks } = harness({ facts: WITH_PAGE, benefits: LINES })
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)
    expect(quote.text).toContain('On-screen lines: "Made with eucalyptus tree fibre", "Machine washable".')
    const { cents, hooks, quoteRef } = quoted(quote.text)
    const benefits = JSON.parse(/benefits: (\[\[.*?\]\])\./.exec(quote.text)![1]!) as string[][]
    expect(benefits).toEqual(LINES)

    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, benefits, quoteRef, fromChat: true }, deps)
    expect(writeHooks).toHaveBeenCalledTimes(1)
    const beats = beatsOf(saveCaptions)
    // The second line covers 7–13 s as one caption, not two that blink at 11 s.
    expect(beats.map((beat) => [beat.startSec, beat.endSec, beat.text])).toEqual([
      [0, 3, 'Most people walk in this completely wrong…'],
      [3, 7, 'Made with eucalyptus tree fibre'],
      [7, 13, 'Machine washable'],
      [13, 15, expect.any(String)],
    ])
    for (let i = 1; i < beats.length; i++) expect(beats[i]!.startSec).toBe(beats[i - 1]!.endSec)
  })

  it('a yes that passes the opening lines but not the middle lines gets none, and writes nothing new', async () => {
    const { deps, saveCaptions, writeHooks } = harness({ facts: WITH_PAGE, benefits: LINES })
    const { cents, hooks, quoteRef } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, quoteRef, fromChat: true }, deps)
    expect(writeHooks).toHaveBeenCalledTimes(1)
    expect(beatsOf(saveCaptions).map((beat) => beat.text)).not.toContain('Made with eucalyptus tree fibre')
  })

  it('refuses a passed-back middle line the page does not support, with a fresh quote and no charge', async () => {
    const { deps, starts } = harness({ facts: WITH_PAGE, benefits: LINES, lines: [['Unpopular opinion, but…'], ['Unpopular opinion, but…']] })
    const { cents, hooks, quoteRef } = quoted((await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)).text)
    const again = await makeAd('publisher', {
      productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, quoteRef, fromChat: true,
      benefits: [['Yours for $98']],
    }, deps)
    expect(again.text).toContain(HOOKS_REWRITTEN)
    expect(starts).toHaveLength(0)
  })

  it('with no middle lines written, the quote says none and the yes passes that back', async () => {
    const { deps, writeHooks } = harness({ facts: WITH_PAGE })
    const quote = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps)
    expect(quote.text).not.toContain('On-screen lines')
    expect(quote.text).toContain('benefits: [[]].')
    const { cents, hooks, quoteRef } = quoted(quote.text)
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, hooks, benefits: [[]], quoteRef, fromChat: true }, deps)
    expect(writeHooks).toHaveBeenCalledTimes(1)
  })

  it('never captions a shot where someone speaks', () => {
    const briefs = chooseAdBriefs({ count: 1, durationSec: 15, facts: { ...WITH_PAGE, category: 'skincare' } })
    if (!Array.isArray(briefs)) throw new Error(briefs.error)
    const planned = planAdSet(briefs)
    if (!planned.ok) throw new Error(planned.error)
    const plan = withBenefitLines(planned.plans[0]!, ['Hydrating, moisturizing primer'])
    for (const beat of plan.beats) {
      if (beat.line?.trim() && beat.job !== 'hook' && beat.job !== 'cta') {
        expect(beat.onScreen ?? '').not.toBe('Hydrating, moisturizing primer')
      }
    }
  })
})
