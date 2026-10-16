/**
 * ENG-925 (Andre, 30 Sep) — an external Mission Control user is review-only.
 *
 * On their own allowlisted workspace they may LOOK and APPROVE/REJECT. Everything that creates,
 * edits, re-renders, spends, connects accounts or publishes answers 403 with a clear message.
 * Owners and staff are unaffected.
 *
 * The routes run for real against one fake service client, so the real capability model
 * (`getMcCapabilities`), the real gates and the real `resolveWorkspaceActor` decide.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const WS = '11111111-1111-4111-8111-111111111111'
const CONTENT = '22222222-2222-4222-8222-222222222222'
const KIT = '33333333-3333-4333-8333-333333333333'
const OWNER = '44444444-4444-4444-8444-444444444444'
const EXTERNAL = '55555555-5555-4555-8555-555555555555'
const STAFF = '66666666-6666-4666-8666-666666666666'
const TOKEN = 'eng925-machine-token'

type Who = 'external' | 'owner' | 'staff'

const h = vi.hoisted(() => ({
  userId: '',
  service: null as unknown,
  updates: [] as Array<{ table: string; values: Record<string, unknown> }>,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.userId ? { id: h.userId } : null }, error: null }) },
  }),
  createServiceClient: async () => h.service,
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => h.service }))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
}))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))
vi.mock('@/lib/learning/record-rejection', () => ({ recordRejectionLearning: vi.fn(async () => undefined) }))
// Agent approvals (F3): resuming the paused tool is what an approval releases.
vi.mock('workflow/api', () => ({ resumeHook: vi.fn() }))
vi.mock('@/lib/agent/durable/approval-store', () => ({ createApprovalStore: vi.fn(() => ({})) }))
vi.mock('@/lib/agent/durable/waits', () => ({ resumeApprovalAfterDecision: vi.fn(async () => ({ resumed: true })) }))
// WordPress publish (F2): the side effects the gate must precede.
vi.mock('@/lib/content/claim-check', () => ({ checkClaims: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/compliance/publish-state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/compliance/publish-state')>()),
  beginPublishing: vi.fn(async () => undefined),
}))
vi.mock('@/lib/social/wordpress/wordpress-connection-store', () => ({
  getWordPressCredentials: vi.fn(async () => ({ siteId: 's', username: 'u', appPassword: 'p', config: {} })),
}))
vi.mock('@/lib/social/wordpress/wordpress-client', () => ({ publishToWordPress: vi.fn() }))

import { EXTERNAL_REVIEW_ONLY_MESSAGE } from '@/lib/workspace/mc-capability-gates'
import { POST as ingest } from '@/app/api/brand-kits/[id]/ingest/route'
import { POST as renderCarousel } from '@/app/api/content-feed/[id]/render-carousel/route'
import { POST as review } from '@/app/api/content-feed/[id]/review/route'
import { POST as cloneVoice } from '@/app/api/voices/route'
import { POST as postToX } from '@/app/api/x/post/route'
import { POST as postToLinkedIn } from '@/app/api/linkedin/post-text/route'
import { POST as approveRender } from '@/app/api/w/[workspaceId]/video/[id]/approve-render/route'
import { POST as v1SocialPublish } from '@/app/api/v1/content/[id]/publish/social/route'
import { POST as v1Review } from '@/app/api/v1/content/[id]/review/route'
import { uploadChatAttachment } from '@/app/w/[workspaceId]/actions'
import { POST as wordpressPublish } from '@/app/api/social/wordpress/publish/route'
import { POST as decideApproval } from '@/app/api/agent/[workspaceId]/approvals/[approvalId]/decision/route'
import { resumeApprovalAfterDecision } from '@/lib/agent/durable/waits'
import { checkClaims } from '@/lib/content/claim-check'
import { beginPublishing } from '@/lib/compliance/publish-state'
import { publishToWordPress } from '@/lib/social/wordpress/wordpress-client'

const ROWS: Record<string, Record<string, unknown> | null> = {
  client_workspaces: {
    id: WS,
    workspace_kind: 'standard',
    name: 'Acme',
    slug: 'acme',
    created_by: OWNER,
    archived_at: null,
    onboarding_status: 'onboarded',
  },
  content_outputs: {
    id: CONTENT,
    run_id: 'run-1',
    review_status: 'pending',
    client_workspace_id: WS,
    content: {},
    carousel_copy: null,
    hero_image: null,
    runs: { publisher_id: OWNER, metadata: {}, format_specs: { spec_name: 'carousel' } },
  },
  brand_kits: null,
}

/** One chainable query: every filter returns itself; the terminal calls resolve the table's row. */
function query(table: string) {
  let values: Record<string, unknown> | null = null
  const row = () => (values ? { ...(ROWS[table] ?? {}), ...values } : ROWS[table] ?? null)
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'filter', 'match', 'or']) {
    q[name] = () => q
  }
  q.update = (next: Record<string, unknown>) => {
    values = next
    h.updates.push({ table, values: next })
    return q
  }
  q.single = async () => (row() ? { data: row(), error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } })
  q.maybeSingle = async () => ({ data: row(), error: null })
  q.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: row() ? [row()] : [], error: null }).then(resolve)
  return q
}

function serviceFor(who: Who, opts: { emailConfirmed?: boolean; lookupFails?: boolean } = {}) {
  const confirmed = opts.emailConfirmed ?? true
  return {
    from: (table: string) => query(table),
    rpc: vi.fn(async (name: string) => {
      if (opts.lookupFails && name === 'is_staff') return { data: null, error: { message: 'connection reset' } }
      if (name === 'is_staff') return { data: who === 'staff', error: null }
      if (name === 'get_allowlisted_workspaces') {
        return { data: who === 'external' ? [{ workspace_id: WS }] : [], error: null }
      }
      if (name === 'is_workspace_allowlisted') return { data: who === 'external', error: null }
      return { data: null, error: null }
    }),
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: {
            user: {
              email: who === 'external' ? 'client@example.com' : `${who}@example.com`,
              email_confirmed_at: confirmed ? '2026-09-01T00:00:00Z' : null,
            },
          },
          error: null,
        })),
      },
    },
    storage: { from: () => ({}) },
  }
}

const USER_OF: Record<Who, string> = { external: EXTERNAL, owner: OWNER, staff: STAFF }

function actAs(who: Who, opts: { emailConfirmed?: boolean; lookupFails?: boolean } = {}) {
  h.userId = USER_OF[who]
  h.service = serviceFor(who, opts)
}

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function expectReviewOnlyRefusal(response: Response) {
  expect(response.status).toBe(403)
  await expect(response.json()).resolves.toMatchObject({ message: EXTERNAL_REVIEW_ONLY_MESSAGE })
}

function reviewWrites() {
  return h.updates.filter((u) => 'review_status' in u.values)
}

function contentLogOnlyWrites() {
  return h.updates.filter((u) => !('review_status' in u.values))
}

/** A reject may also write the version log. That write may only set `content_log`. */
function expectContentLogOnlyWrites(count: number) {
  const logUpdates = contentLogOnlyWrites()
  expect(logUpdates).toHaveLength(count)
  for (const update of logUpdates) {
    expect(update.table).toBe('content_outputs')
    expect(Object.keys(update.values)).toEqual(['content_log'])
  }
}

/** Each refused (b) route, called the way the browser calls it. */
const refused: Array<[string, () => Promise<Response>]> = [
  [
    'brand-kit ingest',
    () => ingest(jsonRequest(`http://t/api/brand-kits/${KIT}/ingest`, { sourceType: 'website', sourceRef: 'https://acme.example' }), {
      params: Promise.resolve({ id: KIT }),
    }),
  ],
  [
    'render-carousel',
    () => renderCarousel(jsonRequest(`http://t/api/content-feed/${CONTENT}/render-carousel`, {}), {
      params: Promise.resolve({ id: CONTENT }),
    }),
  ],
  ['voice clone', () => cloneVoice(new Request('http://t/api/voices', { method: 'POST', body: 'x' }))],
  ['X post', () => postToX(jsonRequest('http://t/api/x/post', { content_output_id: CONTENT, tweet_text: 'hi' }))],
  ['LinkedIn post', () => postToLinkedIn(jsonRequest('http://t/api/linkedin/post-text', { content_output_id: CONTENT }))],
  [
    'approve-render (approves AND spends on the render)',
    () => approveRender(jsonRequest(`http://t/api/w/${WS}/video/${CONTENT}/approve-render`, {}), {
      params: Promise.resolve({ workspaceId: WS, id: CONTENT }),
    }),
  ],
]

beforeEach(() => {
  vi.clearAllMocks()
  h.updates = []
  process.env.MASTER_LENS_EXPORT_TOKEN = TOKEN
})

describe('an external (allowlisted) user on their own workspace', () => {
  it.each(refused)('is refused %s with a 403 and the review-only message', async (_name, call) => {
    actAs('external')
    await expectReviewOnlyRefusal(await call())
    // Refused before anything was written.
    expect(h.updates).toEqual([])
  })

  it('is refused the chat attachment Server Action', async () => {
    actAs('external')
    const form = new FormData()
    form.append('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'a.png', { type: 'image/png' }))
    await expect(uploadChatAttachment(WS, form)).resolves.toEqual({ ok: false, error: EXTERNAL_REVIEW_ONLY_MESSAGE })
  })

  it('is refused a Bearer social publish that names them as the actor', async () => {
    actAs('external')
    const response = await v1SocialPublish(
      jsonRequest(`http://t/api/v1/content/${CONTENT}/publish/social`, {}, {
        authorization: `Bearer ${TOKEN}`,
        'x-actor-id': EXTERNAL,
      }),
      { params: Promise.resolve({ id: CONTENT }) },
    )
    await expectReviewOnlyRefusal(response)
  })

  it('CAN approve', async () => {
    actAs('external')
    const response = await review(jsonRequest(`http://t/api/content-feed/${CONTENT}/review`, { action: 'approve' }), {
      params: Promise.resolve({ id: CONTENT }),
    })
    expect(response.status).toBe(200)
    expect(h.updates).toEqual([
      { table: 'content_outputs', values: expect.objectContaining({ review_status: 'approved', reviewed_by: EXTERNAL }) },
    ])
  })

  it('CAN reject', async () => {
    actAs('external')
    const response = await review(
      jsonRequest(`http://t/api/content-feed/${CONTENT}/review`, { action: 'reject', rejection_reason: 'Off brand' }),
      { params: Promise.resolve({ id: CONTENT }) },
    )
    expect(response.status).toBe(200)
    expect(reviewWrites()).toEqual([
      {
        table: 'content_outputs',
        values: expect.objectContaining({ review_status: 'rejected', rejection_reason: 'Off brand' }),
      },
    ])
    expectContentLogOnlyWrites(1)
  })

  it('with an UNCONFIRMED email gets no allowlist access at all, so cannot even review', async () => {
    actAs('external', { emailConfirmed: false })
    const response = await review(jsonRequest(`http://t/api/content-feed/${CONTENT}/review`, { action: 'approve' }), {
      params: Promise.resolve({ id: CONTENT }),
    })
    expect(response.status).toBe(403)
    expect(h.updates).toEqual([])
  })
})

describe.each(['owner', 'staff'] as const)('the workspace %s is unaffected', (who) => {
  // Past the gate each route stops at its own next check against this fake data (brand kit not
  // found, not a carousel, not multipart, …) — never at a 403.
  it.each(refused)('passes the gate on %s', async (_name, call) => {
    actAs(who)
    const response = await call()
    expect(response.status).not.toBe(403)
    const body = (await response.json().catch(() => ({}))) as { message?: string }
    expect(body.message).not.toBe(EXTERNAL_REVIEW_ONLY_MESSAGE)
  })
})

// A non-staff OWNER reviews their own workspace too: `assertCanReview` reads `created_by` from the
// workspace row (ENG-925; before it, ENG-912 refused them).
describe.each(['owner', 'staff'] as const)('the workspace %s can review', (who) => {
  it.each([
    ['approve', { action: 'approve' }, 'approved'],
    ['reject', { action: 'reject', rejection_reason: 'Off brand' }, 'rejected'],
  ] as const)('can %s', async (_name, body, status) => {
    actAs(who)
    const response = await review(jsonRequest(`http://t/api/content-feed/${CONTENT}/review`, body), {
      params: Promise.resolve({ id: CONTENT }),
    })
    expect(response.status).toBe(200)
    if (status === 'rejected') {
      expect(reviewWrites()).toEqual([
        { table: 'content_outputs', values: expect.objectContaining({ review_status: status, reviewed_by: USER_OF[who] }) },
      ])
      expectContentLogOnlyWrites(1)
      return
    }
    expect(h.updates).toEqual([
      { table: 'content_outputs', values: expect.objectContaining({ review_status: status, reviewed_by: USER_OF[who] }) },
    ])
  })
})

// ENG-925 — a capability lookup that fails must never let a write through. The owner reaches every
// route's gate without an RPC of their own (the resolver's owner arm needs none), so the failing
// `is_staff` call is the gate's.
describe('when the capability lookup fails', () => {
  it.each(refused)('%s answers 503 "try again" and writes nothing', async (_name, call) => {
    actAs('owner', { lookupFails: true })
    const response = await call()
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({ error: 'access_check_unavailable' })
    expect(h.updates).toEqual([])
  })

  it('a Bearer social publish answers 503 and writes nothing', async () => {
    actAs('owner', { lookupFails: true })
    const response = await v1SocialPublish(
      jsonRequest(`http://t/api/v1/content/${CONTENT}/publish/social`, {}, {
        authorization: `Bearer ${TOKEN}`,
        'x-actor-id': OWNER,
      }),
      { params: Promise.resolve({ id: CONTENT }) },
    )
    expect(response.status).toBe(503)
    expect(h.updates).toEqual([])
  })
})

// ENG-925 F1 — the agent-video-drain cron renders every APPROVED agent-video storyboard, at a cost.
// Approving one is therefore spending, not reviewing: an external user may reject it, not approve it.
describe('an agent-video storyboard (approving it starts a paid render)', () => {
  const base = ROWS.content_outputs
  beforeEach(() => {
    ROWS.content_outputs = { ...base, content: { kind: 'agent_video_storyboard' } }
  })
  afterEach(() => {
    ROWS.content_outputs = base
  })

  const feed = (body: Record<string, unknown>) =>
    review(jsonRequest(`http://t/api/content-feed/${CONTENT}/review`, body), { params: Promise.resolve({ id: CONTENT }) })
  const bearer = (actor: string, body: Record<string, unknown>) =>
    v1Review(
      jsonRequest(`http://t/api/v1/content/${CONTENT}/review`, body, { authorization: `Bearer ${TOKEN}`, 'x-actor-id': actor }),
      { params: Promise.resolve({ id: CONTENT }) },
    )

  it('an external user cannot approve it in the content feed', async () => {
    actAs('external')
    await expectReviewOnlyRefusal(await feed({ action: 'approve' }))
    expect(h.updates).toEqual([])
  })

  it('an external user cannot approve it over the Bearer API', async () => {
    actAs('external')
    await expectReviewOnlyRefusal(await bearer(EXTERNAL, { action: 'approve' }))
    expect(h.updates).toEqual([])
  })

  it('an external user can still reject it, on both paths', async () => {
    actAs('external')
    expect((await feed({ action: 'reject', rejection_reason: 'Wrong tone' })).status).toBe(200)
    expect((await bearer(EXTERNAL, { action: 'reject', rejection_reason: 'Wrong tone' })).status).toBe(200)
    expect(reviewWrites().map((u) => u.values.review_status)).toEqual(['rejected', 'rejected'])
    expectContentLogOnlyWrites(2)
  })

  it.each(['owner', 'staff'] as const)('the %s can still approve it, on both paths', async (who) => {
    actAs(who)
    expect((await feed({ action: 'approve' })).status).toBe(200)
    expect((await bearer(USER_OF[who], { action: 'approve' })).status).toBe(200)
    expect(h.updates.map((u) => u.values.review_status)).toEqual(['approved', 'approved'])
  })
})

// ENG-925 F2 — the WordPress publish refuses BEFORE its paid claim check, beginPublishing and the
// try_claim_post_upload claim row. A refusal after any of them would leave a claim behind.
describe('WordPress publish refuses before any side effect', () => {
  const publish = () => wordpressPublish(jsonRequest('http://t/api/social/wordpress/publish', { contentOutputId: CONTENT }))
  const claimRpcCalls = () =>
    (h.service as { rpc: ReturnType<typeof vi.fn> }).rpc.mock.calls.filter(([name]) => name === 'try_claim_post_upload')

  it('an external user: 403, no claim check, no beginPublishing, no claim row', async () => {
    actAs('external')
    await expectReviewOnlyRefusal(await publish())
    expect(checkClaims).not.toHaveBeenCalled()
    expect(beginPublishing).not.toHaveBeenCalled()
    expect(claimRpcCalls()).toEqual([])
    expect(publishToWordPress).not.toHaveBeenCalled()
    expect(h.updates).toEqual([])
  })

  it('a capability-lookup blip: 503, and still nothing claimed', async () => {
    actAs('owner', { lookupFails: true })
    const response = await publish()
    expect(response.status).toBe(503)
    expect(checkClaims).not.toHaveBeenCalled()
    expect(beginPublishing).not.toHaveBeenCalled()
    expect(claimRpcCalls()).toEqual([])
    expect(publishToWordPress).not.toHaveBeenCalled()
  })
})

// ENG-925 F3 — approving an agent approval request RELEASES the paused tool: `publish_content` posts
// to the client's channels, `accept_partial` irreversibly stitches a partial video. The action is
// read from the persisted approval row. An external user may reject either, and approve neither.
describe('agent approval requests', () => {
  const APPROVAL = '77777777-7777-4777-8777-777777777777'
  const REQUESTER = '88888888-8888-4888-8888-888888888888'
  afterEach(() => {
    delete ROWS.agent_approval_requests
    delete ROWS.agent_tasks
  })
  const withApproval = (actionType: string) => {
    ROWS.agent_approval_requests = {
      id: APPROVAL,
      workspace_id: WS,
      task_id: 'task-1',
      tool_call_id: 'call-1',
      requested_by: REQUESTER,
      action_hash: 'hash',
      action_type: actionType,
    }
    ROWS.agent_tasks = { wait_sequence: 1 }
  }
  const decide = (decision: 'approved' | 'rejected') =>
    decideApproval(jsonRequest(`http://t/api/agent/${WS}/approvals/${APPROVAL}/decision`, { decision }), {
      params: Promise.resolve({ workspaceId: WS, approvalId: APPROVAL }),
    })

  it.each(['publish_content', 'resolve_partial_video.accept_partial'])(
    'an external user cannot APPROVE %s — nothing is released',
    async (actionType) => {
      withApproval(actionType)
      actAs('external')
      await expectReviewOnlyRefusal(await decide('approved'))
      expect(resumeApprovalAfterDecision).not.toHaveBeenCalled()
    },
  )

  it.each(['publish_content', 'resolve_partial_video.accept_partial'])(
    'an external user can still REJECT %s',
    async (actionType) => {
      withApproval(actionType)
      actAs('external')
      expect((await decide('rejected')).status).toBe(200)
      expect(resumeApprovalAfterDecision).toHaveBeenCalledWith(
        expect.objectContaining({ decision: expect.objectContaining({ decision: 'rejected', decidedBy: EXTERNAL }) }),
      )
    },
  )

  it.each(['owner', 'staff'] as const)('the %s can still approve a publish', async (who) => {
    withApproval('publish_content')
    actAs(who)
    expect((await decide('approved')).status).toBe(200)
    expect(resumeApprovalAfterDecision).toHaveBeenCalledWith(
      expect.objectContaining({ decision: expect.objectContaining({ decision: 'approved' }) }),
    )
  })
})
