import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recordPlatformLearningSignal } from '@/lib/platform-learning'
import { contentOutputSnippet } from './content-snippet'
import { refreshLessonSheet } from './lessons'
import { distillRejectionToLessons, loadOpenLessons, rejectionAlreadyLearned, saveLesson } from './propose-rule'
import type { RejectedPieceContext } from './types'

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
}

/**
 * Is the reviewer A47 staff? Only decides whether their raw words may become client-visible lesson
 * text, so an unanswered check counts as staff (the neutral text is the safe side) — the opposite of
 * `isStaffActor`, whose error answer is right for granting access.
 */
async function reviewerIsStaffOrUnknown(client: SupabaseClient, userId: string): Promise<boolean> {
  try {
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
 * another's piece; a piece that is not this workspace's teaches nothing.
 */
export async function recordRejectionLearning(params: RecordRejectionParams): Promise<void> {
  const { client, workspaceId, contentOutputId, createdBy, rejectionReason } = params

  const reason = rejectionReason.trim()
  if (!reason || !contentOutputId) return

  try {
    const { data: row, error: readError } = await client
      .from('content_outputs')
      .select('content, carousel_copy')
      .eq('id', contentOutputId)
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    if (!readError && !row) return
    const piece = rejectedPieceContext(readError ? { content: params.content } : row)

    const rejectionKey = params.rejectionKey ?? defaultRejectionKey(contentOutputId, reason)
    if (await rejectionAlreadyLearned(client, workspaceId, rejectionKey)) return

    const [open, reviewerIsStaff] = await Promise.all([
      loadOpenLessons(client, workspaceId),
      reviewerIsStaffOrUnknown(client, createdBy),
    ])
    // Only lessons in force are shown to the distiller; a dormant proposed row is never merged into.
    const existing = open.rows.filter((row) => row.status === 'applied').map((row) => ({ id: row.id, text: row.rule_text }))
    const lessons = await distillRejectionToLessons({ reason, piece, existing, reviewerIsStaff })
    for (const lesson of lessons) {
      await saveLesson(client, { workspaceId, contentOutputId, reason, createdBy, rejectionKey, lesson, open })
    }

    try {
      await recordPlatformLearningSignal({
        signalType: 'content_rejection',
        failureSignature: lessons[0]?.failure_signature ?? 'rejection_feedback',
        sourceWorkspaceId: workspaceId,
        contentOutputId,
      })
    } catch (err) {
      console.error(
        '[platform-learning/capture-rejection] write failed:',
        err instanceof Error ? err.message : err,
      )
    }

    if (params.refreshSheet !== false) await refreshLessonSheet(client, workspaceId)
  } catch (err) {
    console.error(
      '[learning/record-rejection] unexpected error:',
      err instanceof Error ? err.message : err,
    )
  }
}
