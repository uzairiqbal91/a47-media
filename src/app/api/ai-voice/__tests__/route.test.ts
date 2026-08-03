import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * Money-path tests for the AI Voice generation route. The properties that leak
 * credits when wrong (plan U4, KTD5):
 *  - deduct_credits { error } is CHECKED, never inferred from an absent throw
 *  - insufficient credits → 402 and the provider is never called
 *  - any other deduct error → 500 "no credits taken", provider never called
 *  - provider failure AFTER deduction → full refund, row marked failed
 *  - billing derives from the SERVER's word count, not anything client-sent
 *  - over-cap text is rejected before any spend
 */

const mockGetUser = vi.fn()
const mockRpc = vi.fn()
const mockSynthesize = vi.fn()
const mockRefund = vi.fn()

// --- table mock: minimal chainable query builder ---------------------------
const inserted: Record<string, unknown>[] = []
let insertResult: { data: unknown; error: unknown }
const mockDelete = vi.fn()
const mockUpdate = vi.fn()

function tableMock() {
  return {
    insert: (row: Record<string, unknown>) => {
      inserted.push(row)
      return { select: () => ({ single: async () => insertResult }) }
    },
    update: (patch: Record<string, unknown>) => {
      mockUpdate(patch)
      return {
        eq: () => ({
          select: () => ({ single: async () => ({ data: { id: 'row-1', status: patch.status }, error: null }) }),
          // plain awaited form (no .select())
          then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
        }),
      }
    },
    delete: () => ({ eq: (..._args: unknown[]) => { mockDelete(); return Promise.resolve({ error: null }) } }),
  }
}

const mockUpload = vi.fn()
const mockCreateSignedUrl = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
    from: () => ({
      select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }),
    }),
  }),
  createServiceClient: async () => ({
    from: tableMock,
    rpc: mockRpc,
    storage: {
      from: () => ({
        upload: mockUpload,
        createSignedUrl: mockCreateSignedUrl,
        createSignedUrls: async () => ({ data: [] }),
      }),
    },
  }),
}))

vi.mock('@/lib/ai/ilmu-tts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/ilmu-tts')>()),
  ilmuSynthesize: (...args: unknown[]) => mockSynthesize(...args),
}))

vi.mock('@/lib/credits/refund-voice-credits', () => ({
  refundVoiceCredits: (...args: unknown[]) => mockRefund(...args),
}))

const mockQuotaAlert = vi.fn().mockResolvedValue(undefined)
vi.mock('@/lib/ops/report-provider-quota', () => ({
  reportProviderQuotaExhausted: (...args: unknown[]) => mockQuotaAlert(...args),
}))

import { POST } from '../route'

function req(body: unknown) {
  return new NextRequest('http://localhost/api/ai-voice', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

const VALID = { text: 'Selamat pagi semua, ini ujian suara kami.', model: 'ilmu-tts-v2', voiceId: 'voice_1' }

describe('POST /api/ai-voice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    inserted.length = 0
    insertResult = { data: { id: 'row-1' }, error: null }
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockRpc.mockResolvedValue({ data: 10, error: null })
    mockSynthesize.mockResolvedValue(new ArrayBuffer(32_000))
    mockUpload.mockResolvedValue({ error: null })
    mockCreateSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example/a.mp3' } })
    mockRefund.mockResolvedValue(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    const res = await POST(req(VALID))
    expect(res.status).toBe(401)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rejects an unknown model before any spend', async () => {
    const res = await POST(req({ ...VALID, model: 'gpt-tts' }))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rejects an unknown voice before any spend', async () => {
    const res = await POST(req({ ...VALID, voiceId: 'voice_9' }))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  // Covers AE3
  it('rejects text over the 10,000-char cap before deduct_credits is called', async () => {
    const res = await POST(req({ ...VALID, text: 'a '.repeat(5001) + 'x'.repeat(10001) }))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockSynthesize).not.toHaveBeenCalled()
  })

  // Covers AE5
  it('bills on the SERVER word count — a client-sent count is ignored', async () => {
    // 320 words → ceil(320/150) = 3 credits, whatever the client claims
    const text = Array.from({ length: 320 }, (_, i) => `kata${i}`).join(' ')
    await POST(req({ ...VALID, text, wordCount: 1 }))
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: 3 }))
    expect(inserted[0]).toMatchObject({ word_count: 320, credits_charged: 3 })
  })

  it('402 on insufficient credits, names the required amount, provider never called', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Insufficient credits' } })
    const res = await POST(req(VALID))
    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body.required).toBe(1)
    expect(mockSynthesize).not.toHaveBeenCalled()
    expect(mockDelete).toHaveBeenCalled() // pending row removed, no orphan
  })

  it('any OTHER deduct { error } → 500 stating no credits taken, provider never called', async () => {
    // The PR #216 trap: .rpc() resolves { error } — this must not fall through to generation.
    mockRpc.mockResolvedValue({ data: null, error: { message: 'FK violation somewhere' } })
    const res = await POST(req(VALID))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toMatch(/no credits were taken/i)
    expect(mockSynthesize).not.toHaveBeenCalled()
  })

  // Covers AE4
  it('provider failure after deduction refunds in full and marks the row failed', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    const res = await POST(req(VALID))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), 'row-1', 'user-1', 1, 'provider')
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_code: 'provider' }))
  })

  it('a quota failure refunds, is classified quota, and raises ONE provider-deduped ops alert', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] [ilmu-quota] ILMU account cannot be billed'))
    const res = await POST(req(VALID))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), 'row-1', 'user-1', 1, 'quota')
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_code: 'quota' }))
    expect(mockQuotaAlert).toHaveBeenCalledWith(expect.anything(), 'ilmu', expect.any(String))
    // user-facing message stays generic — no provider billing detail leaks
    const body = await res.json()
    expect(body.error).not.toMatch(/billed|balance|PAYG/i)
  })

  it('an ordinary provider failure does NOT raise a quota alert', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    await POST(req(VALID))
    expect(mockQuotaAlert).not.toHaveBeenCalled()
  })

  it('storage upload failure after deduction also refunds', async () => {
    mockUpload.mockResolvedValue({ error: { message: 'bucket unavailable' } })
    const res = await POST(req(VALID))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledOnce()
  })

  it('happy path: charges, uploads, completes, returns a signed URL', async () => {
    const res = await POST(req(VALID))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.audioUrl).toContain('https://signed.example')
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: 1, p_dedupe_id: 'row-1', p_related_id: null }))
    expect(mockRefund).not.toHaveBeenCalled()
  })
})
