/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import { AD_RATIO } from '@/lib/ads/ad-templates'
import {
  chargeInputsForAdSet,
  chooseAdBriefs,
  planAdSet,
  quoteAdPlans,
  requoteChargeInput,
  resolveMakeAdRequest,
  withBrandColours,
  type AdProductFacts,
} from '@/lib/ads/ads-from-product-link'
import { AD_VIDEO_MODEL, AD_VIDEO_RESOLUTION } from '@/lib/ads/plan-ad'
import { makeAd, type MakeAdDeps } from '@/lib/mcp/make-ad'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'

const FACTS: AdProductFacts = {
  product: 'Cedar soap',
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
  const result = planAdSet(briefs)
  if (!result.ok) throw new Error(result.error)
  return result.plans.map((plan) => withBrandColours(plan, COLOURS))
}

function centsFrom(text: string): number {
  const match = /confirmedUsageCents: (\d+)/.exec(text)
  if (!match) throw new Error(`no quote in: ${text}`)
  return Number(match[1])
}

function deps(startOne: MakeAdDeps['startOne'], saveCaptions: MakeAdDeps['saveCaptions'] = vi.fn(async () => {})): MakeAdDeps {
  return {
    readFacts: vi.fn(async () => ({ ok: true as const, facts: FACTS })),
    loadBrand: vi.fn(async () => ({ styleSetId: STYLE_SET, colours: COLOURS, claim: CLAIM })),
    startOne,
    saveCaptions,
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
    expect(quoted.error).toBe(true)
    expect(quoted.text).toMatch(/This ad would use/)
    expect(startOne).not.toHaveBeenCalled()

    const cents = centsFrom(quoted.text ?? '')
    const wrong = await makeAd('publisher', {
      productUrl: PRODUCT_URL,
      confirmedUsageCents: cents - 1,
    }, deps(startOne))
    expect(wrong.error).toBe(true)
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
    expect(beats.length).toBeGreaterThan(0)
    expect(beats.every((beat) => beat.text.trim().length > 0)).toBe(true)
    expect(beats.some((beat) => beat.role === 'hook' && beat.text.includes(CLAIM))).toBe(true)
    const input = startOne.mock.calls[0]?.[1]
    expect(input?.confirmedUsageCents).toBe(cents)
    expect(input?.model).toBe('seedance-2-5')
    expect(input?.ratio).toBe('9:16')
    expect(input?.duration).toBe(15)
    const again = requoteChargeInput(input as McpVideoStartInput)
    expect(again.ok && again.usageCents).toBe(cents)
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
    expect(quoted.error).toBe(true)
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
      loadBrand: vi.fn(async () => null),
      startOne,
    })
    expect(asked.error).toBe(true)
    expect(asked.text).toContain('Pick one ad or three')
    expect(readFacts).not.toHaveBeenCalled()
    expect(startOne).not.toHaveBeenCalled()
  })
})
