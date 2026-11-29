import { z } from 'zod'

import {
  AD_CHECK_LABELS,
  REEL_CHECK_VERSION,
  adCheckIdsFor,
  adCheckStatus,
  type AdCheckStatus,
  type AnyCheckId,
} from './ad-review-checks'

export { AD_CHECK_IDS, AD_CHECK_LABELS, type AdCheckId, type AdCheckStatus, type AnyCheckId } from './ad-review-checks'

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

export interface ParsedAiCheckItem {
  id: AnyCheckId
  label: string
  /** False only for a fail. A warning and a skipped check read as not failed. */
  pass: boolean
  status: AdCheckStatus
  reason: string
  /** ENG-2015 — the second or shot the reason refers to. */
  at: string | null
  /** ENG-2015 — for a warning, why it is not a fail. */
  whyNotFail: string | null
}

export interface ParsedAiCheck {
  overall: 'pass' | 'fail'
  reason: string | null
  /** The check-list version that judged it. 1 for results saved before ENG-2015. */
  version: number
  /** ENG-2037 — `reel` for a Reel check; results saved without a mode are ads. */
  mode: 'ad' | 'reel'
  checks: ParsedAiCheckItem[]
  /** Checks that did not fail (pass, warn or skipped). */
  passed: number
  warned: number
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/**
 * A stored ENG-1832 `AdReview`, read defensively. Null when the check hasn't run or the shape is
 * wrong. It is judged only on the checks of its own version (ENG-2015): a result saved before payoff
 * and audio existed keeps its six checks and its meaning. A check that is missing counts as failed
 * with "Not checked", never as passed. A warning never fails it.
 */
export function parseAiCheck(value: unknown): ParsedAiCheck | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { checks?: unknown; overall?: unknown; reason?: unknown; v?: unknown; mode?: unknown }
  if (!v.checks || typeof v.checks !== 'object') return null
  const raw = v.checks as Record<string, unknown>
  const version = typeof v.v === 'number' && Number.isFinite(v.v) ? v.v : 1
  const mode = v.mode === 'reel' && version >= REEL_CHECK_VERSION ? 'reel' : 'ad'
  const checks = adCheckIdsFor(version, mode).map((id): ParsedAiCheckItem => {
    const c = raw[id] as { pass?: unknown; reason?: unknown; status?: unknown; at?: unknown; whyNotFail?: unknown } | undefined
    const status = adCheckStatus(c)
    return {
      id,
      label: AD_CHECK_LABELS[id],
      pass: status !== 'fail',
      status,
      reason: str(c?.reason) ?? 'Not checked.',
      at: str(c?.at),
      whyNotFail: status === 'warn' ? str(c?.whyNotFail) : null,
    }
  })
  const passed = checks.filter((c) => c.pass).length
  // The overall result follows the checks; a stored "pass" with a failed check still reads fail.
  const overall = passed === checks.length && v.overall !== 'fail' ? 'pass' : 'fail'
  return {
    overall,
    reason: typeof v.reason === 'string' ? v.reason : null,
    version,
    mode,
    checks,
    passed,
    warned: checks.filter((c) => c.status === 'warn').length,
  }
}

export type AiHumanAgreement = 'agree' | 'disagree' | 'no_review' | 'no_check'

/**
 * ENG-2015 — does the AI verdict match the reviewer's? Keep agrees with a pass; Fix and Drop agree
 * with a fail.
 */
export function aiHumanAgreement(check: Pick<ParsedAiCheck, 'overall'> | null, verdict: AdVerdict | null): AiHumanAgreement {
  if (!check) return 'no_check'
  if (!verdict) return 'no_review'
  return (verdict === 'keep') === (check.overall === 'pass') ? 'agree' : 'disagree'
}

/** One plain line for the Ad review page: the AI result, the human verdict, and whether they agree. */
export function aiHumanLine(check: ParsedAiCheck | null, verdict: AdVerdict | null): string {
  const agreement = aiHumanAgreement(check, verdict)
  if (agreement === 'no_check') return 'The AI check has not run, so there is nothing to compare yet.'
  const failed = check!.checks.filter((c) => c.status === 'fail').map((c) => c.label.toLowerCase())
  const ai = check!.overall === 'pass'
    ? `AI check: pass${check!.warned ? ` (${check!.warned === 1 ? '1 warning' : `${check!.warned} warnings`})` : ''}`
    : `AI check: fail (${failed.join(', ')})`
  if (agreement === 'no_review') return `${ai}. No human review yet.`
  const human = `Human review: ${AD_VERDICT_LABELS[verdict!]}`
  return `${ai}. ${human}. ${agreement === 'agree' ? 'They agree.' : 'They disagree.'}`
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
  | { ok: true; value: { videoId: string; verdict: AdVerdict; stopScrolling: boolean; comment: string; universal: boolean } }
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
  // ENG-2100 — "This applies to every brand": a Fix or Drop with a comment only.
  const universal = form.get('universal') === 'yes' && verdict !== 'keep' && comment.length > 0
  return { ok: true, value: { videoId, verdict, stopScrolling: stopScrolling === 'yes', comment, universal } }
}
