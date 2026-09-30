import { NextRequest, NextResponse } from 'next/server'
import { executeContentFeedDryRun } from '@/app/api/content-feed/[id]/publish/route'
import { workbenchPublishInputSchema, workbenchPublishResponseSchema } from '@/lib/api/v1/review-publish-schemas'
import {
  invalidRequest,
  jsonOut,
  openV1Actor,
  refuseExternalV1Actor,
  readJsonBody,
  serverErrorResponse,
  v1ErrorFromCookie,
} from '@/lib/api/v1/v1-actor'

/**
 * Bearer twin of the Workbench dry-run.
 * Calls `executeContentFeedDryRun` and does not import the live publisher.
 */
export async function handleV1WorkbenchPublish(
  req: NextRequest,
  contentOutputId: string,
): Promise<NextResponse> {
  const opened = await openV1Actor(req, {
    route: '/api/v1/content/[id]/publish/workbench',
    resourceId: contentOutputId,
    resourceField: 'content_output_id',
  })
  if (!opened.ok) return opened.response
  const externalDenial = await refuseExternalV1Actor(opened)
  if (externalDenial) return externalDenial

  const parsed = workbenchPublishInputSchema.safeParse(await readJsonBody(req))
  if (!parsed.success) {
    opened.log(400)
    return invalidRequest()
  }

  try {
    const inner = new NextRequest(req.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(parsed.data),
    })
    const result = await executeContentFeedDryRun(inner, contentOutputId, opened.actorId)
    if (!result.ok) {
      opened.log(result.status)
      return v1ErrorFromCookie(result)
    }
    opened.log(200, { channel: 'workbench', live: 'false' })
    return jsonOut(workbenchPublishResponseSchema, {
      role: 'execute',
      channel: 'workbench',
      live: false,
      content_output_id: contentOutputId,
      published: 'internal',
      review_status: 'published',
    })
  } catch (err) {
    console.error('[api/v1] workbench publish failed', err)
    opened.log(500)
    return serverErrorResponse()
  }
}
