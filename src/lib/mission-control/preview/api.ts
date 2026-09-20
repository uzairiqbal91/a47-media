import 'server-only'
import { createClient } from '@/lib/supabase/server'
import {
  PreviewDailyLimitError, PreviewSessionExpiredError, PreviewTurnActiveError,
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

export function previewSnapshotResponse(snapshot: PreviewSessionSnapshot): Response {
  return Response.json({
    sessionId: snapshot.id, seedVersion: PREVIEW_SEED_VERSION,
    state: snapshot.state, revision: snapshot.revision, expiresAt: snapshot.expiresAt,
    chatEnabled: previewChatEnabled(),
  }, { headers: { 'cache-control': 'no-store' } })
}

export function previewError(code: string, error: string, status: number): Response {
  return Response.json({ error, code }, { status, headers: { 'cache-control': 'no-store' } })
}

export function previewErrorResponse(error: unknown): Response {
  if (error instanceof PreviewDailyLimitError) return previewError('PREVIEW_CHAT_UNAVAILABLE', 'Chat is temporarily unavailable. Please try again shortly.', 503)
  if (error instanceof PreviewTurnActiveError) return previewError('PREVIEW_TURN_ACTIVE', error.message, 429)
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
