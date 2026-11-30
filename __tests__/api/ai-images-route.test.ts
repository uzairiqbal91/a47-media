/**
 * POST /api/ai-images — Seedream 5.0 Pro acceptance (U2).
 *
 * Pins the route contract for the third model: `seedream-pro` joins the
 * non-GPT branch (2K-only, batch up to 4, 23 cents of usage an image — ENG-1142), rows persist the
 * BytePlus ID `dola-seedream-5-0-pro-260628`, over-cap references 400 BEFORE
 * any credit deduction (never a silent trim), and the existing failure-refund
 * path works unchanged under Pro. Lite's 14-ref acceptance is the regression
 * guard.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const env = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.GEMINI_API_KEY = 'test-gemini-key'
  return {}
})
void env

const generateSingleImage = vi.fn()
const downloadAndReupload = vi.fn()
vi.mock('@/lib/ai/seedream', () => ({
  isSeedreamConfigured: () => true,
  generateSingleImage: (...args: unknown[]) => generateSingleImage(...args),
  downloadAndReupload: (...args: unknown[]) => downloadAndReupload(...args),
}))

const generateGptImage = vi.fn()
vi.mock('@/lib/ai/gpt-image', () => ({
  generateGptImage: (...args: unknown[]) => generateGptImage(...args),
}))

const callGeminiImageGen = vi.fn()
vi.mock('@/lib/ai/gemini-image', () => ({
  callGeminiImageGen: (...args: unknown[]) => callGeminiImageGen(...args),
}))

vi.mock('@/lib/ai/image-storage', () => ({
  uploadImageToStorage: vi.fn().mockResolvedValue('https://example.supabase.co/storage/final.png'),
}))

vi.mock('@/lib/ops/report-refund-failure', () => ({
  reportRefundFailure: vi.fn().mockResolvedValue(undefined),
}))

const createClient = vi.fn()
const createServiceClient = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => createClient(),
  createServiceClient: () => createServiceClient(),
}))

// Studio references are signed at vendor submit (#1091, ENG-691 PR-B) and fetched from the signed
// URL. The real signer reaches `@/lib/supabase/service` through a dynamic import; under Vitest 4 two
// CONCURRENT dynamic imports of a mocked module hand the second caller the real module, so the
// signer itself is stubbed here rather than the client it imports.
vi.mock('@/lib/storage/studio-signed-playback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/studio-signed-playback')>()),
  studioUrlForVendorFetch: (url: string) =>
    Promise.resolve(`${url.replace('/object/public/', '/object/sign/')}?token=test`),
}))

import { POST } from '@/app/api/ai-images/route'
import { NextRequest } from 'next/server'

const USER_ID = 'user-1'

interface MockState {
  inserted: Array<Record<string, unknown>>
  mediaRequests: Array<Record<string, unknown>>
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>
  insertError: { code?: string; message?: string } | null
  /** ENG-2487 — the mark-failed write answers this error (its outcome unknown to the route). */
  failWriteError: { message: string } | null
  /** ENG-2487 — what a status read-back answers: a row status, or a read error. */
  readBack: { status?: string; error?: { message: string } }
}

function makeState(): MockState {
  return { inserted: [], mediaRequests: [], rpcCalls: [], insertError: null, failWriteError: null, readBack: {} }
}

function supabaseFor() {
  return {
    // POST only authenticates with the cookie client; every read and write goes through the
    // service client filtered by the charged publisher (#1128, ENG-755).
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: USER_ID } }, error: null }),
    },
  }
}

function serviceFor(state: MockState) {
  return {
    rpc(fn: string, args: Record<string, unknown>) {
      state.rpcCalls.push({ fn, args })
      if (fn === 'claim_media_generation_request') {
        state.mediaRequests.push({ ...args, id: 'media-request-1' })
        return Promise.resolve({ data: { outcome: 'claimed', request_id: 'media-request-1' }, error: null })
      }
      return Promise.resolve({ error: null })
    },
    from(table: string) {
      return {
        select(_cols: string, opts?: { count?: string; head?: boolean }) {
          if (opts?.head) {
            // Concurrency check: no active generations
            const chain = {
              eq: () => chain,
              in: () => Promise.resolve({ count: 0 }),
            }
            return chain
          }
          // A status read-back (`.select('status').eq('id', …).maybeSingle()`).
          const read = {
            eq: () => read,
            maybeSingle: async () => state.readBack.error
              ? { data: null, error: state.readBack.error }
              : { data: state.readBack.status ? { status: state.readBack.status } : null, error: null },
            then: (resolve: (value: { data: never[]; error: null }) => void) => resolve({ data: [], error: null }),
          }
          return read
        },
        insert(rows: Record<string, unknown> | Array<Record<string, unknown>>) {
          if (table === 'media_generation_requests') {
            const row = rows as Record<string, unknown>
            const request = { ...row, id: 'media-request-1' }
            state.mediaRequests.push(request)
            return {
              select: () => ({ single: () => Promise.resolve({ data: request, error: null }) }),
            }
          }
          if (state.insertError) {
            return { select: () => Promise.resolve({ data: null, error: state.insertError }) }
          }
          const generations = rows as Array<Record<string, unknown>>
          const withIds = generations.map((row, index) => ({ ...row, id: `row-${index}` }))
          state.inserted.push(...withIds)
          return { select: () => Promise.resolve({ data: withIds, error: null }) }
        },
        // ENG-1619 — completed / failed writes CAS on the in-flight statuses
        // (`.eq().in().select('id').maybeSingle()`); a plain status write is awaited off `.eq()`.
        update: (payload: Record<string, unknown>) => {
          const failWrite = payload.status === 'failed' && state.failWriteError
          const chain: Record<string, unknown> = {
            then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
            select: () => ({
              maybeSingle: async () => failWrite
                ? { data: null, error: state.failWriteError }
                : { data: { id: 'row-0' }, error: null },
            }),
          }
          chain.eq = () => chain
          chain.in = () => chain
          return chain
        },
      }
    },
  }
}

function refUrl(n: number): string {
  return `https://example.supabase.co/storage/v1/object/public/ai-generated-images/${USER_ID}/${n}.png`
}

function makeRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/ai-images', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

let state: MockState

beforeEach(() => {
  vi.clearAllMocks()
  state = makeState()
  createClient.mockResolvedValue(supabaseFor())
  createServiceClient.mockResolvedValue(serviceFor(state))
  generateSingleImage.mockResolvedValue({ tempUrl: 'https://cdn.volces.com/tmp.png' })
  downloadAndReupload.mockResolvedValue('https://example.supabase.co/storage/final.png')
  callGeminiImageGen.mockResolvedValue({ base64Data: 'iVBORw0KGgo=', mimeType: 'image/png' })
})

describe('POST /api/ai-images — seedream-pro', () => {
  it('accepts a valid Pro request, persists the BytePlus ID, and passes the Pro model to generateSingleImage', async () => {
    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro' }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.images).toHaveLength(1)
    expect(body.images[0].status).toBe('completed')
    expect(body.images[0].image_url).toBe('https://example.supabase.co/storage/final.png')
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted[0].model).toBe('dola-seedream-5-0-pro-260628')
    expect(generateSingleImage).toHaveBeenCalledTimes(1)
    expect(generateSingleImage.mock.calls[0][5]).toBe('dola-seedream-5-0-pro-260628')
  })

  it('400s with a remove-N message on 11 references, before any credit deduction (AE1 server arm)', async () => {
    const res = await POST(makeRequest({
      prompt: 'a mug',
      model: 'seedream-pro',
      reference_image_urls: Array.from({ length: 11 }, (_, i) => refUrl(i)),
    }))

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/up to 10 reference images/)
    expect(body.error).toMatch(/remove 1/)
    expect(state.rpcCalls.filter(c => c.fn === 'deduct_credits')).toHaveLength(0)
  })

  it('accepts exactly 10 references', async () => {
    const res = await POST(makeRequest({
      prompt: 'a mug',
      model: 'seedream-pro',
      reference_image_urls: Array.from({ length: 10 }, (_, i) => refUrl(i)),
    }))

    expect(res.status).toBe(200)
    expect(generateSingleImage.mock.calls[0][4]).toHaveLength(10)
  })

  it('rejects a GPT aspect-ratio size for Pro', async () => {
    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro', size: '1:1' }))

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Invalid size for model')
  })

  it('rejects an unknown model string (regression guard)', async () => {
    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-ultra' }))

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Invalid model')
  })

  it('batch of 3 inserts 3 rows and takes 3 × $0.23 of usage (R10, ENG-1142)', async () => {
    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro', count: 3 }))

    expect(res.status).toBe(200)
    expect(state.inserted).toHaveLength(3)
    const deducts = state.rpcCalls.filter(c => c.fn === 'deduct_credits')
    expect(deducts).toHaveLength(1)
    expect(deducts[0].args.p_amount).toBe(69)
    expect(deducts[0].args.p_media_request_id).toBe('media-request-1')
    expect(state.inserted.every(row => row.media_request_id === 'media-request-1')).toBe(true)
  })

  it('refunds a failed picture of a Pro batch on its own row, once (AE3, ENG-2487)', async () => {
    generateSingleImage
      .mockResolvedValueOnce({ tempUrl: 'https://cdn.volces.com/tmp.png' })
      .mockRejectedValueOnce(new Error('Seedream API error 400: content moderation'))

    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro', count: 2 }))

    expect(res.status).toBe(200)
    // The per-picture RPC flips that row's `credits_refunded`, so no sweep can refund it again.
    const refunds = state.rpcCalls.filter(c => c.fn === 'refund_image_credits')
    expect(refunds).toHaveLength(1)
    expect(refunds[0].args.p_amount).toBe(23)
    expect(['row-0', 'row-1']).toContain(refunds[0].args.p_image_gen_id)
    // Never the unguarded batch refund, which left failed rows reading "not refunded".
    expect(state.rpcCalls.filter(c => c.fn === 'refund_credits')).toHaveLength(0)
  })

  it('refunds each failed picture on its own row when several fail (ENG-2487)', async () => {
    generateSingleImage.mockRejectedValue(new Error('Seedream API error 500'))

    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro', count: 3 }))

    expect(res.status).toBe(200)
    const refunds = state.rpcCalls.filter(c => c.fn === 'refund_image_credits')
    expect(refunds.map(r => r.args.p_image_gen_id).sort()).toEqual(['row-0', 'row-1', 'row-2'])
    expect(refunds.every(r => r.args.p_amount === 23)).toBe(true)
    expect(state.rpcCalls.filter(c => c.fn === 'refund_credits')).toHaveLength(0)
  })

  it('refunds a failed picture whose mark-failed reply was lost but reads back failed (ENG-2487)', async () => {
    generateSingleImage.mockRejectedValue(new Error('Seedream API error 500'))
    state.failWriteError = { message: 'connection reset' }
    state.readBack = { status: 'failed' }

    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro', count: 1 }))

    expect(res.status).toBe(200)
    const refunds = state.rpcCalls.filter(c => c.fn === 'refund_image_credits')
    expect(refunds).toHaveLength(1)
    expect(refunds[0].args.p_image_gen_id).toBe('row-0')
  })

  it('refunds nothing when neither the mark-failed write nor the read-back answers (ENG-1644 edge, ENG-2487)', async () => {
    // The row may have landed as completed (a delivered picture): never refunded blindly here.
    // The stranded sweep refunds it once it reads failed.
    generateSingleImage.mockRejectedValue(new Error('Seedream API error 500'))
    state.failWriteError = { message: 'connection reset' }
    state.readBack = { error: { message: 'connection reset' } }

    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro', count: 1 }))

    expect(res.status).toBe(200)
    expect(state.rpcCalls.filter(c => c.fn === 'refund_image_credits')).toHaveLength(0)
    expect(state.rpcCalls.filter(c => c.fn === 'refund_credits')).toHaveLength(0)
  })

  it('rejects a Pro reference not from the user\'s own storage, before any deduction (SSRF/cross-user guard)', async () => {
    const res = await POST(makeRequest({
      prompt: 'a mug',
      model: 'seedream-pro',
      reference_image_urls: ['https://evil.example.com/steal.png'],
    }))

    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/from your own storage/)
    expect(state.rpcCalls.filter(c => c.fn === 'deduct_credits')).toHaveLength(0)
    expect(generateSingleImage).not.toHaveBeenCalled()
  })

  it('refunds the whole batch and 500s when the pending-row insert fails (documented model-CHECK 500 path)', async () => {
    state.insertError = { code: '23514', message: 'new row violates check constraint "ai_image_generations_model_check"' }

    const res = await POST(makeRequest({ prompt: 'a mug', model: 'seedream-pro', count: 2 }))

    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Failed to create image records')
    const refunds = state.rpcCalls.filter(c => c.fn === 'refund_credits')
    expect(refunds).toHaveLength(1)
    expect(refunds[0].args.p_amount).toBe(46)
    expect(generateSingleImage).not.toHaveBeenCalled()
  })
})

describe('POST /api/ai-images — Lite regression', () => {
  it('still accepts 14 references on seedream', async () => {
    const res = await POST(makeRequest({
      prompt: 'a mug',
      model: 'seedream',
      reference_image_urls: Array.from({ length: 14 }, (_, i) => refUrl(i)),
    }))

    expect(res.status).toBe(200)
    expect(state.inserted[0].model).toBe('seedream-5-0-260128')
    expect(generateSingleImage.mock.calls[0][4]).toHaveLength(14)
    // Lite passes no model override — the shared default applies
    expect(generateSingleImage.mock.calls[0][5]).toBeUndefined()
  })
})

describe('POST /api/ai-images — Nano Banana Pro direct Gemini', () => {
  it('accepts Nano Banana, records the Gemini model ID, and generates without OpenRouter', async () => {
    const res = await POST(makeRequest({
      prompt: 'a yellow circle on navy',
      model: 'nano-banana-pro',
      gpt_size: '16:9',
    }))

    expect(res.status).toBe(200)
    expect(state.inserted[0].model).toBe('gemini-3-pro-image')
    expect(callGeminiImageGen).toHaveBeenCalledWith('a yellow circle on navy', {
      model: 'nano-banana-pro',
      aspectRatio: '16:9',
      referenceImageBase64s: undefined,
      timeoutMs: 240_000,
      maxRetries: 1,
      // ENG-1141 — the image's cost row names the user it was made for.
      attribution: { publisherId: USER_ID },
    })
    expect(generateGptImage).not.toHaveBeenCalled()
    expect(generateSingleImage).not.toHaveBeenCalled()
  })

  it('rejects Nano Banana before charging when the Gemini key is absent', async () => {
    const key = process.env.GEMINI_API_KEY
    delete process.env.GEMINI_API_KEY
    try {
      const res = await POST(makeRequest({ prompt: 'a mug', model: 'nano-banana-pro' }))
      expect(res.status).toBe(503)
      expect((await res.json()).error).toMatch(/Gemini image generation not configured/)
      expect(state.rpcCalls.filter(c => c.fn === 'deduct_credits')).toHaveLength(0)
    } finally {
      process.env.GEMINI_API_KEY = key
    }
  })

  it('validates the shared aspect-ratio control', async () => {
    const res = await POST(makeRequest({
      prompt: 'a mug',
      model: 'nano-banana-pro',
      gpt_size: '2K',
    }))

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Invalid size')
  })

  it('clamps a batch request to ONE image, and charges for one', async () => {
    // Not a preference. Gemini gets a 240s window inside a 300s function; four of those in
    // parallel can outlive `maxDuration`, and when the function is killed the per-row catch never
    // runs — the rows stay `processing` forever with the credits kept, and the route's own
    // concurrency guard then 429s that user permanently. Two gpt-image-2 rows are stranded in prod
    // this way. The clamp is what stops a batch from being requested at all.
    const res = await POST(makeRequest({
      prompt: 'four of these please',
      model: 'nano-banana-pro',
      gpt_size: '1:1',
      count: 4,
    }))

    expect(res.status).toBe(200)
    expect(state.inserted).toHaveLength(1)
    expect(callGeminiImageGen).toHaveBeenCalledTimes(1)
    const deductions = state.rpcCalls.filter(c => c.fn === 'deduct_credits')
    expect(deductions).toHaveLength(1)
    // ENG-1142: Nano Banana Pro is 16.1¢ × 2.25 = 37 cents of usage.
    expect(deductions[0].args.p_amount).toBe(37)
  })

  it('fetches each reference ONCE for the whole request, not once per row', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), {
      status: 200, headers: { 'content-type': 'image/png' },
    }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const refs = [
        'https://example.supabase.co/storage/v1/object/public/ai-generated-images/user-1/a.png',
        'https://example.supabase.co/storage/v1/object/public/ai-generated-images/user-1/b.png',
      ]
      const res = await POST(makeRequest({
        prompt: 'use these',
        model: 'nano-banana-pro',
        gpt_size: '1:1',
        reference_image_urls: refs,
      }))

      expect(res.status).toBe(200)
      expect(fetchMock).toHaveBeenCalledTimes(refs.length)
      expect(fetchMock.mock.calls.map(call => (call as unknown[])[0])).toEqual(
        refs.map(ref => `${ref.replace('/object/public/', '/object/sign/')}?token=test`),
      )
      const passed = callGeminiImageGen.mock.calls[0][1] as {
        referenceImageBase64s?: Array<{ base64: string }>
      }
      expect(passed.referenceImageBase64s).toHaveLength(refs.length)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
