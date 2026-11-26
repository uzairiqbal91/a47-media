/**
 * One product link to one or three planned ads, and one price for the set.
 * `make_ad` and the later store-link ad set (ENG-1901) both call this.
 * It plans through `planAd` and prices through `prepareMcpVideoQuote`, the same
 * body `start_video` charges, so the quoted cents are the cents that get charged.
 */

import {
  AD_DURATION_DEFAULT,
  REEL_DURATION_MAX,
  REEL_DURATION_MIN,
  findAdTemplate,
  type AdFormatId,
  type AdMode,
} from '@/lib/ads/ad-templates'
import { AD_HOOK_PATTERNS, type AdGoal, type AdHookPatternId } from '@/lib/ads/ad-hooks'
import { findAdStyle } from '@/lib/ads/ad-styles'
import { briefCast, clampAdDuration, planAd, planCaptions, type AdBrief, type AdPlan } from '@/lib/ads/plan-ad'
import type { UgcAdBrief } from '@/lib/ai/ugc-ad-brief'
import { prepareMcpVideoQuote, type McpVideoQuote } from '@/lib/mcp/video-quote'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { formatUsageDollars } from '@/lib/usage/prices'

export const AD_SET_COUNTS = [1, 3] as const
export type AdSetCount = (typeof AD_SET_COUNTS)[number]

const PROMPT_MAX = 5000

const ONE_AD: readonly AdSlot[] = [
  { template: 'talking-head', hookPattern: 'H2' },
]

const THREE_ADS: readonly AdSlot[] = [
  { template: 'talking-head', hookPattern: 'H2' },
  { template: 'problem', hookPattern: 'H4' },
  { template: 'reveal', hookPattern: 'H5' },
]

/** One map from product category to the ad plan_ad already knows. Footwear and apparel show the product. Skincare and beauty talk to the camera. */
export const AD_CATEGORY_LOOK = {
  footwear: { template: 'reveal', style: 'bold-motion' },
  apparel: { template: 'reveal', style: 'bold-motion' },
  skincare: { template: 'talking-head', style: 'phone-ugc' },
  beauty: { template: 'talking-head', style: 'phone-ugc' },
  // ENG-2342: the look of a product with no category, so each template keeps its own style.
  'home fragrance': { template: 'talking-head', style: undefined },
} as const

export type ProductAdCategory = keyof typeof AD_CATEGORY_LOOK

const FOOTWEAR = /\b(shoe|shoes|sneaker|sneakers|runner|runners|boot|boots|sandal|sandals|footwear|cleat|cleats|loafer|loafers|trainer|trainers|slipper|slippers)\b/i
const APPAREL = /\b(apparel|clothing|shirt|shirts|hoodie|hoodies|jacket|jackets|pants|shorts|dress|dresses|skirt|skirts|sock|socks|t-shirt|tee|jeans|sweater|sweatshirt)\b/i
const SKINCARE = /\b(skincare|skin[\s-]?care|serum|moisturizer|moisturiser|cleanser|sunscreen|retinol|toner|lotion|cream|balm|face oil|facial oil|oil serum|ampoule|hyaluronic|niacinamide)\b/i
/** A skincare essence. A food essence ("vanilla essence", "essence of coffee") is not one. */
const SKIN_ESSENCE = /\bessence\b/i
const FOOD_ESSENCE = /\b(?:vanilla|coffee|almond|peppermint|lemon|orange|rose|mint|rum)\s+essence\b|\bessence\s+of\b|\bessence\s+(?:coffee|beans)\b/i
/** Product words only. A shop host such as sephora.com or glossier.com is not enough. */
const BEAUTY = /\b(beauty|makeup|make-up|lipstick|mascara|foundation|cosmetic|cosmetics|fragrance|perfume|gloss)\b/i

/** ENG-2342: scent for a room, never for a person. */
const HOME_FRAGRANCE = /\b(?:candles?(?![\s-]?(?:lit|light|stick|holder)s?\b)|tealights?|wax melts?|home fragrances?|room (?:spray|mist|fragrance|scent)s?|(?:reed|aroma|scent|fragrance|oil) diffusers?|incense (?:sticks?|cones?))\b/i
/** Up to four words before the candle, none of which makes it something else's ("holder for a soy candle", "light your scented candle"). */
const DESCRIBING = '(?:(?!(?:for|of|with|to|your|our|my|and|or|from|on|in|by|beside|like)\\b)[\\w-]+,? ){0,4}'
/** The description opens on the candle, or says what the product "is a". */
const CANDLE_DESCRIBED = new RegExp(
  `(?:^\\s*(?:(?:a|an|the|this|our) )?|\\bis an? )(${DESCRIBING})(?:(?:soy|beeswax|coconut|rapeseed)(?:[ -]wax)?|wax|scented) candle`
  + '(?=\\s*(?:$|[.,;:!?–—(])| (?:with|in|that|which|made|from|inspired|scented|poured|infused|featuring|by)\\b)',
  'i',
)
const PERFUME = /\b(?:perfumes?|parfum|cologne|aftershave|eau de|body (?:mist|spray)|makeup|make-up|lipstick|mascara)\b/i
/** Products a candle shop also sells. */
const SOLD_BESIDE = /\b(?:wash|soap|oil|butter|mist|aftershave)\b/i
/** Things for a candle, never one. */
const CANDLE_ACCESSORY = /\b(?:warmer|making|maker|holder|snuffer|trimmer|lighter|lantern|lamp|stand|tray|lid|cover|sleeve|mou?ld|wicks?|kit)s?\b/i
/** What may follow the candle in its own name: a size, a number, a set. Bounded: the name is the page's own text. */
const NAME_ENDS = /^[\s(,]*(?:(?:no\.? ?\d+(?!\d)|\d+(?:[.,]\d+)?(?!\d) ?(?:g|kg|ml|cl|l|oz|fl oz|hours?|wicks?)?|small|medium|large|mini|travel|refill|gift|set|trio|duo|size)[\s),]*){0,6}$/i

/**
 * ENG-2342: a candle page says "fragrance", and that made it beauty. The product's own name decides. With no
 * candle word in it, only the page's structured category or a description of a candle may: a shop's title or
 * the word "candle" on the page says nothing about this product. Anything that may be a perfume, skincare,
 * clothes or shoes is left to the rules below, so a perfume stays beauty. When in doubt, it is no candle.
 */
function isHomeFragrance({ name, category, description }: ProductNaming): boolean {
  const own = name?.trim() ?? ''
  const other = (value: string) => [PERFUME, FOOTWEAR, APPAREL, SKINCARE].some((pattern) => pattern.test(value))
  if (CANDLE_ACCESSORY.test(own)) return false
  // The name is the candle's only when it ends on it, in one part: not "Candle Print Dress", "Holder for a
  // Candle", or a page title standing in for the name ("Gift Card | Fig Candles").
  const named = HOME_FRAGRANCE.exec(own)
  if (named && NAME_ENDS.test(own.slice(named.index + named[0].length))
    && !/[|·•:,]|\s[–—-]\s|\b(?:for|by|from|with|your)\b/i.test(own.slice(0, named.index))) return !PERFUME.test(own)
  if (other(own) || SOLD_BESIDE.test(own)) return false
  if (category && HOME_FRAGRANCE.test(category)) return !other(category) && !SOLD_BESIDE.test(category) && !CANDLE_ACCESSORY.test(category)
  // A title's other part may be the product ("Yankee Candle | Car Air Freshener"), whatever the page describes.
  if (named) return false
  const described = description ? CANDLE_DESCRIBED.exec(description.trim()) : null
  return Boolean(description && described && !other(description) && !SOLD_BESIDE.test(described[1] ?? '') && !CANDLE_ACCESSORY.test(described[1] ?? ''))
}

/** Title, meta, JSON-LD, the page URL, and the domain, in one string for `inferProductAdCategory`. */
export function productCategoryCorpus(parts: {
  title?: string | null
  name?: string | null
  meta?: string | null
  jsonLd?: string | null
  pageUrl?: string | null
}): string {
  let host = ''
  if (parts.pageUrl) {
    try {
      host = new URL(parts.pageUrl).hostname
    } catch {
      host = ''
    }
  }
  return [parts.title, parts.name, parts.meta, parts.jsonLd, parts.pageUrl, host].filter((part) => part && part.trim()).join(' ')
}

export type ProductNaming = {
  /** The product's own name. */
  name?: string | null
  /** The page's structured product category (JSON-LD). */
  category?: string | null
  /** The product's description, without the page's title or body text. */
  description?: string | null
}

/** `naming` is what may call the product a home fragrance (ENG-2342). Without it, `text` is the product's name. */
export function inferProductAdCategory(text: string, naming: ProductNaming = { name: text }): ProductAdCategory | null {
  if (isHomeFragrance(naming)) return 'home fragrance'
  if (FOOTWEAR.test(text)) return 'footwear'
  if (APPAREL.test(text)) return 'apparel'
  if (SKINCARE.test(text) || (SKIN_ESSENCE.test(text) && !FOOD_ESSENCE.test(text))) return 'skincare'
  if (BEAUTY.test(text)) return 'beauty'
  return null
}

export type AdLook = {
  template: AdFormatId
  style?: string
  explicitTemplate: boolean
}

export function adLookFor(input: {
  category?: ProductAdCategory | null
  template?: string
  style?: string
}): AdLook | { error: string } {
  const chosen = input.template ? findAdTemplate(input.template) : null
  if (input.template && !chosen) {
    return { error: `No template called "${input.template.trim()}". Call list_ad_templates.` }
  }
  const style = input.style ? findAdStyle(input.style) : null
  if (input.style && !style) {
    return { error: `No style called "${input.style.trim()}". Call list_ad_templates.` }
  }
  const mapped = input.category ? AD_CATEGORY_LOOK[input.category] : null
  const template = chosen?.id ?? mapped?.template ?? 'talking-head'
  const styleId = style?.id ?? (chosen ? undefined : mapped?.style)
  return { template, ...(styleId ? { style: styleId } : {}), explicitTemplate: Boolean(chosen) }
}

type AdSlot = { template: AdFormatId; hookPattern?: AdHookPatternId }

export type AdProductFacts = {
  product: string
  category?: ProductAdCategory | null
  imageUrl?: string
  problem?: string
  hook?: string
  offer?: string
  claim?: string
  cta?: string
  person?: string
  /** Exact pack wording from the product page. Not a description sentence. */
  labelText?: string
  /** ENG-2070: why people want it, from the page read. Context for the hook writer only, never a caption. */
  pageNote?: string
  /** ENG-2132: the product page's own text (trimmed). Benefit lines may only state what it says. */
  pageText?: string
}

export type AdBrandLook = {
  styleSetId?: string
  colours?: readonly string[]
  claim?: string
}

export type AdSetJob = {
  templateId: string
  templateName: string
  usageCents: number
  start: McpVideoStartInput
}

export type AdSetQuote = {
  ok: true
  usageCents: number
  usageDollars: string
  jobs: AdSetJob[]
}

export type MakeAdRequest =
  /** `mode` is set only on a Reel, so an ad request reads as it did before ENG-2037. */
  | { ok: true; count: AdSetCount; durationSec: number; mode?: 'reel' }
  | { ok: false; ask: string }

function clip(value: string | undefined, max: number): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function optional(value: string | undefined, max: number): string | undefined {
  const next = clip(value, max)
  return next || undefined
}

export function resolveMakeAdRequest(input: { count?: number; durationSec?: number; mode?: AdMode }): MakeAdRequest {
  const count = input.count ?? 1
  if (count !== 1 && count !== 3) {
    return { ok: false, ask: 'Pick one ad or three. One is the usual choice.' }
  }
  // A Reel is 15–20 s (ENG-2037). The quote is priced on this length, so it shows the real total first.
  if (input.mode === 'reel') {
    const asked = Math.round(input.durationSec ?? REEL_DURATION_MIN)
    const durationSec = Number.isFinite(asked) ? Math.min(REEL_DURATION_MAX, Math.max(REEL_DURATION_MIN, asked)) : REEL_DURATION_MIN
    return { ok: true, count, durationSec, mode: 'reel' }
  }
  return { ok: true, count, durationSec: clampAdDuration(input.durationSec ?? AD_DURATION_DEFAULT) }
}

export function factsFromPageTitle(title: string): AdProductFacts | null {
  const product = clip(title, 120)
  if (!product) return null
  return { product }
}

/**
 * Page facts for the template plan. The brief's spoken lines and character note
 * are not the hook or the problem: those became burned captions. Captions are
 * `adPlanCaptions` in `plan-ad.ts`.
 */
export function factsFromUgcBrief(brief: UgcAdBrief): AdProductFacts | null {
  const product = clip(brief.productName, 120)
  if (!product) return null
  const person = optional(brief.personCard, 300)
  const pageNote = optional(brief.reason, 240)
  return {
    product,
    ...(person ? { person } : {}),
    ...(pageNote ? { pageNote } : {}),
  }
}

function hookFor(template: AdFormatId): AdHookPatternId | undefined {
  return AD_HOOK_PATTERNS.find((item) => item.pairsWith.includes(template))?.id
}

function slotsFor(count: AdSetCount, look: AdLook, category: ProductAdCategory | null): readonly AdSlot[] {
  if (count === 1) {
    const hookPattern = look.template === ONE_AD[0]?.template && !look.explicitTemplate && !category
      ? ONE_AD[0]?.hookPattern
      : hookFor(look.template)
    return [{ template: look.template, ...(hookPattern ? { hookPattern } : {}) }]
  }
  if (look.explicitTemplate) {
    const hooks = AD_HOOK_PATTERNS.filter((item) => item.pairsWith.includes(look.template))
    return [0, 1, 2].map((index) => {
      const hookPattern = hooks[index]?.id
      return { template: look.template, ...(hookPattern ? { hookPattern } : {}) }
    })
  }
  if (!category) return THREE_ADS
  switch (category) {
    case 'footwear':
    case 'apparel':
      return [
        { template: 'reveal', hookPattern: 'H5' },
        { template: 'motion', hookPattern: 'H2' },
        { template: 'unboxing', hookPattern: 'H6' },
      ]
    case 'skincare':
    case 'beauty':
      return [
        { template: 'talking-head', hookPattern: 'H2' },
        { template: 'texture', hookPattern: 'H6' },
        { template: 'before-and-after', hookPattern: 'H3' },
      ]
    // ENG-2342: a candle has no skin to show before and after, so its set is the one a product with no category gets.
    case 'home fragrance':
      return THREE_ADS
    default: {
      const _exhaustive: never = category
      return _exhaustive
    }
  }
}

export function chooseAdBriefs(input: {
  count: AdSetCount
  durationSec: number
  /** `reel` plans the ENG-2037 Reel: no offer or shop line, it ends on the send line. Default `ad`. */
  mode?: AdMode
  facts: AdProductFacts
  goal?: AdGoal
  styleSetId?: string | null
  claim?: string
  template?: string
  style?: string
  /** ENG-2070: the brand's voice is calm. With no style named, a slot that can run clean-studio does instead of bold-motion. */
  calm?: boolean
  /** ENG-2227: the brand's own music (saved, or from its brand voice). Without it, each style's own. */
  brandMusic?: AdBrief['brandMusic']
  /**
   * ENG-2158: an automation's saved instruction, read into brief fields. They win over the product page.
   * `send` and `promise` are Reel lines, so an ad leaves them out.
   */
  overrides?: AdBriefOverrides
}): AdBrief[] | { error: string } {
  const look = adLookFor({
    category: input.facts.category,
    template: input.template,
    style: input.style,
  })
  if ('error' in look) return look
  const reel = input.mode === 'reel'
  // A Reel sells nothing, so its hook patterns are picked for awareness.
  const goal = input.goal ?? (reel ? 'awareness' : 'sales')
  const claim = optional(input.facts.claim ?? input.claim, 200)
  const productImage = Boolean(input.facts.imageUrl)
  const calmLoud = Boolean(input.calm) && !input.style && look.style === LOUD_STYLE
  const given = input.overrides ?? {}
  // Only a Reel reads "Hands only" or "No people at all" as a cast (plan-ad's briefCast). An ad keeps
  // just the description that is left, so its presenter is never told "Hands only".
  const givenPerson = reel ? given.person : given.person && briefCast('one person', given.person).person
  const person = optional(givenPerson, 300) ?? optional(input.facts.person, 300)
  const setting = optional(given.setting, 120)
  const music = optional(given.music, 120)
  const send = reel ? optional(given.send, 120) : undefined
  const promise = reel ? optional(given.promise, 120) : undefined
  const operatorShots = (given.operatorShots ?? []).map((shot) => clip(shot, 80)).filter(Boolean)
  return slotsFor(input.count, look, input.facts.category ?? null).map((slot) => {
    const pattern = slot.hookPattern ? AD_HOOK_PATTERNS.find((item) => item.id === slot.hookPattern) : undefined
    const hookFits = pattern?.goals.includes(goal) && pattern.pairsWith.includes(slot.template)
    // A calm brand never gets the loud look by default: clean-studio where the template runs it, else its own default.
    const style = calmLoud
      ? (findAdTemplate(slot.template)?.styles.includes(CALM_STYLE) ? CALM_STYLE : undefined)
      : look.style
    return {
      ...(reel ? { mode: 'reel' as const } : {}),
      template: slot.template,
      ...(style ? { style } : {}),
      ...(hookFits && slot.hookPattern ? { hookPattern: slot.hookPattern } : {}),
      product: clip(input.facts.product, 120),
      goal,
      durationSec: input.durationSec,
      ...(productImage ? { productImage: true } : {}),
      ...(optional(input.facts.problem, 200) ? { problem: optional(input.facts.problem, 200) } : {}),
      ...(optional(input.facts.hook, 200) ? { hook: optional(input.facts.hook, 200) } : {}),
      ...(!reel && optional(input.facts.offer, 200) ? { offer: optional(input.facts.offer, 200) } : {}),
      ...(claim ? { claim } : {}),
      ...(!reel && optional(input.facts.cta, 120) ? { cta: optional(input.facts.cta, 120) } : {}),
      ...(person ? { person } : {}),
      ...(setting ? { setting } : {}),
      ...(music ? { music } : {}),
      ...(send ? { send } : {}),
      ...(promise ? { promise } : {}),
      ...(operatorShots.length ? { operatorShots } : {}),
      ...(optional(input.facts.labelText, 80) ? { labelText: optional(input.facts.labelText, 80) } : {}),
      ...(input.styleSetId ? { styleSetId: input.styleSetId } : {}),
      ...(input.brandMusic ? { brandMusic: input.brandMusic } : {}),
    }
  })
}

/**
 * ENG-2158: the brief fields an automation's instruction may set. Each wins over the product page.
 * ENG-2302: `operatorShots` are the instruction's shots; the planner lays them over the timeline.
 */
export type AdBriefOverrides = Pick<AdBrief, 'person' | 'setting' | 'music' | 'send' | 'promise' | 'operatorShots'>

/**
 * ENG-2158: the instruction's never list, as one prompt line. The prompt stays inside PROMPT_MAX: the
 * list is cut from its end. Only the prompt changes, so the captions, the length and the price stay the
 * plan's own. ENG-2302: the shots are not listed here; they are the plan's timeline (`operatorShots`).
 */
export function withInstructionLines(plan: AdPlan, given: { avoid?: readonly string[] }): AdPlan {
  // ENG-2364: the instruction's list and the brand's can share an item; it is listed once.
  const items = (given.avoid ?? []).map((item) => clip(item, 80).replace(/[.;,]+$/, '')).filter(Boolean)
  let avoid = items.filter((item, index) => items.findIndex((other) => other.toLowerCase() === item.toLowerCase()) === index)
  const lineFor = () => (avoid.length ? `Never show or say: ${avoid.join(', ')}.` : '')
  while (avoid.length && plan.prompt.length + 1 + lineFor().length > PROMPT_MAX) avoid = avoid.slice(0, -1)
  const line = lineFor()
  if (!line) return plan
  return { ...plan, prompt: `${plan.prompt} ${line}` }
}

export function withProductAnchor(plan: AdPlan, facts: AdProductFacts): AdPlan {
  const category = facts.category ? ` Category: ${facts.category}.` : ''
  const line = `The product is ${clip(facts.product, 120)}.${category} Show this product from the reference image. Do not replace it with a different product.`
  if (plan.prompt.includes(line) || plan.prompt.length + 1 + line.length > PROMPT_MAX) return plan
  return { ...plan, prompt: `${plan.prompt} ${line}` }
}

export function planAdSet(briefs: readonly AdBrief[]): { ok: true; plans: AdPlan[] } | { ok: false; error: string } {
  const plans: AdPlan[] = []
  for (const brief of briefs) {
    const result = planAd(brief)
    if (!result.ok) return result
    if (result.plan.medium !== 'video') return { ok: false, error: 'make_ad makes a video. The image template is a still: use plan_ad, then start_image.' }
    plans.push(result.plan)
  }
  return { ok: true, plans }
}

const LOUD_STYLE = 'bold-motion'
const CALM_STYLE = 'clean-studio'

/** The reveal template and the brand-tease hook ask for "one bold colour". A calm brand gets its own colour, quietly. */
const BOLD_COLOUR_WORDS: readonly [RegExp, string][] = [
  [/The background floods with one bold brand colour and/g, 'The background settles into a calm backdrop in the brand’s own colour and'],
  [/\bon the bold colour\b/g, 'on that calm backdrop'],
  [/\bon one bold colour\b/g, 'on a calm backdrop in the brand’s own colour'],
]

/** ENG-2070: the same plan for a calm brand, without the "bold colour" set. Captions and length are unchanged. */
export function calmAdPlan(plan: AdPlan): AdPlan {
  let prompt = plan.prompt
  for (const [bold, calm] of BOLD_COLOUR_WORDS) prompt = prompt.replace(bold, calm)
  if (prompt === plan.prompt || prompt.length > PROMPT_MAX) return plan
  return { ...plan, prompt }
}

/**
 * ENG-2132: the plan with its empty middle shots captioned. A product link gives the plan no problem,
 * offer or benefit, so every shot between the hook and the call to action that has no on-screen line
 * and no one speaking gets one of these lines, in order; the last line carries on over any shots left
 * (the burn joins repeats into one caption). A spoken shot keeps no caption, so the text never
 * contradicts the speech or its word timing. Only on-screen text changes: the prompt, and so the
 * video and its price, stay the same. A Reel is left as it is.
 */
export function withBenefitLines(plan: AdPlan, lines: readonly string[]): AdPlan {
  if (lines.length === 0 || plan.mode === 'reel') return plan
  const empty = plan.beats
    .map((beat, index) => ({ beat, index }))
    .filter(({ beat }) => beat.job !== 'hook' && beat.job !== 'cta' && !beat.onScreen?.trim() && !beat.line?.trim() && beat.endSec > beat.startSec)
  if (empty.length === 0) return plan
  const beats = plan.beats.map((beat) => ({ ...beat }))
  empty.forEach(({ index }, order) => {
    const beat = beats[index]
    if (beat) beat.onScreen = lines[Math.min(order, lines.length - 1)]
  })
  return {
    ...plan,
    beats,
    captions: planCaptions(beats),
  }
}

export function withBrandColours(plan: AdPlan, colours: readonly string[]): AdPlan {
  if (colours.length === 0) return plan
  const line = `Brand colours, only where the product or the set already uses them: ${colours.join(', ')}.`
  if (plan.prompt.length + 1 + line.length > PROMPT_MAX) return plan
  return { ...plan, prompt: `${plan.prompt} ${line}` }
}

function startFromPlan(plan: AdPlan): McpVideoStartInput {
  return {
    prompt: plan.prompt,
    model: plan.startVideo.model,
    duration: plan.startVideo.duration,
    ratio: plan.startVideo.ratio,
    resolution: plan.startVideo.resolution,
    generateAudio: plan.startVideo.generateAudio,
    negativePrompt: plan.startVideo.negativePrompt,
  }
}

export function quoteAdPlans(plans: readonly AdPlan[]): AdSetQuote | { ok: false; message: string } {
  const jobs: AdSetJob[] = []
  for (const plan of plans) {
    const start = startFromPlan(plan)
    const quote = prepareMcpVideoQuote(start, {})
    if (!quote.ok) return quote
    jobs.push({
      templateId: plan.template.id,
      templateName: plan.template.name,
      usageCents: quote.usageCents,
      start,
    })
  }
  const usageCents = jobs.reduce((sum, job) => sum + job.usageCents, 0)
  return { ok: true, usageCents, usageDollars: formatUsageDollars(usageCents), jobs }
}

export function adSetQuoteText(
  quote: Pick<AdSetQuote, 'usageCents' | 'usageDollars' | 'jobs'>,
  detail?: {
    product: string
    category?: ProductAdCategory | null
    imageUrl?: string
    style?: string
    reel?: { durationSec: number }
    /** ENG-2070: each ad's opening line, in order. The confirm call passes them back as `hooks`. */
    hooks?: readonly string[]
    /** ENG-2070: this quote's reference. The confirm call passes it back as `quoteRef`. */
    quoteRef?: string
    /** ENG-2132: each ad's middle lines, in order. The confirm call passes them back as `benefits`. */
    benefits?: readonly (readonly string[])[]
    /** ENG-2007 part 2: the caller's offer. Shown, and returned for the yes to pass back as `offer`. */
    offer?: string
  },
): string {
  const count = quote.jobs.length
  const noun = detail?.reel ? 'Reel' : 'ad'
  const what = count === 1 ? `This ${noun} would use` : `These ${count} ${noun}s would use`
  const hooks = detail?.hooks && detail.hooks.length === count ? detail.hooks : null
  const refLine = detail?.quoteRef ? ` quoteRef: ${detail.quoteRef}.` : ''
  // Always returned (empty lists too), so the yes passes back exactly what was shown, even "none".
  const benefits = detail?.benefits && detail.benefits.length === count ? detail.benefits : null
  const shownBenefits = benefits?.some((lines) => lines.length > 0) ? benefits : null
  const offerLine = detail?.offer ? ` offer: ${JSON.stringify(detail.offer)}.` : ''
  const hookLine = `${hooks ? ` hooks: ${JSON.stringify(hooks)}.` : ''}${benefits ? ` benefits: ${JSON.stringify(benefits)}.` : ''}${offerLine}`
  const price = `${what} ${quote.usageDollars}. Say yes to start. confirmedUsageCents: ${quote.usageCents}.${refLine}${hookLine} Nothing is posted.`
  if (!detail) return price
  const identity = [
    `Product: ${detail.product}.`,
    `Category: ${detail.category ?? 'unknown'}.`,
    detail.imageUrl ? `Image: ${detail.imageUrl}.` : '',
    `Template: ${quote.jobs.map((job) => job.templateId).join(', ')}.`,
    detail.style ? `Style: ${detail.style}.` : '',
    detail.offer ? `End card offer: "${detail.offer}".` : '',
    hooks
      ? (hooks.length === 1
        ? `Opening line: "${hooks[0]}".`
        : `Opening lines: ${hooks.map((hook, index) => `${index + 1}. "${hook}"`).join(' ')}.`)
      : '',
    shownBenefits
      ? (shownBenefits.length === 1
        ? `On-screen lines: ${shownBenefits[0]!.map((line) => `"${line}"`).join(', ')}.`
        : `On-screen lines: ${shownBenefits.map((lines, index) => `${index + 1}. ${lines.map((line) => `"${line}"`).join(', ') || 'none'}`).join(' ')}.`)
      : '',
    detail.reel ? `Reel, ${detail.reel.durationSec} s: it ends on a send line, with no offer or shop line.` : '',
  ].filter(Boolean).join(' ')
  return `${identity} ${price}`
}

export function chargeInputsForAdSet(
  quote: AdSetQuote,
  confirmed: number | undefined,
  idempotencyBase?: string,
): { ready: false; text: string } | { ready: true; inputs: McpVideoStartInput[]; usageCents: number; usageDollars: string } {
  if (confirmed !== quote.usageCents) {
    return { ready: false, text: adSetQuoteText(quote) }
  }
  const inputs = quote.jobs.map((job, index) => {
    const key = idempotencyBase ? `${idempotencyBase}:${index + 1}` : undefined
    return {
      ...job.start,
      confirmedUsageCents: job.usageCents,
      ...(key ? { idempotencyKey: key } : {}),
    }
  })
  return { ready: true, inputs, usageCents: quote.usageCents, usageDollars: quote.usageDollars }
}

/** The per-video quote `start_video` will compute again for this charge input. */
export function requoteChargeInput(input: McpVideoStartInput): McpVideoQuote | { ok: false; message: string } {
  const { confirmedUsageCents: _confirmed, idempotencyKey: _key, ...start } = input
  return prepareMcpVideoQuote(start, {})
}
