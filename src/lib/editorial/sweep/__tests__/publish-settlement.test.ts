import { describe, expect, it, vi } from 'vitest'

import { FAILURE_REASONS } from '@/lib/editorial/types'

import { PUBLISH_STALL_MS, runPublishSettlement } from '../publish-settlement'
import { createSweepContext } from '../sweep-context'
import {
  NOW,
  buildContext,
  buildDb,
  eventsOfType,
  fakeClient,
  itemRow,
  notifications,
  planRow,
  routineRow,
} from './world'

const executing = () =>
  planRow({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-06T07:00:00.000Z' })

const publishing = (overrides: Record<string, unknown> = {}) =>
  itemRow({
    execution_status: 'publishing',
    decision: 'keep',
    auto_approved: true,
    content_output_id: 'out-1',
    post_id: 'post-row-1',
    publish_scheduled_at: '2026-09-06T11:55:00.000Z',
    // Handed to the publisher five minutes ago: well inside the 40-minute stall window.
    updated_at: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
    ...overrides,
  } as never)

const post = (overrides: Record<string, unknown> = {}) => ({
  id: 'post-row-1',
  content_output_id: 'out-1',
  platform: 'instagram',
  status: 'uploading',
  url: null,
  error_message: null,
  external_id: 'sp_abc123',
  updated_at: '2026-09-06T09:05:00.000Z',
  ...overrides,
})

describe('publish settlement (ENG-534)', () => {
  it('copies a completed post onto the plan row', async () => {
    const db = buildDb({
      plans: [executing()],
      items: [publishing()],
      posts: [post({ status: 'completed', url: 'https://instagram.com/p/abc' })],
    })

    const summary = await runPublishSettlement(await buildContext(db))

    expect(summary).toMatchObject({ inFlight: 1, published: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'published',
      published_url: 'https://instagram.com/p/abc',
      published_at: '2026-09-06T09:05:00.000Z',
    })
    const event = eventsOfType(db, 'published')[0]
    // The two numbers §7 asked for ride the published event as well as the item row.
    expect(event.payload).toMatchObject({ decision_kind: 'silence', auto_approved: true })
  })

  // ENG-713 — a routine-posted piece reads "published" on the card, like a hand-published one.
  describe('the output reads published once the post completes (ENG-713)', () => {
    const output = (overrides: Record<string, unknown> = {}) => ({
      id: 'out-1', client_workspace_id: 'ws-1', review_status: 'approved', ...overrides,
    })
    const outputWrites = (db: ReturnType<typeof buildDb>) =>
      db.writeLog.filter((w) => w.table === 'content_outputs' && w.op === 'update')
    const completed = () => post({ status: 'completed', url: 'https://instagram.com/p/abc' })

    it('a completed post moves the output approved → published — the value the human route writes — and the event says so', async () => {
      const db = buildDb({ plans: [executing()], items: [publishing()], contentOutputs: [output()], posts: [completed()] })

      await runPublishSettlement(await buildContext(db))

      expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'published' })
      expect(outputWrites(db).map((w) => w.count)).toEqual([1])
      expect(eventsOfType(db, 'published')[0].payload).toMatchObject({ output_marked_published: true })
    })

    it('a failed post leaves the output untouched', async () => {
      const db = buildDb({
        plans: [executing()], items: [publishing()], contentOutputs: [output()],
        posts: [post({ status: 'failed', error_message: 'Instagram rejected the aspect ratio' })],
      })

      await runPublishSettlement(await buildContext(db))

      expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved' })
      expect(outputWrites(db)).toHaveLength(0)
    })

    it('a post still uploading leaves the output untouched', async () => {
      const db = buildDb({ plans: [executing()], items: [publishing()], contentOutputs: [output()], posts: [post()] })

      await runPublishSettlement(await buildContext(db))

      expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved' })
      expect(outputWrites(db)).toHaveLength(0)
    })

    it('a verdict a reviewer wrote after dispatch stands — a rejected output is not overwritten, and the item still settles', async () => {
      const db = buildDb({
        plans: [executing()], items: [publishing()],
        contentOutputs: [output({ review_status: 'rejected', rejection_reason: 'wrong angle' })],
        posts: [completed()],
      })

      await runPublishSettlement(await buildContext(db))

      expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'rejected', rejection_reason: 'wrong angle' })
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'published' })
      expect(eventsOfType(db, 'published')[0].payload).toMatchObject({ output_marked_published: false, output_review_status: 'rejected' })
    })

    it('a REGULATED piece — dispatched at pending_review, never stamped approved — is moved too', async () => {
      const db = buildDb({
        plans: [executing()], items: [publishing()], regulated: true,
        contentOutputs: [output({ review_status: 'pending_review' })],
        posts: [completed()],
      })

      await runPublishSettlement(await buildContext(db))

      expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'published' })
      expect(eventsOfType(db, 'published')[0].payload).toMatchObject({ output_marked_published: true })
    })

    it('an already-published output gets a zero-row write and the item still settles', async () => {
      const db = buildDb({
        plans: [executing()], items: [publishing()],
        contentOutputs: [output({ review_status: 'published' })], posts: [completed()],
      })

      await runPublishSettlement(await buildContext(db))

      expect(outputWrites(db).map((w) => w.count)).toEqual([0])
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'published' })
      expect(eventsOfType(db, 'published')[0].payload).toMatchObject({ output_marked_published: false, output_review_status: 'published' })
    })

    it('two settlement ticks write the output once — the second finds the item settled and writes nothing', async () => {
      const db = buildDb({ plans: [executing()], items: [publishing()], contentOutputs: [output()], posts: [completed()] })
      const ctx = await buildContext(db)

      await runPublishSettlement(ctx)
      await runPublishSettlement(ctx)

      expect(outputWrites(db)).toHaveLength(1)
      expect(eventsOfType(db, 'published')).toHaveLength(1)
    })

    it('a failed output write waits for the next tick — the item stays publishing so both are retried', async () => {
      const db = buildDb({ plans: [executing()], items: [publishing()], contentOutputs: [output()], posts: [completed()] })
      const real = fakeClient(db)
      // Every `content_outputs` write fails; everything else is the ordinary fake.
      const failing = new Proxy(real, {
        get(target, prop, receiver) {
          if (prop !== 'from') return Reflect.get(target, prop, receiver)
          return (table: string) => {
            if (table !== 'content_outputs') return target.from(table)
            const chain: Record<string, unknown> = {}
            for (const m of ['update', 'eq', 'neq', 'in', 'select']) chain[m] = () => chain
            chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: { message: 'content_outputs write refused' } })
            return chain
          }
        },
      })
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const ctx = await createSweepContext({ service: failing as never, now: NOW, clock: () => 0 })
        const summary = await runPublishSettlement(ctx)
        expect(summary).toMatchObject({ published: 0, waiting: 1 })
      } finally {
        errors.mockRestore()
      }

      expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved' })
      expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing' })
      expect(eventsOfType(db, 'published')).toHaveLength(0)
    })
  })

  it('records a failed post with the provider’s own message and tells the client', async () => {
    const db = buildDb({
      plans: [executing()],
      items: [publishing()],
      posts: [post({ status: 'failed', error_message: 'Instagram rejected the aspect ratio' })],
    })

    const summary = await runPublishSettlement(await buildContext(db))

    expect(summary.failed).toBe(1)
    expect(String(db.row('daily_plan_items', 'item-1')?.failure_reason)).toContain(
      FAILURE_REASONS.publishFailed,
    )
    expect(String(notifications(db)[0]?.message)).toContain('aspect ratio')
  })

  it('waits on a submission still in flight, and NEVER calls it failed', async () => {
    const db = buildDb({ plans: [executing()], items: [publishing()], posts: [post()] })

    const summary = await runPublishSettlement(await buildContext(db))

    // The deleted `cleanupStalePosts` flipped rows like this to `failed` without asking the
    // provider, which re-armed a second `createPost` for a post that may already have been live.
    expect(summary).toMatchObject({ waiting: 1, failed: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing' })
    expect(notifications(db)).toHaveLength(0)
  })

  it('tells the client ONCE about a long stall, and still does not fail the piece', async () => {
    const stalledAt = new Date(NOW.getTime() - PUBLISH_STALL_MS - 60_000).toISOString()
    const db = buildDb({
      plans: [executing()],
      items: [publishing({ updated_at: stalledAt })],
      posts: [post()],
    })
    const ctx = await buildContext(db)

    const first = await runPublishSettlement(ctx)
    expect(first.stalled).toBe(1)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing' })
    const told = notifications(db)[0]
    expect(String(told.message)).toContain('may have posted')
    expect(String(told.message)).not.toContain('failed')

    // The audit trail is the "already told" marker: a bell that rang every minute for forty minutes
    // about a post that may be perfectly fine is worse than one that rings once.
    const second = await runPublishSettlement(ctx)
    expect(second.stalled).toBe(0)
    expect(notifications(db)).toHaveLength(1)
  })

  it('puts a piece back to `made` when NOTHING was ever submitted', async () => {
    // `try_claim_post_upload` writes the post row BEFORE `createPost`, so no row at all proves the
    // dispatch died between the CAS and the claim — nothing is in flight and a retry is safe.
    const db = buildDb({
      plans: [executing()],
      items: [publishing({ updated_at: new Date(NOW.getTime() - PUBLISH_STALL_MS - 1).toISOString() })],
      posts: [],
    })

    const summary = await runPublishSettlement(await buildContext(db))

    expect(summary.reset).toBe(1)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'made',
      post_id: null,
      publish_scheduled_at: null,
    })
    // A reset must NOT write `publish_stalled`: that type is the "already told the client" marker,
    // and writing it here would silence the notice a genuinely stuck submission needs.
    expect(eventsOfType(db, 'publish_stalled')).toHaveLength(0)
    expect(eventsOfType(db, 'publish_reset')).toHaveLength(1)
  })

  it('settles a piece whose routine was PAUSED mid-flight', async () => {
    // ENG-534. `cancelUnexecutedItems` deliberately leaves a `publishing` row alone, so if settlement
    // only ever looked at ACTIVE routines the piece would sit there for good and the card would never
    // learn whether it posted. Recording what the provider already did is not doing work for a paused
    // routine — it is the only way the client finds out.
    const db = buildDb({
      routines: [routineRow({ status: 'paused', paused_at: '2026-09-06T11:50:00.000Z' })],
      plans: [planRow({ status: 'cancelled', failure_reason: 'Routine paused by the client.' })],
      items: [publishing()],
      posts: [post({ status: 'completed', url: 'https://instagram.com/p/abc' })],
    })

    const summary = await runPublishSettlement(await buildContext(db))

    expect(summary.published).toBe(1)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'published',
      published_url: 'https://instagram.com/p/abc',
    })
  })

  it('SETTLES a piece whose workspace is archived — the post already went out', async () => {
    // This asserted the opposite until ENG-552 item 1, on the ground that "the archive trigger has
    // already cancelled that workspace's items". It no longer does: cancelling a post already handed
    // to Post for Me wrote a false record and stranded the settlement. The trigger spares
    // `publishing`, and sparing it only helps if something still asks the provider how it ended —
    // otherwise the row is stranded a different way, in `publishing`, for good.
    //
    // Settlement STARTS nothing. Every sweep that does still resolves through `ctx.routines`, which
    // an archived workspace is not in.
    const db = buildDb({
      workspaces: [{ id: '11111111-1111-4111-8111-111111111111', archived_at: '2026-09-05T00:00:00.000Z', created_by: 'x' }],
      routines: [routineRow({ status: 'archived' })],
      plans: [planRow({ status: 'cancelled' })],
      items: [publishing()],
      posts: [post({ status: 'completed', url: 'https://instagram.com/p/abc' })],
    })

    const summary = await runPublishSettlement(await buildContext(db))
    expect(summary).toMatchObject({ inFlight: 1, published: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'published',
      published_url: 'https://instagram.com/p/abc',
    })
  })

  it('does not reset a piece whose dispatch is only seconds old', async () => {
    const db = buildDb({ plans: [executing()], items: [publishing()], posts: [] })
    const summary = await runPublishSettlement(await buildContext(db))
    expect(summary).toMatchObject({ reset: 0, waiting: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing' })
  })
})

describe('ENG-1234 — a video carousel posted in place of its carousel is the post settled', () => {
  it('reads the video carousel\'s post and marks it AND the carousel it replaced published (never offered again)', async () => {
    const db = buildDb({
      plans: [executing()],
      items: [publishing({ material: { posted_piece: 'vc-1' } })],
      contentOutputs: [{ id: 'vc-1', client_workspace_id: 'ws-1', review_status: 'approved' }, { id: 'out-1', client_workspace_id: 'ws-1', review_status: 'approved' }],
      // Only the video carousel was posted: the carousel's own id has no post row.
      posts: [post({ content_output_id: 'vc-1', status: 'completed', url: 'https://instagram.com/p/vc' })],
    })
    const summary = await runPublishSettlement(await buildContext(db))
    expect(summary).toMatchObject({ published: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'published', published_url: 'https://instagram.com/p/vc' })
    expect(db.row('content_outputs', 'vc-1')).toMatchObject({ review_status: 'published' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'published' })
  })
})
