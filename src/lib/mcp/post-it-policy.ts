/**
 * The one place for post_it rules: daily cap, gap, approval binding, and the words a host sees.
 * Posting does not charge workspace usage.
 */

import { createHash } from 'node:crypto'

/** Per brand per day, unless POST_IT_DAY_CAP says otherwise. */
export const POST_IT_DAILY_CAP = 3
/** Rollout cap. Set POST_IT_DAY_CAP=rollout to use this instead of the default. */
export const POST_IT_ROLLOUT_DAY_CAP = 1
export const POST_IT_MIN_GAP_MS = 3 * 60 * 60 * 1000
export const POST_IT_APPROVAL_TTL_MS = 15 * 60 * 1000
/** Below this, the preview warns. It does not block. */
export const POST_IT_LOW_SCORE = 60

export const POST_IT_NOT_CONFIRMED = 'Not confirmed yet, do not post again'
export const POST_IT_INSTAGRAM_ONLY = 'Only Instagram is supported right now.'
export const POST_IT_NOT_A_PUBLISHER =
  'Nothing is posted. A ready Instagram draft waits for approval. Staff publish it with post_it.'

export type PostItKind = 'content_output' | 'ad_video'
export type PostItAttemptStatus = 'live' | 'failed' | 'not_confirmed'

export type PostItSettle =
  | { kind: 'live'; url: string }
  | { kind: 'failed'; reason: string }
  | { kind: 'not_confirmed' }

export function postItDailyCap(raw: string | undefined = process.env.POST_IT_DAY_CAP): number {
  const value = raw?.trim().toLowerCase()
  if (!value || value === 'default') return POST_IT_DAILY_CAP
  if (value === 'rollout') return POST_IT_ROLLOUT_DAY_CAP
  const parsed = Number(value)
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 24) return parsed
  return POST_IT_DAILY_CAP
}

export function postItContentVersion(input: {
  kind: PostItKind
  id: string
  caption: string
  mediaUrls: readonly string[]
}): string {
  return createHash('sha256').update(JSON.stringify({
    kind: input.kind,
    id: input.id,
    caption: input.caption,
    media: input.mediaUrls,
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
      return POST_IT_NOT_CONFIRMED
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
}): PostItSettle {
  if (input.submitted === 'refused') {
    return { kind: 'failed', reason: input.refusal?.trim() || 'The post did not go out.' }
  }
  const link = httpsPostLink(input.url)
  if (input.status === 'completed' && link) return { kind: 'live', url: link }
  if (input.status === 'failed') {
    return { kind: 'failed', reason: input.error?.trim() || 'The post did not go out.' }
  }
  return { kind: 'not_confirmed' }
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
  aiScore: number | null
  postedToday: number
  dailyCap: number
  approvalId: string
}

/** Text that stands alone when a host does not draw the widget. */
export function postItPreviewText(copy: PostItPreviewCopy): string {
  const handle = postItHandle(copy.handle)
  const media = copy.mediaUrls.find((url) => httpsPostLink(url) || url.startsWith('http://localhost') || url.startsWith('http://127.0.0.1'))
  const score = copy.aiScore == null
    ? 'AI score: not checked yet'
    : `AI score: ${Math.round(copy.aiScore)}`
  const note = postItScoreNote(copy.aiScore)
  return [
    `${copy.brandName} · ${handle}`,
    copy.caption.trim() || 'No caption yet.',
    '',
    media ? `Media: ${media}` : 'Media: not ready yet',
    score,
    ...(note ? [note] : []),
    `Today: ${copy.postedToday} of ${copy.dailyCap}`,
    '',
    `Reply yes to post this to ${handle}`,
    `approval_id: ${copy.approvalId}`,
  ].join('\n')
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

export function captionFromContent(content: unknown, carousel: unknown): string {
  const carouselRow = asRecord(carousel)
  if (typeof carouselRow?.caption === 'string' && carouselRow.caption.trim()) return carouselRow.caption.trim()
  if (typeof content === 'string' && content.trim() && content !== 'CAROUSEL_FORMAT') return content.trim()
  const row = asRecord(content)
  if (!row) return ''
  for (const key of ['text', 'caption', 'linkedin_post', 'blog_post']) {
    const value = row[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  const inner = asRecord(row.content)
  if (typeof inner?.body === 'string' && inner.body.trim()) return inner.body.trim()
  return ''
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

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}
