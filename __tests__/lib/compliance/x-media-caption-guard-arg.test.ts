/**
 * ENG-185 — `/api/x/post` must hand the chokepoint the segment the PICTURE rides.
 *
 * The helper test next door pins what `splitIntoTweetSegments` does; this pins that the ROUTE uses
 * it. Without this file the entire X fix is revertible with a green suite: deleting the 5th argument
 * restores the fail-open, and nothing observes it.
 *
 * Two inputs, deliberately different:
 *   arg 4 (`captionText`)      — the WHOLE thread, so the prohibited-phrase pre-screen still sees a
 *                                banned phrase sitting in segment 2;
 *   arg 5 (`mediaCaptionText`) — only what accompanies the image, because `body.media` is attached
 *                                to the first segment and a disclaimer in a reply is not a caption.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const guardCalls: Array<{ captionText?: string | null; mediaCaptionText?: string | null }> = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/social/verify-ownership', () => ({
  APPROVAL_REQUIRED_MESSAGE: 'approval required',
  verifyContentOutputOwnership: async () => ({
    id: 'co1',
    review_status: 'approved',
    client_workspace_id: 'ws1',
    sources: [],
    content_class: 'creative',
    content: 'CAROUSEL_FORMAT',
    carousel_copy: { caption: 'stored', slides: [] },
    generated_image_urls: ['https://cdn.example/g.png'],
  }),
  blockedByApprovalGate: async () => ({ blocked: null }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  // ENG-247 added a workspace-actor gate to this route. These tests are about WHICH STRING reaches
  // the compliance chokepoint, not about authorization, so the actor resolves ok and the subject of
  // the test is unchanged. `legacy-publish-workspace-gate.test.ts` is what proves the gate is
  // actually there and actually conditional.
  resolveWorkspaceActor: async () => ({ ok: true, workspace: {}, client: {}, workspaceId: 'ws-1', actorUserId: 'u1', via: 'owner' }),
  workspaceActorErrorResponse: () => new Response('forbidden', { status: 403 }),
}))

vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: async () => true }))
vi.mock('@/lib/content/publish-sources', () => ({
  applyCaptionSources: (_o: unknown, caption: string) => ({ blocked: false, caption }),
}))
vi.mock('@/lib/compliance/publish-guard', () => ({
  assertPublishAllowed: async (
    _c: unknown,
    _id: string,
    _a: string,
    captionText?: string | null,
    mediaCaptionText?: string | null,
  ) => {
    guardCalls.push({ captionText, mediaCaptionText })
    // Refuse, so the background poster never runs — this test is about the guard's inputs only.
    throw Object.assign(new Error('blocked'), { code: 'caption_missing_disclaimer' })
  },
  publishBlockedToHttp: () => ({ status: 409, body: { error: 'blocked', code: 'caption_missing_disclaimer' } }),
}))
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: async () => {}, rollupFromPosts: async () => {} }))
vi.mock('@/lib/social/oauth-tokens-storage', () => ({
  OAUTH_TOKENS_BUCKET: 'oauth-tokens',
  downloadTokenData: async () => ({ access_token: 't', expires_at: 9_999_999_999 }),
}))
vi.mock('@/lib/social/post-helpers', () => ({
  getErrorMessage: (e: unknown) => String(e),
  tryClaimPostUpload: async () => true,
  markPostCompleted: async () => {},
  notifyPublisher: async () => {},
  handlePostFailure: async () => {},
  boundedParallel: async () => [],
}))
vi.mock('next/server', async (io) => {
  const actual = await io<typeof import('next/server')>()
  return { ...actual, after: () => {} }
})

import { POST } from '@/app/api/x/post/route'
import { splitIntoTweetSegments } from '@/lib/social/x-tweet-segments'

const DISCLAIMER = 'Capital at risk.'

beforeEach(() => {
  guardCalls.length = 0
})

async function post(tweetText: string) {
  const req = new NextRequest('http://localhost/api/x/post', {
    method: 'POST',
    body: JSON.stringify({ content_output_id: 'co1', tweet_text: tweetText }),
    headers: { 'content-type': 'application/json' },
  })
  return POST(req)
}

describe('/api/x/post hands the chokepoint the image-bearing segment', () => {
  it('passes the FIRST segment as mediaCaptionText and the whole thread as captionText', async () => {
    // A blank line is what X splits on, so this is two tweets and the picture rides tweet 1.
    const thread = `Port fees jump 40%.\n\n${DISCLAIMER}`
    await post(thread)

    expect(guardCalls).toHaveLength(1)
    expect(guardCalls[0].captionText).toBe(thread)
    expect(guardCalls[0].mediaCaptionText).toBe(splitIntoTweetSegments(thread)[0])
    // The point of the whole fix: the media segment does NOT carry the disclaimer here.
    expect(guardCalls[0].mediaCaptionText).not.toContain(DISCLAIMER)
    // …and the two arguments genuinely differ, or the narrowing is doing nothing.
    expect(guardCalls[0].mediaCaptionText).not.toBe(guardCalls[0].captionText)
  })

  it('a single-segment caption passes the same string to both', async () => {
    const single = `Port fees jump 40%.\n${DISCLAIMER}`
    await post(single)

    expect(guardCalls[0].captionText).toBe(single)
    expect(guardCalls[0].mediaCaptionText).toBe(single)
  })
})
