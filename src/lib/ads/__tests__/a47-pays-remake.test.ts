/**
 * @vitest-environment node
 *
 * ENG-2321 — the switch, the start the ad check makes with it on and off, and the A47-paid record.
 * The video start is a fake; the route's own money tests are in route.a47-pays.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const startVideo = vi.hoisted(() => vi.fn())
vi.mock('@/lib/mcp/start-media', () => ({ startVideo }))
vi.mock('@/lib/ads/brand-ad-card', () => ({ fileAdUnderBrand: async () => undefined }))
vi.mock('@/lib/social/ad-post-caption', () => ({ copyAdPostCaption: async () => false }))

import { a47PaysForRemakes, recordA47PaidRemake, reverseA47PaidRemake } from '@/lib/ads/a47-pays-remake'
import { liveAutoCheckDeps } from '@/lib/ads/auto-check-live'
import { mcpVideoStartSchema } from '@/lib/mcp/video-catalog'

const AD = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const BRAND = '33333333-3333-4333-8333-333333333333'
const REMAKE = '44444444-4444-4444-8444-444444444444'
const KEY = `ad-auto-remake.${AD}.1`
const INPUT = { prompt: 'A bouquet ad.', model: 'seedance-2-5', duration: 15 }

type Row = Record<string, unknown>

function memoryDb(setup: { paidCents?: number; creditCost?: number; workspace?: string | null; status?: string; row?: Row } = {}) {
  const tables: Record<string, Row[]> = {
    ai_video_generations: [
      { id: AD, publisher_id: OWNER, client_workspace_id: setup.workspace === undefined ? BRAND : setup.workspace, status: 'completed' },
      { id: REMAKE, publisher_id: OWNER, media_request_id: 'request-1', credit_cost: setup.creditCost ?? 0, status: setup.status ?? 'processing', ...setup.row },
    ],
    media_generation_requests: [
      { id: 'request-1', publisher_id: OWNER, settings: setup.paidCents === undefined ? {} : { a47PaidCents: setup.paidCents } },
    ],
    workspace_usage_events: [],
    ad_auto_check_remakes: [],
  }
  const rpc = vi.fn(async () => ({ data: 1, error: null }))
  const touched: string[] = []
  const client = {
    rpc,
    from(name: string) {
      touched.push(name)
      const filters: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      const run = () => {
        const found = tables[name].filter((row) => filters.every((fn) => fn(row)))
        if (patch) for (const row of found) Object.assign(row, patch)
        return { data: found, error: null }
      }
      const query: Row = {
        select: () => query,
        order: () => query,
        eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return query },
        is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return query },
        update(next: Row) { patch = next; return query },
        async upsert(next: Row) {
          const has = tables[name].some((row) => row.workspace_id === next.workspace_id && row.dedupe_key === next.dedupe_key)
          if (!has) tables[name].push({ ...next })
          return { error: null }
        },
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      }
      return query
    },
  }
  return { client: client as unknown as SupabaseClient, tables, rpc, touched }
}

const record = (db: ReturnType<typeof memoryDb>) =>
  recordA47PaidRemake(db.client, { publisherId: OWNER, originalGenerationId: AD, remakeGenerationId: REMAKE })
const startRemake = (db: ReturnType<typeof memoryDb>) => liveAutoCheckDeps(db.client).startRemake(OWNER, INPUT, 844, KEY, AD)

beforeEach(() => {
  startVideo.mockReset()
  startVideo.mockResolvedValue({ text: 'Video started.', item: { id: REMAKE } })
})
afterEach(() => vi.unstubAllEnvs())

describe('the switch (AD_REMAKE_A47_PAYS_ENABLED)', () => {
  it('is off unless it says true', () => {
    vi.stubEnv('AD_REMAKE_A47_PAYS_ENABLED', undefined)
    expect(a47PaysForRemakes()).toBe(false)
    for (const value of ['', 'false', '1', 'yes', 'on', 'remake', 'truee']) expect(a47PaysForRemakes(value)).toBe(false)
    for (const value of ['true', ' TRUE ']) expect(a47PaysForRemakes(value)).toBe(true)
  })

  it('off: the remake starts exactly as before, with no extra argument, read or record', async () => {
    vi.stubEnv('AD_REMAKE_A47_PAYS_ENABLED', undefined)
    const db = memoryDb({ paidCents: 844 })
    expect(await startRemake(db)).toEqual({ ok: true, generationId: REMAKE })
    expect(startVideo.mock.calls).toEqual([[OWNER, { ...INPUT, confirmedUsageCents: 844, idempotencyKey: KEY }]])
    expect(db.touched).not.toContain('media_generation_requests')
    expect(db.tables.workspace_usage_events).toEqual([])
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('on: the same start, asked for as A47-paid, with its price still confirmed and its key kept', async () => {
    vi.stubEnv('AD_REMAKE_A47_PAYS_ENABLED', 'true')
    const db = memoryDb({ paidCents: 844 })
    expect(await startRemake(db)).toEqual({ ok: true, generationId: REMAKE })
    expect(startVideo.mock.calls).toEqual([
      [OWNER, { ...INPUT, confirmedUsageCents: 844, idempotencyKey: KEY }, { a47Pays: true }],
    ])
    expect(db.tables.workspace_usage_events).toHaveLength(1)
  })

  it('on: a start that was refused records nothing', async () => {
    vi.stubEnv('AD_REMAKE_A47_PAYS_ENABLED', 'true')
    startVideo.mockResolvedValue({ text: 'Could not confirm who pays for this video, so nothing was started.', error: true })
    const db = memoryDb({ paidCents: 844 })
    expect(await startRemake(db)).toEqual({ ok: false, unknown: false, message: expect.stringContaining('nothing was started') })
    expect(db.tables.workspace_usage_events).toEqual([])
  })

  it('a remake input saved on the ad cannot carry it: the start schema refuses or drops it', () => {
    const parsed = mcpVideoStartSchema.safeParse({ ...INPUT, a47Pays: true })
    if (parsed.success) expect(parsed.data).not.toHaveProperty('a47Pays')
  })
})

describe('the A47-paid record', () => {
  it('is one row for the brand, and moves no usage', async () => {
    const db = memoryDb({ paidCents: 844 })
    await record(db)
    await record(db)
    expect(db.tables.workspace_usage_events).toEqual([expect.objectContaining({
      workspace_id: BRAND, dedupe_key: `ad-remake:${REMAKE}`, kind: 'media', cents: 844,
      paid_by: 'a47', a47_reason: 'staff_account', billing_publisher_id: null, actor_user_id: OWNER,
    })])
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['a remake that was charged (started before the switch)', { creditCost: 844 }],
    ['a row whose claim does not say A47 paid', { creditCost: 0 }],
    ['a charged row with a mark on its claim', { creditCost: 844, paidCents: 844 }],
    ['an ad with no brand workspace', { paidCents: 844, workspace: null }],
  ])('is not written for %s', async (_name, setup) => {
    const db = memoryDb(setup)
    await record(db)
    expect(db.tables.workspace_usage_events).toEqual([])
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('is reversed once when the remake failed, and kept while it runs or once it is made', async () => {
    for (const status of ['pending', 'processing', 'completed']) {
      const db = memoryDb({ paidCents: 844, status })
      await record(db)
      await reverseA47PaidRemake(db.client, REMAKE)
      expect(db.tables.workspace_usage_events[0].reversed_at ?? null).toBeNull()
    }
    const failed = memoryDb({ paidCents: 844, status: 'failed', row: { external_task_id: 'task-1' } })
    await record(failed)
    await reverseA47PaidRemake(failed.client, REMAKE)
    const at = failed.tables.workspace_usage_events[0].reversed_at
    expect(at).toEqual(expect.any(String))
    await new Promise((resolve) => setTimeout(resolve, 5))
    await reverseA47PaidRemake(failed.client, REMAKE)
    expect(failed.tables.workspace_usage_events[0].reversed_at).toBe(at)
    expect(failed.rpc).not.toHaveBeenCalled()
  })

  it('is reversed when the remake was cancelled before any vendor had it', async () => {
    const db = memoryDb({ paidCents: 844, status: 'cancelled', row: { provider: 'byteplus', external_task_id: null } })
    await record(db)
    await reverseA47PaidRemake(db.client, REMAKE)
    expect(db.tables.workspace_usage_events[0].reversed_at).toEqual(expect.any(String))
  })

  it.each([
    ['sent to the vendor', { external_task_id: 'task-1' }],
    ['being sent when it was cancelled', { processing_started_at: '2026-11-24T00:00:00Z' }],
    ['sent with no answer', { options: { submitIndeterminate: { provider: 'byteplus', at: '2026-11-24T00:00:00Z', accountIndex: 0, reason: 'timeout' } } }],
    ['made by Google while still pending', { provider: 'google' }],
  ])('is kept when a cancelled remake was %s', async (_name, row) => {
    const db = memoryDb({ paidCents: 844, status: 'cancelled', row })
    await record(db)
    await reverseA47PaidRemake(db.client, REMAKE)
    expect(db.tables.workspace_usage_events[0].reversed_at ?? null).toBeNull()
  })

  it('never throws and moves nothing when the remake row is missing', async () => {
    const db = memoryDb({ paidCents: 844, status: 'failed' })
    db.tables.ai_video_generations.length = 0
    await reverseA47PaidRemake(db.client, REMAKE)
    expect(db.touched).toEqual(['ai_video_generations'])
  })
})

describe('the switch goes off while a remake A47 paid for is running (rollback)', () => {
  beforeEach(() => vi.stubEnv('AD_REMAKE_A47_PAYS_ENABLED', undefined))

  it('its record is still reversed when the loop sees it failed', async () => {
    const db = memoryDb({ paidCents: 844, status: 'failed' })
    await record(db)
    expect(await liveAutoCheckDeps(db.client).readClip(REMAKE)).toEqual({ state: 'failed' })
    expect(db.tables.workspace_usage_events[0].reversed_at).toEqual(expect.any(String))
  })

  it('a replay of its start still records what A47 paid, once', async () => {
    startVideo.mockResolvedValue({ text: 'This video already started.', item: { id: REMAKE }, replayed: true })
    const db = memoryDb({ paidCents: 844 })
    expect(await startRemake(db)).toEqual({ ok: true, generationId: REMAKE })
    await startRemake(db)
    expect(db.tables.workspace_usage_events).toEqual([expect.objectContaining({ cents: 844, paid_by: 'a47' })])
    expect(startVideo.mock.calls[0]).toHaveLength(2)
  })

  it('a replay of a charged start records nothing, and reads only its own row', async () => {
    startVideo.mockResolvedValue({ text: 'This video already started.', item: { id: REMAKE }, replayed: true })
    const db = memoryDb({ creditCost: 844 })
    expect(await startRemake(db)).toEqual({ ok: true, generationId: REMAKE })
    expect(db.tables.workspace_usage_events).toEqual([])
    expect(db.touched).not.toContain('media_generation_requests')
  })
})

describe('switch never used: no new reads', () => {
  beforeEach(() => vi.stubEnv('AD_REMAKE_A47_PAYS_ENABLED', undefined))

  it('a clip that is waiting or ready is read once, as before', async () => {
    for (const row of [{ status: 'processing' }, { status: 'completed', reupload_status: 'completed', storage_path: 'p/clip.mp4' }]) {
      const db = memoryDb({ creditCost: 844, row })
      await liveAutoCheckDeps(db.client).readClip(REMAKE)
      expect(db.touched).toEqual(['ai_video_generations'])
    }
  })

  it('a failed clip that was charged costs one more read of its row and nothing else', async () => {
    const db = memoryDb({ creditCost: 844, status: 'failed' })
    expect(await liveAutoCheckDeps(db.client).readClip(REMAKE)).toEqual({ state: 'failed' })
    expect(db.touched).toEqual(['ai_video_generations', 'ai_video_generations'])
  })

  it('a failed row at 0 whose claim does not say A47 paid touches no record', async () => {
    const db = memoryDb({ creditCost: 0, status: 'failed' })
    await liveAutoCheckDeps(db.client).readClip(REMAKE)
    expect(db.touched).not.toContain('workspace_usage_events')
  })
})

describe('a record that cannot be written', () => {
  it('never fails the remake when it cannot be written', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = { from: () => { throw new Error('down') } } as unknown as SupabaseClient
    await expect(recordA47PaidRemake(down, { publisherId: OWNER, originalGenerationId: AD, remakeGenerationId: REMAKE })).resolves.toBeUndefined()
    await expect(reverseA47PaidRemake(down, REMAKE)).resolves.toBeUndefined()
    expect(quiet).toHaveBeenCalledTimes(2)
    quiet.mockRestore()
  })
})
