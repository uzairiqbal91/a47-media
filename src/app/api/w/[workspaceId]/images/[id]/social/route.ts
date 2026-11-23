import { after, NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { brandPosterFromSession } from '@/lib/social/brand-poster-session'
import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { submitPublish } from '@/lib/social/publish-headless'
import { BrandImagePostError } from '@/lib/social/brand-image-piece'
import { brandImagePostState, prepareBrandImagePost, readBrandImagePostRequest } from '@/lib/social/brand-image-post'

/**
 * ENG-2202 — post a brand's picture to that brand's own connected Instagram or TikTok, from its Ads page.
 *
 * The same people as the brand's ad post route (its owner or staff; never an invited review-only client;
 * never an agency workspace), and only a picture filed under this brand. The post goes through the
 * Mission Control publisher (`preparePublish`, then `submitPublish` after the reply), whose claim keeps
 * one post per platform.
 */
export const maxDuration = 120
type Context = { params: Promise<{ workspaceId: string; id: string }> }

function errorResponse(error: unknown): NextResponse {
  if (error instanceof BrandImagePostError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[brand-image-social] request failed', error)
  return NextResponse.json({ error: 'Could not complete this action. Please try again.' }, { status: 500 })
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > 16000) throw new BrandImagePostError('The post is too large.', 413)
  try {
    const value: unknown = JSON.parse(text)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Not an object')
    return value as Record<string, unknown>
  } catch { throw new BrandImagePostError('Send a caption and the accounts to post to.') }
}

export async function GET(_req: NextRequest, { params }: Context) {
  try {
    if (!isCreatorSocialPostingEnabled()) return NextResponse.json({ error: 'Social posting is not enabled.' }, { status: 404 })
    const { workspaceId, id } = await params
    const poster = await brandPosterFromSession(workspaceId)
    if ('response' in poster) return poster.response
    const service = await createServiceClient()
    return NextResponse.json(await brandImagePostState(service, workspaceId, id), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return errorResponse(error) }
}

export async function POST(req: NextRequest, { params }: Context) {
  try {
    if (!isCreatorSocialPostingEnabled()) return NextResponse.json({ error: 'Social posting is not enabled.' }, { status: 404 })
    const { workspaceId, id } = await params
    const poster = await brandPosterFromSession(workspaceId)
    if ('response' in poster) return poster.response
    const service = await createServiceClient()
    // Fails closed: an invited review-only client, or an unreadable role, cannot post.
    const denial = await forbidIfExternal(service, poster.userId)
    if (denial) return denial
    const request = readBrandImagePostRequest(await readBody(req))
    const outcome = await prepareBrandImagePost(service, { workspaceId, imageId: id, userId: poster.userId, ...request })
    if (outcome.accepted.length > 0) {
      after(async () => {
        for (const prepared of outcome.accepted) {
          try {
            await submitPublish(prepared)
          } catch (error) {
            console.error('[brand-image-social] submit failed', { platform: prepared.platform, message: error instanceof Error ? error.message : 'unknown' })
          }
        }
      })
    }
    const state = await brandImagePostState(service, workspaceId, id)
    const refused = outcome.refused.map(({ platform, error }) => ({ platform, error }))
    if (outcome.accepted.length === 0) {
      const status = outcome.refused[0]?.status ?? 400
      return NextResponse.json({ ...state, refused, error: outcome.refused.map((item) => item.error).join(' ') }, { status, headers: { 'Cache-Control': 'no-store' } })
    }
    return NextResponse.json({ ...state, acceptedPlatforms: outcome.accepted.map((prepared) => prepared.platform), refused }, {
      status: 202, headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) { return errorResponse(error) }
}
