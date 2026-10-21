import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(async () => ({})),
}))

vi.mock('@/lib/social/post-helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social/post-helpers')>()),
  markPostCompleted: vi.fn(async () => {}),
  markPostFailed: vi.fn(async () => {}),
  notifyPublisher: vi.fn(async () => {}),
}))

import { createServiceClient } from '@/lib/supabase/server'
import { markPostCompleted, markPostFailed, notifyPublisher } from '@/lib/social/post-helpers'
import { POST } from './route'

describe('Post for Me webhook authentication and envelope', () => {
  beforeEach(() => {
    process.env.POSTFORME_WEBHOOK_SECRET = 'test-webhook-secret'
  })

  afterEach(() => {
    delete process.env.POSTFORME_WEBHOOK_SECRET
    vi.restoreAllMocks()
  })

  it('accepts the documented shared-secret header and event_type envelope', async () => {
    const req = new NextRequest('https://example.com/api/social/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Post-For-Me-Webhook-Secret': 'test-webhook-secret',
      },
      body: JSON.stringify({ event_type: 'future.event', data: { id: 'event-1' } }),
    })

    const response = await POST(req)
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ received: true })
  })

  it('rejects an invalid shared secret', async () => {
    const req = new NextRequest('https://example.com/api/social/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Post-For-Me-Webhook-Secret': 'wrong-secret',
      },
      body: JSON.stringify({ event_type: 'future.event', data: { id: 'event-1' } }),
    })

    const response = await POST(req)
    expect(response.status).toBe(401)
  })

  it('fails closed when no webhook secret is configured', async () => {
    delete process.env.POSTFORME_WEBHOOK_SECRET
    const req = new NextRequest('https://example.com/api/social/webhook', {
      method: 'POST',
      body: JSON.stringify({ event_type: 'future.event', data: {} }),
    })

    const response = await POST(req)
    expect(response.status).toBe(503)
  })
})

// ── handlePostUpdate: identity resolution + terminal-state idempotency ──
// The auth/envelope cases above all short-circuit before the service client is
// touched, so on their own they prove nothing about the correlation logic this
// route actually exists for. These drive it.
describe('Post for Me webhook — post identity resolution and idempotency', () => {
  beforeEach(() => {
    process.env.POSTFORME_WEBHOOK_SECRET = 'test-webhook-secret'
  })

  afterEach(() => {
    delete process.env.POSTFORME_WEBHOOK_SECRET
    vi.clearAllMocks()
  })

  /**
   * Minimal table-aware Supabase double.
   * `postsRow` is what content_output_posts lookups resolve to (null = no match).
   * `updates` records every .update() payload so URL backfills are observable.
   */
  function service(postsRow: Record<string, unknown> | null, updates: Record<string, unknown>[] = []) {
    return {
      from: (table: string) => {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.update = (payload: Record<string, unknown>) => {
          updates.push({ table, ...payload })
          return b
        }
        b.single = async () => ({ data: postsRow, error: null })
        b.maybeSingle = async () => ({ data: postsRow, error: null })
        return b
      },
    }
  }

  function resultEvent(data: Record<string, unknown>) {
    return new NextRequest('https://example.com/api/social/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Post-For-Me-Webhook-Secret': 'test-webhook-secret',
      },
      body: JSON.stringify({ event_type: 'social.post.result.created', data }),
    })
  }

  it('resolves the post via external_id + platform and marks it completed', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      service({ content_output_id: 'co-1', publisher_id: 'pub-1', platform: 'linkedin', status: 'uploading' }) as never,
    )

    const res = await POST(
      resultEvent({
        external_id: 'co-1',
        platform: 'linkedin',
        success: true,
        details: { url: 'https://www.linkedin.com/feed/update/urn:li:share:1' },
      }),
    )

    expect(res.status).toBe(200)
    expect(markPostCompleted).toHaveBeenCalledTimes(1)
    expect(vi.mocked(markPostCompleted).mock.calls[0][1]).toMatchObject({
      contentOutputId: 'co-1',
      platform: 'linkedin',
      url: 'https://www.linkedin.com/feed/update/urn:li:share:1',
    })
    expect(notifyPublisher).toHaveBeenCalledTimes(1)
  })

  it('falls back to social_post_id and takes the platform from the nested social_account', async () => {
    // No external_id, and no top-level platform: the only way to resolve either is
    // the postId -> content_output_posts.external_id lookup plus data.social_account.
    vi.mocked(createServiceClient).mockResolvedValue(
      service({ content_output_id: 'co-2', publisher_id: 'pub-2', platform: 'x', status: 'uploading' }) as never,
    )

    const res = await POST(
      resultEvent({
        social_post_id: 'pfm-post-2',
        social_account: { id: 'acct-2', platform: 'x' },
        success: true,
        details: { url: 'https://x.com/a47/status/2' },
      }),
    )

    expect(res.status).toBe(200)
    expect(markPostCompleted).toHaveBeenCalledTimes(1)
    expect(vi.mocked(markPostCompleted).mock.calls[0][1]).toMatchObject({
      contentOutputId: 'co-2',
      platform: 'x',
    })
  })

  it('marks the post failed when the provider reports success: false', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      service({ content_output_id: 'co-3', publisher_id: 'pub-3', platform: 'instagram', status: 'uploading' }) as never,
    )

    const res = await POST(
      resultEvent({ external_id: 'co-3', platform: 'instagram', success: false, error: 'rejected by platform' }),
    )

    expect(res.status).toBe(200)
    expect(markPostFailed).toHaveBeenCalledTimes(1)
    expect(markPostCompleted).not.toHaveBeenCalled()
  })

  it('does not re-notify or overwrite when the postId fallback hits an already-completed row', async () => {
    // Regression guard: the postId fallback selects `status` but originally never
    // checked it, so a redelivery (or a webhook arriving after the poll cron already
    // settled the row) re-ran markPostCompleted -- which writes `url: opts.url ?? null`
    // unconditionally -- erasing a stored permalink and double-notifying the publisher.
    const updates: Record<string, unknown>[] = []
    vi.mocked(createServiceClient).mockResolvedValue(
      service(
        { content_output_id: 'co-4', publisher_id: 'pub-4', platform: 'linkedin', status: 'completed' },
        updates,
      ) as never,
    )

    const res = await POST(
      resultEvent({ social_post_id: 'pfm-post-4', social_account: { platform: 'linkedin' }, success: true }),
    )

    expect(res.status).toBe(200)
    expect(markPostCompleted).not.toHaveBeenCalled()
    expect(notifyPublisher).not.toHaveBeenCalled()
    // No URL in the payload -> nothing to backfill -> the stored permalink is untouched.
    expect(updates).toEqual([])
  })

  it('ignores a result belonging to a SUPERSEDED attempt', async () => {
    // Cross-attempt guard. The primary path correlates on our contentOutputId,
    // which is stable across retries, so a late result for attempt #1 would
    // otherwise settle the row currently in flight for attempt #2 -- writing the
    // old post's id and permalink over the live attempt.
    const updates: Record<string, unknown>[] = []
    vi.mocked(createServiceClient).mockResolvedValue(
      service(
        {
          content_output_id: 'co-6',
          publisher_id: 'pub-6',
          platform: 'linkedin',
          status: 'uploading',
          external_id: 'sp_ATTEMPT_TWO',
        },
        updates,
      ) as never,
    )

    const res = await POST(
      resultEvent({
        external_id: 'co-6',
        platform: 'linkedin',
        social_post_id: 'sp_ATTEMPT_ONE',
        success: true,
        details: { url: 'https://www.linkedin.com/feed/update/urn:li:share:OLD' },
      }),
    )

    expect(res.status).toBe(200)
    expect(markPostCompleted).not.toHaveBeenCalled()
    expect(notifyPublisher).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })

  it('settles normally when the result matches the row current attempt', async () => {
    // The equality case must NOT be dropped by the guard above.
    vi.mocked(createServiceClient).mockResolvedValue(
      service({
        content_output_id: 'co-7',
        publisher_id: 'pub-7',
        platform: 'linkedin',
        status: 'uploading',
        external_id: 'sp_CURRENT',
      }) as never,
    )

    const res = await POST(
      resultEvent({
        external_id: 'co-7',
        platform: 'linkedin',
        social_post_id: 'sp_CURRENT',
        success: true,
        details: { url: 'https://www.linkedin.com/feed/update/urn:li:share:7' },
      }),
    )

    expect(res.status).toBe(200)
    expect(markPostCompleted).toHaveBeenCalledTimes(1)
  })

  it('backfills only the URL when an already-completed row gets a later result carrying one', async () => {
    const updates: Record<string, unknown>[] = []
    vi.mocked(createServiceClient).mockResolvedValue(
      service(
        { content_output_id: 'co-5', publisher_id: 'pub-5', platform: 'linkedin', status: 'completed' },
        updates,
      ) as never,
    )

    const res = await POST(
      resultEvent({
        social_post_id: 'pfm-post-5',
        social_account: { platform: 'linkedin' },
        success: true,
        details: { url: 'https://www.linkedin.com/feed/update/urn:li:share:5' },
      }),
    )

    expect(res.status).toBe(200)
    expect(markPostCompleted).not.toHaveBeenCalled()
    expect(notifyPublisher).not.toHaveBeenCalled()
    expect(updates).toEqual([
      { table: 'content_output_posts', url: 'https://www.linkedin.com/feed/update/urn:li:share:5' },
    ])
  })
  // ENG-1498 — 20 Oct, A47 social posts: Instagram refused the post (OAuth 190), the row went
  // `failed`, and two seconds later this `social.post.updated` with `status: 'processed'` turned it
  // into "Posted to Instagram!" with no link. `processed` means finished, not succeeded.
  it('does not mark a post completed on a bare `processed` post update', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      service({ content_output_id: 'co-8', publisher_id: 'pub-8', platform: 'instagram', status: 'failed' }) as never,
    )

    const res = await POST(
      new NextRequest('https://example.com/api/social/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Post-For-Me-Webhook-Secret': 'test-webhook-secret' },
        body: JSON.stringify({
          event_type: 'social.post.updated',
          data: { id: 'sp_8', external_id: 'co-8', platform: 'instagram', status: 'processed' },
        }),
      }),
    )

    expect(res.status).toBe(200)
    expect(markPostCompleted).not.toHaveBeenCalled()
    expect(notifyPublisher).not.toHaveBeenCalled()
  })

  it('takes the exact Post for Me account offline when Instagram rejects its login', async () => {
    const updates: Record<string, unknown>[] = []
    vi.mocked(createServiceClient).mockResolvedValue(
      service(
        { content_output_id: 'co-9', publisher_id: 'pub-9', platform: 'instagram', status: 'uploading' },
        updates,
      ) as never,
    )

    const res = await POST(
      resultEvent({
        external_id: 'co-9',
        platform: 'instagram',
        social_account_id: 'spc_9',
        success: false,
        error: { message: 'Error validating access token: Account needs to be reconnected (OAuth 190)' },
      }),
    )

    expect(res.status).toBe(200)
    expect(markPostFailed).toHaveBeenCalledTimes(1)
    expect(vi.mocked(markPostFailed).mock.calls[0][3]).toMatch(/access token/)
    expect(updates).toContainEqual({ table: 'social_connections', connected: false, connected_at: null })
  })

  it('leaves the connection alone when a post fails for a reason that is not the login', async () => {
    const updates: Record<string, unknown>[] = []
    vi.mocked(createServiceClient).mockResolvedValue(
      service(
        { content_output_id: 'co-10', publisher_id: 'pub-10', platform: 'instagram', status: 'uploading' },
        updates,
      ) as never,
    )

    await POST(
      resultEvent({
        external_id: 'co-10',
        platform: 'instagram',
        social_account_id: 'spc_10',
        success: false,
        error: 'Media aspect ratio is not supported',
      }),
    )

    expect(markPostFailed).toHaveBeenCalledTimes(1)
    expect(updates.some((u) => u.table === 'social_connections')).toBe(false)
  })
})
