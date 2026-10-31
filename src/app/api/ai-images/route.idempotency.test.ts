/**
 * ENG-1781 (#4) — an image submit is charged once. A retry with the same idempotency key replays
 * the first request's pictures without a second deduct_credits, a retry that races the first
 * claim answers 409 "already starting", and the per-person cap comes from the database claim
 * (claim_media_generation_request), not a count the route makes itself.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
})

const generateSingleImage = vi.fn()
vi.mock('@/lib/ai/seedream', () => ({
  isSeedreamConfigured: () => true,
  generateSingleImage: (...args: unknown[]) => generateSingleImage(...args),
  downloadAndReupload: async () => 'https://example.supabase.co/storage/final.png',
}))
vi.mock('@/lib/ai/gpt-image', () => ({ generateGptImage: vi.fn() }))
vi.mock('@/lib/ai/gemini-image', () => ({ callGeminiImageGen: vi.fn() }))
vi.mock('@/lib/ai/image-storage', () => ({ uploadImageToStorage: vi.fn() }))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/storage/studio-signed-playback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/studio-signed-playback')>()),
  studioSignedResponseUrl: async (_client: unknown, _bucket: string, path: string) => `https://signed.test/${path}`,
}))

import { createServiceClient } from '@/lib/supabase/server'
import { runPublisherImagePost } from '@/app/api/v1/ai-images/route'

const USER_ID = 'publisher-1'
type Row = Record<string, unknown>

/** A tiny in-memory PostgREST: enough of select / eq / in / insert / update for this route. */
function fakeDatabase() {
  const tables: Record<string, Row[]> = { media_generation_requests: [], ai_image_generations: [] }
  const rpcCalls: Array<{ name: string; args: Row }> = []
  let nextId = 0
  const answers = { claim: null as Row | null }

  function query(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let action: 'select' | 'insert' | 'update' = 'select'
    let payload: Row | Row[] = {}
    const run = (): Row[] => {
      const rows = (tables[table] ??= [])
      if (action === 'insert') {
        const list = (Array.isArray(payload) ? payload : [payload]).map(row => ({ id: `${table}-${++nextId}`, ...row }))
        rows.push(...list)
        return list
      }
      const matched = rows.filter(row => filters.every(test => test(row)))
      if (action === 'update') matched.forEach(row => Object.assign(row, payload))
      return matched
    }
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return builder },
      in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return builder },
      insert: (rows: Row | Row[]) => { action = 'insert'; payload = rows; return builder },
      update: (patch: Row) => { action = 'update'; payload = patch; return builder },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve({ data: run(), error: null }).then(resolve, reject),
    }
    return builder
  }

  // The claim's contract (20261030_01): a key already claimed → duplicate; over the cap → cap; else a row.
  function claim(args: Row) {
    if (answers.claim) return answers.claim
    const requests = tables.media_generation_requests
    const key = args.p_idempotency_key as string | undefined
    const existing = key && requests.find(row => row.publisher_id === args.p_publisher_id && row.kind === args.p_kind && row.idempotency_key === key)
    if (existing) return { outcome: 'duplicate', request_id: existing.id }
    const active = tables.ai_image_generations.filter(row => row.status === 'pending' || row.status === 'processing').length
    if (active + Number(args.p_slots) > Number(args.p_max_active)) return { outcome: 'active_cap', active }
    const row = {
      id: `request-${++nextId}`,
      publisher_id: args.p_publisher_id,
      kind: args.p_kind,
      prompt: args.p_prompt,
      idempotency_key: key ?? null,
      claimed_slots: args.p_slots,
    }
    requests.push(row)
    return { outcome: 'claimed', request_id: row.id }
  }

  const client = {
    from: (table: string) => query(table),
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args })
      if (name === 'claim_media_generation_request') return { data: claim(args), error: null }
      return { data: 0, error: null }
    },
  }
  return { client, tables, rpcCalls, answers }
}

function post(body: Row) {
  return runPublisherImagePost(new NextRequest('http://localhost/api/v1/ai-images', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'A lighthouse at dusk', model: 'seedream', size: '2K', count: 1, ...body }),
  }), USER_ID)
}

let db: ReturnType<typeof fakeDatabase>
const deducts = () => db.rpcCalls.filter(call => call.name === 'deduct_credits')

beforeEach(() => {
  vi.clearAllMocks()
  db = fakeDatabase()
  vi.mocked(createServiceClient).mockResolvedValue(db.client as never)
  generateSingleImage.mockResolvedValue({ tempUrl: 'https://cdn.volces.com/tmp.png' })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('POST /api/v1/ai-images idempotency (ENG-1781)', () => {
  it('replays a retried key with the same pictures and does not charge twice', async () => {
    const first = await post({ idempotencyKey: 'submit-key-0001' })
    expect(first.status).toBe(200)
    const firstBody = await first.json()
    expect(firstBody.images).toHaveLength(1)
    expect(firstBody.images[0].status).toBe('completed')

    const retry = await post({ idempotencyKey: 'submit-key-0001' })
    expect(retry.status).toBe(200)
    const retryBody = await retry.json()
    expect(retryBody.replayed).toBe(true)
    expect(retryBody.images.map((image: Row) => image.id)).toEqual(firstBody.images.map((image: Row) => image.id))
    expect(retryBody.images[0].status).toBe('completed')
    expect(deducts()).toHaveLength(1)
    expect(generateSingleImage).toHaveBeenCalledTimes(1)
    expect(db.tables.ai_image_generations).toHaveLength(1)
  })

  it('charges a new key as a new submit', async () => {
    await post({ idempotencyKey: 'submit-key-0001' })
    await post({ idempotencyKey: 'submit-key-0002' })
    expect(deducts()).toHaveLength(2)
  })

  it('answers 409 already_starting when the key is claimed but its pictures do not exist yet', async () => {
    db.tables.media_generation_requests.push({
      id: 'request-racing', publisher_id: USER_ID, kind: 'image', idempotency_key: 'submit-key-0001', claimed_slots: 1,
    })
    const res = await post({ idempotencyKey: 'submit-key-0001' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'already_starting' })
    expect(deducts()).toHaveLength(0)
  })

  it('does not replay a video request that happens to share the key', async () => {
    db.tables.media_generation_requests.push({
      id: 'video-request', publisher_id: USER_ID, kind: 'video', idempotency_key: 'submit-key-0001', claimed_slots: 0,
    })
    const res = await post({ idempotencyKey: 'submit-key-0001' })
    expect(res.status).toBe(200)
    expect(deducts()).toHaveLength(1)
  })

  it('refuses with 429 from the database cap, before any charge', async () => {
    db.answers.claim = { outcome: 'active_cap', active: 4 }
    const res = await post({})
    expect(res.status).toBe(429)
    expect((await res.json()).error).toMatch(/already have 4 images/)
    expect(deducts()).toHaveLength(0)
    const claim = db.rpcCalls.find(call => call.name === 'claim_media_generation_request')
    expect(claim?.args).toMatchObject({ p_kind: 'image', p_slots: 1, p_max_active: 4 })
  })

  it('releases the claim when the submit throws after the charge and before any picture, so the same key can try again', async () => {
    // MCP start_image calls this handler, so a throw there is the same stuck key.
    const originalFrom = db.client.from.bind(db.client)
    db.client.from = (table: string) => {
      const builder = originalFrom(table)
      if (table !== 'ai_image_generations') return builder
      return {
        ...builder,
        insert: () => {
          throw new Error('forced before pictures')
        },
      }
    }
    const failed = await post({ idempotencyKey: 'submit-key-0001' })
    expect(failed.status).toBe(500)
    expect(db.tables.ai_image_generations).toHaveLength(0)
    expect(db.tables.media_generation_requests[0]).toMatchObject({ idempotency_key: null, claimed_slots: 0 })
    expect(db.rpcCalls.filter(call => call.name === 'refund_credits')).toHaveLength(1)
    expect(deducts()).toHaveLength(1)
    expect(generateSingleImage).not.toHaveBeenCalled()

    db.client.from = originalFrom
    const again = await post({ idempotencyKey: 'submit-key-0001' })
    expect(again.status).toBe(200)
    expect(deducts()).toHaveLength(2)
    expect(db.rpcCalls.filter(call => call.name === 'refund_credits')).toHaveLength(1)
    expect(db.tables.ai_image_generations).toHaveLength(1)
  })

  it('frees the claim when the charge is refused, so the same key can try again', async () => {
    const rpc = db.client.rpc
    db.client.rpc = async (name: string, args: Row) => (
      name === 'deduct_credits' ? { data: null, error: { message: 'Insufficient credits' } } as never : rpc(name, args)
    )
    const refused = await post({ idempotencyKey: 'submit-key-0001' })
    expect(refused.status).toBe(402)
    expect(db.tables.media_generation_requests[0]).toMatchObject({ idempotency_key: null, claimed_slots: 0 })

    db.client.rpc = rpc
    const again = await post({ idempotencyKey: 'submit-key-0001' })
    expect(again.status).toBe(200)
    expect(deducts()).toHaveLength(1)
  })

  it('400s an idempotency key with characters it does not allow', async () => {
    const res = await post({ idempotencyKey: 'has spaces in it' })
    expect(res.status).toBe(400)
    expect(db.rpcCalls).toHaveLength(0)
  })
})
