/**
 * One product link to one or three planned ads, and one price for the set.
 * `make_ad` and the later store-link ad set (ENG-1901) both call this.
 * It plans through `planAd` and prices through `prepareMcpVideoQuote`, the same
 * body `start_video` charges, so the quoted cents are the cents that get charged.
 */

import {
  AD_DURATION_DEFAULT,
  type AdFormatId,
} from '@/lib/ads/ad-templates'
import { AD_HOOK_PATTERNS, type AdGoal, type AdHookPatternId } from '@/lib/ads/ad-hooks'
import { clampAdDuration, planAd, type AdBrief, type AdPlan } from '@/lib/ads/plan-ad'
import type { UgcAdBrief } from '@/lib/ai/ugc-ad-brief'
import { prepareMcpVideoQuote, type McpVideoQuote } from '@/lib/mcp/video-quote'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { formatUsageDollars } from '@/lib/usage/prices'

export const AD_SET_COUNTS = [1, 3] as const
export type AdSetCount = (typeof AD_SET_COUNTS)[number]

const PROMPT_MAX = 5000

const ONE_AD: readonly { template: AdFormatId; hookPattern: AdHookPatternId }[] = [
  { template: 'talking-head', hookPattern: 'H2' },
]

const THREE_ADS: readonly { template: AdFormatId; hookPattern: AdHookPatternId }[] = [
  { template: 'talking-head', hookPattern: 'H2' },
  { template: 'problem', hookPattern: 'H4' },
  { template: 'reveal', hookPattern: 'H5' },
]

export type AdProductFacts = {
  product: string
  problem?: string
  hook?: string
  offer?: string
  claim?: string
  cta?: string
  person?: string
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
  | { ok: true; count: AdSetCount; durationSec: number }
  | { ok: false; ask: string }

function clip(value: string | undefined, max: number): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function optional(value: string | undefined, max: number): string | undefined {
  const next = clip(value, max)
  return next || undefined
}

export function resolveMakeAdRequest(input: { count?: number; durationSec?: number }): MakeAdRequest {
  const count = input.count ?? 1
  if (count !== 1 && count !== 3) {
    return { ok: false, ask: 'Pick one ad or three. One is the usual choice.' }
  }
  return { ok: true, count, durationSec: clampAdDuration(input.durationSec ?? AD_DURATION_DEFAULT) }
}

export function factsFromPageTitle(title: string): AdProductFacts | null {
  const product = clip(title, 120)
  if (!product) return null
  return { product }
}

export function factsFromUgcBrief(brief: UgcAdBrief): AdProductFacts | null {
  const product = clip(brief.productName, 120)
  if (!product) return null
  return {
    product,
    problem: optional(brief.character.note || brief.reason, 200),
    hook: optional(brief.slices[0]?.line, 200),
    person: optional(brief.personCard, 300),
  }
}

function slotsFor(count: AdSetCount): readonly { template: AdFormatId; hookPattern: AdHookPatternId }[] {
  switch (count) {
    case 1:
      return ONE_AD
    case 3:
      return THREE_ADS
    default: {
      const _exhaustive: never = count
      return _exhaustive
    }
  }
}

export function chooseAdBriefs(input: {
  count: AdSetCount
  durationSec: number
  facts: AdProductFacts
  goal?: AdGoal
  styleSetId?: string | null
  claim?: string
}): AdBrief[] {
  const goal = input.goal ?? 'sales'
  const claim = optional(input.facts.claim ?? input.claim, 200)
  return slotsFor(input.count).map((slot) => {
    const pattern = AD_HOOK_PATTERNS.find((item) => item.id === slot.hookPattern)
    const hookFits = pattern?.goals.includes(goal) && pattern.pairsWith.includes(slot.template)
    return {
      template: slot.template,
      ...(hookFits ? { hookPattern: slot.hookPattern } : {}),
      product: clip(input.facts.product, 120),
      goal,
      durationSec: input.durationSec,
      ...(optional(input.facts.problem, 200) ? { problem: optional(input.facts.problem, 200) } : {}),
      ...(optional(input.facts.hook, 200) ? { hook: optional(input.facts.hook, 200) } : {}),
      ...(optional(input.facts.offer, 200) ? { offer: optional(input.facts.offer, 200) } : {}),
      ...(claim ? { claim } : {}),
      ...(optional(input.facts.cta, 120) ? { cta: optional(input.facts.cta, 120) } : {}),
      ...(optional(input.facts.person, 300) ? { person: optional(input.facts.person, 300) } : {}),
      ...(input.styleSetId ? { styleSetId: input.styleSetId } : {}),
    }
  })
}

export function planAdSet(briefs: readonly AdBrief[]): { ok: true; plans: AdPlan[] } | { ok: false; error: string } {
  const plans: AdPlan[] = []
  for (const brief of briefs) {
    const result = planAd(brief)
    if (!result.ok) return result
    plans.push(result.plan)
  }
  return { ok: true, plans }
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

export function adSetQuoteText(quote: Pick<AdSetQuote, 'usageCents' | 'usageDollars' | 'jobs'>): string {
  const count = quote.jobs.length
  const what = count === 1 ? 'This ad would use' : `These ${count} ads would use`
  return `${what} ${quote.usageDollars}. Say yes to start. confirmedUsageCents: ${quote.usageCents}. Nothing is posted.`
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
