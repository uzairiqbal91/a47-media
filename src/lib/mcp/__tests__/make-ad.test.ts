/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import { AD_NEVER_PROMPT } from '@/lib/ads/ad-never-list'
import { AD_RATIO } from '@/lib/ads/ad-templates'
import {
  adLookFor,
  chargeInputsForAdSet,
  chooseAdBriefs,
  factsFromUgcBrief,
  inferProductAdCategory,
  planAdSet,
  productCategoryCorpus,
  quoteAdPlans,
  requoteChargeInput,
  resolveMakeAdRequest,
  withBrandColours,
  withProductAnchor,
  type AdProductFacts,
} from '@/lib/ads/ads-from-product-link'
import { AD_PRODUCT_LABEL_RULE, AD_VIDEO_MODEL, AD_VIDEO_RESOLUTION } from '@/lib/ads/plan-ad'
import type { UgcAdBrief } from '@/lib/ai/ugc-ad-brief'
import { makeAd, OFFER_NOT_QUOTED, QUOTE_REF_NEEDED, type MakeAdDeps } from '@/lib/mcp/make-ad'
import { REEL_MODE_STAFF_ONLY } from '@/lib/mcp/reel-mode'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { prepareMcpVideoQuote } from '@/lib/mcp/video-quote'

const PRODUCT_IMAGE = 'https://www.allbirds.com/cedar.jpg'
const PRODUCT_IMAGE_ID = '22222222-2222-4222-8222-222222222222'

const FACTS: AdProductFacts = {
  product: 'Cedar soap',
  imageUrl: PRODUCT_IMAGE,
  problem: 'dry hands after washing',
  hook: 'Look at this bar.',
  offer: 'A free tin this week.',
  person: 'A person in a grey sweater',
}

const STYLE_SET = '11111111-1111-4111-8111-111111111111'
const CLAIM = 'Nothing but cedar and oil.'
const COLOURS = ['#112233']
const PRODUCT_URL = 'https://shop.example/cedar-soap'

function planned(count: 1 | 3, durationSec = 15) {
  const briefs = chooseAdBriefs({
    count,
    durationSec,
    facts: FACTS,
    styleSetId: STYLE_SET,
    claim: CLAIM,
  })
  if (!Array.isArray(briefs)) throw new Error(briefs.error)
  const result = planAdSet(briefs)
  if (!result.ok) throw new Error(result.error)
  return result.plans.map((plan) => withBrandColours(plan, COLOURS))
}

function centsFrom(text: string): number {
  const match = /confirmedUsageCents: (\d+)/.exec(text)
  if (!match) throw new Error(`no quote in: ${text}`)
  return Number(match[1])
}

/** No brand workspace: the caller's own brand, as before ENG-2071. */
const personalBrand: NonNullable<MakeAdDeps['chooseBrand']> = async () => ({ ok: true, workspaceId: null, name: null })

function deps(startOne: MakeAdDeps['startOne'], saveCaptions: MakeAdDeps['saveCaptions'] = vi.fn(async () => {})): MakeAdDeps {
  return {
    readFacts: vi.fn(async () => ({ ok: true as const, facts: FACTS })),
    chooseBrand: personalBrand,
    loadBrand: vi.fn(async () => ({ styleSetId: STYLE_SET, colours: COLOURS, claim: CLAIM })),
    startOne,
    saveCaptions,
    saveProductImage: vi.fn(async () => ({ ok: true as const, id: PRODUCT_IMAGE_ID })),
    queueCheck: vi.fn(async () => true),
    autoCheckMode: () => 'check' as const,
    // ENG-2070: no voice and no written line, so these tests keep the brand claim as the opening.
    loadVoice: vi.fn(async () => null),
    writeHooks: vi.fn(async (request) => ({ hooks: request.slots.map(() => null), benefits: request.slots.map(() => []) })),
    // ENG-2359: an automation Reel's line writer calls a model when OPENROUTER_API_KEY is set. Written lines
    // would replace the template's, so these tests write none, with or without a key.
    writeReelLines: vi.fn(async () => ({})),
  }
}

describe('make_ad defaults and the three-ad option', () => {
  it('defaults to one Seedance ad, 9:16, 15 seconds', () => {
    expect(resolveMakeAdRequest({})).toEqual({ ok: true, count: 1, durationSec: 15 })
    const [plan] = planned(1)
    expect(plan?.startVideo).toMatchObject({
      model: AD_VIDEO_MODEL,
      duration: 15,
      ratio: AD_RATIO,
      resolution: AD_VIDEO_RESOLUTION,
    })
    expect(plan?.template.id).toBe('talking-head')
    expect(plan?.captionLook.styleSetId).toBe(STYLE_SET)
    expect(plan?.prompt).toContain('#112233')
  })

  it('plans three different ads when asked, at the chosen length', () => {
    expect(resolveMakeAdRequest({ count: 3, durationSec: 12 })).toEqual({ ok: true, count: 3, durationSec: 12 })
    expect(resolveMakeAdRequest({ count: 2 })).toEqual({
      ok: false,
      ask: 'Pick one ad or three. One is the usual choice.',
    })
    const plans = planned(3, 12)
    expect(plans.map((plan) => plan.template.id)).toEqual(['talking-head', 'problem', 'reveal'])
    expect(new Set(plans.map((plan) => plan.template.id)).size).toBe(3)
    for (const plan of plans) {
      expect(plan.durationSec).toBe(12)
      expect(plan.startVideo).toMatchObject({
        model: 'seedance-2-5',
        duration: 12,
        ratio: '9:16',
      })
    }
  })
})

describe('make_ad quote and confirmation', () => {
  it('charges each ad the amount quoted for it, and the shares add up to the set', () => {
    const plans = planned(3, 15)
    const quote = quoteAdPlans(plans)
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    expect(quote.jobs).toHaveLength(3)
    expect(quote.usageCents).toBe(quote.jobs.reduce((sum, job) => sum + job.usageCents, 0))

    const missing = chargeInputsForAdSet(quote, undefined, 'make-ad.test')
    const stale = chargeInputsForAdSet(quote, quote.usageCents - 1, 'make-ad.test')
    expect(missing.ready).toBe(false)
    expect(stale.ready).toBe(false)
    if (missing.ready || stale.ready) return
    expect(missing.text).toContain(`confirmedUsageCents: ${quote.usageCents}`)
    expect(missing.text).toContain('Nothing is posted')

    const ready = chargeInputsForAdSet(quote, quote.usageCents, 'make-ad.test')
    expect(ready.ready).toBe(true)
    if (!ready.ready) return
    let charged = 0
    ready.inputs.forEach((input: McpVideoStartInput, index) => {
      const again = requoteChargeInput(input)
      expect(again.ok).toBe(true)
      if (!again.ok) return
      expect(again.usageCents).toBe(input.confirmedUsageCents)
      expect(again.usageCents).toBe(quote.jobs[index]?.usageCents)
      expect(input.idempotencyKey).toBe(`make-ad.test:${index + 1}`)
      charged += input.confirmedUsageCents ?? 0
    })
    expect(charged).toBe(quote.usageCents)

    const withImage = prepareMcpVideoQuote(ready.inputs[0] as McpVideoStartInput, {
      references: [{
        type: 'image',
        url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/publisher/uploads/product.jpg',
        role: 'reference_image',
        fileName: 'product.jpg',
      }],
    })
    expect(withImage.ok).toBe(true)
    if (!withImage.ok) return
    expect(withImage.usageCents).toBe(ready.inputs[0]?.confirmedUsageCents)
  })

  it('ENG-2470: only our own server option (never tool input) starts the video with a47Pays', async () => {
    const startOne = vi.fn(async (_publisherId: string, _input: McpVideoStartInput, _extra?: Record<string, unknown>) => ({
      text: 'started',
      item: { id: '00000000-0000-4000-8000-000000000001', type: 'video' as const, status: 'processing', title: 'Cedar soap' },
    }))
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps(startOne))
    const cents = centsFrom(quoted.text ?? '')
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, a47Pays: true } as never, deps(startOne))
    expect(startOne.mock.calls[0]?.[2]).toBeUndefined()
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents, idempotencyKey: 'a47-key' }, deps(startOne), { a47Pays: true, a47PaysWorkspaceId: 'ws-1' })
    expect(startOne.mock.calls[1]?.[2]).toEqual({ a47Pays: true, a47PaysWorkspaceId: 'ws-1' })
  })

  it('does not start until the quoted cents come back, then starts the set into the library', async () => {
    const startOne = vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: {
        id: `00000000-0000-4000-8000-00000000000${input.idempotencyKey?.slice(-1) ?? '1'}`,
        type: 'video' as const,
        status: 'processing',
        title: 'Cedar soap',
      },
    }))
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps(startOne))
    expect(quoted.error).toBeUndefined() // ENG-2120: a quote is a normal answer
    expect(quoted.text).toMatch(/This ad would use/)
    expect(startOne).not.toHaveBeenCalled()

    const cents = centsFrom(quoted.text ?? '')
    const wrong = await makeAd('publisher', {
      productUrl: PRODUCT_URL,
      confirmedUsageCents: cents - 1,
    }, deps(startOne))
    expect(wrong.error).toBeUndefined() // ENG-2120: a fresh quote, not an error
    expect(startOne).not.toHaveBeenCalled()

    const saveCaptions = vi.fn(async (_publisherId: string, _id: string, _beats: { role: string; text: string }[]) => {})
    const started = await makeAd('publisher', {
      productUrl: PRODUCT_URL,
      confirmedUsageCents: cents,
    }, deps(startOne, saveCaptions))
    expect(started.error).toBeUndefined()
    expect(started.text).toContain('Saved to your library')
    expect(started.text).toContain('Nothing was posted')
    expect(started.text).toContain('This used')
    expect(startOne).toHaveBeenCalledTimes(1)
    const beats = saveCaptions.mock.calls[0]?.[2] ?? []
    // ENG-2007 part 2: the end card gets the product and offer from the same brief.
    expect((saveCaptions.mock.calls[0] as unknown[])[4]).toEqual({ product: 'Cedar soap', offer: 'A free tin this week.' })
    expect((saveCaptions.mock.calls[0] as unknown[])[5]).toBe(false)
    expect(beats.length).toBeGreaterThan(0)
    expect(beats.every((beat) => beat.text.trim().length > 0)).toBe(true)
    expect(beats.some((beat) => beat.role === 'hook' && beat.text.includes(CLAIM))).toBe(true)
    const input = startOne.mock.calls[0]?.[1]
    expect(input?.confirmedUsageCents).toBe(cents)
    expect(input?.model).toBe('seedance-2-5')
    expect(input?.ratio).toBe('9:16')
    expect(input?.duration).toBe(15)
    expect(input?.prompt).toContain(AD_PRODUCT_LABEL_RULE)
    expect(input?.references).toEqual([{ id: PRODUCT_IMAGE_ID, role: 'reference_image' }])
    // ENG-2268: the shared never list goes as the video's negative prompt, and the price is unchanged.
    expect(input?.negativePrompt).toBe(AD_NEVER_PROMPT)
    const again = requoteChargeInput(input as McpVideoStartInput)
    expect(again.ok && again.usageCents).toBe(cents)
    const { negativePrompt: _never, ...withoutNever } = input as McpVideoStartInput
    const bare = requoteChargeInput(withoutNever)
    expect(bare.ok && bare.usageCents).toBe(cents)
  })

  it('starts three ads only after one confirmation, and the charges add up to that quote', async () => {
    const startOne = vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: {
        id: `00000000-0000-4000-8000-00000000000${input.idempotencyKey?.slice(-1) ?? '1'}`,
        type: 'video' as const,
        status: 'processing',
        title: 'Cedar soap',
      },
    }))
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, count: 3, durationSec: 12 }, deps(startOne))
    expect(quoted.error).toBeUndefined()
    expect(quoted.text).toContain('These 3 ads would use')
    expect(startOne).not.toHaveBeenCalled()

    const cents = centsFrom(quoted.text ?? '')
    const started = await makeAd('publisher', {
      productUrl: PRODUCT_URL,
      count: 3,
      durationSec: 12,
      confirmedUsageCents: cents,
    }, deps(startOne))
    expect(started.error).toBeUndefined()
    expect(started.text).toContain('Started 3 ads')
    expect(started.text).toContain('Nothing was posted')
    expect(startOne).toHaveBeenCalledTimes(3)
    const charged = startOne.mock.calls.reduce((sum, call) => sum + (call[1].confirmedUsageCents ?? 0), 0)
    expect(charged).toBe(cents)
    const templates = startOne.mock.calls.map((call) => call[1].prompt)
    expect(new Set(templates).size).toBe(3)
  })

  it('asks for one or three and does not read the link when the count is neither', async () => {
    const readFacts = vi.fn()
    const startOne = vi.fn()
    const asked = await makeAd('publisher', { productUrl: PRODUCT_URL, count: 2 }, {
      readFacts,
      chooseBrand: personalBrand,
      loadBrand: vi.fn(async () => null),
      startOne,
    })
    expect(asked.error).toBeUndefined() // ENG-2120: a question, not an error
    expect(asked.text).toContain('Pick one ad or three')
    expect(readFacts).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()
  })

  it('refuses before quoting when the product image is on a private address', async () => {
    const startOne = vi.fn()
    const refused = await makeAd('publisher', { productUrl: PRODUCT_URL }, {
      readFacts: vi.fn(async () => ({
        ok: true as const,
        facts: { product: 'Cedar soap', imageUrl: 'http://169.254.169.254/latest/meta-data' },
      })),
      chooseBrand: personalBrand,
      loadBrand: vi.fn(async () => null),
      startOne,
    })
    expect(refused.error).toBe(true)
    expect(refused.text).toContain('no product image')
    expect(refused.text).not.toContain('confirmedUsageCents')
    expect(startOne).not.toHaveBeenCalled()
  })

  it('refuses before quoting when the page had no product image', async () => {
    const startOne = vi.fn()
    const saveProductImage = vi.fn()
    const refused = await makeAd('publisher', { productUrl: PRODUCT_URL }, {
      readFacts: vi.fn(async () => ({ ok: true as const, facts: { product: 'Cedar soap' } })),
      chooseBrand: personalBrand,
      loadBrand: vi.fn(async () => null),
      startOne,
      saveProductImage,
    })
    expect(refused.error).toBe(true)
    expect(refused.text).toContain('no product image')
    expect(refused.text).not.toContain('confirmedUsageCents')
    expect(startOne).not.toHaveBeenCalled()
    expect(saveProductImage).not.toHaveBeenCalled()
  })

  it('uses a passed template and style instead of the category default', async () => {
    const startOne = vi.fn()
    const quoted = await makeAd('publisher', {
      productUrl: 'https://www.allbirds.com/products/mens-tree-runners',
      template: 'motion',
      style: 'bold-motion',
    }, {
      readFacts: vi.fn(async () => ({
        ok: true as const,
        facts: { product: "Men's Tree Runners", category: 'footwear' as const, imageUrl: 'https://www.allbirds.com/runners.jpg' },
      })),
      chooseBrand: personalBrand,
      loadBrand: vi.fn(async () => null),
      startOne,
    })
    expect(quoted.text).toContain('Template: motion.')
    expect(quoted.text).toContain('Style: bold-motion.')
    expect(quoted.text).toContain("Men's Tree Runners")
    expect(startOne).not.toHaveBeenCalled()
  })
})

describe('make_ad does not carry one product into the next', () => {
  it('keeps each call on its own product text and reference image', async () => {
    const shoes = {
      product: "Men's Tree Runners",
      category: 'footwear' as const,
      imageUrl: 'https://www.allbirds.com/tree-runners.jpg',
    }
    const serum = {
      product: 'Futuredew',
      category: 'beauty' as const,
      imageUrl: 'https://www.glossier.com/futuredew.jpg',
    }
    const shoeId = '33333333-3333-4333-8333-333333333333'
    const serumId = '44444444-4444-4444-8444-444444444444'
    const pages = [shoes, serum]
    let cursor = 0
    const startOne = vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: {
        id: `55555555-5555-4555-8555-55555555555${input.idempotencyKey?.slice(-1) ?? '1'}`,
        type: 'video' as const,
        status: 'processing',
        title: input.prompt,
      },
    }))
    const saveProductImage = vi.fn(async (_publisherId: string, imageUrl: string) => ({
      ok: true as const,
      id: imageUrl.includes('tree-runners') ? shoeId : serumId,
    }))
    const readFacts = vi.fn(async () => ({ ok: true as const, facts: pages[cursor++] ?? serum }))
    const shared: MakeAdDeps = {
      readFacts,
      chooseBrand: personalBrand,
      loadBrand: vi.fn(async () => null),
      startOne,
      saveProductImage,
      queueCheck: vi.fn(async () => true),
    }

    const first = await makeAd('publisher', { productUrl: 'https://www.allbirds.com/products/mens-tree-runners' }, shared)
    const second = await makeAd('publisher', { productUrl: 'https://www.glossier.com/products/futuredew' }, shared)
    expect(first.text).toContain("Men's Tree Runners")
    expect(first.text).toContain('https://www.allbirds.com/tree-runners.jpg')
    expect(first.text).toContain('Template: reveal.')
    expect(first.text).toContain('Category: footwear.')
    expect(first.text).not.toContain('Futuredew')
    expect(first.text).not.toContain('futuredew.jpg')
    expect(second.text).toContain('Futuredew')
    expect(second.text).toContain('https://www.glossier.com/futuredew.jpg')
    expect(second.text).toContain('Template: talking-head.')
    expect(second.text).toContain('Category: beauty.')
    expect(second.text).not.toContain('Tree Runners')
    expect(second.text).not.toContain('tree-runners.jpg')
    expect(saveProductImage).not.toHaveBeenCalled()

    cursor = 0
    const firstCents = centsFrom(first.text ?? '')
    const secondCents = centsFrom(second.text ?? '')
    await makeAd('publisher', {
      productUrl: 'https://www.allbirds.com/products/mens-tree-runners',
      confirmedUsageCents: firstCents,
    }, shared)
    await makeAd('publisher', {
      productUrl: 'https://www.glossier.com/products/futuredew',
      confirmedUsageCents: secondCents,
    }, shared)

    const [shoeCall, serumCall] = startOne.mock.calls
    expect(shoeCall?.[1].prompt).toContain("Men's Tree Runners")
    expect(shoeCall?.[1].prompt).toContain('Category: footwear.')
    expect(shoeCall?.[1].prompt).not.toContain('Futuredew')
    expect(shoeCall?.[1].references).toEqual([{ id: shoeId, role: 'reference_image' }])
    expect(serumCall?.[1].prompt).toContain('Futuredew')
    expect(serumCall?.[1].prompt).toContain('Category: beauty.')
    expect(serumCall?.[1].prompt).not.toContain('Tree Runners')
    expect(serumCall?.[1].references).toEqual([{ id: serumId, role: 'reference_image' }])
    expect(shoeCall?.[1].references?.[0]?.id).not.toBe(serumCall?.[1].references?.[0]?.id)
    expect(saveProductImage.mock.calls.map((call) => call[1])).toEqual([shoes.imageUrl, serum.imageUrl])
  })
})

describe('make_ad retry key', () => {
  async function startedKey(extra: { template?: string; style?: string; durationSec?: number; idempotencyKey?: string }): Promise<string> {
    const startOne = vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: {
        id: '55555555-5555-4555-8555-555555555551',
        type: 'video' as const,
        status: 'processing' as const,
        title: input.prompt,
      },
    }))
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, ...extra }, deps(startOne))
    const started = await makeAd('publisher', {
      productUrl: PRODUCT_URL,
      ...extra,
      confirmedUsageCents: centsFrom(quoted.text ?? ''),
    }, deps(startOne))
    expect(started.error).toBeUndefined()
    const key = startOne.mock.calls[0]?.[1].idempotencyKey
    if (!key) throw new Error('no retry key')
    return key
  }

  it('changes the key when the template or style changes, including a client key', async () => {
    const reveal = await startedKey({ template: 'reveal', style: 'bold-motion' })
    const talking = await startedKey({ template: 'talking-head', style: 'phone-ugc' })
    const otherStyle = await startedKey({ template: 'reveal', style: 'clean-studio' })
    const shorter = await startedKey({ template: 'reveal', style: 'bold-motion', durationSec: 8 })
    expect(reveal.startsWith('make-ad.')).toBe(true)
    expect(reveal).not.toBe(talking)
    expect(reveal).not.toBe(otherStyle)
    expect(reveal).not.toBe(shorter)

    const clientReveal = await startedKey({ template: 'reveal', style: 'bold-motion', idempotencyKey: 'same-client-key' })
    const clientTalking = await startedKey({ template: 'talking-head', style: 'phone-ugc', idempotencyKey: 'same-client-key' })
    expect(clientReveal.startsWith('same-client-key.')).toBe(true)
    expect(clientTalking.startsWith('same-client-key.')).toBe(true)
    expect(clientReveal).not.toBe(clientTalking)
  })
})

describe('ad category defaults', () => {
  it('maps footwear and apparel to reveal, and skincare and beauty to talking head', () => {
    expect(inferProductAdCategory("Men's Tree Runners https://www.allbirds.com/products/mens-tree-runners")).toBe('footwear')
    expect(inferProductAdCategory('Samba OG Shoes')).toBe('footwear')
    expect(inferProductAdCategory('linen shirt')).toBe('apparel')
    expect(inferProductAdCategory('daily serum')).toBe('skincare')
    expect(inferProductAdCategory('Futuredew serum')).toBe('skincare')
    expect(inferProductAdCategory('soft glam makeup')).toBe('beauty')
    expect(inferProductAdCategory('Vanilla essence coffee beans')).toBeNull()
    expect(inferProductAdCategory('Snail mucin essence')).toBe('skincare')
    expect(inferProductAdCategory(productCategoryCorpus({
      title: 'Canvas tote bag',
      pageUrl: 'https://www.sephora.com/product/canvas-tote',
    }))).toBeNull()
    expect(inferProductAdCategory(productCategoryCorpus({
      title: 'Futuredew',
      pageUrl: 'https://www.glossier.com/products/futuredew',
    }))).toBeNull()
    expect(inferProductAdCategory(productCategoryCorpus({
      title: 'Futuredew',
      meta: 'Oil serum hybrid for dewy skin.',
      pageUrl: 'https://www.glossier.com/products/futuredew',
    }))).toBe('skincare')
    const spoken = factsFromUgcBrief({
      productName: 'Glossier Futuredew',
      reason: 'I just want my skin to look good',
      personCard: 'A person with bare skin',
      slices: [{ line: 'My morning routine takes forever.' }],
      character: { note: 'I just want my skin to look good' },
    } as UgcAdBrief)
    expect(spoken?.hook).toBeUndefined()
    expect(spoken?.problem).toBeUndefined()
    expect(spoken?.product).toBe('Glossier Futuredew')
    expect(adLookFor({ category: 'footwear' })).toMatchObject({ template: 'reveal', style: 'bold-motion' })
    expect(adLookFor({ category: 'apparel' })).toMatchObject({ template: 'reveal', style: 'bold-motion' })
    expect(adLookFor({ category: 'skincare' })).toMatchObject({ template: 'talking-head', style: 'phone-ugc' })
    expect(adLookFor({ category: 'beauty' })).toMatchObject({ template: 'talking-head', style: 'phone-ugc' })
    expect(adLookFor({ category: 'footwear', template: 'motion', style: 'bold-motion' })).toMatchObject({
      template: 'motion',
      style: 'bold-motion',
    })
  })
})

describe('ENG-2342 a candle is home fragrance, a perfume stays beauty', () => {
  // The Low Light page (Reel 3242147d): its "fragrance" made the candle beauty.
  const lowLight = {
    title: 'Last Light · Low Light Candle Co.',
    name: 'Last Light',
    meta: 'Last Light is the end of a summer evening. It smells of cool stone, fig leaf and a trace of smoke.',
    jsonLd: 'Last Light Scent: Cool stone, fig leaf, a trace of smoke',
    category: 'Home fragrance',
    pageUrl: 'https://lowlight-last-light-sample.vercel.app/',
  }
  const category = (parts: Parameters<typeof productCategoryCorpus>[0] & { category?: string }) =>
    inferProductAdCategory(productCategoryCorpus({ ...parts, jsonLd: [parts.category, parts.jsonLd].filter(Boolean).join(' ') }), {
      name: parts.name, category: parts.category, description: parts.meta,
    })

  it('reads a candle as home fragrance', () => {
    expect(category(lowLight)).toBe('home fragrance')
    expect(category({ name: 'Last Light', category: 'Home & Garden > Home Fragrances > Candles' })).toBe('home fragrance')
    expect(category({ name: 'Wild Fig Candle', meta: 'A fragrance of fig in a cream tin.' })).toBe('home fragrance')
    expect(category({ name: 'Boot Room Candle' })).toBe('home fragrance')
    expect(category({ name: 'Fig Reed Diffuser', meta: 'Our home fragrance range.' })).toBe('home fragrance')
    expect(category({ name: 'Ember', meta: 'A soy wax candle with a fragrance of smoke.' })).toBe('home fragrance')
  })

  it('keeps a perfume, makeup, skincare, clothes and shoes as they were', () => {
    expect(category({ name: 'Santal Eau de Parfum', meta: 'A woody fragrance.' })).toBe('beauty')
    expect(category({ name: 'Santal', title: 'Santal | Candles & Fragrances', meta: 'A woody fragrance.' })).toBe('beauty')
    expect(category({ name: 'No. 4', title: 'No. 4 | Fig Candle Co.', meta: 'A fig perfume.' })).toBe('beauty')
    expect(category({ name: 'Perfume & Candle Gift Set' })).toBe('beauty')
    expect(category({ name: 'Rose Hand Cream', title: 'Rose Hand Cream | Fig Candle Co.' })).toBe('skincare')
    expect(category({ name: 'Candle Print Dress' })).toBe('apparel')
    expect(category({ name: 'Candlelit fragrance mist' })).toBe('beauty')
    expect(category({ name: 'Brass Candle Holder' })).toBeNull()
    expect(category({ name: 'Canvas tote bag' })).toBeNull()
  })

  it('a shop title, or a candle beside the product, never makes it a candle (review of #2744)', () => {
    // Each gives what it gave before this change.
    expect(category({ name: 'Body Oil', title: 'Body Oil | Fig Candle Co.', meta: 'A light body oil with a fig fragrance.' })).toBe('beauty')
    expect(category({ name: 'Body Oil', title: 'Body Oil | Fig Candle Co.' })).toBeNull()
    expect(category({ name: 'Aftershave', title: 'Aftershave | The Candle Shop', meta: 'A woody fragrance.' })).toBe('beauty')
    expect(category({ name: 'Hand Wash', title: 'Hand Wash | Fig Candle Co.', meta: 'Fig fragrance.' })).toBe('beauty')
    expect(category({ name: 'Birthday Cake', meta: 'Chocolate cake. It comes with a candle.' })).toBeNull()
    expect(category({ name: 'Body Butter', meta: 'Pairs with our soy wax candle. Fig fragrance.' })).toBe('beauty')
    expect(category({ name: 'Velvet', meta: 'A body butter that pairs with our candle.' })).toBeNull()
    expect(category({ name: 'Velvet', meta: 'A body oil to match the soy wax candle.' })).toBeNull()
    expect(category({ name: 'Gift Card', title: 'Gift Card | Fig Candle Co.', meta: 'For our soy wax candle shop.' })).toBeNull()
    expect(category({ name: 'Fig Hand Soap', category: 'Candles & home fragrance' })).toBe('beauty')
    expect(category({ name: 'Fig', category: 'Candles & Soap' })).toBeNull()
    expect(category({ name: 'Candle and Soap Set' })).toBeNull()
    // A page with no product data: its name is its title.
    expect(category({ name: 'Body Oil | Fig Candle Co.' })).toBeNull()
    expect(category({ name: 'Gift Card · Fig Candle Co.' })).toBeNull()
    expect(category({ name: 'Fig Candle Co. | Gift Card' })).toBeNull()
    expect(category({ name: 'Wild Fig Candle | Fig Candle Co.', category: 'Home fragrance' })).toBe('home fragrance')
    // The name still decides on its own, whatever else the shop sells.
    expect(category({ name: 'Shea Butter Candle' })).toBe('home fragrance')
    expect(category({ name: 'Linen Room Mist' })).toBe('home fragrance')
  })

  it('a brand called Candle, or a thing for a candle, is no candle (second review of #2744)', () => {
    for (const name of [
      'Yankee Candle | Car Air Freshener', 'Homesick Candles | Gift Card', 'Candles | Tote Bag', 'Gift Card | Fig Candles', 'Tote Bag, Homesick Candles',
      'Yankee Candle Car Air Freshener', 'Candle Warmer Lamp', 'Candle Making Kit', 'Brass Candle Holder', 'Candle Snuffer', 'Lid for a Scented Candle',
    ]) {
      expect(category({ name }), name).toBeNull()
      expect(category({ name, meta: 'Made for a scented candle.' }), name).toBeNull()
    }
    // An accessory stays one, whatever its shop files it under.
    expect(category({ name: 'Candle Warmer Lamp', category: 'Candles' })).toBeNull()
    for (const meta of [
      'A holder for a soy candle.', 'Trim the wick of your scented candle.', 'Light your scented candle.', 'Cover your scented candle.',
      'A scented candle holder in brass.', 'A soy candle and tote bag.', 'Use it to light a scented candle.',
    ]) {
      expect(category({ name: 'Halo', meta }), meta).toBeNull()
    }
    expect(category({ name: 'Halo', meta: 'Hand-poured scented candle in a ceramic vessel.' })).toBe('home fragrance')
    expect(category({ name: 'Halo', meta: 'Halo is a soy wax candle, poured by hand.' })).toBe('home fragrance')
    expect(category({ name: 'Wild Fig Candle 220 g' })).toBe('home fragrance')
    expect(category({ name: 'Candle Gift Set' })).toBe('home fragrance')
  })

  it('plans a candle the way a product with no category is planned, and names it in the prompt', () => {
    const facts = { product: 'Last Light', imageUrl: 'https://example.com/last-light.jpg' }
    for (const input of [{ count: 1 as const }, { count: 3 as const }, { count: 1 as const, template: 'texture', style: 'clean-studio' }]) {
      expect(chooseAdBriefs({ ...input, durationSec: 15, facts: { ...facts, category: 'home fragrance' } }))
        .toEqual(chooseAdBriefs({ ...input, durationSec: 15, facts }))
    }
    const briefs = chooseAdBriefs({ count: 1, durationSec: 15, mode: 'reel', template: 'texture', style: 'clean-studio', facts: { ...facts, category: 'home fragrance' } })
    if (!Array.isArray(briefs)) throw new Error(briefs.error)
    const planned = planAdSet(briefs)
    if (!planned.ok) throw new Error(planned.error)
    const prompt = withProductAnchor(planned.plans[0]!, { ...facts, category: 'home fragrance' }).prompt
    expect(prompt).toContain('Category: home fragrance.')
    expect(prompt).not.toMatch(/beauty|skin\b/i)
  })
})

describe('make_ad in reel mode (ENG-2037)', () => {
  const staffOnly = { lookupActor: vi.fn(async () => ({ role: 'staff' as const })) }
  function starter() {
    return vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: { id: '66666666-6666-4666-8666-666666666661', type: 'video' as const, status: 'processing' as const, title: input.prompt },
    }))
  }

  it('makes a 15–20 s Reel: 15 by default, a longer ask held to 20, a shorter one raised to 15', () => {
    expect(resolveMakeAdRequest({ mode: 'reel' })).toEqual({ ok: true, count: 1, durationSec: 15, mode: 'reel' })
    expect(resolveMakeAdRequest({ mode: 'reel', durationSec: 30 })).toMatchObject({ durationSec: 20 })
    expect(resolveMakeAdRequest({ mode: 'reel', durationSec: 6 })).toMatchObject({ durationSec: 15 })
    expect(resolveMakeAdRequest({})).toEqual({ ok: true, count: 1, durationSec: 15 })
  })

  it('quotes the real Reel total first, then starts it with no offer or shop line and ends the captions on the send line', async () => {
    const startOne = starter()
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel', durationSec: 20 }, { ...deps(startOne), ...staffOnly })
    expect(quoted.text).toMatch(/This Reel would use/)
    expect(quoted.text).toContain('Reel, 20 s: it ends on a send line, with no offer or shop line.')
    expect(startOne).not.toHaveBeenCalled()
    const cents = centsFrom(quoted.text ?? '')
    const ad = await makeAd('publisher', { productUrl: PRODUCT_URL, durationSec: 20 }, deps(starter()))
    expect(cents).toBe(centsFrom(ad.text ?? ''))

    const saveCaptions = vi.fn(async (_publisherId: string, _id: string, _beats: { role: string; text: string }[]) => {})
    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel', durationSec: 20, confirmedUsageCents: cents }, { ...deps(startOne, saveCaptions), ...staffOnly })
    expect(started.error).toBeUndefined()
    const input = startOne.mock.calls[0]?.[1]
    expect(input?.duration).toBe(20)
    expect(input?.confirmedUsageCents).toBe(cents)
    expect(input?.prompt).toContain('Reel for Cedar soap')
    expect(input?.prompt).not.toContain(FACTS.offer as string)
    const beats = saveCaptions.mock.calls[0]?.[2] ?? []
    expect(beats.map((beat) => beat.role)).not.toContain('cta')
    expect(beats.map((beat) => beat.role)).not.toContain('offer')
    // ENG-2007 part 2: a Reel ends on its send line, so it saves no product or offer for an end card.
    expect((saveCaptions.mock.calls[0] as unknown[])[4]).toBeUndefined()
    // ...and no held end card at all, even when the brand look has a logo.
    expect((saveCaptions.mock.calls[0] as unknown[])[5]).toBe(true)
    // ENG-2072: the stand-in send line is the template's own, never the shared one.
    expect(beats.at(-1)).toMatchObject({ role: 'send' })
    expect(beats.at(-1)?.text).toMatch(/^Send this to /)
    expect(beats.at(-1)?.text).not.toBe('Send this to someone who needs to see it.')
  })

  it('gives a Reel its own retry key, and leaves an ad key as it was', async () => {
    async function key(mode?: 'reel') {
      const startOne = starter()
      const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, template: 'reveal', ...(mode ? { mode } : {}) }, { ...deps(startOne), ...staffOnly })
      await makeAd('publisher', { productUrl: PRODUCT_URL, template: 'reveal', ...(mode ? { mode } : {}), confirmedUsageCents: centsFrom(quoted.text ?? '') }, { ...deps(startOne), ...staffOnly })
      return startOne.mock.calls[0]?.[1].idempotencyKey
    }
    expect(await key('reel')).not.toBe(await key())
  })

  it('refuses a customer before it reads the link, quotes or charges, and leaves their ads alone', async () => {
    const startOne = starter()
    const customer = { ...deps(startOne), lookupActor: vi.fn(async () => ({ role: 'b2c' as const })) }
    const refused = await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel', confirmedUsageCents: 500 }, customer)
    expect(refused).toEqual({ text: REEL_MODE_STAFF_ONLY, error: true })
    expect(customer.readFacts).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()

    const ad = await makeAd('publisher', { productUrl: PRODUCT_URL }, customer)
    expect(ad.text).toMatch(/This ad would use/)
    expect(customer.lookupActor).toHaveBeenCalledTimes(1)
  })
})

describe('make_ad queues the automatic check (ENG-2049)', () => {
  it('off (AD_AUTO_CHECK_ENABLED unset): adds no row and promises no check', async () => {
    const startOne = starter()
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps(startOne))
    const queueCheck = vi.fn(async () => true)
    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: centsFrom(quoted.text ?? '') }, {
      ...deps(startOne),
      queueCheck,
      autoCheckMode: () => 'off',
    })
    expect(started.error).toBeUndefined()
    expect(queueCheck).not.toHaveBeenCalled()
    expect(started.text).not.toContain('checked automatically')
  })

  it('reads the real switch when none is passed: unset is off', async () => {
    const startOne = starter()
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps(startOne))
    const queueCheck = vi.fn(async () => true)
    const { autoCheckMode: _mode, ...rest } = deps(startOne)
    const before = process.env.AD_AUTO_CHECK_ENABLED
    delete process.env.AD_AUTO_CHECK_ENABLED
    try {
      await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: centsFrom(quoted.text ?? '') }, { ...rest, queueCheck })
    } finally {
      if (before !== undefined) process.env.AD_AUTO_CHECK_ENABLED = before
    }
    expect(queueCheck).not.toHaveBeenCalled()
  })


  function starter() {
    return vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: { id: '77777777-7777-4777-8777-777777777771', type: 'video' as const, status: 'processing' as const, title: input.prompt },
    }))
  }

  it('queues each started ad with its start input and captions, and says the check comes at no charge', async () => {
    const startOne = starter()
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps(startOne))
    const queueCheck = vi.fn(async () => true)
    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: centsFrom(quoted.text ?? '') }, {
      ...deps(startOne),
      queueCheck,
    })
    expect(started.text).toContain('checked automatically once it is ready, at no charge')
    expect(queueCheck).toHaveBeenCalledTimes(1)
    const queued = (queueCheck.mock.calls[0] as unknown as [{ generationId: string; publisherId: string; startInput: Record<string, unknown>; beats: unknown[] }])[0]
    expect(queued.generationId).toBe('77777777-7777-4777-8777-777777777771')
    expect(queued.publisherId).toBe('publisher')
    expect(queued.startInput.prompt).toBe(startOne.mock.calls[0]?.[1].prompt)
    expect(queued.startInput.references).toEqual([{ id: PRODUCT_IMAGE_ID, role: 'reference_image' }])
    // The charge fields are not kept: a remake is priced and keyed again.
    expect(queued.startInput).not.toHaveProperty('confirmedUsageCents')
    expect(queued.startInput).not.toHaveProperty('idempotencyKey')
    expect(queued.beats.length).toBeGreaterThan(0)
  })

  it('still delivers the ad when the check cannot be queued (table missing on production)', async () => {
    const startOne = starter()
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps(startOne))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: centsFrom(quoted.text ?? '') }, {
      ...deps(startOne),
      queueCheck: vi.fn(async () => {
        throw new Error('relation "ad_auto_checks" does not exist')
      }),
    })
    error.mockRestore()
    expect(started.error).toBeUndefined()
    expect(started.text).toContain('Saved to your library')
    expect(started.text).not.toContain('checked automatically')
  })

  it('does not queue a Reel: it has no offer by design', async () => {
    const staffOnly = { lookupActor: vi.fn(async () => ({ role: 'staff' as const })) }
    const startOne = starter()
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel' }, { ...deps(startOne), ...staffOnly })
    const queueCheck = vi.fn(async () => true)
    await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel', confirmedUsageCents: centsFrom(quoted.text ?? '') }, {
      ...deps(startOne),
      ...staffOnly,
      queueCheck,
    })
    expect(startOne).toHaveBeenCalledTimes(1)
    expect(queueCheck).not.toHaveBeenCalled()
  })
})

describe('make_ad for a brand workspace (ENG-2071)', () => {
  const BRAND_ID = '33333333-3333-4333-8333-333333333333'
  const VIDEO_ID = '44444444-4444-4444-8444-444444444444'
  const brand: NonNullable<MakeAdDeps['chooseBrand']> = async () => ({ ok: true, workspaceId: BRAND_ID, name: 'Kettle & Co' })

  function started() {
    return vi.fn(async (_publisherId: string, input: McpVideoStartInput) => ({
      text: 'started',
      item: { id: VIDEO_ID, type: 'video' as const, status: 'processing', title: 'Cedar soap', key: input.idempotencyKey },
    }))
  }

  it("uses the brand's kit, names the brand, and saves the brand on the video before the check is queued", async () => {
    const startOne = started()
    const order: string[] = []
    const loadBrand = vi.fn(async () => ({ styleSetId: STYLE_SET, colours: COLOURS, claim: CLAIM }))
    const saveWorkspace = vi.fn(async () => { order.push('workspace') })
    const queueCheck = vi.fn(async () => { order.push('check'); return true })
    const brandDeps = { ...deps(startOne), chooseBrand: brand, loadBrand, saveWorkspace, queueCheck }

    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, workspaceId: BRAND_ID }, brandDeps)
    expect(quoted.text).toMatch(/^Brand: Kettle & Co\./)
    expect(loadBrand).toHaveBeenCalledWith('publisher', BRAND_ID)

    const done = await makeAd('publisher', { productUrl: PRODUCT_URL, workspaceId: BRAND_ID, confirmedUsageCents: centsFrom(quoted.text ?? '') }, brandDeps)
    expect(done.error).toBeUndefined()
    expect(done.text).toMatch(/^Brand: Kettle & Co\./)
    expect(saveWorkspace).toHaveBeenCalledWith('publisher', VIDEO_ID, BRAND_ID, `Ad: ${FACTS.product}`)
    expect(order).toEqual(['workspace', 'check'])
  })

  it('gives a brand ad its own retry key, and leaves a personal ad key as it was', async () => {
    const personalStart = started()
    const brandStart = started()
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, deps(personalStart))
    const cents = centsFrom(quoted.text ?? '')
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: cents }, deps(personalStart))
    await makeAd('publisher', { productUrl: PRODUCT_URL, workspaceId: BRAND_ID, confirmedUsageCents: cents }, { ...deps(brandStart), chooseBrand: brand, saveWorkspace: vi.fn(async () => {}) })
    const personalKey = personalStart.mock.calls[0]?.[1].idempotencyKey
    const brandKey = brandStart.mock.calls[0]?.[1].idempotencyKey
    expect(personalKey).toBeTruthy()
    expect(brandKey).toBeTruthy()
    expect(brandKey).not.toBe(personalKey)
  })

  it('refuses a brand it may not use before reading the link, quoting or charging', async () => {
    const startOne = started()
    const readFacts = vi.fn(async () => ({ ok: true as const, facts: FACTS }))
    const loadBrand = vi.fn(async () => null)
    const refused = await makeAd('publisher', { productUrl: PRODUCT_URL, workspaceId: BRAND_ID, confirmedUsageCents: 900 }, {
      ...deps(startOne),
      readFacts,
      loadBrand,
      chooseBrand: async () => ({ ok: false, text: 'That workspaceId is not a brand workspace you can use.', isError: false, reason: 'refused' }),
    })
    expect(refused).toEqual({ text: 'That workspaceId is not a brand workspace you can use.', error: true })
    expect(readFacts).not.toHaveBeenCalled()
    expect(loadBrand).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()
  })

  it('ENG-2120: "which brand?" is a normal answer, not a tool error, and nothing is read or quoted', async () => {
    const startOne = vi.fn()
    const readFacts = vi.fn(async () => ({ ok: true as const, facts: FACTS }))
    const question = 'Which brand is this for? Ask, then call again with its workspaceId:\n- Kettle & Co (ws-1)\n- Vale & Loom (ws-2)\nFor a new brand, call add_brand. Nothing was quoted or charged.'
    const asked = await makeAd('publisher', { productUrl: PRODUCT_URL }, {
      ...deps(startOne),
      readFacts,
      chooseBrand: async () => ({ ok: false, text: question, isError: false, reason: 'ask' }),
    })
    expect(asked).toEqual({ text: question })
    expect(readFacts).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()
  })

  it('still delivers the ad when the brand could not be saved, and skips a check that would judge the wrong brand', async () => {
    const startOne = started()
    const queueCheck = vi.fn(async () => true)
    const brandDeps = { ...deps(startOne), chooseBrand: brand, queueCheck, saveWorkspace: vi.fn(async () => { throw new Error('db down') }) }
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, workspaceId: BRAND_ID }, brandDeps)
    const done = await makeAd('publisher', { productUrl: PRODUCT_URL, workspaceId: BRAND_ID, confirmedUsageCents: centsFrom(quoted.text ?? '') }, brandDeps)
    expect(done.error).toBeUndefined()
    expect(done.item?.id).toBe(VIDEO_ID)
    expect(queueCheck).not.toHaveBeenCalled()
    expect(done.text).not.toContain('check')
  })
})

describe('ENG-2007 part 2 — the end card gets the product and the caller\'s offer', () => {
  // The product page read never fills an offer (ENG-2132), so these facts have none.
  const { offer: _pageOffer, ...PAGE_FACTS } = FACTS
  const OFFER = '20% off this week'

  function startDeps(saveCaptions: MakeAdDeps['saveCaptions']) {
    const startOne = vi.fn(async () => ({
      text: 'started',
      item: { id: '00000000-0000-4000-8000-000000000001', kind: 'video' as const, status: 'processing' },
    })) as unknown as NonNullable<MakeAdDeps['startOne']>
    return { ...deps(startOne, saveCaptions), readFacts: vi.fn(async () => ({ ok: true as const, facts: PAGE_FACTS })) }
  }

  it('the quote shows the offer, and the yes saves product and offer for the end card', async () => {
    const saveCaptions = vi.fn(async (..._a: unknown[]) => {})
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, offer: OFFER }, startDeps(saveCaptions))
    expect(quoted.text).toContain(`End card offer: "${OFFER}"`)
    expect(saveCaptions).not.toHaveBeenCalled()

    const started = await makeAd('publisher', { productUrl: PRODUCT_URL, offer: OFFER, confirmedUsageCents: centsFrom(quoted.text ?? '') }, startDeps(saveCaptions))
    expect(started.error).toBeUndefined()
    expect(saveCaptions).toHaveBeenCalledTimes(1)
    expect(saveCaptions.mock.calls[0]?.[4]).toEqual({ product: 'Cedar soap', offer: OFFER })
    // The offer is the ad's offer too, so its offer caption says it and the check has an offer to pass.
    const beats = (saveCaptions.mock.calls[0]?.[2] ?? []) as { role: string; text: string }[]
    expect(beats.some((beat) => beat.text.includes(OFFER))).toBe(true)
  })

  it('with no offer given, the end card gets the product only (nothing is made up)', async () => {
    const saveCaptions = vi.fn(async (..._a: unknown[]) => {})
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL }, startDeps(saveCaptions))
    expect(quoted.text).not.toContain('End card offer')
    await makeAd('publisher', { productUrl: PRODUCT_URL, confirmedUsageCents: centsFrom(quoted.text ?? '') }, startDeps(saveCaptions))
    expect(saveCaptions.mock.calls[0]?.[4]).toEqual({ product: 'Cedar soap' })
  })

  it('a changed offer is a new ad: it gets its own retry key', async () => {
    const keys: string[] = []
    const startOne = vi.fn(async (_p: string, input: McpVideoStartInput) => {
      keys.push(String(input.idempotencyKey))
      return { text: 'started', item: { id: '00000000-0000-4000-8000-000000000001', kind: 'video' as const, status: 'processing' } }
    }) as unknown as NonNullable<MakeAdDeps['startOne']>
    const base = { ...deps(startOne), readFacts: vi.fn(async () => ({ ok: true as const, facts: PAGE_FACTS })) }
    for (const offer of [OFFER, 'Free shipping today']) {
      const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, offer }, base)
      await makeAd('publisher', { productUrl: PRODUCT_URL, offer, confirmedUsageCents: centsFrom(quoted.text ?? '') }, base)
    }
    expect(keys).toHaveLength(2)
    expect(keys[0]).not.toBe(keys[1])
  })

  it('the quote returns the offer for the yes to pass back, like hooks', async () => {
    const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, offer: 'Buy 2, get "1" free' }, startDeps(vi.fn(async () => {})))
    expect(quoted.text).toContain('offer: "Buy 2, get \\"1\\" free".')
  })

  it('an ad with no offer keeps the retry key it had before, and an offer is not used on a Reel', async () => {
    const keys: string[] = []
    const startOne = vi.fn(async (_p: string, input: McpVideoStartInput) => {
      keys.push(String(input.idempotencyKey))
      return { text: 'started', item: { id: '00000000-0000-4000-8000-000000000001', kind: 'video' as const, status: 'processing' } }
    }) as unknown as NonNullable<MakeAdDeps['startOne']>
    const saveCaptions = vi.fn(async (..._a: unknown[]) => {})
    const base = {
      ...deps(startOne, saveCaptions),
      readFacts: vi.fn(async () => ({ ok: true as const, facts: PAGE_FACTS })),
      lookupActor: vi.fn(async () => ({ role: 'staff' as const })),
    }
    for (const offer of [undefined, '   ', OFFER]) {
      const quoted = await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel', offer }, base)
      expect(quoted.text).not.toContain('End card offer')
      await makeAd('publisher', { productUrl: PRODUCT_URL, mode: 'reel', offer, confirmedUsageCents: centsFrom(quoted.text ?? '') }, base)
    }
    expect(keys).toHaveLength(3)
    expect(new Set(keys).size).toBe(1)
    for (const call of saveCaptions.mock.calls) {
      const beats = (call[2] ?? []) as { text: string }[]
      expect(beats.some((beat) => beat.text.includes(OFFER))).toBe(false)
      expect(call[4]).toBeUndefined()
    }
  })

  describe('a chat yes must carry the offer that was quoted', () => {
    function chatQuote(text: string | undefined): { cents: number; hooks: string[]; benefits: string[][]; quoteRef: string } {
      const body = text ?? ''
      const ref = /quoteRef: ([0-9a-f]{16,24})\./.exec(body)
      const hooks = /hooks: (\[.*?\])\./.exec(body)
      const benefits = /benefits: (\[.*?\])\./.exec(body)
      if (!ref || !hooks || !benefits) throw new Error(`no quote in: ${body}`)
      return { cents: centsFrom(body), hooks: JSON.parse(hooks[1]!), benefits: JSON.parse(benefits[1]!), quoteRef: ref[1]! }
    }

    function chatDeps() {
      const startOne = vi.fn(async () => ({
        text: 'started',
        item: { id: '00000000-0000-4000-8000-000000000001', kind: 'video' as const, status: 'processing' },
      })) as unknown as NonNullable<MakeAdDeps['startOne']>
      return { startOne, deps: { ...deps(startOne), readFacts: vi.fn(async () => ({ ok: true as const, facts: PAGE_FACTS })) } }
    }

    async function quoteThenYes(quotedOffer: string | undefined, yesOffer: string | undefined) {
      const { startOne, deps: d } = chatDeps()
      const q = chatQuote((await makeAd('publisher', { productUrl: PRODUCT_URL, offer: quotedOffer, fromChat: true }, d)).text)
      const yes = await makeAd('publisher', {
        productUrl: PRODUCT_URL,
        offer: yesOffer,
        confirmedUsageCents: q.cents,
        quoteRef: q.quoteRef,
        hooks: q.hooks,
        benefits: q.benefits,
        fromChat: true,
      }, d)
      return { startOne, yes, quoteRef: q.quoteRef }
    }

    it('a yes with the quoted offer starts the ad', async () => {
      const { startOne, yes, quoteRef } = await quoteThenYes(OFFER, `  ${OFFER} `)
      expect(quoteRef).toMatch(/^[0-9a-f]{24}$/)
      expect(yes.text).toContain('Started 1 ad')
      expect(startOne).toHaveBeenCalledTimes(1)
    })

    it('a yes with a different offer gets a fresh quote and no charge', async () => {
      const { startOne, yes, quoteRef } = await quoteThenYes(OFFER, 'Free shipping today')
      expect(startOne).not.toHaveBeenCalled()
      expect(yes.text).toContain(OFFER_NOT_QUOTED)
      expect(yes.text).toContain('End card offer: "Free shipping today"')
      expect(chatQuote(yes.text).quoteRef).not.toBe(quoteRef)
    })

    it('a yes that drops the quoted offer gets a fresh quote and no charge', async () => {
      const { startOne, yes } = await quoteThenYes(OFFER, undefined)
      expect(startOne).not.toHaveBeenCalled()
      expect(yes.text).toContain(OFFER_NOT_QUOTED)
      expect(yes.text).not.toContain('End card offer')
    })

    it('a yes that adds an offer the quote did not have gets a fresh quote and no charge', async () => {
      const { startOne, yes } = await quoteThenYes(undefined, OFFER)
      expect(startOne).not.toHaveBeenCalled()
      expect(yes.text).toContain(OFFER_NOT_QUOTED)
    })

    it('with no offer, the quoteRef stays 16 hex and the yes starts as before', async () => {
      const { startOne, yes, quoteRef } = await quoteThenYes(undefined, undefined)
      expect(quoteRef).toMatch(/^[0-9a-f]{16}$/)
      expect(yes.text).toContain('Started 1 ad')
      expect(yes.text).not.toContain(OFFER_NOT_QUOTED)
      expect(startOne).toHaveBeenCalledTimes(1)
    })

    it('a yes without the quoteRef still gets the quoteRef note, not the offer one', async () => {
      const { startOne, deps: d } = chatDeps()
      const q = chatQuote((await makeAd('publisher', { productUrl: PRODUCT_URL, offer: OFFER, fromChat: true }, d)).text)
      const yes = await makeAd('publisher', { productUrl: PRODUCT_URL, offer: OFFER, confirmedUsageCents: q.cents, hooks: q.hooks, benefits: q.benefits, fromChat: true }, d)
      expect(startOne).not.toHaveBeenCalled()
      expect(yes.text).toContain(QUOTE_REF_NEEDED)
      expect(yes.text).not.toContain(OFFER_NOT_QUOTED)
    })
  })
})
