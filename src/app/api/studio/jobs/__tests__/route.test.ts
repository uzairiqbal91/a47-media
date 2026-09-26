/**
 * ENG-829 — one Generate press is one paid job. A press no job confirmed yet is sent again with the
 * same id, and the route hands back the job it already made instead of queueing a second.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  drainQueue: vi.fn(),
  getJob: vi.fn(),
}))
vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/studio/queue', () => ({ drainQueue: mocks.drainQueue }))
vi.mock('@/lib/studio/higgsfield-client', () => ({ isHiggsfieldConfigured: () => true }))
vi.mock('@/lib/studio/views', () => ({ getJob: mocks.getJob, listJobs: vi.fn() }))

const PRESS = '9b2f6c1e-4a7d-4c55-8e3a-1d2f3a4b5c6d'

type Row = { id: string; created_by: string; client_request_id: string | null }

/**
 * A studio_generations table with the unique (created_by, client_request_id) index, answering the
 * two queries the route makes. `lostAfterCommit` commits the insert but loses its answer.
 */
function fakeService(rows: Row[], opts: { lostAfterCommit?: boolean; assets?: Record<string, unknown>[] } = {}) {
  const inserts: Record<string, unknown>[] = []
  const service = {
    from: () => ({
      select: () => {
        const filters: Record<string, unknown> = {}
        const chain = {
          eq: (column: string, value: unknown) => {
            filters[column] = value
            return chain
          },
          // The attached assets' rows (studio_assets), looked up by id.
          in: async (_column: string, ids: string[]) => ({ data: (opts.assets ?? []).filter((a) => ids.includes(String(a.id))), error: null }),
          maybeSingle: async () => ({ data: rows.find((r) => Object.entries(filters).every(([k, v]) => r[k as keyof Row] === v)) ?? null, error: null }),
        }
        return chain
      },
      insert: (row: { created_by: string; client_request_id: string | null }) => {
        inserts.push(row)
        return {
          select: () => ({
            single: async () => {
              if (row.client_request_id && rows.some((r) => r.created_by === row.created_by && r.client_request_id === row.client_request_id)) {
                return { data: null, error: { code: '23505' } }
              }
              rows.push({ id: 'new-job', created_by: row.created_by, client_request_id: row.client_request_id })
              return opts.lostAfterCommit ? { data: null, error: { code: '', message: 'TypeError: fetch failed' } } : { data: { id: 'new-job' }, error: null }
            },
          }),
        }
      },
    }),
  }
  return { service, inserts }
}

function post(body: Record<string, unknown>) {
  return new NextRequest('https://a47media.com/api/studio/jobs', {
    method: 'POST',
    body: JSON.stringify({ modelId: 'grok-imagine-2.0', prompt: 'a red kite over the dunes', options: {}, inputs: [], ...body }),
    headers: { 'content-type': 'application/json' },
  })
}

async function press(rows: Row[], opts: { lostAfterCommit?: boolean } = {}) {
  const fake = fakeService(rows, opts)
  mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service: fake.service }, error: null })
  const { POST } = await import('../route')
  const res = await POST(post({ clientRequestId: PRESS }))
  return { res, body: await res.json(), inserts: fake.inserts }
}


// The Kling prices asserted here are Higgsfield's until 1 October 2026 (klingPerSecond).
beforeAll(() => vi.setSystemTime(new Date('2026-09-26T12:00:00Z')))
afterAll(() => vi.useRealTimers())

describe('POST /api/studio/jobs', () => {
  beforeEach(() => {
    mocks.drainQueue.mockReset().mockResolvedValue(undefined)
    mocks.getJob.mockReset().mockImplementation(async (_service: unknown, id: string) => ({ id, status: 'rendering' }))
  })

  it('queues a new press once, remembering its id', async () => {
    const { res, body, inserts } = await press([])
    expect(res.status).toBe(201)
    expect(body.replayed).toBeUndefined()
    expect(inserts).toEqual([expect.objectContaining({ created_by: 'u1', client_request_id: PRESS })])
    expect(mocks.drainQueue).toHaveBeenCalledTimes(1)
  })

  it('hands back the job a repeated press already made, without queueing or paying again', async () => {
    const { res, body } = await press([{ id: 'sent-job', created_by: 'u1', client_request_id: PRESS }])
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ job: { id: 'sent-job' }, replayed: true })
    expect(mocks.drainQueue).not.toHaveBeenCalled()
  })

  it('hands back a job whose insert committed but whose answer was lost', async () => {
    const { res, body } = await press([], { lostAfterCommit: true })
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ job: { id: 'new-job' }, replayed: true })
  })

  it('never returns another person’s job for the same id', async () => {
    const { res, inserts } = await press([{ id: 'their-job', created_by: 'u2', client_request_id: PRESS }])
    expect(res.status).toBe(201)
    expect(inserts).toHaveLength(1)
  })

  it('says a job it made but cannot read back will show, and a re-press is safe', async () => {
    mocks.getJob.mockResolvedValue(null)
    const { res, body } = await press([])
    expect(res.status).toBe(500)
    expect(body.error).toMatch(/won’t start it twice/)
  })

  it('sends and stores Grok’s picture names as the tags Grok binds pictures by', async () => {
    const EARBUDS = '55555555-5555-5555-5555-555555555555'
    const fake = fakeService([], { assets: [{ id: EARBUDS, kind: 'image', source: 'upload', provider_url: null, link_meta: null, duration_seconds: null }] })
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service: fake.service }, error: null })
    const { POST } = await import('../route')
    const res = await POST(post({ prompt: 'Keep the earbuds from Picture 1 exactly the same', inputs: [{ assetId: EARBUDS, role: 'reference' }], clientRequestId: PRESS }))
    expect(res.status).toBe(201)
    // A change of form, not of words: nothing is recorded as the person's own words.
    expect(fake.inserts[0]).toMatchObject({ prompt: 'Keep the earbuds from <IMAGE_0> exactly the same', prompt_original: null })
  })

  describe('reference clips (ENG-831)', () => {
    const CLIP = '44444444-4444-4444-4444-444444444444'
    const clipRow = { id: CLIP, kind: 'video', source: 'upload', provider_url: null, link_meta: null, duration_seconds: 5 }

    async function pressWith(modelId: string, options: Record<string, unknown>) {
      const fake = fakeService([], { assets: [clipRow] })
      mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service: fake.service }, error: null })
      const { POST } = await import('../route')
      const res = await POST(post({ modelId, options, prompt: 'she moves like @Video 1', inputs: [{ assetId: CLIP, role: 'reference' }], clientRequestId: PRESS }))
      return { res, body: await res.json(), inserts: fake.inserts }
    }

    it('prices a Seedance job with its reference video counted at its measured length', async () => {
      const { res, inserts } = await pressWith('seedance-2.5', { resolution: '720p', aspect_ratio: '16:9', duration: 5 })
      expect(res.status).toBe(201)
      // (5 s out + 5 s in) at 720p 16:9, at the with-video rate: $2.77, not the $2.31 of 5 s alone.
      expect(inserts[0]).toMatchObject({ cost_estimate_usd: 2.77 })
    })

    it('refuses a video clip for a model that only takes pictures, before anything is queued', async () => {
      const { res, body, inserts } = await pressWith('grok-imagine-2.0', {})
      expect(res.status).toBe(400)
      expect(body.error).toBe('Grok Imagine 2.0 does not take video clips.')
      expect(inserts).toEqual([])
    })

    it('prices a Kling video reference at the O3 rate, keeping the person’s sound choice for a Remix (ENG-833)', async () => {
      const { res, inserts } = await pressWith('kling-3.0', { duration: 5, sound: 'off' })
      expect(res.status).toBe(201)
      // O3 video reference, 5 s std: $0.347 whatever the sound setting ($0.23 would be 3.0 without sound).
      expect(inserts[0]).toMatchObject({ options: expect.objectContaining({ sound: 'off', duration: 5 }), cost_estimate_usd: 0.35 })
      const on = await pressWith('kling-3.0', { duration: 5, sound: 'on' })
      expect(on.inserts[0]).toMatchObject({ options: expect.objectContaining({ sound: 'on' }) })
    })

    it('refuses a Kling video reference longer than 10 s, before anything is queued (ENG-833)', async () => {
      const { res, body, inserts } = await pressWith('kling-3.0', { duration: 12 })
      expect(res.status).toBe(400)
      expect(body.error).toBe('With a video clip, Kling 3.0 makes up to 10 s. Set Length to 10 s or less.')
      expect(inserts).toEqual([])
    })
  })

  describe('edit and extend (ENG-832)', () => {
    const SOURCE = '99999999-9999-9999-9999-999999999999'
    const sourceRow = { id: SOURCE, kind: 'video', source: 'generated', provider_url: null, link_meta: null, duration_seconds: 6, width: 720, height: 1280 }

    it('stores an edit with its task opening and the video’s own shape and length, priced from the video', async () => {
      const fake = fakeService([], { assets: [sourceRow] })
      mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service: fake.service }, error: null })
      const { POST } = await import('../route')
      const res = await POST(
        post({ modelId: 'seedance-2.5', options: { resolution: '720p', aspect_ratio: '16:9', duration: 5 }, prompt: 'make it night', inputs: [{ assetId: SOURCE, role: 'edit' }], clientRequestId: PRESS }),
      )
      expect(res.status).toBe(201)
      // (6 s in + 6 s out) × 720×1280 at the with-video rate.
      expect(fake.inserts[0]).toMatchObject({ prompt: 'Edit @Video 1: make it night', options: expect.objectContaining({ aspect_ratio: '9:16', duration: 6 }), cost_estimate_usd: 3.33 })
    })

    it('refuses an edit whose opening would push the prompt over the limit, before anything is queued', async () => {
      const fake = fakeService([], { assets: [sourceRow] })
      mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service: fake.service }, error: null })
      const { POST } = await import('../route')
      const res = await POST(post({ modelId: 'seedance-2.5', options: {}, prompt: 'a'.repeat(1995), inputs: [{ assetId: SOURCE, role: 'edit' }], clientRequestId: PRESS }))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/characters over/)
      expect(fake.inserts).toEqual([])
    })
  })

  describe('Motion Control (ENG-834)', () => {
    const PERSON = '12121212-1212-1212-1212-121212121212'
    const MOVES = '34343434-3434-3434-3434-343434343434'
    const rows = (seconds: number) => [
      { id: PERSON, kind: 'image', source: 'upload', provider_url: null, link_meta: null, duration_seconds: null, width: 800, height: 1200 },
      { id: MOVES, kind: 'video', source: 'upload', provider_url: null, link_meta: null, duration_seconds: seconds, width: 720, height: 1280 },
    ]
    const both = [{ assetId: PERSON, role: 'start' }, { assetId: MOVES, role: 'reference' }]

    async function press(options: Record<string, unknown>, inputs: unknown, seconds = 5) {
      const fake = fakeService([], { assets: rows(seconds) })
      mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service: fake.service }, error: null })
      const { POST } = await import('../route')
      const res = await POST(post({ modelId: 'kling-3.0-motion', options, prompt: 'in a red dress on a rooftop', inputs, clientRequestId: PRESS }))
      return { res, body: await res.json(), inserts: fake.inserts }
    }

    it('refuses a job without the person and the video, even with nothing attached', async () => {
      const { res, body, inserts } = await press({}, [])
      expect(res.status).toBe(400)
      expect(body.error).toBe('Add a picture of the person and a video of the movement.')
      expect(inserts).toEqual([])
      // Also when the request carries no inputs at all.
      const none = await press({}, undefined)
      expect(none.res.status).toBe(400)
      expect(none.inserts).toEqual([])
    })

    it('refuses more than 10 s of video facing like the picture, and queues it facing like the video', async () => {
      const facing = await press({ character_orientation: 'image' }, both, 20)
      expect(facing.res.status).toBe(400)
      expect(facing.body.error).toMatch(/Facing like the picture, Kling Motion Control takes up to 10 s of video, and this one is 20\.0 s/)
      expect(facing.inserts).toEqual([])
      const ok = await press({ character_orientation: 'video' }, both, 20)
      expect(ok.res.status).toBe(201)
      // A working figure: 20 s at Kling 3.0's standard rate with sound.
      expect(ok.inserts[0]).toMatchObject({ model_id: 'kling-3.0-motion', cost_estimate_usd: 1.39 })
    })
  })
})
