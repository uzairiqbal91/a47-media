import { after, NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import {
  CreatorSocialError, loadCreatorVideoSource, getCreatorVideoSocialState,
  validatedCreatorVideoSocialDraft, saveCreatorVideoSocialDraft,
  claimCreatorVideoSocialPosts, submitCreatorVideoSocialPosts,
} from '@/lib/social/creator-video-social'

export const maxDuration = 120
type Context = { params: Promise<{ id: string }> }

function errorResponse(error: unknown): NextResponse {
  if (error instanceof CreatorSocialError) return NextResponse.json({ error: error.message }, { status: error.status })
  console.error('[creator-video-social] request failed', error)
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
    const session = await createClient()
    const { data: { user } } = await session.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const service = await createServiceClient()
    const source = await loadCreatorVideoSource(service, (await params).id, user.id)
    return NextResponse.json(await getCreatorVideoSocialState(service, source), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return errorResponse(error) }
}

export async function PATCH(req: NextRequest, { params }: Context) {
  try {
    if (!isCreatorSocialPostingEnabled()) return NextResponse.json({ error: 'Social posting is not enabled.' }, { status: 404 })
    const session = await createClient()
    const { data: { user } } = await session.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const service = await createServiceClient()
    const denial = await forbidIfExternal(service, user.id)
    if (denial) return denial
    const source = await loadCreatorVideoSource(service, (await params).id, user.id)
    const body = await readBody(req)
    if (Object.keys(body).some(key => key !== 'draft')) throw new CreatorSocialError('Only post draft fields can be saved.')
    const draft = await validatedCreatorVideoSocialDraft(service, source, body.draft)
    await saveCreatorVideoSocialDraft(service, source, draft)
    return NextResponse.json(await getCreatorVideoSocialState(service, source), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) { return errorResponse(error) }
}

export async function POST(req: NextRequest, { params }: Context) {
  try {
    if (!isCreatorSocialPostingEnabled()) return NextResponse.json({ error: 'Social posting is not enabled.' }, { status: 404 })
    const session = await createClient()
    const { data: { user } } = await session.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const service = await createServiceClient()
    const denial = await forbidIfExternal(service, user.id)
    if (denial) return denial
    const source = await loadCreatorVideoSource(service, (await params).id, user.id)
    const body = await readBody(req)
    if (Object.keys(body).some(key => key !== 'draft' && key !== 'platforms')) throw new CreatorSocialError('Only the draft and selected destinations can be submitted.')
    const draft = await validatedCreatorVideoSocialDraft(service, source, body.draft)
    await saveCreatorVideoSocialDraft(service, source, draft)
    const claimed = await claimCreatorVideoSocialPosts(service, source, draft, body.platforms)
    if (claimed.length) after(() => submitCreatorVideoSocialPosts(service, claimed))
    const state = await getCreatorVideoSocialState(service, source)
    return NextResponse.json({ ...state, acceptedPlatforms: claimed.map(post => post.platform) }, {
      status: 202, headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) { return errorResponse(error) }
}
