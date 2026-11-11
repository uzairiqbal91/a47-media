import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recordPlatformLearningSignal } from '@/lib/platform-learning'
import { contentOutputSnippet } from './content-snippet'
import { refreshLessonSheet } from './lessons'
import { distillRejectionToLessons, learnedFromRejection, lessonKey, loadOpenLessons, saveLesson } from './propose-rule'
import type { LessonScope, RejectedPieceContext } from './types'

export interface RecordRejectionParams {
  client: SupabaseClient
  workspaceId: string
  /** Null for a compliance piece with no content attached — such a rejection teaches nothing. */
  contentOutputId: string | null
  createdBy: string
  rejectionReason: string
  /** The row's `content`, when the caller already holds it — the fallback if the re-read fails. */
  content?: unknown
  /**
   * ENG-1891 — a rejection of something that is not a `content_outputs` row (an ad test video): what
   * the reviewer saw. Used only when `contentOutputId` is null, and then `rejectionKey` is required.
   * The caller must have read it from a row it already scoped to `workspaceId`.
   */
  piece?: RejectedPieceContext
  /**
   * Rebuild the workspace's consolidated lesson sheet afterwards (one more model call). Off on the
   * agent path, whose durable step has a 30 s ceiling; a stale sheet only means the next run's
   * lessons are compacted instead of merged.
   */
  refreshSheet?: boolean
  /**
   * Identifies THIS rejection, so a retried review, a durable re-run or a replayed `after()` teaches
   * once. Defaults to the piece plus the reason — the same piece rejected for the same words is the
   * same rejection.
   */
  rejectionKey?: string
  /** The whole capture finishes by this time; defaults to {@link LEARNING_BUDGET_MS} from now. */
  deadlineAt?: number
  /**
   * ENG-2006 — who reads the lessons it teaches. `ads` for an Ad review comment: only the video-ad
   * paths read them, and they merge only with other ad lessons. Defaults to `all`.
   */
  scope?: LessonScope
}

/**
 * The whole capture — reads, distill, self-check, rephrase, saves — fits in this. The agent's
 * learning step and the review routes' `after()` both have more; the model calls' timeouts are
 * fitted inside it, so a slow model can never outlive the step that runs it.
 */
export const LEARNING_BUDGET_MS = 25_000
/** The sheet rebuild runs only with this much of the deadline left, and never longer than its cap. */
const SHEET_REFRESH_MIN_MS = 10_000
const SHEET_REFRESH_TIMEOUT_MS = 30_000

/** The rejection's failure class to the platform store. Never throws. */
async function recordSignal(failureSignature: string | undefined, workspaceId: string, contentOutputId: string | null): Promise<void> {
  try {
    await recordPlatformLearningSignal({
      signalType: 'content_rejection',
      failureSignature: failureSignature ?? 'rejection_feedback',
      sourceWorkspaceId: workspaceId,
      contentOutputId,
    })
  } catch (err) {
    console.error('[platform-learning/capture-rejection] write failed:', err instanceof Error ? err.message : err)
  }
}

/**
 * Is the reviewer A47 staff? A staff reviewer's fallback lesson is first rephrased neutrally (their
 * own words when that fails). An unanswered check reads as staff: a rephrase is harmless either way.
 */
async function reviewerIsStaffOrUnknown(client: SupabaseClient, userId: string): Promise<boolean> {
  try { // rpc-trycatch-ok: { error } checked below; an unanswered check reads as staff
    const { data, error } = await client.rpc('is_staff', { uid: userId })
    return error ? true : data === true
  } catch {
    return true
  }
}

export function defaultRejectionKey(contentOutputId: string, reason: string): string {
  return `${contentOutputId}:${createHash('sha256').update(reason.trim(), 'utf8').digest('hex').slice(0, 16)}`
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** What the reviewer saw: the caption and every slide's visible headline and body. */
export function rejectedPieceContext(row: { content?: unknown; carousel_copy?: unknown } | null): RejectedPieceContext {
  const copy = row?.carousel_copy && typeof row.carousel_copy === 'object'
    ? (row.carousel_copy as { caption?: unknown; slides?: unknown })
    : null
  const slides = Array.isArray(copy?.slides) ? copy.slides : []
  return {
    caption: text(copy?.caption),
    slides: slides.map((slide) => {
      const content = slide && typeof slide === 'object'
        ? ((slide as { content?: unknown }).content ?? slide) as { headline?: unknown; body?: unknown }
        : {}
      return { headline: text(content.headline), body: text(content.body) }
    }),
    snippet: copy ? '' : contentOutputSnippet(row?.content, 600),
  }
}

/**
 * On content rejection: every reason becomes 1–5 ACTIVE lessons for this workspace (ENG-892).
 * Never throws — the review action must succeed even if learning fails.
 *
 * The piece is re-read scoped to the workspace, so a caller can never teach one workspace from
 * another's piece; a piece that is not this workspace's teaches nothing. A rejection with no content
 * row (ENG-1891's ad test videos) passes `piece` and its own `rejectionKey` instead.
 */
export async function recordRejectionLearning(params: RecordRejectionParams): Promise<void> {
  const { client, workspaceId, contentOutputId, createdBy, rejectionReason } = params
  const deadlineAt = params.deadlineAt ?? Date.now() + LEARNING_BUDGET_MS

  const reason = rejectionReason.trim()
  if (!reason) return
  const standalone = !contentOutputId && params.piece && params.rejectionKey?.trim()
    ? { piece: params.piece, rejectionKey: params.rejectionKey.trim() }
    : null
  if (!contentOutputId && !standalone) return

  try {
    let piece: RejectedPieceContext
    let rejectionKey: string
    if (contentOutputId) {
      const { data: row, error: readError } = await client
        .from('content_outputs')
        .select('content, carousel_copy')
        .eq('id', contentOutputId)
        .eq('client_workspace_id', workspaceId)
        .maybeSingle()
      if (!readError && !row) return
      piece = rejectedPieceContext(readError ? { content: params.content } : row)
      rejectionKey = params.rejectionKey ?? defaultRejectionKey(contentOutputId, reason)
    } else if (standalone) {
      piece = standalone.piece
      rejectionKey = standalone.rejectionKey
    } else {
      return
    }
    const learned = await learnedFromRejection(client, workspaceId, rejectionKey)
    if (learned.complete) {
      // The run that completed this capture may have stopped before its signal; the store keeps one
      // row per failure class (an upsert that ignores duplicates), so sending it again is a no-op.
      if (learned.distilled) await recordSignal(learned.distilled[0]?.failure_signature, workspaceId, contentOutputId)
      return
    }

    const [open, reviewerIsStaff] = await Promise.all([
      loadOpenLessons(client, workspaceId, params.scope ?? 'all'),
      reviewerIsStaffOrUnknown(client, createdBy),
    ])
    // Rows this rejection already saved to are never merge targets for its other lessons.
    for (const id of learned.rowIds) open.touched.add(id)
    // Only lessons in force are shown to the distiller; a dormant proposed row is never merged into.
    const existing = open.rows.filter((row) => row.status === 'applied').map((row) => ({ id: row.id, text: row.rule_text }))
    // A re-run replays the answer the first run saved with; only a first run asks the distiller.
    const lessons = learned.distilled ?? await distillRejectionToLessons({ reason, piece, existing, reviewerIsStaff, deadlineAt })
    // The answer is stored ONCE per rejection, with its first saved lesson.
    let answerStored = learned.distilled !== null
    // Per lesson, by content: a re-run after a step was killed halfway saves only what is missing.
    for (const lesson of lessons) {
      if (learned.savedKeys.has(lessonKey(lesson.text))) continue
      const saved = await saveLesson(client, {
        workspaceId, contentOutputId, reason, createdBy, rejectionKey, lesson, ...(answerStored ? {} : { distilled: lessons }), open,
      })
      if (saved) answerStored = true
    }
    // The run that completes the capture sends the signal — a re-run that finishes a partial one too.
    await recordSignal(lessons[0]?.failure_signature, workspaceId, contentOutputId)

    // The sheet rebuild is one more model call: it runs inside the same deadline, or waits for the
    // next capture or panel action (a stale sheet only means the lessons are compacted meanwhile).
    const left = deadlineAt - Date.now()
    // The sheet merges general lessons only (ENG-2006): an ad lesson never changes it.
    if (params.refreshSheet !== false && (params.scope ?? 'all') === 'all' && left >= SHEET_REFRESH_MIN_MS) {
      await refreshLessonSheet(client, workspaceId, Math.min(SHEET_REFRESH_TIMEOUT_MS, left - 1_000))
    }
  } catch (err) {
    console.error(
      '[learning/record-rejection] unexpected error:',
      err instanceof Error ? err.message : err,
    )
  }
}
