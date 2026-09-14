import 'server-only'
import { createClient } from '@/lib/supabase/server'
import {
  getMissionControlPreviewQuota, PreviewDailyLimitError, PreviewSessionExpiredError,
  PreviewTurnActiveError, type PreviewQuota,
} from './agent-task-store'
import type { PreviewSessionSnapshot } from './session-store'
import { PREVIEW_SEED_VERSION } from './types'

export async function previewActor(): Promise<string | null> {
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  return user?.id ?? null
}

export function previewChatEnabled(): boolean {
  return process.env.MISSION_CONTROL_PREVIEW_CHAT_ENABLED === 'true'
}

export function previewQuotaHeaders(quota: PreviewQuota): Record<string, string> {
  return {
    'cache-control': 'no-store',
    'x-a47-preview-limit': String(quota.limit),
    'x-a47-preview-remaining': String(quota.remaining),
    'x-a47-preview-resets-at': quota.resetAt,
  }
}

export async function previewSnapshotResponse(snapshot: PreviewSessionSnapshot, actorUserId: string): Promise<Response> {
  const quota = await getMissionControlPreviewQuota(actorUserId)
  return Response.json({
    sessionId: snapshot.id, seedVersion: PREVIEW_SEED_VERSION,
    state: snapshot.state, revision: snapshot.revision, expiresAt: snapshot.expiresAt,
    quota, chatEnabled: previewChatEnabled(),
  }, { headers: previewQuotaHeaders(quota) })
}

export function previewError(code: string, error: string, status: number): Response {
  return Response.json({ error, code }, { status, headers: { 'cache-control': 'no-store' } })
}

export async function previewErrorResponse(error: unknown, actorUserId?: string, lastQuota?: PreviewQuota): Promise<Response> {
  if (error instanceof PreviewDailyLimitError || error instanceof PreviewTurnActiveError) {
    if (actorUserId) {
      let quota = lastQuota
      try {
        quota = await getMissionControlPreviewQuota(actorUserId)
      } catch {
        // Preserve the refusal contract when the follow-up read fails after atomic admission.
      }
      if (quota) {
        if (error instanceof PreviewDailyLimitError) quota = { ...quota, used: 10, remaining: 0 }
        return Response.json({
          error: error.message,
          code: error instanceof PreviewDailyLimitError ? 'PREVIEW_DAILY_LIMIT' : 'PREVIEW_TURN_ACTIVE',
          quota,
        }, { status: 429, headers: previewQuotaHeaders(quota) })
      }
    }
  }
  if (error instanceof Error && error.message === 'PREVIEW_SESSION_RESET_REQUIRED') {
    return previewError('PREVIEW_SESSION_RESET_REQUIRED', 'Create a new preview session to continue', 409)
  }
  if (error instanceof PreviewSessionExpiredError || (error instanceof Error && error.message === 'Preview session is unavailable')) {
    return previewError('PREVIEW_SESSION_UNAVAILABLE', 'Preview session is unavailable', 404)
  }
  if (error instanceof Error && /Preview revision/.test(error.message)) {
    return previewError('PREVIEW_REVISION_CONFLICT', 'Refresh the preview session and try again', 409)
  }
  return previewError('PREVIEW_REQUEST_FAILED', 'Preview request failed', 500)
}
