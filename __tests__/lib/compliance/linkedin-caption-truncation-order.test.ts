/**
 * ENG-185 — the compliance chokepoint must judge the caption LinkedIn actually receives.
 *
 * `composeDisclosedCaption` appends a graphic's mandated disclaimer at the END of the caption, and
 * `captionCarriesDisclaimers` accepts it anywhere in the string. LinkedIn's own limit is enforced by
 * `truncateCommentaryForLinkedIn`, a pure TAIL cut at 3,000 characters — so the disclaimer is the
 * first thing it removes.
 *
 * The three LinkedIn routes used to hand `assertPublishAllowed` the UNtruncated caption and truncate
 * only inside the poster. A caption over the limit therefore cleared the guard and then shipped with
 * its disclaimer gone: the gate approved a string that was never posted. The request body is
 * unbounded (the 2,200-char graphic ceiling only constrains what SUBMIT composes, not what an
 * operator sends), so this was operator-reachable with no client-side constraint.
 *
 * This test pins the ORDERING as a behavioural property of each route: the string the guard sees is
 * byte-identical to the string the poster sends.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const seenByGuard: Array<string | null | undefined> = []
const seenByPoster: string[] = []
const ownershipFixture = vi.hoisted(() => ({ factualText: false }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
  createServiceClient: async () => ({}),
}))

vi.mock('@/lib/social/verify-ownership', () => ({
  APPROVAL_REQUIRED_MESSAGE: 'approval required',
  verifyContentOutputOwnership: async () => ownershipFixture.factualText
    ? {
        id: 'co1',
        review_status: 'approved',
        client_workspace_id: 'ws1',
        research_derived: true,
        content_class: 'factual',
        sources: [
          { url: 'https://reuters.com/a', source_name: 'Reuters' },
          { url: 'https://bloomberg.com/b', source_name: 'Bloomberg' },
        ],
        generated_image_urls: [],
      }
    : {
        id: 'co1',
        review_status: 'approved',
        client_workspace_id: 'ws1',
        sources: [],
        content_class: 'creative',
        generated_image_urls: ['https://cdn.example/g.png'],
      },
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
vi.mock('@/lib/compliance/publish-guard', () => ({
  assertPublishAllowed: async (_c: unknown, _id: string, _a: string, caption?: string | null) => {
    seenByGuard.push(caption)
    return { regulated: true }
  },
  publishBlockedToHttp: () => null,
}))
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: async () => {}, rollupFromPosts: async () => {} }))
// `member_urn` — NOT `linkedin_urn`. The poster reads `token_data.member_urn` and throws before any
// wire call when it is missing, which silently skipped the guard/poster parity assertion below.
vi.mock('@/lib/social/oauth-tokens-storage', () => ({
  downloadTokenData: async () => ({ access_token: 't', member_urn: 'urn:li:person:1' }),
}))
vi.mock('@/lib/social/image-utils', () => ({ downloadImageBuffer: async () => Buffer.from('x') }))
vi.mock('@/lib/social/post-helpers', () => ({
  getErrorMessage: (e: unknown) => String(e),
  tryClaimPostUpload: async () => true,
  markPostCompleted: async () => {},
  notifyPublisher: async () => {},
  handlePostFailure: async () => {},
}))
// The route calls `after(postSingleImageToLinkedIn(...))` — it passes the already-started PROMISE,
// not a callback, so this must tolerate both shapes. Treating it as a callback threw
// "fn is not a function", which the route swallowed into `handlePostFailure` and left the poster
// assertion below silently unexercised.
const pending: Array<Promise<unknown>> = []
vi.mock('next/server', async (io) => {
  const actual = await io<typeof import('next/server')>()
  return {
    ...actual,
    after: (v: unknown) => {
      if (typeof v === 'function') pending.push(Promise.resolve((v as () => unknown)()))
      else pending.push(Promise.resolve(v))
    },
  }
})

/** Drain the background work the route scheduled, so the poster's wire call is observable. */
async function settle() {
  await Promise.allSettled(pending)
  pending.length = 0
}

// The LinkedIn wire call. Whatever reaches `commentary` is what the member sees.
vi.stubGlobal('fetch', async (url: unknown, init?: { body?: unknown }) => {
  const u = String(url)
  if (u.includes('/rest/images') || u.includes('initializeUpload')) {
    return new Response(JSON.stringify({ value: { uploadUrl: 'https://up', image: 'urn:li:image:1' } }), { status: 200 })
  }
  if (u === 'https://up') return new Response('', { status: 201 })
  if (u.includes('/rest/posts')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as { commentary?: string }
    seenByPoster.push(body.commentary ?? '')
    return new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:1' } })
  }
  return new Response('{}', { status: 200 })
})

import { POST as postImage } from '@/app/api/linkedin/post-image/route'
import { POST as postText } from '@/app/api/linkedin/post-text/route'

const DISCLAIMER = 'Capital at risk. Past performance is not a guide to future performance.'

beforeEach(() => {
  seenByGuard.length = 0
  seenByPoster.length = 0
  ownershipFixture.factualText = false
})

describe('LinkedIn post-image — the guard judges the string that ships', () => {
  it('truncates BEFORE the chokepoint, so an over-long caption is refused rather than silently stripped', async () => {
    // 3,000 is LinkedIn's ceiling; put the disclaimer past it, which is exactly where the tail cut
    // lands. Pre-fix the guard saw the full string (disclaimer present → cleared) and LinkedIn
    // received the truncated one (disclaimer gone).
    const caption = `${'x'.repeat(3200)}\n\n${DISCLAIMER}`
    const req = new NextRequest('http://localhost/api/linkedin/post-image', {
      method: 'POST',
      body: JSON.stringify({ content_output_id: 'co1', text: caption }),
      headers: { 'content-type': 'application/json' },
    })

    await postImage(req)
    await settle()

    expect(seenByGuard).toHaveLength(1)
    expect(seenByGuard[0]).toBeTypeOf('string')
    // The guard must NOT have been shown the disclaimer that LinkedIn will cut off.
    expect(seenByGuard[0] as string).not.toContain(DISCLAIMER)
    expect((seenByGuard[0] as string).length).toBeLessThanOrEqual(3000)

    // And what ships is byte-identical to what the guard judged. The length assertion is
    // UNCONDITIONAL on purpose: guarding it with `if (seenByPoster.length > 0)` is what let this
    // half of the test silently do nothing when the poster's preconditions changed.
    expect(seenByPoster).toHaveLength(1)
    expect(seenByPoster[0]).toBe(seenByGuard[0])
  })

  it('a caption within the limit reaches the guard unchanged', async () => {
    const caption = `Port fees jump 40%.\n\n${DISCLAIMER}`
    const req = new NextRequest('http://localhost/api/linkedin/post-image', {
      method: 'POST',
      body: JSON.stringify({ content_output_id: 'co1', text: caption }),
      headers: { 'content-type': 'application/json' },
    })

    await postImage(req)
    await settle()

    expect(seenByGuard[0]).toBe(caption)
  })
})

describe('LinkedIn post-text — source tail survives the 3,000-character boundary', () => {
  it('refuses before claim/publish when the complete verified footnote cannot fit', async () => {
    ownershipFixture.factualText = true
    const req = new NextRequest('http://localhost/api/linkedin/post-text', {
      method: 'POST',
      body: JSON.stringify({ content_output_id: 'co1', text: 'x'.repeat(2990) }),
      headers: { 'content-type': 'application/json' },
    })

    const response = await postText(req)
    await settle()

    expect(response.status).toBe(422)
    await expect(response.json()).resolves.toMatchObject({ code: 'sources_required' })
    expect(seenByGuard).toHaveLength(0)
    expect(seenByPoster).toHaveLength(0)
  })
})
