/**
 * @vitest-environment node
 *
 * ENG-2321 — A47 pays for an automatic ad remake. The real video route on an in-memory database: with the
 * server-only `a47Pays` argument nothing is charged or given back, the claim and its key are kept, and
 * nothing a request can carry reaches it. Without it, every start is charged as before.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const USER = 'user-1'
const { mockCreateServiceClient } = vi.hoisted(() => {
  process.env.ARK_API_KEYS = 'ark-key-1'
  process.env.MAX_GLOBAL_CONCURRENT_JOBS = '10'
  return { mockCreateServiceClient: vi.fn() }
})

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: USER } } }) } }),
  createServiceClient: mockCreateServiceClient,
}))
vi.mock('@/lib/storage/upload-video', () => ({ deleteVideoFromStorage: vi.fn(), uploadVideoToStorage: vi.fn() }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfLimited: async () => null }))
const { mockWorkspaceForA47Pays } = vi.hoisted(() => ({ mockWorkspaceForA47Pays: vi.fn(async (..._a: unknown[]): Promise<boolean | null> => true) }))
vi.mock('@/lib/ads/a47-pays-remake', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  workspaceForA47Pays: mockWorkspaceForA47Pays,
}))
vi.mock('@/lib/ai/ai-video-providers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  submitSeedance2Job: vi.fn(async () => 'task-1'),
}))

import { POST, runPublisherVideoPost } from './route'
import { submitSeedance2Job } from '@/lib/ai/ai-video-providers'
import { decideSeedance25Reconciliation } from '@/lib/ai/seedance-2-5-reconcile'

const KEY = 'ad-auto-remake.11111111-1111-4111-8111-111111111111.1'
type Row = Record<string, unknown>

/** Just enough of the Supabase client, with the claim RPC's unique key. */
function database() {
  const tables: Record<string, Row[]> = { publishers: [{ id: USER, is_staff: true }], media_generation_requests: [], ai_video_generations: [] }
  const rpcs: Array<{ fn: string; args: Row }> = []
  const broken = new Set<string>()
  const opts = { insufficient: false, failInsert: false, throwInsert: false }
  const client = {
    from(name: string) {
      const rows = (tables[name] ??= [])
      const filters: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      let added: Row[] | null = null
      const run = () => {
        if (broken.has(name)) return { data: null, error: { message: `${name} is down` }, count: null }
        if (added) return { data: added, error: null, count: added.length }
        const found = rows.filter((row) => filters.every((fn) => fn(row)))
        if (patch) for (const row of found) Object.assign(row, patch)
        return { data: found.map((row) => ({ ...row })), error: null, count: found.length }
      }
      const query: Record<string, unknown> = {
        select: () => query,
        order: () => query,
        limit: () => query,
        like: () => query,
        gte: () => query,
        lt: () => query,
        not: () => query,
        eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return query },
        in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return query },
        is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return query },
        update(next: Row) { patch = next; return query },
        insert(next: Row | Row[]) {
          if (name === 'ai_video_generations' && opts.throwInsert) throw new Error('forced before video rows')
          if (name === 'ai_video_generations' && opts.failInsert) {
            broken.add(name)
            return query
          }
          added = [next].flat().map((row, i) => ({ id: `${name}-${rows.length + i}`, created_at: new Date().toISOString(), ...row }))
          rows.push(...added)
          return query
        },
        async maybeSingle() { const { data, error } = run(); return { data: data?.[0] ?? null, error } },
        async single() { const { data, error } = run(); return { data: data?.[0] ?? null, error } },
        then(resolve: (value: unknown) => unknown) { return Promise.resolve(run()).then(resolve) },
      }
      return query
    },
    rpc: async (fn: string, args: Row) => {
      rpcs.push({ fn, args })
      if (fn === 'claim_media_generation_request') {
        const taken = tables.media_generation_requests.find((row) => args.p_idempotency_key && row.idempotency_key === args.p_idempotency_key)
        if (taken) return { data: { outcome: 'duplicate', request_id: taken.id }, error: null }
        const id = `request-${tables.media_generation_requests.length + 1}`
        tables.media_generation_requests.push({
          id, publisher_id: args.p_publisher_id, kind: 'video', idempotency_key: args.p_idempotency_key ?? null,
          claimed_slots: args.p_slots, settings: args.p_settings,
        })
        return { data: { outcome: 'claimed', request_id: id }, error: null }
      }
      if (fn === 'deduct_credits' && opts.insufficient) return { data: null, error: { message: 'Insufficient credits' } }
      return { data: 1000, error: null }
    },
  }
  const money = () => rpcs.filter((call) => call.fn !== 'claim_media_generation_request').map((call) => call.fn)
  return { client, tables, rpcs, broken, opts, money }
}

type Db = ReturnType<typeof database>

function request(extra: { body?: Row; headers?: Record<string, string>; key?: string | null } = {}) {
  return new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extra.headers },
    body: JSON.stringify({
      prompt: 'A bouquet ad.',
      model: 'seedance-2-5',
      options: { duration: 15, resolution: '720p', ratio: '9:16', quantity: 1 },
      ...(extra.key === null ? {} : { idempotencyKey: extra.key ?? KEY }),
      ...extra.body,
    }),
  })
}

const use = (db: Db) => mockCreateServiceClient.mockResolvedValue(db.client)
const charged = (db: Db) => runPublisherVideoPost(request(), USER)
const waived = (db: Db) => runPublisherVideoPost(request(), USER, { a47Pays: true })
const video = (db: Db) => db.tables.ai_video_generations[0] as Row & { options: Row }

let db: Db
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://projectref.supabase.co')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.mocked(submitSeedance2Job).mockClear()
  db = database()
  use(db)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('without the argument (switch off): charged as today', () => {
  it('takes the hold, stores it on the row and leaves no A47 mark on the claim', async () => {
    expect((await charged(db)).status).toBe(202)
    const deduct = db.rpcs.find((call) => call.fn === 'deduct_credits')
    const price = deduct?.args.p_amount as number
    expect(price).toBeGreaterThan(0)
    expect(deduct?.args).toMatchObject({ p_publisher_id: USER, p_media_request_id: 'request-1' })
    expect(video(db)).toMatchObject({ credit_cost: price, media_request_id: 'request-1', options: { heldUsageCents: price } })
    expect(db.tables.media_generation_requests[0].settings).not.toHaveProperty('a47PaidCents')
  })

  it('never reads who is staff', async () => {
    db.broken.add('publishers')
    expect((await charged(db)).status).toBe(202)
  })

  it('refuses an account out of usage with 402 and frees the claim', async () => {
    db.opts.insufficient = true
    expect((await charged(db)).status).toBe(402)
    expect(db.tables.media_generation_requests[0]).toMatchObject({ idempotency_key: null, claimed_slots: 0 })
  })
})

describe('with the argument (switch on): A47 pays', () => {
  it('moves no usage, stores 0 on the row and keeps the claim, its key and the price on the claim', async () => {
    const priced = database()
    use(priced)
    await charged(priced)
    const price = priced.rpcs.find((call) => call.fn === 'deduct_credits')?.args.p_amount

    use(db)
    const response = await waived(db)
    expect(response.status).toBe(202)
    expect(db.money()).toEqual([])
    expect(video(db)).toMatchObject({ credit_cost: 0, media_request_id: 'request-1', options: { heldUsageCents: 0 } })
    expect(db.tables.media_generation_requests).toEqual([
      expect.objectContaining({ idempotency_key: KEY, claimed_slots: 1, settings: expect.objectContaining({ a47PaidCents: price }) }),
    ])
    expect(submitSeedance2Job).toHaveBeenCalledTimes(2)
    // Only the money differs: the video sent is the same one.
    const [sentCharged, sentWaived] = vi.mocked(submitSeedance2Job).mock.calls
    expect(sentWaived).toEqual(sentCharged)
  })

  it('starts when the account is out of usage (a charged start answers 402)', async () => {
    db.opts.insufficient = true
    expect((await waived(db)).status).toBe(202)
    expect(db.money()).toEqual([])
  })

  it('keeps the caps on the claim', async () => {
    await waived(db)
    expect(db.rpcs[0]).toMatchObject({ fn: 'claim_media_generation_request', args: { p_slots: 1, p_max_hourly: 50, p_idempotency_key: KEY } })
    expect(db.rpcs[0].args.p_max_active).toBeGreaterThan(0)
  })

  it('a remake the vendor refuses gives nothing back', async () => {
    vi.mocked(submitSeedance2Job).mockRejectedValueOnce(new Error('InvalidParameter'))
    await waived(db)
    expect(video(db)).toMatchObject({ status: 'failed', credit_cost: 0 })
    expect(db.money()).toEqual([])
  })

  it('a failed insert, or a throw before the row, gives nothing back and frees the claim', async () => {
    db.opts.failInsert = true
    expect((await waived(db)).status).toBe(500)
    expect(db.money()).toEqual([])
    expect(db.tables.media_generation_requests[0]).toMatchObject({ idempotency_key: null, claimed_slots: 0 })

    const thrown = database()
    use(thrown)
    thrown.opts.throwInsert = true
    expect((await waived(thrown)).status).toBe(500)
    expect(thrown.money()).toEqual([])
    expect(thrown.tables.media_generation_requests[0]).toMatchObject({ idempotency_key: null, claimed_slots: 0 })
  })

  it('a settled remake gives nothing back, whatever the vendor counted', () => {
    for (const tokens of [1, 1_000, 1_000_000, undefined]) {
      expect(decideSeedance25Reconciliation(0, tokens, 'without-reference-video').refundCredits).toBeUndefined()
    }
  })
})

describe('who may have a start A47 pays for', () => {
  it('not staff: refused before any claim or charge', async () => {
    db.tables.publishers[0].is_staff = false
    expect((await waived(db)).status).toBe(403)
    expect(db.rpcs).toEqual([])
    expect(db.tables.ai_video_generations).toEqual([])
    expect(submitSeedance2Job).not.toHaveBeenCalled()
  })

  it('ENG-2470: an automation on an A47-paid workspace starts free for a non-staff owner, after the payer is read again', async () => {
    db.tables.publishers[0].is_staff = false
    mockWorkspaceForA47Pays.mockResolvedValueOnce(true)
    expect((await runPublisherVideoPost(request(), USER, { a47Pays: true, a47PaysWorkspaceId: 'ws-1' })).status).toBe(202)
    expect(mockWorkspaceForA47Pays).toHaveBeenCalledWith(expect.anything(), 'ws-1', USER)
    expect(db.money()).toEqual([])
    expect(video(db).credit_cost).toBe(0)
    expect((db.tables.media_generation_requests[0].settings as Row).a47PaidCents).toBeGreaterThan(0)
  })

  it.each([[false, 403], [null, 503]] as const)('ENG-2470: a workspace A47 no longer pays for (%s) starts nothing, staff or not', async (answer, status) => {
    mockWorkspaceForA47Pays.mockResolvedValueOnce(answer)
    expect((await runPublisherVideoPost(request(), USER, { a47Pays: true, a47PaysWorkspaceId: 'ws-1' })).status).toBe(status)
    expect(db.rpcs).toEqual([])
    expect(db.tables.ai_video_generations).toEqual([])
  })

  it.each(['unreadable', 'no row'])('staff unknown (%s): nothing starts and nothing is charged', async (why) => {
    if (why === 'unreadable') db.broken.add('publishers')
    else db.tables.publishers.length = 0
    expect((await waived(db)).status).toBeGreaterThanOrEqual(400)
    expect(db.rpcs).toEqual([])
    expect(db.tables.ai_video_generations).toEqual([])
  })

  it('no body field, option or header reaches it, on the cookie route or the shared one', async () => {
    const tries = {
      body: { a47Pays: true, start: { a47Pays: true }, credit_cost: 0, options: { duration: 15, a47Pays: true, heldUsageCents: 0, a47PaidCents: 900 } },
      headers: { 'x-a47-pays': 'true', a47Pays: 'true' },
    }
    vi.stubEnv('AD_REMAKE_A47_PAYS_ENABLED', 'true')
    for (const send of [(req: NextRequest) => POST(req), (req: NextRequest) => runPublisherVideoPost(req, USER)]) {
      const fresh = database()
      use(fresh)
      expect((await send(request(tries))).status).toBe(202)
      expect(fresh.money()).toEqual(['deduct_credits'])
      expect(video(fresh).credit_cost).toBe(fresh.rpcs.find((call) => call.fn === 'deduct_credits')?.args.p_amount)
      expect(fresh.tables.media_generation_requests[0].settings).not.toHaveProperty('a47PaidCents')
    }
  })
})

describe('a retry of the same key after the switch changed', () => {
  it('off, then on: the charged video is replayed and stays charged', async () => {
    await charged(db)
    const cost = video(db).credit_cost
    expect((await waived(db)).status).toBe(202)
    expect(db.money()).toEqual(['deduct_credits'])
    expect(db.tables.ai_video_generations).toHaveLength(1)
    expect(video(db).credit_cost).toBe(cost)
    expect(db.tables.media_generation_requests[0].settings).not.toHaveProperty('a47PaidCents')
  })

  it('on, then off: the video A47 paid for is replayed and nobody is charged', async () => {
    await waived(db)
    expect((await charged(db)).status).toBe(202)
    expect(db.money()).toEqual([])
    expect(db.tables.ai_video_generations).toHaveLength(1)
    expect(video(db).credit_cost).toBe(0)
  })

  it.each([['off, then on', charged, waived], ['on, then off', waived, charged]])(
    '%s, while the first start never saved its row: 409, no second claim, charge or refund',
    async (_name, first, second) => {
      await first(db)
      db.tables.ai_video_generations.length = 0
      const before = db.money()
      expect((await second(db)).status).toBe(409)
      expect(db.money()).toEqual(before)
      expect(db.tables.media_generation_requests).toHaveLength(1)
    },
  )

  it('a first start that failed and was released starts again on its own new claim', async () => {
    db.opts.throwInsert = true
    await charged(db)
    expect(db.money()).toEqual(['deduct_credits', 'refund_credits'])
    db.opts.throwInsert = false
    expect((await waived(db)).status).toBe(202)
    expect(db.money()).toEqual(['deduct_credits', 'refund_credits'])
    expect(video(db)).toMatchObject({ credit_cost: 0, media_request_id: 'request-2' })
  })
})
