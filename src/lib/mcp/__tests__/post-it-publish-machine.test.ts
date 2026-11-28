/**
 * @vitest-environment node
 *
 * ENG-2414 — post_it hands the publisher who is posting. A call made with an API key is a machine actor, so
 * publishContentOutputHeadless refuses a piece held for a person check (its ENG-2231 refusal) as a backstop.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  mediaUrls: ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg'],
  mediaKind: 'image',
  aiScore: null,
  createdAt: '2026-11-28T08:00:00.000Z',
  version: 'v',
  personLikeness: true,
}

function service() {
  return fakeDb({
    content_outputs: [{ id: PIECE, client_workspace_id: BRAND, review_status: 'draft', hero_image: null }],
  }).client
}

describe('post_it tells the publisher when an API key is posting (ENG-2414)', () => {
  beforeEach(() => {
    headless.mockReset()
    headless.mockResolvedValue({
      ok: false,
      submitted: 'refused',
      refusal: { code: 'painted_person_needs_review', reason: 'This post shows an AI-made image of a real person. A person must check it and post it from A47.' },
    })
  })

  it('marks an API-key post as a machine actor, and the refusal posts nothing', async () => {
    const settled = await publishReadyPost({ service: service(), post, workspaceId: BRAND, actorUserId: STAFF, accountId: 'acct', machineActor: true })
    expect(headless).toHaveBeenCalledTimes(1)
    expect(headless.mock.calls[0]![1]).toMatchObject({ contentOutputId: PIECE, machineActor: true, reason: { kind: 'operator' } })
    expect(settled).toMatchObject({ kind: 'failed' })
  })

  it('leaves a person posting from the app unmarked', async () => {
    await publishReadyPost({ service: service(), post, workspaceId: BRAND, actorUserId: STAFF, accountId: 'acct', machineActor: false })
    expect(headless.mock.calls[0]![1]).not.toHaveProperty('machineActor')
  })
})
