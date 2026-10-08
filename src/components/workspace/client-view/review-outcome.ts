/**
 * ENG-1073 — what an invited client is told after Approve or Request changes.
 *
 * Pure: maps the response of `POST /api/content-feed/[id]/review` (status + JSON body) to one plain
 * sentence. The route's own error strings are written for the team ("compliance gate", "render and
 * verify every carousel slide"), so the client view never shows them verbatim.
 *
 * The codes, from the route and the gates it calls:
 *   400  rejection_reason missing (reject) or a bad action
 *   401  signed out
 *   403  regulated workspace (the compliance gate decides), review-only on a paid render
 *        (`forbidIfExternal`), not this client's workspace (`assertCanReview` / the actor resolver)
 *   404  the piece is gone
 *   409  `pictures_pending` (an article's pictures are still being made)
 *   422  `carousel_qa_required` / `carousel_qa_blocked`
 *   503  `access_check_unavailable` (the access lookup failed, retryable)
 */
export type ReviewAction = 'approve' | 'reject'

export type ReviewOutcomeKind =
  | 'approved'
  | 'changes_sent'
  | 'comment_required'
  | 'signed_out'
  | 'regulated'
  | 'paid_render'
  | 'no_access'
  | 'not_found'
  | 'pictures_pending'
  | 'slides_checking'
  | 'slides_blocked'
  | 'try_again'
  | 'offline'
  | 'failed'

export interface ReviewOutcome {
  ok: boolean
  kind: ReviewOutcomeKind
  message: string
}

interface ReviewErrorBody {
  error?: unknown
  message?: unknown
  code?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * @param status - HTTP status, or 0 when the request never reached the server.
 * @param body - The parsed JSON body, or null when there was none.
 * @param slotLabel - The post's scheduled time, already formatted ("Tue 13 Oct, 9:00"), when known.
 */
export function reviewOutcome(
  action: ReviewAction,
  status: number,
  body: unknown,
  slotLabel?: string | null,
): ReviewOutcome {
  const b = (body && typeof body === 'object' ? body : {}) as ReviewErrorBody
  const code = text(b.code)
  const error = text(b.error)
  const message = text(b.message)

  if (status >= 200 && status < 300) {
    if (action === 'approve') {
      return {
        ok: true,
        kind: 'approved',
        message: slotLabel ? `Approved. It posts ${slotLabel}.` : 'Approved. Your editor-in-chief will schedule it.',
      }
    }
    return {
      ok: true,
      kind: 'changes_sent',
      message: 'Sent. Your editor-in-chief is reworking it. You will see the new version here.',
    }
  }

  if (status === 0) {
    return { ok: false, kind: 'offline', message: "We couldn't reach A47. Check your connection and try again." }
  }

  switch (status) {
    case 400:
      if (action === 'reject') {
        return {
          ok: false,
          kind: 'comment_required',
          message: 'Tell your editor-in-chief what to change. A few words is enough.',
        }
      }
      return { ok: false, kind: 'failed', message: "That didn't go through. Try again." }
    case 401:
      return { ok: false, kind: 'signed_out', message: "You've been signed out. Sign in again to keep going." }
    case 403:
      if (/regulated/i.test(error) || /regulated/i.test(message)) {
        return {
          ok: false,
          kind: 'regulated',
          message: "Posts here are approved through A47's compliance review, so they can't be approved or changed from this page.",
        }
      }
      if (/review-only/i.test(message)) {
        return {
          ok: false,
          kind: 'paid_render',
          message: 'Approving this video starts making it, so A47 approves it for you. You can still request changes.',
        }
      }
      return { ok: false, kind: 'no_access', message: "You don't have access to approve posts here. Ask A47 if this looks wrong." }
    case 404:
      return { ok: false, kind: 'not_found', message: "We couldn't find this post. It may have been removed." }
    case 409:
      if (code === 'pictures_pending') {
        return {
          ok: false,
          kind: 'pictures_pending',
          message: 'The pictures for this post are still being made. Try again in a few minutes.',
        }
      }
      return { ok: false, kind: 'failed', message: 'This post changed while you were looking. Reload the page and try again.' }
    case 422:
      if (code === 'carousel_qa_blocked') {
        return {
          ok: false,
          kind: 'slides_blocked',
          message: 'A47 needs to fix something on the slides before this can be approved. You can request changes to add a note.',
        }
      }
      return {
        ok: false,
        kind: 'slides_checking',
        message: 'The slides are still being checked. Try again in a few minutes.',
      }
    case 503:
      return { ok: false, kind: 'try_again', message: "We couldn't check your access just now. Try again in a moment." }
    default:
      return { ok: false, kind: 'failed', message: "That didn't go through. Nothing was changed. Try again." }
  }
}
