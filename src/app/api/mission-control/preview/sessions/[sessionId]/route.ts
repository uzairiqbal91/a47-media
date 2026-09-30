import { z } from 'zod'
import { previewActor, previewError, previewErrorResponse, previewSnapshotResponse } from '@/lib/mission-control/preview/api'
import { commitPreviewPatch, resolvePreviewSession } from '@/lib/mission-control/preview/session-store'
import { PreviewSessionPatchSchema } from '@/lib/mission-control/preview/types'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Context = { params: Promise<{ sessionId: string }> }
const patchRequest = z.strictObject({
  mutationId: z.string().min(1).max(200).refine(value => value.trim().length > 0),
  expectedRevision: z.number().int().min(0).max(2147483647),
  patch: PreviewSessionPatchSchema,
})

export async function GET(_request: Request, { params }: Context) {
  const actor = await previewActor()
  if (!actor) return previewError('UNAUTHORIZED', 'Unauthorized', 401)
  const { sessionId } = await params
  if (!z.uuid().safeParse(sessionId).success) return previewError('PREVIEW_INVALID_REQUEST', 'Invalid session id', 400)
  try {
    return previewSnapshotResponse(await resolvePreviewSession(sessionId, actor))
  } catch (error) {
    return previewErrorResponse(error)
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const actor = await previewActor()
  if (!actor) return previewError('UNAUTHORIZED', 'Unauthorized', 401)
  const externalDenial = await forbidExternalUser(actor)
  if (externalDenial) return externalDenial
  const { sessionId } = await params
  if (!z.uuid().safeParse(sessionId).success) return previewError('PREVIEW_INVALID_REQUEST', 'Invalid session id', 400)
  try {
    await resolvePreviewSession(sessionId, actor)
    const parsed = patchRequest.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return previewError('PREVIEW_INVALID_REQUEST', 'Invalid preview patch', 400)
    const { mutationId, expectedRevision, patch } = parsed.data
    const result = await commitPreviewPatch({ sessionId, actorUserId: actor, mutationKey: mutationId, expectedRevision, patch })
    return previewSnapshotResponse(result.snapshot)
  } catch (error) {
    return previewErrorResponse(error)
  }
}
