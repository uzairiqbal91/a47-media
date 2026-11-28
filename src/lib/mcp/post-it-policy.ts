/**
 * The one place for post_it rules: daily cap, gap, approval binding, and the words a host sees.
 * Posting does not charge workspace usage.
 */

import { createHash } from 'node:crypto'
import { safeFetch } from '@/lib/net/safe-fetch'

/** Per brand per day, unless POST_IT_DAY_CAP says otherwise. */
export const POST_IT_DAILY_CAP = 3
/** Rollout cap. Set POST_IT_DAY_CAP=rollout to use this instead of the default. */
export const POST_IT_ROLLOUT_DAY_CAP = 1
export const POST_IT_MIN_GAP_MS = 3 * 60 * 60 * 1000
export const POST_IT_APPROVAL_TTL_MS = 15 * 60 * 1000
/**
 * A text host confirms with post_id and no approval_id. That preview must be
 * under 10 minutes old. A widget that sends approval_id keeps the 15 minute expiry.
 */
export const POST_IT_TEXT_CONFIRM_MAX_AGE_MS = 10 * 60 * 1000
/** Below this, the preview warns. It does not block. */
export const POST_IT_LOW_SCORE = 60
/** How long a media check may take. HEAD first, then a one-byte GET if HEAD is not allowed. */
export const POST_IT_MEDIA_TIMEOUT_MS = 4_000
/** How many ready drafts the reply lists. The rest are counted in the hidden line. */
export const POST_IT_READY_SHOW = 20

export const POST_IT_NOT_CONFIRMED = 'Not confirmed yet, do not post again'
/** ENG-2317: the posting service took it. Instagram shows it some minutes later, and the old words read as a failure. */
export const POST_IT_SENT = 'Sent to Instagram, do not post again. It is usually live in 1 to 5 minutes: ask get_post_status then for the link.'
export const POST_IT_MEDIA_GONE = "This draft's media is gone, so it can't be posted."
export const POST_IT_MEDIA_MAKING = 'This draft is still being made. Check back in a moment. Nothing was posted.'
export const POST_IT_PROVIDER_UNSAVED = "This video is still on the provider's link and is not in our storage, so it can't be posted."
export const POST_IT_CAPTION_NEEDED = 'A caption is needed before this can be posted. Pass caption to post_it to add one.'
export const POST_IT_VIDEO_SAVING = 'This video is still being saved to our storage. Ask again in a moment. Nothing was posted.'
export const POST_IT_REPLACED = 'This preview was replaced by a newer preview.'
export const POST_IT_SCORE_UNCHECKED = 'AI score: not checked yet. Staff can run check_ad to score it.'
export const POST_IT_INSTAGRAM_ONLY = 'Only Instagram is supported right now.'
export const POST_IT_NOT_A_PUBLISHER =
  'Nothing is posted. A ready Instagram draft waits for approval. Staff publish it with post_it.'

export type PostItKind = 'content_output' | 'ad_video'
export type PostItAttemptStatus = 'live' | 'failed' | 'not_confirmed' | 'voided'

export type PostItSettle =
  | { kind: 'live'; url: string }
  | { kind: 'failed'; reason: string; releasesPreview?: boolean }
  /** `sent`: the posting service took it and is still working. Without it, nobody knows whether it went out. */
  | { kind: 'not_confirmed'; sent?: true }

export function postItDailyCap(raw: string | undefined = process.env.POST_IT_DAY_CAP): number {
  const value = raw?.trim().toLowerCase()
  if (!value || value === 'default') return POST_IT_DAILY_CAP
  if (value === 'rollout') return POST_IT_ROLLOUT_DAY_CAP
  const parsed = Number(value)
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 24) return parsed
  return POST_IT_DAILY_CAP
}

/** Variant id and status, so a new or restarted render changes the approval. */
export function postItRenderKey(variants: readonly { id: string; status: string }[]): string {
  return variants
    .filter((row) => row.id && row.status)
    .map((row) => `${row.id}:${row.status}`)
    .sort()
    .join(',')
}

export function postItContentVersion(input: {
  kind: PostItKind
  id: string
  caption: string
  mediaUrls: readonly string[]
  /** Set when this output has render rows. A later render makes an old approval fail. */
  renderKey?: string
}): string {
  const render = input.renderKey?.trim()
  return createHash('sha256').update(JSON.stringify({
    kind: input.kind,
    id: input.id,
    caption: input.caption,
    media: input.mediaUrls,
    ...(render ? { render } : {}),
  })).digest('hex')
}

export function postItHandle(handle: string): string {
  const trimmed = handle.trim().replace(/^@+/, '')
  return trimmed ? `@${trimmed}` : '@instagram'
}

export function postItScoreNote(score: number | null): string | null {
  if (score == null || !Number.isFinite(score)) return null
  if (score < POST_IT_LOW_SCORE) return `AI check score is ${Math.round(score)}. Worth a look before posting.`
  return null
}

/** ENG-2466 — what post_it shows for an ad video's stored check: a pass is 100, a fail 0, as for any other piece. */
export type AdCheckReading = { score: number; note: string | null; checkedAt: number }

/**
 * ENG-2466 — reads one stored ad check. Both places keep `{ text, data }`, with the check_ad result in `data`
 * (`overall` pass or fail, each check pass, warn, fail or skipped): `ad_auto_checks.result` as JSON, and
 * `check_ad_quotes.result_text` as a `{"v":1,...}` string. A few early rows of the latter hold `data` itself.
 * Anything else (plain text, a check that could not run) is null: "not checked yet" rather than a guess.
 */
export function adCheckReading(stored: unknown, checkedAt: unknown): AdCheckReading | null {
  let record = stored
  if (typeof record === 'string') {
    if (!record.startsWith('{')) return null
    try { record = JSON.parse(record) } catch { return null }
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null
  const outer = record as { data?: unknown }
  const data = (outer.data && typeof outer.data === 'object' ? outer.data : record) as { overall?: unknown; checks?: unknown }
  if (data.overall !== 'pass' && data.overall !== 'fail') return null
  const checks = Array.isArray(data.checks) ? data.checks as Array<{ check?: unknown; status?: unknown }> : []
  const named = (status: string) => checks
    .filter((check) => check?.status === status && typeof check.check === 'string' && check.check.trim())
    .map((check) => String(check.check).trim())
  const at = typeof checkedAt === 'string' ? Date.parse(checkedAt) : NaN
  const when = Number.isFinite(at) ? at : 0
  if (data.overall === 'fail') {
    const failed = named('fail')
    return { score: 0, note: `The ad check failed${failed.length > 0 ? `: ${failed.join(', ')}` : ''}. Worth a look before posting.`, checkedAt: when }
  }
  const warned = named('warn')
  if (warned.length === 0) return { score: 100, note: null, checkedAt: when }
  const count = warned.length === 1 ? 'a warning' : `${warned.length} warnings`
  return { score: 100, note: `The ad check passed with ${count}: ${warned.join(', ')}.`, checkedAt: when }
}

/** ENG-2466 — the newer of two readings (a person's check_ad run, the automatic check). On a tie, the later one read. */
export function newerAdCheck(a: AdCheckReading | null | undefined, b: AdCheckReading | null | undefined): AdCheckReading | null {
  if (!a) return b ?? null
  if (!b) return a
  return b.checkedAt >= a.checkedAt ? b : a
}

export function postItFailed(reason: string): string {
  const clean = reason.replace(/uploading/gi, 'waiting').replace(/\s+/g, ' ').trim()
  return `Failed: ${clean || 'The post did not go out.'}`
}

export function postItOutcomeLine(settled: PostItSettle): string {
  switch (settled.kind) {
    case 'live':
      return settled.url
    case 'failed':
      return postItFailed(settled.reason)
    case 'not_confirmed':
      return settled.sent ? POST_IT_SENT : POST_IT_NOT_CONFIRMED
    default: {
      const _exhaustive: never = settled
      return _exhaustive
    }
  }
}

export function httpsPostLink(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return null
    return url.toString()
  } catch {
    return null
  }
}

/**
 * What the vendor row means, in the three words post_it is allowed to say.
 * A row that is still in flight is not a failure and must not be sent again.
 */
export function settleVendorPost(input: {
  submitted: 'accepted' | 'unknown' | 'refused'
  refusal?: string | null
  status?: string | null
  url?: string | null
  error?: string | null
  /** The posting service gave its own id for this post. Without one, nobody knows whether it took it. */
  handedOver?: boolean
  /** The vendor was never called. The same preview can be tried again. */
  releasesPreview?: boolean
}): PostItSettle {
  const release = input.releasesPreview ? { releasesPreview: true as const } : {}
  if (input.submitted === 'refused') {
    return { kind: 'failed', reason: input.refusal?.trim() || 'The post did not go out.', ...release }
  }
  const link = httpsPostLink(input.url)
  if (input.status === 'completed' && link) return { kind: 'live', url: link }
  if (input.status === 'failed') {
    return { kind: 'failed', reason: input.error?.trim() || 'The post did not go out.', ...release }
  }
  return input.submitted === 'accepted' && input.handedOver ? { kind: 'not_confirmed', sent: true } : { kind: 'not_confirmed' }
}

/** The column the approval row is allowed to store. A sent post counts as not confirmed until the link is back. */
export function postItAttemptStatus(settled: PostItSettle): PostItAttemptStatus {
  switch (settled.kind) {
    case 'live':
    case 'failed':
    case 'not_confirmed':
      return settled.kind
    default: {
      const _exhaustive: never = settled
      return _exhaustive
    }
  }
}

/**
 * True when a later read of the vendor row should replace the stored line.
 * Not confirmed never overwrites a line: that state means we still do not know.
 */
export function postItOutcomeChanged(
  record: { attemptStatus: PostItAttemptStatus | null; resultText: string | null; liveUrl: string | null },
  settled: PostItSettle,
): boolean {
  if (settled.kind === 'not_confirmed') return false
  const status = postItAttemptStatus(settled)
  const text = postItOutcomeLine(settled)
  const sameLine = status === record.attemptStatus && text === (record.resultText ?? '').trim()
  if (sameLine && (settled.kind !== 'live' || Boolean(record.liveUrl))) return false
  return true
}

export function capRefusal(input: {
  count: number
  lastAt: string | null
  now: number
  cap: number
  gapMs?: number
}): string | null {
  if (input.count >= input.cap) {
    return `This brand already has ${input.count} posts today. The cap is ${input.cap}.`
  }
  const gapMs = input.gapMs ?? POST_IT_MIN_GAP_MS
  if (!input.lastAt) return null
  const last = Date.parse(input.lastAt)
  if (!Number.isFinite(last)) return null
  const elapsed = input.now - last
  if (elapsed >= gapMs) return null
  const waitMin = Math.max(1, Math.ceil((gapMs - elapsed) / 60_000))
  return `Wait ${waitMin} minutes. This brand posts at least 3 hours apart.`
}

export type ApprovalBindInput = {
  publisherId: string
  workspaceId: string
  targetKind: PostItKind
  targetId: string
  contentVersion: string
  accountId: string
  now: number
}

export type ApprovalBindRow = ApprovalBindInput & {
  expiresAt: string
}

export const TEXT_PREVIEW_TOO_OLD = 'This preview is no longer under 10 minutes old. Ask for a new preview before posting.'

/**
 * Text-only confirm. `ageMs` is measured on the database clock.
 * Exactly 10 minutes is too old. The reply does not say "more than".
 */
export function textHostPreviewFailure(ageMs: number | null): string | null {
  if (ageMs == null || !Number.isFinite(ageMs) || ageMs < 0 || ageMs >= POST_IT_TEXT_CONFIRM_MAX_AGE_MS) {
    return TEXT_PREVIEW_TOO_OLD
  }
  return null
}

export function approvalBindFailure(row: ApprovalBindRow, expected: ApprovalBindInput): string | null {
  if (row.publisherId !== expected.publisherId) return 'This preview belongs to someone else.'
  if (row.workspaceId !== expected.workspaceId) return 'This preview is for a different brand.'
  if (row.targetKind !== expected.targetKind || row.targetId !== expected.targetId) {
    return 'This preview is for a different post.'
  }
  if (row.accountId !== expected.accountId) return 'The Instagram account changed. Ask again before posting.'
  if (row.contentVersion !== expected.contentVersion) {
    return 'This post changed since the preview. Ask again before posting.'
  }
  const expires = Date.parse(row.expiresAt)
  if (!Number.isFinite(expires) || expires <= expected.now) return 'This preview expired. Ask again before posting.'
  return null
}

export type PostItPreviewCopy = {
  brandName: string
  handle: string
  caption: string
  mediaUrls: readonly string[]
  mediaNotes?: readonly string[]
  mediaKind: 'image' | 'video'
  aiScore: number | null
  /** ENG-2466 — an ad video's own check line (which checks failed or warned). Else the low-score note. */
  scoreNote?: string | null
  postedToday: number
  dailyCap: number
  /** True when the stored pictures are already 4:5, so posting does not crop them. */
  picturesAlreadyFeedFrame?: boolean
}

/** Text that stands alone when a host does not draw the widget. The approval id stays off this text. */
export function postItPreviewText(copy: PostItPreviewCopy): string {
  const handle = postItHandle(copy.handle)
  const score = copy.aiScore == null
    ? POST_IT_SCORE_UNCHECKED
    : `AI score: ${Math.round(copy.aiScore)}`
  const note = copy.scoreNote ?? postItScoreNote(copy.aiScore)
  return [
    `${copy.brandName} · ${handle}`,
    copy.caption.trim(),
    '',
    ...mediaPreviewLines(copy.mediaUrls, copy.mediaNotes ?? [], copy.mediaKind),
    ...(copy.mediaKind === 'image' && copy.mediaUrls.length > 0 && copy.picturesAlreadyFeedFrame !== true
      ? ['When this is posted, each picture is cropped to 4:5. This preview still shows the full picture.']
      : []),
    score,
    ...(note ? [note] : []),
    `Today: ${copy.postedToday} of ${copy.dailyCap}`,
    '',
    `Reply yes to post this to ${handle}`,
  ].join('\n')
}

/** Spoken media line. Signed links stay on the card, not in this text. */
export function mediaPreviewLines(
  urls: readonly string[],
  notes: readonly string[],
  kind: 'image' | 'video',
): string[] {
  const head = urls.length > 1
    ? `Carousel, ${urls.length} slides`
    : urls.length === 0
      ? 'Media: still being made'
      : kind === 'video' ? '1 video' : '1 image'
  return [head, ...notes]
}

export function zonedDayStartIso(now: Date, timeZone: string): string {
  const zone = safeZone(timeZone)
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const midnightUtc = new Date(`${day}T00:00:00Z`)
  const offset = zoneOffsetMs(midnightUtc, zone)
  return new Date(midnightUtc.getTime() - offset).toISOString()
}

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date())
    return timeZone
  } catch {
    return 'UTC'
  }
}

function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date)
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
  const hour = read('hour') % 24
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), hour, read('minute'), read('second'))
  return asUtc - date.getTime()
}

export function scoreFromCheckPayload(result: unknown): number | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null
  const row = result as { score?: unknown; overall?: unknown }
  if (typeof row.score === 'number' && Number.isFinite(row.score)) {
    return Math.max(0, Math.min(100, Math.round(row.score)))
  }
  if (row.overall === 'pass') return 100
  if (row.overall === 'fail') return 0
  return null
}

export function mediaFromOutput(input: {
  generatedImageUrls?: unknown
  videoUrl?: unknown
  heroImage?: unknown
}): { urls: string[]; kind: 'image' | 'video' } {
  if (typeof input.videoUrl === 'string' && input.videoUrl.trim()) {
    return { urls: [input.videoUrl.trim()], kind: 'video' }
  }
  const images = Array.isArray(input.generatedImageUrls)
    ? input.generatedImageUrls.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
    : []
  if (images.length > 0) return { urls: images.map((url) => url.trim()), kind: 'image' }
  const hero = asRecord(input.heroImage)
  if (typeof hero?.image_url === 'string' && hero.image_url.trim()) {
    return { urls: [hero.image_url.trim()], kind: 'image' }
  }
  return { urls: [], kind: 'image' }
}

export type PostMediaRender = {
  state: 'rendering' | 'ready' | 'failed' | 'unknown'
  renderedSlides: number
  expectedSlides: number | null
  /**
   * True when any variant for this output is queued or rendering.
   * A visible picture does not clear this: the feed calls that ready, and posting must not.
   */
  renderInFlight: boolean
}

const VIDEO_NOT_READY = new Set(['processing', 'queued'])

/**
 * A draft whose pictures or video are still being made cannot be previewed.
 * No pictures and no render record is treated as still being made, not as gone.
 * A queued or rendering sibling blocks even when pictures are already visible.
 */
export function postMediaBlock(input: {
  urlCount: number
  videoStatus?: string | null
  render?: PostMediaRender | null
}): 'making' | 'gone' | null {
  if (input.videoStatus && VIDEO_NOT_READY.has(input.videoStatus)) return 'making'
  const render = input.render
  if (render?.renderInFlight || render?.state === 'rendering') return 'making'
  if (
    render
    && render.expectedSlides != null
    && render.renderedSlides < render.expectedSlides
    && render.state !== 'failed'
  ) {
    return 'making'
  }
  if (input.urlCount > 0) return null
  if (!render || render.state === 'unknown' || render.state === 'ready') return 'making'
  return 'gone'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

const SLIDE_FILE = /^slide-(\d+)(?:-(repeat\d*|typesize|legible))?\.(png|jpe?g|webp)$/i
const TOS_DATE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/

export function slideFileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
  } catch {
    return ''
  }
}

/**
 * A later `slide-N-repeat` file is the repaint of slide N, not a second slide.
 * When both names are in the list, only the later file is kept.
 */
export function dedupeCarouselSlides(urls: readonly string[]): { urls: string[]; notes: string[] } {
  const kept: string[] = []
  const at = new Map<string, number>()
  const dropped: string[] = []
  const repaints: string[] = []
  for (const url of urls) {
    const name = slideFileName(url)
    const match = SLIDE_FILE.exec(name)
    if (!match) {
      kept.push(url)
      continue
    }
    if (match[2]) repaints.push(name)
    const slot = at.get(match[1])
    if (slot == null) {
      at.set(match[1], kept.length)
      kept.push(url)
      continue
    }
    dropped.push(slideFileName(kept[slot] ?? ''))
    kept[slot] = url
  }
  const notes: string[] = []
  if (dropped.length > 0) {
    notes.push(`Slide files were listed twice (${dropped.filter(Boolean).join(', ')}). Only one copy of each slide will be posted.`)
  }
  const flagged = repaints.filter((name) => kept.some((url) => slideFileName(url) === name))
  if (flagged.length > 0 && dropped.length === 0) {
    notes.push(`Repaint files (${flagged.join(', ')}) are sent once, not twice.`)
  }
  return { urls: kept, notes }
}

/**
 * The publish popup numbers the raw file list. A repeat file is the same slide as the earlier file.
 * The number maps to the kept file for that slide, which is the later repaint when one exists.
 */
export function keptSlideForRawIndex(urls: readonly string[], rawIndex: number): string | null {
  const chosen = urls[rawIndex]
  if (!chosen) return null
  const deck = dedupeCarouselSlides(urls).urls
  const match = SLIDE_FILE.exec(slideFileName(chosen))
  if (!match) return deck.includes(chosen) ? chosen : null
  const slot = match[1]
  return deck.find((url) => SLIDE_FILE.exec(slideFileName(url))?.[1] === slot) ?? null
}

/** Seedance TOS links put the expiry in the query. A past one is not downloaded again. */
export function providerLinkExpired(url: string, now = Date.now()): boolean {
  try {
    const parsed = new URL(url)
    const date = parsed.searchParams.get('X-Tos-Date')
    const expires = Number(parsed.searchParams.get('X-Tos-Expires'))
    const match = date ? TOS_DATE.exec(date) : null
    if (!match || !Number.isFinite(expires) || expires < 0) return false
    const stamped = Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
    )
    return now >= stamped + expires * 1000
  } catch {
    return false
  }
}

export function isExpiringProviderHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return host === 'volces.com' || host.endsWith('.volces.com') || host.endsWith('.bytepluses.com')
  } catch {
    return false
  }
}

type ProbeResult = 'ok' | 'dead' | 'unsupported'

async function probeOnce(url: string, method: 'HEAD' | 'GET', timeoutMs: number): Promise<ProbeResult> {
  try {
    const response = await safeFetch(url, {
      method,
      headers: method === 'GET' ? { Range: 'bytes=0-0' } : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (response.ok || response.status === 206) return 'ok'
    if (method === 'HEAD' && (response.status === 405 || response.status === 501)) return 'unsupported'
    return 'dead'
  } catch {
    return 'unsupported'
  }
}

/** Cheap reachability check. A dead answer does not fall through into a full download. */
export async function probeMediaUrl(url: string, timeoutMs = POST_IT_MEDIA_TIMEOUT_MS): Promise<boolean> {
  const head = await probeOnce(url, 'HEAD', timeoutMs)
  if (head === 'ok') return true
  if (head === 'dead') return false
  return (await probeOnce(url, 'GET', timeoutMs)) === 'ok'
}

export function readyQueueSummary(input: {
  shown: number
  pendingReview: number
  automationPending: number
  skipped: number
  busy: number
  /** ENG-2226: ads whose check found claims that disagree, held for a person. */
  blocked?: number
  qualifying: number
}): string {
  const blocked = input.blocked ?? 0
  const total = input.qualifying + input.skipped + input.busy + blocked
  const parts = [`showing ${input.shown} of ${total}`]
  const hiddenCap = Math.max(0, input.qualifying - input.shown)
  if (hiddenCap > 0) {
    parts.push(`${hiddenCap} hidden because this list shows the newest ${POST_IT_READY_SHOW}`)
  }
  if (input.skipped > 0) parts.push(`${input.skipped} hidden because they were skipped`)
  if (input.busy > 0) parts.push(`${input.busy} hidden because they are already queued or posted`)
  if (blocked > 0) {
    parts.push(`${blocked} ${blocked === 1 ? 'ad' : 'ads'} held because the ad check found claims that disagree (a person fixes the price or promise first)`)
  }
  const hiddenOther = Math.max(0, input.pendingReview - input.automationPending)
  if (hiddenOther > 0) {
    parts.push(`${hiddenOther} hidden because they are not automation drafts or completed ads`)
  }
  return `${parts.join(', ')}.`
}
