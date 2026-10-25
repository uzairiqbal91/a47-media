/**
 * ENG-1637 — Settings → Usage: where this week went, and one row per job. Browser-safe, pure.
 *
 * A job is one `usage_charges` ref (`mr:` media request, `dd:` / `il:` / `mu:` dedupe id). Its hold,
 * settle and refund rows in `credit_transactions` fold into one final cost, split into the weekly
 * allowance and extra usage. The weekly part is shown as a share of the week, never in dollars
 * (Andre, 24 Oct 2026: "$3.75 a week" reads as $15 of a $19 plan); extra usage stays in dollars.
 */
import { formatUsageDollars } from '@/lib/usage/prices'

export type UsageCategory = 'video' | 'image' | 'voice' | 'music' | 'prompt' | 'agent' | 'other'

export const USAGE_CATEGORIES: readonly UsageCategory[] = ['video', 'image', 'voice', 'music', 'prompt', 'agent', 'other']

export const USAGE_CATEGORY_LABELS: Record<UsageCategory, string> = {
  video: 'Videos',
  image: 'Images',
  voice: 'Voice',
  music: 'Music & sound',
  prompt: 'Prompt help',
  agent: 'Mission Control',
  other: 'Other',
}

export function isUsageCategory(value: unknown): value is UsageCategory {
  return typeof value === 'string' && (USAGE_CATEGORIES as readonly string[]).includes(value)
}

/**
 * Mission Control work, by its ledger description. Plain alternation, so the server can run the same
 * pattern in Postgres (`imatch`) to ask whether someone has any Mission Control rows at all.
 */
export const AGENT_DESCRIPTION_PATTERN = 'mission control|agent|scheduled|morning|make_reel|chat reel|research a topic|scan_trending'

// Order matters: Mission Control work names reels and carousels, so it is matched before video.
const CATEGORY_PATTERNS: ReadonlyArray<[UsageCategory, RegExp]> = [
  ['agent', new RegExp(AGENT_DESCRIPTION_PATTERN, 'i')],
  ['prompt', /enhance|prompt chat|improve prompt/i],
  ['voice', /\bvoice\b|tts/i],
  ['music', /music|sound scene/i],
  ['video', /video|reel|upscale|seedance|kling|minimax|happyhorse|\bwan\b|restyle|object swap|motion/i],
  ['image', /image|seedream|layer|graphic|style set|carousel/i],
]

/** The job's type: a media request's own kind first, else read from the ledger description. */
export function usageCategory(description: string | null | undefined, mediaKind?: string | null): UsageCategory {
  if (mediaKind === 'video') return 'video'
  if (mediaKind === 'image') return 'image'
  const text = description ?? ''
  for (const [category, pattern] of CATEGORY_PATTERNS) if (pattern.test(text)) return category
  return 'other'
}

const internalParenthetical = /\s*\((?=[^)]*(?:\/|_|qwen|gpt|ilmu|voice[_-]|[0-9a-f]{8}-[0-9a-f-]{27,}))[^)]*\)/gi
const imageCount = /^AI Image generation: (\d+) image\(s\)$/i
const amountDetail = /^(?:\d[\d,]* (?:credits?|cents?)(?: of usage)?|\$\d[\d,]*(?:\.\d+)?(?: of usage)?)$/i
const generationIdDetail = /^gen\s+[0-9a-f]{8}-[0-9a-f-]{27,}$/i
const holdWording = /\s*[—:-]?\s*(?:\d+ cents held,? )?settled to the exact cost$/i
const reservationWording = /^temporary\s+|\s+reservation$/gi
// Only bracketed amounts and "N cents of usage": "30 credits became $4.50" keeps its words.
const inlineAmount = /\s*\(\d[\d,]* (?:credits?|cents?)(?: of usage)?\)|\s*\b\d[\d,]* cents of usage\b/gi

function cleanPart(value: string): string {
  return value.replace(internalParenthetical, '').replace(holdWording, '').replace(reservationWording, '').replace(inlineAmount, '').trim()
}

/** "Seedance 2.5 video — 4s @ 480p — 146 cents of usage" → title "Seedance 2.5 video", detail "4s @ 480p". */
export function activityTitle(description: string | null | undefined, fallback: string): { title: string; detail: string | null } {
  const text = description?.trim()
  if (!text) return { title: fallback, detail: null }
  const images = imageCount.exec(text)
  if (images) return { title: 'AI image', detail: images[1] === '1' ? null : `${images[1]} images` }
  const parts = text.split(/\s+—\s+/).map((part) => part.trim()).filter(Boolean)
  const title = cleanPart(parts[0] ?? '') || fallback
  const detail = parts.slice(1)
    .filter((part) => !amountDetail.test(part) && !generationIdDetail.test(part))
    .map(cleanPart)
    .filter(Boolean)
  return { title, detail: detail.length > 0 ? detail.join(' · ') : null }
}

/** One row of the Activity list. Cents are what the job finally cost, after holds were settled. */
export type UsageActivityItem = {
  /** The charge ref for a job; the ledger row id for usage added or an unmatched charge. */
  id: string
  at: string
  kind: 'job' | 'added'
  category: UsageCategory | null
  title: string
  detail: string | null
  /** From this week's allowance (a job) — shown as a share of the week. */
  weeklyCents: number
  /** From extra usage (a job), or the extra usage added ('added'; negative for a staff adjustment down). */
  extraCents: number
  /**
   * A charge with no `usage_charges` row: recorded while the person had unlimited usage, so
   * nothing was taken. Shown as "Not charged (unlimited)", never as a cost.
   */
  unsplitCents: number
  /** Charged and then returned in full (a failed or cancelled job). */
  returnedInFull: boolean
  /** The library item it made, when there is one. */
  resultHref: string | null
  /** Ledger row for "View request details" (GET /api/credits/transactions/[id]). */
  ledgerId: string | null
  hasRequestDetails: boolean
}

export type UsageWeekBreakdown = {
  rows: Array<{ category: UsageCategory; jobs: number; weeklyCents: number }>
  extraSpentCents: number
}

export type UsageActivityPage = {
  items: UsageActivityItem[]
  /** Pass back as `before` for the next page; null when there is no more. */
  nextBefore: string | null
  week: UsageWeekBreakdown | null
  /** First unfiltered page only: whether any row since the switch is Mission Control work (shows its filter). */
  hasAgentActivity?: boolean
}

/**
 * Share of the week as display text: "18% of week", "<1% of week". Rounded down, like the week
 * bar (weekUsedPercent), so a type never reads more than the bar. Null without a limit or a cost.
 */
export function formatWeekShare(cents: number, weeklyLimitCents: number | null | undefined): string | null {
  if (!weeklyLimitCents || weeklyLimitCents <= 0 || !(cents > 0)) return null
  const percent = (cents / weeklyLimitCents) * 100
  return percent < 1 ? '<1% of week' : `${Math.floor(percent)}% of week`
}

/** Widths for the split bar (0–100 each), scaled down together when a mid-week downgrade overfills it. */
export function splitBarWidths(cents: readonly number[], weeklyLimitCents: number | null | undefined): number[] {
  if (!weeklyLimitCents || weeklyLimitCents <= 0) return cents.map(() => 0)
  const total = cents.reduce((sum, value) => sum + Math.max(0, value), 0)
  const scale = total > weeklyLimitCents ? weeklyLimitCents / total : 1
  return cents.map((value) => (Math.max(0, value) / weeklyLimitCents) * 100 * scale)
}

/** The weekly part of a cost; "weekly usage" when there is no current limit to measure against (paused plan). */
function weeklyPart(cents: number, weeklyLimitCents: number | null | undefined): string | null {
  if (!(cents > 0)) return null
  return formatWeekShare(cents, weeklyLimitCents) ?? 'weekly usage'
}

/** What a row says it cost: "18% of week", "$1.01 extra usage", both, or "Returned in full". */
export function activityCostLabel(item: UsageActivityItem, weeklyLimitCents: number | null | undefined): string {
  if (item.kind === 'added') return `${item.extraCents < 0 ? '−' : '+'}${formatUsageDollars(Math.abs(item.extraCents))} extra usage`
  if (item.returnedInFull) return 'Returned in full'
  if (item.unsplitCents > 0) return 'Not charged (unlimited)'
  const parts = [
    weeklyPart(item.weeklyCents, weeklyLimitCents),
    item.extraCents > 0 ? `${formatUsageDollars(item.extraCents)} extra usage` : null,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' + ') : 'No charge'
}

/** One `usage_charges` row (one per ref per week). */
export type UsageChargeRow = {
  ref: string
  created_at: string
  period_start: string
  weekly_cents: number
  extra_cents: number
  returned_weekly: number
  expired_weekly: number
  returned_extra: number
}

/** A ref's rows summed: what it finally took from the week and from extra usage. */
export function sumCharge(rows: readonly UsageChargeRow[]): { at: string; weeklyCents: number; extraCents: number; heldCents: number } {
  let weekly = 0
  let extra = 0
  let held = 0
  let at = rows[0]?.created_at ?? ''
  for (const row of rows) {
    weekly += row.weekly_cents - row.returned_weekly - row.expired_weekly
    extra += row.extra_cents - row.returned_extra
    held += row.weekly_cents + row.extra_cents
    if (row.created_at < at) at = row.created_at
  }
  return { at, weeklyCents: Math.max(0, weekly), extraCents: Math.max(0, extra), heldCents: held }
}

/** `mr:<id>` → media request id; `dd:<id>` / `il:<id>` / `mu:<id>` → the ledger dedupe id. */
export function parseChargeRef(ref: string): { mediaRequestId: string | null; dedupeId: string | null } {
  const [prefix, ...rest] = ref.split(':')
  const id = rest.join(':')
  if (!id) return { mediaRequestId: null, dedupeId: null }
  return prefix === 'mr' ? { mediaRequestId: id, dedupeId: null } : { mediaRequestId: null, dedupeId: id }
}

const CSV_HEADER = ['Date', 'Type', 'Item', 'Details', 'Share of week', 'Extra usage', 'Note']

function csvCell(raw: string): string {
  // A cell starting = + - @ is read as a formula by spreadsheets: lead it with a quote mark.
  const value = /^[=+\-@]/.test(raw) ? `'${raw}` : raw
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** The Activity list as CSV — the same numbers the page shows (shares of the week, extra in dollars). */
export function usageActivityCsv(items: readonly UsageActivityItem[], weeklyLimitCents: number | null | undefined): string {
  const lines = items.map((item) => [
    item.at,
    item.kind === 'added' ? 'Extra usage added' : USAGE_CATEGORY_LABELS[item.category ?? 'other'],
    item.title,
    item.detail ?? '',
    item.kind === 'job' && !item.returnedInFull ? weeklyPart(item.weeklyCents, weeklyLimitCents) ?? '' : '',
    item.kind === 'added' ? `${item.extraCents < 0 ? '-' : '+'}${formatUsageDollars(Math.abs(item.extraCents))}` : item.extraCents > 0 ? formatUsageDollars(item.extraCents) : '',
    item.returnedInFull ? 'Returned in full' : item.unsplitCents > 0 ? 'Not charged (unlimited)' : '',
  ].map(csvCell).join(','))
  return [CSV_HEADER.join(','), ...lines].join('\n') + '\n'
}
