import { z } from 'zod'
import { previewActor, previewError, previewErrorResponse, previewSnapshotResponse } from '@/lib/mission-control/preview/api'
import { createPreviewSession } from '@/lib/mission-control/preview/session-store'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  const actor = await previewActor()
  if (!actor) return previewError('UNAUTHORIZED', 'Unauthorized', 401)
  const externalDenial = await forbidExternalUser(actor)
  if (externalDenial) return externalDenial
  const text = await request.text()
  let body: unknown
  try { body = text ? JSON.parse(text) : {} } catch { body = null }
  if (!z.strictObject({}).safeParse(body).success) return previewError('PREVIEW_INVALID_REQUEST', 'Invalid preview request', 400)
  try {
    return previewSnapshotResponse(await createPreviewSession(actor))
  } catch (error) {
    return previewErrorResponse(error)
  }
}
