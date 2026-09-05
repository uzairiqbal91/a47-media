import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { formatSourceFootnote } from '@/lib/content/sources'

const SOURCES = [
  { url: 'https://reuters.com/a', source_name: 'Reuters' },
  { url: 'https://bloomberg.com/b', source_name: 'Bloomberg' },
]

const postedSegments: string[] = []
const pending: Array<Promise<unknown>> = []
let nextTweetId = 1

const structuredThread = {
  generation_meta: { format: 'Tweet Thread 5' },
  content: {
    thread_hook: 'Energy policy in two parts',
    tweets: [
      { position: 1, text: 'Oil shaped the UAE economy.', character_count: 27, tweet_type: 'hook', has_media_hook: false },
      { position: 2, text: 'Revenue supported public investment.', character_count: 36, tweet_type: 'evidence', has_media_hook: false },
    ],
  },
  quality_checks: {},
}

function serviceClient() {
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.eq = () => query
  query.single = async () => ({ data: { content: structuredThread }, error: null })
  return { from: () => query }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
  createServiceClient: async () => serviceClient(),
}))
vi.mock('@/lib/social/verify-ownership', () => ({
  APPROVAL_REQUIRED_MESSAGE: 'approval required',
  verifyContentOutputOwnership: async () => ({
    id: 'co1',
    client_workspace_id: null,
    review_status: 'approved',
    content_class: 'factual',
    research_derived: true,
    sources: SOURCES,
    video_url: null,
    video_status: null,
    generated_image_urls: [],
  }),
  blockedByApprovalGate: async () => ({ blocked: null, exemptedAsRegulated: false }),
}))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: async () => false }))
vi.mock('@/lib/compliance/publish-guard', () => ({
  assertPublishAllowed: async () => ({ regulated: false }),
  publishBlockedToHttp: () => null,
}))
vi.mock('@/lib/compliance/publish-state', () => ({ beginPublishing: async () => {} }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({ ok: true }),
  workspaceActorErrorResponse: () => new Response('forbidden', { status: 403 }),
}))
vi.mock('@/lib/social/oauth-tokens-storage', () => ({
  OAUTH_TOKENS_BUCKET: 'oauth-tokens',
  downloadTokenData: async () => ({ access_token: 'token', expires_at: 9_999_999_999 }),
}))
vi.mock('@/lib/social/post-helpers', () => ({
  getErrorMessage: (error: unknown) => String(error),
  tryClaimPostUpload: async () => true,
  markPostCompleted: async () => {},
  notifyPublisher: async () => {},
  handlePostFailure: async () => {},
  boundedParallel: async () => [],
}))
vi.mock('next/server', async (io) => {
  const actual = await io<typeof import('next/server')>()
  return {
    ...actual,
    after: (value: unknown) => {
      pending.push(Promise.resolve(value))
    },
  }
})

vi.stubGlobal('fetch', async (url: unknown, init?: { body?: unknown }) => {
  if (String(url) === 'https://api.twitter.com/2/tweets') {
    const body = JSON.parse(String(init?.body ?? '{}')) as { text?: string }
    postedSegments.push(body.text ?? '')
    return new Response(JSON.stringify({ data: { id: String(nextTweetId++) } }), { status: 200 })
  }
  return new Response(JSON.stringify({}), { status: 200 })
})

import { POST } from '@/app/api/x/post/route'

async function settle() {
  await Promise.allSettled(pending)
  pending.length = 0
}

beforeEach(() => {
  postedSegments.length = 0
  pending.length = 0
  nextTweetId = 1
})

describe('X structured thread source emission', () => {
  it('ships the verified publisher line when client tweet_text already contains the exact canonical footnote', async () => {
    const clientText = `Operator preview${formatSourceFootnote(SOURCES)}`
    const response = await POST(new NextRequest('http://localhost/api/x/post', {
      method: 'POST',
      body: JSON.stringify({ content_output_id: 'co1', tweet_text: clientText }),
      headers: { 'content-type': 'application/json' },
    }))
    await settle()

    expect(response.status).toBe(200)
    expect(postedSegments.slice(0, 2)).toEqual([
      'Oil shaped the UAE economy.',
      'Revenue supported public investment.',
    ])
    expect(postedSegments.join('\n')).toContain('Sources: reuters.com | bloomberg.com')
    expect(postedSegments.join('\n')).not.toContain('https://reuters.com/a')
    expect(postedSegments.every((segment) => segment.length <= 280)).toBe(true)
  })
})
