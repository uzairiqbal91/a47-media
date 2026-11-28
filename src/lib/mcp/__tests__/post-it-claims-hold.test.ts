/**
 * @vitest-environment node
 *
 * ENG-2226 (Andre, 28 Nov): an ad whose automatic check failed claims agree ("50% off" on screen, the
 * full price said) is blocked for a person. post_it never lists it as ready and never loads it to post.
 */
import { describe, expect, it } from 'vitest'
import { fakeDb, type Row } from '@/lib/social/__tests__/brand-image-fake-db'

import { claimsBlockedResult, createPostItStore } from '@/lib/mcp/post-it-db'
import { readyQueueSummary } from '@/lib/mcp/post-it-policy'

const BRAND = '11111111-1111-4111-8111-111111111111'
const WRONG_PRICE = '44444444-4444-4444-8444-444444444444'
const GOOD = '55555555-5555-4555-8555-555555555555'

function ad(id: string, createdAt: string): Row {
  return {
    id,
    publisher_id: 'maker',
    client_workspace_id: BRAND,
    status: 'completed',
    video_url: `https://cdn.example.com/${id}.mp4`,
    options: {},
    created_at: createdAt,
  }
}

function db(checks: Row[]) {
  return fakeDb({
    client_workspaces: [{ id: BRAND, name: 'Lumen Dew' }],
    ai_video_generations: [ad(WRONG_PRICE, '2026-11-28T10:00:00.000Z'), ad(GOOD, '2026-11-28T09:00:00.000Z')],
    ad_auto_checks: checks,
  })
}

describe('post_it holds an ad whose claims disagree (ENG-2226)', () => {
  it('leaves it out of the ready queue and says why, and still lists the good ad', async () => {
    const store = createPostItStore(db([
      { generation_id: WRONG_PRICE, result: { text: 'Fail.', data: { overall: 'fail' }, failed: ['claims'] } },
      { generation_id: GOOD, result: { text: 'Pass.', data: { overall: 'pass' } } },
    ]).client)
    const queue = await store.readyPosts(BRAND)
    expect(queue.posts.map((post) => post.id)).toEqual([GOOD])
    expect(queue.line).toContain('1 ad held because the ad check found claims that disagree')
    expect(await store.loadPost(BRAND, WRONG_PRICE)).toBeNull()
    expect(await store.loadPost(BRAND, GOOD)).toMatchObject({ id: GOOD, kind: 'ad_video' })
  })

  it('does not hold an ad for another failed check, or with no check at all', async () => {
    const store = createPostItStore(db([
      { generation_id: WRONG_PRICE, result: { text: 'Fail.', data: { overall: 'fail' }, failed: ['hook'] } },
    ]).client)
    expect((await store.readyPosts(BRAND)).posts.map((post) => post.id)).toEqual([WRONG_PRICE, GOOD])
  })

  it('reads only a stored result that lists claims as failed', () => {
    expect(claimsBlockedResult({ failed: ['claims', 'hook'] })).toBe(true)
    expect(claimsBlockedResult({ failed: ['hook'] })).toBe(false)
    expect(claimsBlockedResult(null)).toBe(false)
    expect(claimsBlockedResult(['claims'])).toBe(false)
  })

  it('counts held ads in the total', () => {
    expect(readyQueueSummary({ shown: 1, pendingReview: 0, automationPending: 0, skipped: 0, busy: 0, blocked: 2, qualifying: 1 }))
      .toBe('showing 1 of 3, 2 ads held because the ad check found claims that disagree (a person fixes the price or promise first).')
  })
})
