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
/**
 * Overrides the result of the finalize `.update(...).select().single()`.
 *
 * Previously this branch was structurally unreachable: the mock resolved success
 * unconditionally, so a real bug in the completion write passed every test. Left
 * null it behaves exactly as before.
 */
let completeOverride: { data: unknown; error: unknown } | null = null
const mockDelete = vi.fn()
const mockUpdate = vi.fn()
const mockRemove = vi.fn()

function tableMock() {
  return {
    insert: (row: Record<string, unknown>) => {
      inserted.push(row)
      return { select: () => ({ single: async () => insertResult }) }
    },
    update: (patch: Record<string, unknown>) => {
      mockUpdate(patch)
      // `.eq(...)` and `.eq(...).in(...)` must both be terminal-or-chainable: the
      // finalize write CAS's on status (`.eq().in().select().single()`) while the
      // status-only writes are awaited straight off `.eq()`.
      const terminal: Record<string, unknown> = {
        select: (..._cols: unknown[]) => ({
          single: async () => completeOverride ?? { data: { id: 'row-1', status: patch.status }, error: null },
        }),
        // plain awaited form (no .select())
        then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
      }
      terminal.in = () => terminal
      return { eq: () => terminal }
    },
    delete: () => ({ eq: (..._args: unknown[]) => { mockDelete(); return Promise.resolve({ error: null }) } }),
  }
}

const mockUpload = vi.fn()
const mockCreateSignedUrl = vi.fn()
const mockHistoryScope = vi.fn()
const mockHistoryStatus = vi.fn()
const mockCreateSignedUrls = vi.fn()

let historyResult: { data: unknown; error: unknown } = { data: [], error: null }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
    from: () => ({
      select: () => ({
        eq: (col: string, val: string) => {
          mockHistoryScope(col, val)
          return {
            neq: (statusCol: string, status: string) => {
              mockHistoryStatus(statusCol, status)
              return { order: () => ({ limit: async () => historyResult }) }
            },
          }
        },
      }),
    }),
  }),
  createServiceClient: async () => ({
    from: tableMock,
    rpc: mockRpc,
    storage: {
      from: () => ({
        upload: mockUpload,
        createSignedUrl: mockCreateSignedUrl,
        createSignedUrls: mockCreateSignedUrls,
        remove: mockRemove,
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

import { POST, GET } from '../route'
import { ILMU_TTS_MODEL, billableWords, calculateVoiceCreditCost } from '@/lib/ai/ai-voice-models'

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
    completeOverride = null
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockRpc.mockResolvedValue({ data: 10, error: null })
    mockSynthesize.mockResolvedValue(new ArrayBuffer(32_000))
    mockUpload.mockResolvedValue({ error: null })
    mockCreateSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://signed.example/a.mp3' } })
    mockRemove.mockResolvedValue({ error: null })
    mockCreateSignedUrls.mockResolvedValue({ data: [] })
    historyResult = { data: [], error: null }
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
  it('bills on the SERVER count — a client-sent count is ignored', async () => {
    const text = Array.from({ length: 320 }, (_, i) => `kata${i}`).join(' ')
    // The server bills `billableWords` = max(whitespace words, ceil(chars/6)), so
    // compute the expectation the same way rather than hardcoding 320.
    const expectedWords = billableWords(ILMU_TTS_MODEL, text)
    const expectedCredits = calculateVoiceCreditCost(ILMU_TTS_MODEL, expectedWords)
    await POST(req({ ...VALID, text, wordCount: 1 }))
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: expectedCredits }))
    expect(inserted[0]).toMatchObject({ word_count: expectedWords, credits_charged: expectedCredits })
  })

  // The spaceless-script hole, asserted end-to-end at the route.
  it('does not let a spaceless script buy a full synthesis for one credit', async () => {
    const spaceless = 'x'.repeat(6_000)
    await POST(req({ ...VALID, text: spaceless }))
    const charged = (mockRpc.mock.calls[0][1] as { p_amount: number }).p_amount
    expect(charged).toBeGreaterThan(1)
    expect(charged).toBe(calculateVoiceCreditCost(ILMU_TTS_MODEL, billableWords(ILMU_TTS_MODEL, spaceless)))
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

  it('any OTHER deduct { error } → 500, provider never called, row KEPT for reconciliation', async () => {
    // The PR #216 trap: .rpc() resolves { error } — this must not fall through to generation.
    //
    // And the error is INDETERMINATE: deduct_credits can commit and still return an
    // error if the reply is lost. So the route must not delete the row (its id is the
    // p_dedupe_id, the only handle on that charge) and must not promise nothing was
    // taken — it cannot know.
    mockRpc.mockResolvedValue({ data: null, error: { message: 'FK violation somewhere' } })
    const res = await POST(req(VALID))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).not.toMatch(/no credits were taken/i)
    expect(body.error).toMatch(/notified/i)
    expect(mockSynthesize).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_code: 'validation' }))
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

  // --- the finalize-UPDATE branch (previously unreachable in these mocks) ----
  it('a failed finalize UPDATE still refunds and removes the orphaned object', async () => {
    completeOverride = { data: null, error: { message: 'update rejected' } }
    const res = await POST(req(VALID))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledOnce()
    // The audio landed but no row points at it — it must not be left behind.
    expect(mockRemove).toHaveBeenCalledWith(['user-1/row-1.mp3'])
  })

  // --- refund honesty -------------------------------------------------------
  it('does NOT claim credits were refunded when the refund failed', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    mockRefund.mockResolvedValue(false)
    const res = await POST(req(VALID))
    const body = await res.json()
    expect(body.refunded).toBe(false)
    expect(body.error).not.toMatch(/have been refunded/i)
    expect(body.error).toMatch(/could not return your credits/i)
    // The persisted message carries the FAILURE REASON only — refund state is
    // rendered from `credits_refunded`, so it must not be frozen into this column
    // (it would survive an operator's manual refund and keep claiming the opposite).
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error_message: expect.not.stringMatching(/refund/i),
      })
    )
  })

  it('claims a refund only when refundVoiceCredits actually reports success', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    mockRefund.mockResolvedValue(true)
    const body = await (await POST(req(VALID))).json()
    expect(body.refunded).toBe(true)
    expect(body.error).toMatch(/have been refunded/i)
  })

  // --- classifyError timeout branch ----------------------------------------
  it('classifies a synthesis timeout as timeout, not provider', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] [ilmu-timeout] ILMU synthesis timed out.'))
    const res = await POST(req(VALID))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), 'row-1', 'user-1', 1, 'timeout')
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'timeout' }))
  })

  it('classifies the out-of-budget refusal as timeout too', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] [ilmu-timeout] ILMU synthesis ran out of time before it could finish.'))
    await POST(req(VALID))
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'timeout' }))
  })

  // Classification reads our own tag, so vendor prose cannot steer it.
  it('a provider error merely mentioning "timeout" is NOT classified as timeout', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] ILMU API error (400): unsupported timeout parameter'))
    await POST(req(VALID))
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'provider' }))
  })

  // --- the provider gets a deadline, not a fresh per-attempt timeout --------
  it('passes a deadline to the provider so retries cannot outlive the route', async () => {
    await POST(req(VALID))
    const opts = mockSynthesize.mock.calls[0][3] as { deadlineMs: number }
    expect(opts?.deadlineMs).toBeGreaterThan(Date.now())
    // Must leave headroom under the route's own 300s ceiling for the refund.
    expect(opts.deadlineMs - Date.now()).toBeLessThan(300_000)
  })

  // --- no provider internals reach the browser ------------------------------
  it('does not echo the upstream provider message to the user', async () => {
    mockSynthesize.mockRejectedValue(new Error('[non-retryable] ILMU API error (500): internal shard xyz-9 unavailable'))
    const body = await (await POST(req(VALID))).json()
    expect(body.error).not.toMatch(/shard|xyz-9|ILMU/i)
  })
})

/** The history endpoint had no tests at all. */
describe('GET /api/ai-voice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    completeOverride = null
    historyResult = { data: [], error: null }
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockCreateSignedUrls.mockResolvedValue({ data: [] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await GET()).status).toBe(401)
  })

  it('scopes the history read to the caller, not just to RLS', async () => {
    await GET()
    expect(mockHistoryScope).toHaveBeenCalledWith('publisher_id', 'user-1')
    expect(mockHistoryStatus).toHaveBeenCalledWith('status', 'failed')
  })

  it('500 when the history query fails, rather than reporting an empty library', async () => {
    historyResult = { data: null, error: { message: 'query blew up' } }
    const res = await GET()
    expect(res.status).toBe(500)
  })

  it('maps a signed URL onto each row by its own storage_path', async () => {
    historyResult = {
      data: [
        { id: 'a', storage_path: 'user-1/a.mp3', status: 'completed' },
        { id: 'b', storage_path: 'user-1/b.mp3', status: 'completed' },
        { id: 'c', storage_path: null, status: 'completed' },
      ],
      error: null,
    }
    mockCreateSignedUrls.mockResolvedValue({
      data: [
        { path: 'user-1/a.mp3', signedUrl: 'https://signed/a' },
        { path: 'user-1/b.mp3', signedUrl: 'https://signed/b' },
      ],
    })
    const body = await (await GET()).json()
    expect(body.generations.find((g: { id: string }) => g.id === 'a').audioUrl).toBe('https://signed/a')
    expect(body.generations.find((g: { id: string }) => g.id === 'b').audioUrl).toBe('https://signed/b')
    // A row with no object must not inherit a neighbour's URL.
    expect(body.generations.find((g: { id: string }) => g.id === 'c').audioUrl).toBeNull()
    expect(mockCreateSignedUrls).toHaveBeenCalledWith(['user-1/a.mp3', 'user-1/b.mp3'], expect.any(Number))
  })
})
