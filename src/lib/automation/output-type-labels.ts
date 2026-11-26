/**
 * Client-safe automation output labels and row readers.
 *
 * Keep this module free of server-only imports (`server-only`, Supabase service clients,
 * MCP quote/pricing chains). Client components (AutomationCard, automations page) import here.
 * Server quote/pricing stays in `output-type.ts`.
 */

import type { AdMode } from '@/lib/ads/ad-templates'

/** An automation post is saved waiting for a person. It is not approved and it is not posted. */
export const AUTOMATION_POST_REVIEW_STATUS = 'pending_review' as const

export const AUTOMATION_OUTPUT_TYPES = ['post', 'ad', 'story'] as const
export type AutomationOutputType = (typeof AUTOMATION_OUTPUT_TYPES)[number]

export const AUTOMATION_QUERY_PARAM = 'automation'

export type AdAutomationFields = {
  productUrl: string
  template: string | null
  style: string | null
  durationSec: number | null
  /**
   * ENG-2158: `reel` makes make_ad's organic Reel (no offer or shop line, ends on a send line). Saved as
   * `selection_criteria.ad_mode`, so no column. Missing reads as `ad`, so every older row is unchanged.
   */
  mode?: AdMode
}

export type StoryAutomationFields = {
  template: string | null
  style: string | null
  durationSec: number | null
}

export type AutomationOutput =
  | { type: 'post' }
  | ({
      type: 'ad'
      confirmedRunCents: number | null
      lastResultId: string | null
      /** ENG-2158: the saved instruction (`selection_criteria.instruction`). make_ad follows it on every run. */
      instruction?: string | null
    } & AdAutomationFields)
  | ({
      type: 'story'
      confirmedRunCents: number | null
      lastResultId: string | null
      /** ENG-2397: the saved instruction. Each run generates a fresh story concept and creates the video. */
      instruction?: string | null
    } & StoryAutomationFields)

type Row = {
  output_type?: unknown
  ad_product_url?: unknown
  ad_template?: unknown
  ad_style?: unknown
  ad_duration_sec?: unknown
  confirmed_run_cents?: unknown
  last_result_id?: unknown
  selection_criteria?: unknown
  [key: string]: unknown
}

function criteriaOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** ENG-2158: only `reel` is a Reel. Anything else, or nothing, is an ad. */
export function adModeOf(value: unknown): AdMode {
  return value === 'reel' ? 'reel' : 'ad'
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/** A missing or unknown type is a post, so a row from before this column still makes a draft. */
export function readAutomationOutput(row: object | null | undefined): AutomationOutput {
  const record = row as Row | null | undefined
  const cents = record?.confirmed_run_cents
  const criteria = criteriaOf(record?.selection_criteria)
  const durationSec = typeof record?.ad_duration_sec === 'number' && Number.isInteger(record.ad_duration_sec)
    ? record.ad_duration_sec
    : null
  const confirmedRunCents = typeof cents === 'number' && Number.isInteger(cents) ? cents : null
  const lastResultId = text(record?.last_result_id)
  const instruction = text(criteria.instruction)

  if (record?.output_type === 'story') {
    return {
      type: 'story',
      template: text(record.ad_template),
      style: text(record.ad_style),
      durationSec,
      confirmedRunCents,
      lastResultId,
      instruction,
    }
  }

  if (record?.output_type !== 'ad') return { type: 'post' }
  return {
    type: 'ad',
    productUrl: text(record.ad_product_url) ?? '',
    template: text(record.ad_template),
    style: text(record.ad_style),
    durationSec,
    mode: adModeOf(criteria.ad_mode),
    confirmedRunCents,
    lastResultId,
    instruction,
  }
}

export function sameAdFields(left: AdAutomationFields, right: AdAutomationFields): boolean {
  return left.productUrl === right.productUrl
    && left.template === right.template
    && left.style === right.style
    && left.durationSec === right.durationSec
    && adModeOf(left.mode) === adModeOf(right.mode)
}

export function sameStoryFields(left: StoryAutomationFields, right: StoryAutomationFields): boolean {
  return left.template === right.template
    && left.style === right.style
    && left.durationSec === right.durationSec
}

export function makesLabel(output: AutomationOutput): string {
  if (output.type === 'story') return 'Makes a story video'
  if (output.type !== 'ad') return 'Makes a post'
  return output.mode === 'reel' ? 'Makes a Reel' : 'Makes an ad'
}

/** Confirm dialog title when running an automation now. */
export function runNowDialogTitle(outputType: string | null | undefined): string {
  if (outputType === 'story') return 'Run this story video?'
  if (outputType === 'ad') return 'Run this ad?'
  return 'Run now?'
}

/** Confirm dialog title when turning an automation on. */
export function activateDialogTitle(outputType: string | null | undefined): string {
  if (outputType === 'story') return 'Turn this story video on?'
  if (outputType === 'ad') return 'Turn this ad on?'
  return 'Turn this on?'
}
