/**
 * What an automation makes. Post and ad rules live here, and nowhere else.
 * A post run is one unpublished feed draft that waits for approval. An ad run is one make_ad video
 * (Seedance 2.5, 9:16, 15s unless a length is saved) saved to the library.
 * Nothing is posted to a platform.
 *
 * Client components must import labels from `output-type-labels.ts` — this file pulls MCP/video
 * quote code that imports `server-only` modules.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  AD_DURATION_DEFAULT,
  AD_DURATION_MAX,
  AD_DURATION_MIN,
  AD_RATIO,
  findAdTemplate,
  type AdMode,
} from '@/lib/ads/ad-templates'
import { findAdStyle } from '@/lib/ads/ad-styles'
import {
  chooseAdBriefs,
  planAdSet,
  quoteAdPlans,
  resolveMakeAdRequest,
} from '@/lib/ads/ads-from-product-link'
import { libraryCheckPath } from '@/lib/mcp/library-check-path'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'
import { prepareMcpVideoQuote } from '@/lib/mcp/video-quote'
import { CHAT_MESSAGE_TYPICAL_CENTS, formatUsageDollars, PIECE_MAX_QUOTE_CENTS } from '@/lib/usage/prices'
import { workspaceLibraryPieceHref } from '@/components/workspace/open-piece-param'
import {
  adModeOf,
  AUTOMATION_QUERY_PARAM,
  sameAdFields,
  sameStoryFields,
  type AdAutomationFields,
  type AutomationOutput,
  type AutomationOutputType,
  type StoryAutomationFields,
} from '@/lib/automation/output-type-labels'

export {
  activateDialogTitle,
  adModeOf,
  AUTOMATION_OUTPUT_TYPES,
  AUTOMATION_POST_REVIEW_STATUS,
  AUTOMATION_QUERY_PARAM,
  makesLabel,
  readAutomationOutput,
  runNowDialogTitle,
  sameAdFields,
  sameStoryFields,
} from '@/lib/automation/output-type-labels'
export type {
  AdAutomationFields,
  AutomationOutput,
  AutomationOutputType,
  StoryAutomationFields,
} from '@/lib/automation/output-type-labels'

const URL_MAX = 2000

/** Same Seedance call `executeStoryAutomation` / startVideo uses (ENG-2420). */
export const STORY_VIDEO_MODEL = 'seedance-2-5' as const
export const STORY_VIDEO_RESOLUTION = '720p' as const
export const STORY_VIDEO_RATIO = AD_RATIO
export const STORY_VIDEO_GENERATE_AUDIO = true as const
export const STORY_VIDEO_NEGATIVE_PROMPT =
  'product packaging, shop link, buy now, talking-head UGC, static pose, frozen characters'

export type AdAutomationQuote = {
  ok: true
  usageCents: number
  usageDollars: string
  /** One short line. The same words on the website and in the MCP reply. */
  line: string
  durationSec: number
  /** ENG-2158: what one run makes, as the line names it. */
  noun: 'ad' | 'Reel'
}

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

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function optionalId(value: unknown, kind: 'template' | 'style'): { ok: true; id: string | null } | { ok: false; error: string } {
  const raw = text(value)
  if (!raw) return { ok: true, id: null }
  if (kind === 'template') {
    const template = findAdTemplate(raw)
    if (!template) return { ok: false, error: `No template called "${raw}".` }
    if (template.id === 'image') {
      return { ok: false, error: 'An automation ad is a video. The image template is not available here.' }
    }
    return { ok: true, id: template.id }
  }
  const style = findAdStyle(raw)
  if (!style) return { ok: false, error: `No style called "${raw}".` }
  return { ok: true, id: style.id }
}

/**
 * Exact startVideo option fields for a story run (model, duration, ratio, resolution, audio).
 * Quote and run must share this so confirmed_run_cents matches (ENG-2420).
 */
export function storyVideoStartOptions(durationSec?: number | null): Pick<
  McpVideoStartInput,
  'model' | 'duration' | 'ratio' | 'resolution' | 'generateAudio' | 'negativePrompt'
> {
  const duration = typeof durationSec === 'number' && Number.isInteger(durationSec) && durationSec > 0
    ? durationSec
    : AD_DURATION_DEFAULT
  return {
    model: STORY_VIDEO_MODEL,
    duration,
    ratio: STORY_VIDEO_RATIO,
    resolution: STORY_VIDEO_RESOLUTION,
    generateAudio: STORY_VIDEO_GENERATE_AUDIO,
    negativePrompt: STORY_VIDEO_NEGATIVE_PROMPT,
  }
}

/**
 * The page an ad run uses. A saved product link wins. An empty one uses the brand website.
 * Both empty is a refusal: callers charge nothing. A failed read is `unread`, so a retry can try again.
 */
export async function resolveAdPage(
  client: SupabaseClient,
  workspaceId: string,
  adProductUrl: string,
): Promise<
  | { ok: true; url: string; fromWebsite: boolean }
  | { ok: false; reason: 'missing' | 'unread' }
> {
  const saved = adProductUrl.trim()
  if (saved) return { ok: true, url: saved, fromWebsite: false }
  if (!workspaceId) return { ok: false, reason: 'missing' }
  const { data, error } = await client
    .from('client_workspaces')
    .select('website_url')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) return { ok: false, reason: 'unread' }
  const website = (data as { website_url?: unknown } | null)?.website_url
  if (typeof website !== 'string' || !website.trim()) return { ok: false, reason: 'missing' }
  const parsed = productUrl(website)
  if (!parsed.ok) return { ok: false, reason: 'missing' }
  return { ok: true, url: parsed.url, fromWebsite: true }
}

function productUrl(value: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const raw = text(value)
  if (!raw || raw.length > URL_MAX) return { ok: false, error: 'A product link is required.' }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return { ok: false, error: 'The product link must be a web address.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'The product link must start with http or https.' }
  }
  const host = parsed.hostname.toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.local') || /^[\d.]+$/.test(host) || host.includes(':')) {
    return { ok: false, error: 'The product link must be a public web address.' }
  }
  return { ok: true, url: parsed.toString() }
}

function durationSec(value: unknown): { ok: true; durationSec: number | null } | { ok: false; error: string } {
  if (value === undefined || value === null || value === '') return { ok: true, durationSec: null }
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number) || number < AD_DURATION_MIN || number > AD_DURATION_MAX) {
    return { ok: false, error: `Length must be ${AD_DURATION_MIN} to ${AD_DURATION_MAX} seconds.` }
  }
  return { ok: true, durationSec: number }
}

function provided(body: Row, keys: string[]): { present: true; value: unknown } | { present: false } {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) {
      return { present: true, value: body[key] }
    }
  }
  return { present: false }
}

function touched(body: Row, keys: string[]): boolean {
  return provided(body, keys).present
}

/**
 * Read an output choice off a create or update body.
 * When `current` is set and the body does not mention output fields, the saved choice stays.
 */
export function outputFromBody(
  body: Row,
  current?: AutomationOutput,
): { ok: true; output: AutomationOutput; changed: boolean } | { ok: false; error: string } {
  const keys = [
    'output_type', 'product_url', 'ad_product_url', 'template', 'ad_template',
    'style', 'ad_style', 'duration_sec', 'ad_duration_sec', 'ad_mode', 'mode',
  ]
  if (current && !touched(body, keys)) return { ok: true, output: current, changed: false }

  const requested = provided(body, ['output_type'])
  const requestedType = requested.present ? requested.value : undefined
  let type: AutomationOutputType
  if (requestedType === undefined || requestedType === null || requestedType === '') {
    type = current?.type ?? 'post'
  } else if (requestedType === 'post' || requestedType === 'ad' || requestedType === 'story') {
    type = requestedType
  } else {
    return { ok: false, error: 'Output must be post, ad, or story.' }
  }

  if (type === 'post') {
    // Missing current means the default is already post, so create bodies are unchanged.
    return { ok: true, output: { type: 'post' }, changed: (current?.type ?? 'post') !== 'post' }
  }

  if (type === 'story') {
    const saved = current?.type === 'story' ? current : null
    const templateField = provided(body, ['template', 'ad_template'])
    const template = optionalId(templateField.present ? templateField.value : saved?.template, 'template')
    const styleField = provided(body, ['style', 'ad_style'])
    const style = optionalId(styleField.present ? styleField.value : saved?.style, 'style')
    const durationField = provided(body, ['duration_sec', 'ad_duration_sec'])
    const duration = durationField.present && typeof durationField.value === 'number'
      ? durationField.value
      : saved?.durationSec ?? null
    if (!template.ok) return { ok: false, error: template.error }
    if (!style.ok) return { ok: false, error: style.error }
    if (duration !== null && (duration < AD_DURATION_MIN || duration > AD_DURATION_MAX)) {
      return { ok: false, error: `Duration must be ${AD_DURATION_MIN}–${AD_DURATION_MAX} seconds.` }
    }
    const output: Extract<AutomationOutput, { type: 'story' }> = {
      type: 'story',
      template: template.id,
      style: style.id,
      durationSec: duration,
      confirmedRunCents: current?.type === 'story' ? current.confirmedRunCents : null,
      lastResultId: current?.type === 'story' ? current.lastResultId : null,
      ...(current?.type === 'story' && current.instruction !== undefined ? { instruction: current.instruction } : {}),
    }
    const previous: StoryAutomationFields | null = current?.type === 'story' ? current : null
    const changed = !previous || !sameStoryFields(previous, output)
    return { ok: true, output, changed }
  }

  const saved = current?.type === 'ad' ? current : null
  const urlField = provided(body, ['product_url', 'ad_product_url'])
  const rawUrl = text(urlField.present ? urlField.value : saved?.productUrl)
  // An empty product link is allowed here. Create, turn-on, Run now and the cron fill it from
  // the brand website, and refuse before any charge when that is empty too.
  const url = rawUrl ? productUrl(rawUrl) : { ok: true as const, url: '' }
  if (!url.ok) return url
  const templateField = provided(body, ['template', 'ad_template'])
  const template = optionalId(templateField.present ? templateField.value : saved?.template, 'template')
  if (!template.ok) return template
  const styleField = provided(body, ['style', 'ad_style'])
  const style = optionalId(styleField.present ? styleField.value : saved?.style, 'style')
  if (!style.ok) return style
  const durationField = provided(body, ['duration_sec', 'ad_duration_sec'])
  const duration = durationSec(durationField.present ? durationField.value : saved?.durationSec)
  if (!duration.ok) return duration
  const modeField = provided(body, ['ad_mode', 'mode'])
  const rawMode = modeField.present ? modeField.value : saved?.mode
  if (rawMode !== undefined && rawMode !== null && rawMode !== '' && rawMode !== 'ad' && rawMode !== 'reel') {
    return { ok: false, error: 'Ad mode must be ad or reel.' }
  }

  const next: AutomationOutput = {
    type: 'ad',
    productUrl: url.url,
    template: template.id,
    style: style.id,
    durationSec: duration.durationSec,
    mode: adModeOf(rawMode),
    confirmedRunCents: current?.type === 'ad' ? current.confirmedRunCents : null,
    lastResultId: current?.type === 'ad' ? current.lastResultId : null,
    ...(current?.type === 'ad' && current.instruction !== undefined ? { instruction: current.instruction } : {}),
  }
  const previous: AdAutomationFields | null = current?.type === 'ad' ? current : null
  const changed = !previous || !sameAdFields(previous, next)
  return { ok: true, output: next, changed }
}

/**
 * A post run has no single price until the piece exists.
 * The figure is the existing 20-slide quote (65 cents plus 23 cents a slide). It is the
 * expected cost of that size, not a ceiling: a longer deck is still charged per slide.
 * A headless turn can also call watch_video, and make_reel or a styled video when those
 * switches are on. Those prices are not included here.
 * The chat turn is charged afterwards at its real cost, about the typical message.
 */
export function quotePostAutomation(): { pieceQuoteCents: number; typicalTurnCents: number; line: string } {
  return {
    pieceQuoteCents: PIECE_MAX_QUOTE_CENTS,
    typicalTurnCents: CHAT_MESSAGE_TYPICAL_CENTS,
    line: `About ${formatUsageDollars(PIECE_MAX_QUOTE_CENTS)} for a 20-slide piece, plus any video tools the run uses. Say yes to run it.`,
  }
}

/**
 * The per-run price `make_ad` would quote for these choices. One ad, the saved length or 15 seconds.
 * ENG-2158: a Reel is quoted as make_ad plans it, 15 to 20 seconds, so the run's live price matches.
 * Story videos use {@link quoteStoryAutomation} (same prepareMcpVideoQuote inputs as startVideo).
 */
export function quoteAdAutomation(fields: {
  template?: string | null
  style?: string | null
  durationSec?: number | null
  mode?: AdMode | null
}): AdAutomationQuote | { ok: false; error: string } {
  const reel = fields.mode === 'reel'
  const request = resolveMakeAdRequest({
    count: 1,
    ...(fields.durationSec != null ? { durationSec: fields.durationSec } : {}),
    ...(reel ? { mode: 'reel' as const } : {}),
  })
  if (!request.ok) return { ok: false, error: request.ask }
  const duration = request.durationSec
  const briefs = chooseAdBriefs({
    count: 1,
    durationSec: duration,
    ...(reel ? { mode: 'reel' as const } : {}),
    facts: { product: 'Product' },
    ...(fields.template ? { template: fields.template } : {}),
    ...(fields.style ? { style: fields.style } : {}),
  })
  if (!Array.isArray(briefs)) return { ok: false, error: briefs.error }
  const planned = planAdSet(briefs)
  if (!planned.ok) return { ok: false, error: planned.error }
  const quote = quoteAdPlans(planned.plans)
  if (!quote.ok) return { ok: false, error: quote.message }
  const noun = reel ? 'Reel' : 'ad'
  return {
    ok: true,
    usageCents: quote.usageCents,
    usageDollars: quote.usageDollars,
    line: `This ${noun} uses ${quote.usageDollars} each run. Say yes to continue.`,
    durationSec: duration,
    noun: reel ? 'Reel' : 'ad',
  }
}

/**
 * ENG-2420: story run price from the same prepareMcpVideoQuote path startVideo uses
 * (seedance-2-5, 9:16, 720p, audio on, saved duration or 15s). Image reference count does not
 * change the Seedance hold tier; the run still attaches brand photos at start time.
 */
export function quoteStoryAutomation(fields: {
  durationSec?: number | null
}): AdAutomationQuote | { ok: false; error: string } {
  const options = storyVideoStartOptions(fields.durationSec)
  const quote = prepareMcpVideoQuote({
    prompt: 'Story video',
    ...options,
  }, {})
  if (!quote.ok) return { ok: false, error: quote.message }
  return {
    ok: true,
    usageCents: quote.usageCents,
    usageDollars: quote.usageDollars,
    line: `This story video uses ${quote.usageDollars} each run. Say yes to continue.`,
    durationSec: options.duration!,
    noun: 'Reel',
  }
}

const STAGING_ORIGIN = 'https://stg.a47media.com'
const PRODUCTION_ORIGIN = 'https://a47media.com'

/** A public link host. A deployment URL is never one of these. */
function stableOrigin(value: string | undefined): string | null {
  const raw = value?.trim()
  if (!raw) return null
  try {
    const url = new URL(raw.includes('://') ? raw : `https://${raw}`)
    const host = url.hostname.toLowerCase()
    if (host === 'stg.a47media.com') return STAGING_ORIGIN
    if (host === 'a47media.com' || host === 'www.a47media.com') return PRODUCTION_ORIGIN
    if (host === 'localhost' || host === '127.0.0.1') return `${url.protocol}//${url.host}`
    return null
  } catch {
    return null
  }
}

/**
 * Where an automation link should open.
 * Staging is stg.a47media.com. Production is a47media.com.
 * A local dev server may use its own origin. A Vercel deployment host is never used.
 */
export function automationLinkOrigin(): string {
  const configured = stableOrigin(process.env.NEXT_PUBLIC_APP_URL)
  if (configured) return configured
  if (process.env.VERCEL_ENV === 'production') return PRODUCTION_ORIGIN
  if (process.env.VERCEL_ENV === 'preview') return STAGING_ORIGIN
  return 'http://localhost:3000'
}

function automationLink(path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`
  return `${automationLinkOrigin()}${suffix}`
}

export function automationPageUrl(workspaceId: string, automationId: string): string | null {
  if (!workspaceId || !automationId) return null
  return automationLink(
    `/w/${workspaceId}/automations?${AUTOMATION_QUERY_PARAM}=${encodeURIComponent(automationId)}`,
  )
}

export function postResultUrl(workspaceId: string, draftId: string): string | null {
  if (!workspaceId || !draftId) return null
  return automationLink(workspaceLibraryPieceHref(workspaceId, draftId))
}

/** The ad's library Check link, on the stable app origin for this environment. */
export function adResultUrl(generationId: string): string | null {
  const path = libraryCheckPath(generationId)
  return path ? automationLink(path) : null
}

export function resultUrlFor(workspaceId: string, output: AutomationOutput, draftId: string | null): string | null {
  switch (output.type) {
    case 'post':
      return draftId ? postResultUrl(workspaceId, draftId) : null
    case 'ad':
    case 'story':
      return output.lastResultId ? adResultUrl(output.lastResultId) : null
    default: {
      const _exhaustive: never = output
      return _exhaustive
    }
  }
}
