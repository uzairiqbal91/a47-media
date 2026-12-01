import { NextRequest, NextResponse } from 'next/server'
import { executeWordPressPublish } from '@/app/api/social/wordpress/publish/route'
import { wordpressPublishInputSchema, wordpressPublishResponseSchema } from '@/lib/api/v1/review-publish-schemas'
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
 * Bearer twin of `POST /api/social/wordpress/publish`.
 * The content id comes from the URL. The request cannot name a different output.
 */
export async function handleV1WordPressPublish(
  req: NextRequest,
  contentOutputId: string,
): Promise<NextResponse> {
  const opened = await openV1Actor(req, {
    route: '/api/v1/content/[id]/publish/wordpress',
    resourceId: contentOutputId,
    resourceField: 'content_output_id',
  })
  if (!opened.ok) return opened.response
  const externalDenial = await refuseExternalV1Actor(opened)
  if (externalDenial) return externalDenial

  const parsed = wordpressPublishInputSchema.safeParse(await readJsonBody(req))
  if (!parsed.success) {
    opened.log(400)
    return invalidRequest()
  }

  try {
    const inner = new NextRequest(req.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contentOutputId,
        ...(parsed.data.postStatus ? { postStatus: parsed.data.postStatus } : {}),
        ...(parsed.data.category ? { category: parsed.data.category } : {}),
        ...(parsed.data.title ? { title: parsed.data.title } : {}),
      }),
    })
    // A Bearer key, as `/publish/social` treats it: its approval proves no person looked.
    const result = await executeWordPressPublish(inner, opened.actorId, { machineActor: true })
    if (!result.ok) {
      opened.log(result.status)
      return v1ErrorFromCookie(result)
    }
    const body: unknown = await result.json()
    const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    opened.log(200, { channel: 'wordpress' })
    return jsonOut(wordpressPublishResponseSchema, {
      role: 'execute',
      channel: 'wordpress',
      content_output_id: contentOutputId,
      status: rec.alreadyPublished === true ? 'already_published' : 'completed',
      external_id: typeof rec.postId === 'string' || typeof rec.postId === 'number' ? String(rec.postId) : null,
      url: typeof rec.url === 'string' ? rec.url : null,
      post_status: typeof rec.status === 'string' ? rec.status : null,
      ...(typeof rec.warning === 'string' ? { warning: rec.warning } : {}),
    })
  } catch (err) {
    console.error('[api/v1] wordpress publish failed', err)
    opened.log(500)
    return serverErrorResponse()
  }
}
