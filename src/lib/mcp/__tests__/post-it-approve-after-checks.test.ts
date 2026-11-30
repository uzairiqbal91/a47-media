/**
 * @vitest-environment node
 *
 * ENG-2489 — post_it's post is the approval of a draft. With POST_IT_APPROVE_AFTER_CHECKS on, the publisher
 * writes that approval only once its checks pass (approveAs), so a refused post never flips the piece to
 * approved. Off, the stamp-first order stays exactly as it was. Either way the undo rules are the same:
 * a refusal undoes our approval; an unknown outcome or a post already in flight keeps it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const headless = vi.hoisted(() => vi.fn())
vi.mock('@/lib/social/publish-headless', () => ({ publishContentOutputHeadless: headless }))

import { fakeDb } from '@/lib/social/__tests__/brand-image-fake-db'
import { publishReadyPost } from '@/lib/mcp/post-it-publish'
import type { ReadyPost } from '@/lib/mcp/post-it'

const BRAND = '11111111-1111-4111-8111-111111111111'
const PIECE = '33333333-3333-4333-8333-333333333333'
const STAFF = '22222222-2222-4222-8222-222222222222'

const post: ReadyPost = {
  id: PIECE,
  kind: 'content_output',
  brandName: 'North Tea',
  caption: 'A quiet cup.',
  mediaUrls: ['https://cdn.example.com/1.jpg'],
  mediaKind: 'image',
  aiScore: null,
  createdAt: '2026-11-28T08:00:00.000Z',
  version: 'v',
}

function db(reviewStatus = 'draft') {
  return fakeDb({
    content_outputs: [{ id: PIECE, client_workspace_id: BRAND, review_status: reviewStatus, reviewed_by: null, hero_image: null }],
    content_output_posts: [],
  })
}

const run = (service: ReturnType<typeof db>['client']) =>
  publishReadyPost({ service, post, workspaceId: BRAND, actorUserId: STAFF, accountId: 'acct', machineActor: false })

/** What the piece looked like when the publisher was called. */
function statusSeenByPublisher(store: ReturnType<typeof db>): () => string {
  let seen = ''
  headless.mockImplementationOnce(async () => {
    seen = String(store.tables.content_outputs![0]!.review_status)
    return { ok: false, refusal: { code: 'qa_gate', reason: 'Render and verify every carousel slide before publishing.' } }
  })
  return () => seen
}

afterEach(() => vi.unstubAllEnvs())

describe('switch on: the publisher approves after its checks', () => {
  beforeEach(() => {
    headless.mockReset()
    vi.stubEnv('POST_IT_APPROVE_AFTER_CHECKS', 'true')
  })

  it('hands the publisher approveAs and never stamps the draft first', async () => {
    const store = db()
    const seen = statusSeenByPublisher(store)
    const settled = await run(store.client)
    expect(headless.mock.calls[0]![1]).toMatchObject({ contentOutputId: PIECE, approveAs: STAFF })
    expect(seen()).toBe('draft')
    expect(store.writes).toEqual([])
    expect(settled).toMatchObject({ kind: 'failed' })
  })

  it('undoes the approval when the publisher wrote it and then refused', async () => {
    const store = db()
    headless.mockImplementationOnce(async () => {
      Object.assign(store.tables.content_outputs![0]!, { review_status: 'approved', reviewed_by: STAFF })
      return { ok: false, approvalStamped: true, refusal: { code: 'compliance_blocked', reason: 'Compliance has not approved this piece.' } }
    })
    await run(store.client)
    expect(store.tables.content_outputs![0]).toMatchObject({ review_status: 'pending_review', reviewed_by: null })
  })

  it('keeps the approval on an unknown outcome and on a post already in flight', async () => {
    for (const result of [
      { ok: false, submitted: 'unknown', approvalStamped: true, refusal: { code: 'provider_error', reason: 'lost' } },
      { ok: false, approvalStamped: true, refusal: { code: 'already_in_flight', reason: 'busy' } },
    ]) {
      const store = db()
      headless.mockImplementationOnce(async () => {
        Object.assign(store.tables.content_outputs![0]!, { review_status: 'approved', reviewed_by: STAFF })
        return result
      })
      await run(store.client)
      expect(store.tables.content_outputs![0]).toMatchObject({ review_status: 'approved', reviewed_by: STAFF })
    }
  })

  it('puts our approval back when the publisher throws after writing it, and rethrows', async () => {
    const store = db()
    headless.mockImplementationOnce(async () => {
      Object.assign(store.tables.content_outputs![0]!, { review_status: 'approved', reviewed_by: STAFF })
      throw new Error('connection reset')
    })
    await expect(run(store.client)).rejects.toThrow('connection reset')
    expect(store.tables.content_outputs![0]).toMatchObject({ review_status: 'pending_review', reviewed_by: null })
  })

  it('never undoes an approval the same person gave before post_it, even when the publisher throws', async () => {
    const store = db('approved')
    Object.assign(store.tables.content_outputs![0]!, { reviewed_by: STAFF })
    headless.mockRejectedValueOnce(new Error('connection reset'))
    await expect(run(store.client)).rejects.toThrow('connection reset')
    expect(store.tables.content_outputs![0]).toMatchObject({ review_status: 'approved', reviewed_by: STAFF })
  })

  it('leaves alone an approval the publisher did not write', async () => {
    const store = db('approved')
    Object.assign(store.tables.content_outputs![0]!, { reviewed_by: STAFF })
    headless.mockResolvedValueOnce({ ok: false, refusal: { code: 'qa_gate', reason: 'no' } })
    await run(store.client)
    expect(store.tables.content_outputs![0]).toMatchObject({ review_status: 'approved', reviewed_by: STAFF })
  })
})

describe('switch off (unset): the stamp-first order is unchanged', () => {
  beforeEach(() => {
    headless.mockReset()
    vi.stubEnv('POST_IT_APPROVE_AFTER_CHECKS', '')
  })

  it('stamps the draft before calling the publisher, passes no approveAs, and undoes it on a refusal', async () => {
    const store = db()
    const seen = statusSeenByPublisher(store)
    await run(store.client)
    expect(seen()).toBe('approved')
    expect(headless.mock.calls[0]![1]).not.toHaveProperty('approveAs')
    expect(store.tables.content_outputs![0]).toMatchObject({ review_status: 'pending_review', reviewed_by: null })
  })

  it('only exactly "true" turns it on', async () => {
    vi.stubEnv('POST_IT_APPROVE_AFTER_CHECKS', '1')
    const store = db()
    const seen = statusSeenByPublisher(store)
    await run(store.client)
    expect(seen()).toBe('approved')
  })
})
