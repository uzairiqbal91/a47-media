import { after, NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { brandPosterFromSession as brandPoster } from '@/lib/social/brand-poster-session'
import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import {
  CreatorSocialError, loadBrandAdSource, getCreatorVideoSocialState,
  validatedCreatorVideoSocialDraft, saveCreatorVideoSocialDraft,
  claimCreatorVideoSocialPosts, submitCreatorVideoSocialPosts,
} from '@/lib/social/creator-video-social'

/**
 * ENG-2116 — post a brand's ad to that brand's own connected accounts (its Channels page).
 *
 * The same draft, claim, submit and poll pipeline as a person's own video (`/api/ai-videos/[id]/social`),
 * scoped to the brand: the ad must be filed under this brand, the caller must be its owner or staff (an
 * invited review-only client may not post), and only the brand's own connected accounts are used.
 */
export const maxDuration = 120
type Context = { params: Promise<{ workspaceId: string; id: string }> }

function errorResponse(error: unknown): NextResponse {
  if (error instanceof CreatorSocialError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[brand-ad-social] request failed', error)
  return NextResponse.json({ error: 'Could not complete this action. Please try again.' }, { status: 500 })
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const text = await req.text()
  if (text.length > 32000) throw new CreatorSocialError('The post draft is too large.', 413)
  try {
    const value: unknown = JSON.parse(text)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Not an object')
    return value as Record<string, unknown>
  } catch { throw new CreatorSocialError('Send a valid post draft.') }
}

export async function GET(_req: NextRequest, { params }: Context) {
  try {
    if (!isCreatorSocialPostingEnabled()) return NextResponse.json({ error: 'Social posting is not enabled.' }, { status: 404 })
    const { workspaceId, id } = await params
    const poster = await brandPoster(workspaceId)
    if ('response' in poster) return poster.response
    const service = await createServiceClient()
    const source = await loadBrandAdSource(service, id, workspaceId)
    return NextResponse.json(await getCreatorVideoSocialState(service, source), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return errorResponse(error) }
}

export async function POST(req: NextRequest, { params }: Context) {
  try {
    if (!isCreatorSocialPostingEnabled()) return NextResponse.json({ error: 'Social posting is not enabled.' }, { status: 404 })
    const { workspaceId, id } = await params
    const poster = await brandPoster(workspaceId)
    if ('response' in poster) return poster.response
    const service = await createServiceClient()
    // Fails closed: an invited review-only client, or an unreadable role, cannot post.
    const denial = await forbidIfExternal(service, poster.userId)
    if (denial) return denial
    const source = await loadBrandAdSource(service, id, workspaceId)
    const body = await readBody(req)
    if (Object.keys(body).some(key => key !== 'draft' && key !== 'platforms')) throw new CreatorSocialError('Only the draft and selected destinations can be submitted.')
    const draft = await validatedCreatorVideoSocialDraft(service, source, body.draft)
    await saveCreatorVideoSocialDraft(service, source, draft)
    const claimed = await claimCreatorVideoSocialPosts(service, source, draft, body.platforms, poster.userId)
    if (claimed.length) after(() => submitCreatorVideoSocialPosts(service, claimed))
    const state = await getCreatorVideoSocialState(service, source)
    return NextResponse.json({ ...state, acceptedPlatforms: claimed.map(post => post.platform) }, {
      status: 202, headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) { return errorResponse(error) }
}
