/**
 * ENG-2100 (ENG-2006 part 5) — universal ad lessons: one lesson for every brand's video ads.
 *
 * 1. Propose: a staff member ticks "This applies to every brand" on an Ad review Fix or Drop with a
 *    comment. One Haiku call rewrites the comment neutrally, with no brand, product or client names,
 *    and a `pending` row is saved in `ad_universal_lessons` (one per review). If the rewrite still
 *    names that brand or its product, nothing is saved.
 * 2. Approve: only Andre, checked from his signed-in account (`canApproveUniversalLessons`), never a
 *    request field. He may approve his own proposal, and may edit the text first or later. Approval
 *    is refused while the text names the brand or product it came from.
 * 3. Undo: any staff member can undo an approved lesson (`reverted`) or dismiss a pending one.
 *
 * Only `approved` rows are read, by `loadAdLessons` in lessons.ts (which also holds the precedence).
 * Every write is a compare-and-set on the status it read, so two clicks never both win.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadAdReviewBrand } from '@/lib/ads/ad-review-brand'
import { HAIKU_MODEL } from '@/lib/ai/openrouter'

import {
  UNIVERSAL_AD_LESSONS_TABLE,
  boundLessonText,
  inferLessonBans,
  inferLessonTargets,
  learningCompletion,
  normalizeLessonTargets,
  readModelJsonObject,
} from './lessons'
import type { LessonTarget } from './types'

/**
 * Andre's own accounts (29 Nov: "only Andre approves universal ad lessons, and he may approve his
 * own"). A confirmed sign-in on one of these is required; an unconfirmed copy never counts.
 */
export const UNIVERSAL_LESSON_APPROVER_EMAILS = ['andre@a47.ae', 'andreteow01@gmail.com'] as const

export function canApproveUniversalLessons(
  user: { email?: string | null; email_confirmed_at?: string | null } | null | undefined,
): boolean {
  if (!user?.email_confirmed_at || typeof user.email !== 'string') return false
  return (UNIVERSAL_LESSON_APPROVER_EMAILS as readonly string[]).includes(user.email.trim().toLowerCase())
}

export type UniversalLessonStatus = 'pending' | 'approved' | 'reverted' | 'dismissed'

export type UniversalLessonRow = {
  id: string
  rule_text: string
  targets: string[]
  check_spec: unknown
  status: UniversalLessonStatus
  proposed_by: string | null
  approved_by: string | null
  approved_at: string | null
  closed_by: string | null
  closed_at: string | null
  source_review_id: string | null
  created_at: string
  updated_at: string
}

const ROW_COLUMNS = 'id, rule_text, targets, check_spec, status, proposed_by, approved_by, approved_at, closed_by, closed_at, source_review_id, created_at, updated_at'

// ─── Names that must never cross brands ─────────────────────────────────────────────────────────

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
const whole = (term: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, flags)

/**
 * The brand, product or client names that `text` still contains: a whole name in any case ("ember
 * roast"), or one word of a name (4+ letters) written as a name, with a capital ("Ember-style",
 * "the Midnight can"). A plain word in lower case never counts, so a product called "Hydrating Face
 * Serum" never blocks "a talking face".
 */
export function namesIn(text: string, names: readonly string[]): string[] {
  const found = new Set<string>()
  for (const raw of names) {
    const name = raw.replace(/\s+/g, ' ').trim()
    if (name.length < 3) continue
    if (whole(name, 'iu').test(text)) {
      found.add(name)
      continue
    }
    for (const word of name.split(/[\s/&,+-]+/)) {
      if (word.length >= 4 && whole(capital(word), 'u').test(text)) found.add(capital(word))
    }
  }
  return [...found]
}

/** The names of the brand a review is about: its workspace, its brand kit and the test video's product. */
export async function brandNamesForReview(client: SupabaseClient, reviewId: string): Promise<string[] | null> {
  const review = await client.from('ad_reviews').select('client_workspace_id, ad_test_video_id').eq('id', reviewId).maybeSingle()
  const row = review.data as { client_workspace_id?: string; ad_test_video_id?: string } | null
  if (review.error || !row?.client_workspace_id) return null
  const [workspace, video, brand] = await Promise.all([
    client.from('client_workspaces').select('name').eq('id', row.client_workspace_id).maybeSingle(),
    client.from('ad_test_videos').select('plan').eq('id', row.ad_test_video_id ?? '').eq('client_workspace_id', row.client_workspace_id).maybeSingle(),
    loadAdReviewBrand(client, row.client_workspace_id).catch(() => null),
  ])
  if (workspace.error) return null
  const plan = (video.data as { plan?: { brief?: { product?: unknown } } } | null)?.plan
  const names = [
    (workspace.data as { name?: unknown } | null)?.name,
    brand?.name,
    plan?.brief?.product,
  ].filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
  return [...new Set(names)]
}

// ─── The neutral rewrite ────────────────────────────────────────────────────────────────────────

const REWRITE_SYSTEM = `You turn one reviewer's comment on a short video ad into ONE general rule for every brand's video ads.

Return ONLY JSON: {"lesson": "...", "targets": ["copy"], "general": true}

Rules:
- Remove every brand, product, company, client, person and place name, and anything only true of this one product. Say "the product" or "the brand" instead.
- One imperative sentence or two, at most 300 characters. Keep the reviewer's meaning; never soften or reverse it.
- "targets" says which part of an ad it is about, from: copy, caption, visual, format.
- If the comment is only about this one product and cannot be a rule for every brand, return {"lesson": "", "general": false}.`

export type NeutralRewrite = { text: string; targets: LessonTarget[] }
type Completion = typeof learningCompletion

/**
 * The comment as a neutral rule for every brand, or null: the model said it is not general, the reply
 * was cut off or unreadable, or the rewrite still names this brand or its product.
 */
export async function rewriteNeutrally(
  comment: string,
  names: readonly string[],
  complete: Completion = learningCompletion,
): Promise<NeutralRewrite | null> {
  const response = await complete(REWRITE_SYSTEM, `Names to remove: ${names.join(', ') || 'none given'}\n\nReviewer's comment:\n${comment}`, {
    model: HAIKU_MODEL,
    temperature: 0,
    maxTokens: 400,
    timeout: 30_000,
    maxRetries: 1, // ONE attempt
    responseFormat: { type: 'json_object' },
    tag: 'learning.universal-ad-lesson',
  })
  if (response === null) return null
  const parsed = readModelJsonObject(response)
  if (!parsed || parsed.general === false) return null
  const text = boundLessonText(typeof parsed.lesson === 'string' ? parsed.lesson : '', 300)
  if (!text || namesIn(text, names).length > 0) return null
  const targets = normalizeLessonTargets(parsed.targets)
  return { text, targets: targets.length > 0 ? targets : inferLessonTargets(text) }
}

// ─── Propose ────────────────────────────────────────────────────────────────────────────────────

export type ProposeOutcome = { proposed: string } | { skipped: string }

/**
 * Save a pending universal lesson from one Ad review. Makes one paid Haiku call (OpenRouter). Never
 * throws for a reason it can name; one review proposes at most once (a unique index on the review).
 */
export async function proposeUniversalLesson(
  client: SupabaseClient,
  input: { reviewId: string; proposedBy: string; comment: string },
  complete: Completion = learningCompletion,
): Promise<ProposeOutcome> {
  const comment = input.comment.trim()
  if (!comment) return { skipped: 'no comment' }
  const names = await brandNamesForReview(client, input.reviewId)
  if (!names) return { skipped: 'the review or its brand could not be read' }
  const rewrite = await rewriteNeutrally(comment, names, complete)
  if (!rewrite) return { skipped: 'the comment could not be made into a rule for every brand' }
  const { data, error } = await client
    .from(UNIVERSAL_AD_LESSONS_TABLE)
    .insert({
      rule_text: rewrite.text,
      targets: rewrite.targets,
      check_spec: { bans: inferLessonBans(rewrite.text) },
      status: 'pending',
      proposed_by: input.proposedBy,
      source_review_id: input.reviewId,
    })
    .select('id')
    .single()
  if (error) return { skipped: error.code === '23505' ? 'already proposed from this review' : `not saved: ${error.message}` }
  return { proposed: (data as { id: string }).id }
}

// ─── Approve, edit, undo, dismiss ───────────────────────────────────────────────────────────────

export type UniversalLessonActionResult = { ok: true } | { ok: false; error: string }

const NOT_ANDRE = 'Only Andre can approve or edit a universal lesson.'
const CHANGED = 'This lesson changed in the meantime. Reload the page.'

async function readRow(client: SupabaseClient, id: string): Promise<UniversalLessonRow | null | 'error'> {
  const { data, error } = await client.from(UNIVERSAL_AD_LESSONS_TABLE).select(ROW_COLUMNS).eq('id', id).maybeSingle()
  if (error) return 'error'
  return (data as UniversalLessonRow | null) ?? null
}

/**
 * Approve a pending lesson, or save an edit of an approved one. `approver` is the signed-in user as
 * the server read it; only Andre passes. The text (edited or as proposed) must not name the brand or
 * product it came from. Bans and targets are read again from the text that is saved.
 */
export async function approveUniversalLesson(
  client: SupabaseClient,
  input: {
    id: string
    text: string
    targets?: readonly string[]
    /** The `updated_at` of the row the person was looking at: a newer edit is never overwritten. */
    seenAt?: string
    approver: { id: string; email?: string | null; email_confirmed_at?: string | null }
  },
  now: () => Date = () => new Date(),
): Promise<UniversalLessonActionResult> {
  if (!canApproveUniversalLessons(input.approver)) return { ok: false, error: NOT_ANDRE }
  const text = boundLessonText(input.text, 300)
  if (!text) return { ok: false, error: 'Write the lesson first (at most 300 characters).' }
  const row = await readRow(client, input.id)
  if (row === 'error') return { ok: false, error: 'The lesson could not be read. Try again in a minute.' }
  if (!row || (row.status !== 'pending' && row.status !== 'approved')) return { ok: false, error: 'This lesson can no longer be approved.' }
  if (input.seenAt && !sameInstant(input.seenAt, row.updated_at)) return { ok: false, error: CHANGED }
  if (row.source_review_id) {
    const names = await brandNamesForReview(client, row.source_review_id)
    if (!names) return { ok: false, error: 'The brand it came from could not be read, so it was not approved. Try again in a minute.' }
    const found = namesIn(text, names)
    if (found.length > 0) return { ok: false, error: `Remove the brand or product name first: ${found.join(', ')}.` }
  }
  // Edited words are read again for what they are about; unchanged words keep the proposal's targets.
  const stated = normalizeLessonTargets(input.targets ?? (text === boundLessonText(row.rule_text, 300) ? row.targets : []))
  const at = now().toISOString()
  const { data, error } = await client
    .from(UNIVERSAL_AD_LESSONS_TABLE)
    .update({
      rule_text: text,
      targets: stated.length > 0 ? stated : inferLessonTargets(text),
      check_spec: { bans: inferLessonBans(text) },
      status: 'approved',
      approved_by: input.approver.id,
      approved_at: at,
      updated_at: at,
    })
    .eq('id', row.id)
    .eq('status', row.status)
    .eq('updated_at', row.updated_at)
    .select('id')
    .maybeSingle()
  if (error) return { ok: false, error: 'The lesson could not be saved. Try again in a minute.' }
  return data ? { ok: true } : { ok: false, error: CHANGED }
}

const sameInstant = (a: string, b: string) => Date.parse(a) === Date.parse(b)

/** Undo an approved lesson (any staff member) or dismiss a pending one, as the person last saw it. */
export async function closeUniversalLesson(
  client: SupabaseClient,
  input: { id: string; by: string; from: 'approved' | 'pending'; seenAt?: string },
  now: () => Date = () => new Date(),
): Promise<UniversalLessonActionResult> {
  if (input.seenAt) {
    const row = await readRow(client, input.id)
    if (row === 'error') return { ok: false, error: 'The lesson could not be read. Try again in a minute.' }
    if (!row || row.status !== input.from || !sameInstant(input.seenAt, row.updated_at)) return { ok: false, error: CHANGED }
  }
  const at = now().toISOString()
  const { data, error } = await client
    .from(UNIVERSAL_AD_LESSONS_TABLE)
    .update({ status: input.from === 'approved' ? 'reverted' : 'dismissed', closed_by: input.by, closed_at: at, updated_at: at })
    .eq('id', input.id)
    .eq('status', input.from)
    .lte('updated_at', input.seenAt ?? at)
    .select('id')
    .maybeSingle()
  if (error) return { ok: false, error: 'The lesson could not be saved. Try again in a minute.' }
  return data ? { ok: true } : { ok: false, error: CHANGED }
}

/** Every universal lesson for the staff list: pending first, then approved, then closed; newest first. */
export async function listUniversalLessons(client: SupabaseClient): Promise<{ ok: true; rows: UniversalLessonRow[] } | { ok: false; missing: boolean }> {
  const { data, error } = await client.from(UNIVERSAL_AD_LESSONS_TABLE).select(ROW_COLUMNS).order('created_at', { ascending: false }).limit(200)
  if (error) {
    const missing = error.code === '42P01' || error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message ?? '')
    return { ok: false, missing }
  }
  const order: Record<UniversalLessonStatus, number> = { pending: 0, approved: 1, reverted: 2, dismissed: 3 }
  const rows = ((data ?? []) as UniversalLessonRow[]).sort((a, b) => order[a.status] - order[b.status])
  return { ok: true, rows }
}
