import { z } from 'zod'

/**
 * ENG-1891 — the Ad review page's pure parts: the brands and their slots, reading the stored ENG-1832
 * AI check, the verdict words, and checking the review form. No database or network here.
 */

export const AD_REVIEW_BRANDS = ['skincare', 'coffee', 'sneakers'] as const
export type AdReviewBrandCategory = (typeof AD_REVIEW_BRANDS)[number]

export const AD_REVIEW_BRAND_LABELS: Record<AdReviewBrandCategory, string> = {
  skincare: 'Skincare',
  coffee: 'Coffee',
  sneakers: 'Sneakers',
}

/** ENG-1832 makes 3 videos per test brand, 9 in all. */
export const AD_REVIEW_SLOTS_PER_BRAND = 3

export const AD_VERDICTS = ['keep', 'fix', 'drop'] as const
export type AdVerdict = (typeof AD_VERDICTS)[number]

export const AD_VERDICT_LABELS: Record<AdVerdict, string> = { keep: 'Keep', fix: 'Fix', drop: 'Drop' }

/**
 * The six ENG-1832 checks, in order. Kept here rather than imported from `ad-review.ts`, which loads
 * Node file and model code that the browser form must not bundle. A test keeps the two lists equal.
 */
export const AD_CHECK_IDS = ['brand', 'hook', 'offer', 'cta', 'length', 'captions'] as const
export type AdCheckId = (typeof AD_CHECK_IDS)[number]

export const AD_CHECK_LABELS: Record<AdCheckId, string> = {
  brand: 'Brand',
  hook: 'Hook',
  offer: 'Offer',
  cta: 'Call to action',
  length: 'Length',
  captions: 'Captions',
}

export interface AdReviewRecord {
  id: string
  verdict: AdVerdict
  stopScrolling: boolean
  comment: string
  reviewerName: string | null
  createdAt: string
}

export interface AdTestVideo {
  id: string
  workspaceId: string
  workspaceName: string | null
  category: AdReviewBrandCategory
  template: string
  hook: string
  sourceAdId: string | null
  sourceAdvertiser: string | null
  aiCheck: unknown
  costUsd: number | null
  createdAt: string
  /** Path inside the private `ai_videos` bucket, or null when the file can't be signed. */
  videoPath: string | null
  durationSec: number | null
  /** The saved `ai_video_generations` row (the captioned file when there is one). */
  videoGenerationId: string | null
  /** ENG-1959 — the `plan_ad` output saved with the row. Only the detail page reads it. */
  plan: unknown
}

export interface ParsedAiCheck {
  overall: 'pass' | 'fail'
  reason: string | null
  checks: Array<{ id: AdCheckId; label: string; pass: boolean; reason: string }>
  passed: number
}

/**
 * The stored ENG-1832 `AdReview`, read defensively. Null when the check hasn't run or the shape is
 * wrong. A check that is missing counts as failed with "Not checked", never as passed.
 */
export function parseAiCheck(value: unknown): ParsedAiCheck | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { checks?: unknown; overall?: unknown; reason?: unknown }
  if (!v.checks || typeof v.checks !== 'object') return null
  const raw = v.checks as Record<string, unknown>
  const checks = AD_CHECK_IDS.map((id) => {
    const c = raw[id] as { pass?: unknown; reason?: unknown } | undefined
    const pass = c?.pass === true
    const reason = typeof c?.reason === 'string' && c.reason.trim() ? c.reason : 'Not checked.'
    return { id, label: AD_CHECK_LABELS[id], pass, reason }
  })
  const passed = checks.filter((c) => c.pass).length
  // The overall result follows the six checks; a stored "pass" with a failed check still reads fail.
  const overall = passed === AD_CHECK_IDS.length && v.overall !== 'fail' ? 'pass' : 'fail'
  return { overall, reason: typeof v.reason === 'string' ? v.reason : null, checks, passed }
}

export type AdReviewSlot =
  | { kind: 'video'; video: AdTestVideo; latest: AdReviewRecord | null }
  | { kind: 'empty'; n: number }

export interface AdReviewBrandGroup {
  category: AdReviewBrandCategory
  label: string
  slots: AdReviewSlot[]
}

/**
 * Every brand, in order, with its videos oldest first. A brand with fewer than 3 videos is padded
 * with "Not made yet" slots, so the empty page shows the 9 planned videos.
 */
export function groupTestVideos(
  videos: AdTestVideo[],
  latestByVideo: Map<string, AdReviewRecord>,
): AdReviewBrandGroup[] {
  return AD_REVIEW_BRANDS.map((category) => {
    const mine = videos
      .filter((v) => v.category === category)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const slots: AdReviewSlot[] = mine.map((video) => ({ kind: 'video', video, latest: latestByVideo.get(video.id) ?? null }))
    for (let n = mine.length + 1; n <= AD_REVIEW_SLOTS_PER_BRAND; n++) slots.push({ kind: 'empty', n })
    return { category, label: AD_REVIEW_BRAND_LABELS[category], slots }
  })
}

export function fmtUsd(n: number | null): string {
  if (n == null) return 'Unknown'
  return `$${n.toFixed(n < 1 ? 3 : 2)}`
}

export const AD_REVIEW_COMMENT_MAX = 4000

const reviewFormSchema = z.object({
  videoId: z.string().uuid(),
  verdict: z.enum(AD_VERDICTS),
  stopScrolling: z.enum(['yes', 'no']),
  comment: z.string().max(AD_REVIEW_COMMENT_MAX),
})

export type ReviewFormResult =
  | { ok: true; value: { videoId: string; verdict: AdVerdict; stopScrolling: boolean; comment: string } }
  | { ok: false; error: string }

/** Only the choices the form offers. Who reviews, and for which brand, never comes from the form. */
export function parseReviewForm(form: FormData): ReviewFormResult {
  const parsed = reviewFormSchema.safeParse({
    videoId: String(form.get('videoId') ?? ''),
    verdict: String(form.get('verdict') ?? ''),
    stopScrolling: String(form.get('stopScrolling') ?? ''),
    comment: String(form.get('comment') ?? '').trim(),
  })
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0]
    if (field === 'verdict') return { ok: false, error: 'Pick Keep, Fix or Drop.' }
    if (field === 'stopScrolling') return { ok: false, error: 'Answer "Would I stop scrolling for this?"' }
    if (field === 'comment') return { ok: false, error: `Keep the comment under ${AD_REVIEW_COMMENT_MAX} characters.` }
    return { ok: false, error: 'This video could not be found.' }
  }
  const { videoId, verdict, stopScrolling, comment } = parsed.data
  return { ok: true, value: { videoId, verdict, stopScrolling: stopScrolling === 'yes', comment } }
}
