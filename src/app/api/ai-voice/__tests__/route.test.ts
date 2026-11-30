import { describe, it, expect, vi, beforeEach } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'
import { createHash } from 'node:crypto'

/**
 * Money-path tests for the AI Voice generation route. The properties that leak
 * credits when wrong (plan U4, KTD5):
 *  - deduct_credits { error } is CHECKED, never inferred from an absent throw
 *  - insufficient credits → 402 and the provider is never called
 *  - any other deduct error → indeterminate 500, provider never called
 *  - provider failure AFTER deduction → full refund, row marked failed
 *  - billing derives from the SERVER's word count, not anything client-sent
 *  - over-cap text is rejected before any spend
 */

const mockGetUser = vi.fn()
const mockRpc = vi.fn()
const mockStudioSynthesis = vi.fn()
const mockRefund = vi.fn()
const cloneFilters: Array<[string, unknown]> = []
const generationLookupFilters: Array<[string, unknown]> = []
let ownedCloneResult: { data: unknown; error: unknown }
let generationLookupResult: { data: unknown; error: unknown }
let cloneSelectColumns = ''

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
/** ENG-1644 — overrides the processing claim's answer (null data = the row was no longer pending). */
let claimOverride: { data: unknown; error: unknown } | null = null
/** ENG-1644 — the row's status as the cancelled-check reads it (`select('status, credits_refunded')`). */
let statusLookupResult: { data: unknown; error: unknown } = { data: null, error: null }
const mockDelete = vi.fn()
const mockUpdate = vi.fn()
const mockRemove = vi.fn()

function tableMock(table: string) {
  if (table === 'cloned_voices') {
    const query = {
      eq: (column: string, value: unknown) => {
        cloneFilters.push([column, value])
        return query
      },
      not: (column: string, operator: string, value: unknown) => {
        cloneFilters.push([`${column}.${operator}`, value])
        return query
      },
      maybeSingle: async () => ownedCloneResult,
    }
    return {
      select: (columns: string) => {
        cloneSelectColumns = columns
        return query
      },
    }
  }
  const generationLookup = {
    eq: (column: string, value: unknown) => {
      generationLookupFilters.push([column, value])
      return generationLookup
    },
    maybeSingle: async () => generationLookupResult,
  }
  const statusLookup = { eq: () => statusLookup, maybeSingle: async () => statusLookupResult }
  return {
    // ENG-2487 — the settle's own status read (`select('status')`) reads the same row.
    select: (columns?: string) => columns === 'status, credits_refunded' || columns === 'status' ? statusLookup : generationLookup,
    insert: (row: Record<string, unknown>) => {
      inserted.push(row)
      return {
        select: () => ({
          single: async () => insertResult.error
            ? insertResult
            : { data: { ...row, ...(insertResult.data as Record<string, unknown>) }, error: null },
        }),
      }
    },
    update: (patch: Record<string, unknown>) => {
      mockUpdate(patch)
      // `.eq(...)` and `.eq(...).in(...)` must both be terminal-or-chainable: the
      // finalize write CAS's on status (`.eq().in().select().single()`) while the
      // status-only writes are awaited straight off `.eq()`.
      const terminal: Record<string, unknown> = {
        select: (..._cols: unknown[]) => ({
          single: async () => completeOverride ?? {
            data: { ...inserted[0], status: patch.status },
            error: null,
          },
          // ENG-1619 — the processing claim is a CAS on `pending` (`.eq().eq().select('id').maybeSingle()`):
          // the row is still pending in these tests, so the claim wins.
          maybeSingle: async () => claimOverride ?? { data: { id: (inserted[0] as { id?: string } | undefined)?.id ?? 'gen-1' }, error: null },
        }),
        // plain awaited form (no .select())
        then: (resolve: (v: { error: null }) => void) => resolve({ error: null }),
      }
      terminal.in = () => terminal
      terminal.eq = () => terminal
      return { eq: () => terminal }
    },
    delete: () => ({ eq: (..._args: unknown[]) => { mockDelete(); return Promise.resolve({ error: null }) } }),
  }
}

const mockUpload = vi.fn()
const mockCreateSignedUrl = vi.fn()
const mockHistoryScope = vi.fn()
const mockCreateSignedUrls = vi.fn()

let historyResult: { data: unknown; error: unknown } = { data: [], error: null }

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
    from: () => ({
      select: () => ({
        eq: (col: string, val: string) => {
          mockHistoryScope(col, val)
          return { order: () => ({ limit: async () => historyResult }) }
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

vi.mock('@/lib/ai/studio-voice-synthesis', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/studio-voice-synthesis')>()),
  synthesizeStudioVoice: (...args: unknown[]) => mockStudioSynthesis(...args),
}))

vi.mock('@/lib/credits/refund-voice-credits', () => ({
  refundVoiceCredits: (...args: unknown[]) => mockRefund(...args),
}))

const mockQuotaAlert = vi.fn().mockResolvedValue(undefined)
const mockResolveWorkspaceActor = vi.fn()
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: (...args: unknown[]) => mockResolveWorkspaceActor(...args),
}))
vi.mock('@/lib/ops/report-provider-quota', () => ({
  reportProviderQuotaExhausted: (...args: unknown[]) => mockQuotaAlert(...args),
}))

import { POST, GET, runPublisherVoicePost } from '../route'
import {
  AI_VOICE_MODELS,
  DASHSCOPE_FLASH_TTS_MODEL,
  ILMU_TTS_MODEL,
  billableCharacters,
  calculateVoiceCreditCost,
} from '@/lib/ai/ai-voice-models'
import { StudioVoiceSynthesisError } from '@/lib/ai/studio-voice-synthesis'

function req(body: unknown) {
  return new NextRequest('http://localhost/api/ai-voice', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

const STOCK = {
  generationId: '11111111-1111-4111-8111-111111111111',
  text: 'Selamat pagi semua, ini ujian suara kami.',
  voice: { type: 'stock', model: 'ilmu-tts-v2', voiceId: 'voice_1' },
}
const LEGACY_STOCK = {
  text: STOCK.text,
  model: 'ilmu-tts-v2',
  voiceId: 'voice_1',
}
const CLONE = {
  generationId: '22222222-2222-4222-8222-222222222222',
  text: 'Selamat pagi.',
  voice: { type: 'clone', cloneId: 'clone-1' },
}
const READY_CLONE = {
  id: 'clone-1',
  name: 'Maya',
  // ENG-481 PR 2 — a clone carries both owners: who paid, and (for a client's voice) whose it is.
  publisher_id: 'user-1',
  client_workspace_id: null,
  dashscope_voice_id: 'provider-voice-secret',
  dashscope_model: 'qwen3-tts-vc-2026-01-22',
  provider_adapter: 'qwen_tts_legacy',
}

function requestFingerprint(body: typeof STOCK | typeof CLONE) {
  return createHash('sha256')
    .update(JSON.stringify({ text: body.text.trim(), voice: body.voice }))
    .digest('hex')
}

describe('POST /api/ai-voice', () => {
  beforeEach(() => {
    // Defaults to reachable; the ownership tests below override it per case.
    mockResolveWorkspaceActor.mockResolvedValue({ ok: true })
    vi.clearAllMocks()
    inserted.length = 0
    cloneFilters.length = 0
    generationLookupFilters.length = 0
    cloneSelectColumns = ''
    ownedCloneResult = { data: READY_CLONE, error: null }
    generationLookupResult = { data: null, error: null }
    insertResult = { data: {}, error: null }
    completeOverride = null
    claimOverride = null
    statusLookupResult = { data: null, error: null }
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockRpc.mockResolvedValue({ data: 10, error: null })
    mockStudioSynthesis.mockResolvedValue({
      audio: new ArrayBuffer(32_000),
      extension: 'mp3',
      contentType: 'audio/mpeg',
      durationSec: null,
      providerModel: ILMU_TTS_MODEL,
    })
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
    const res = await POST(req(STOCK))
    expect(res.status).toBe(401)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rejects an unknown model before any spend', async () => {
    const res = await POST(req({ ...STOCK, voice: { ...STOCK.voice, model: 'gpt-tts' } }))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rejects an unknown voice before any spend', async () => {
    const res = await POST(req({ ...STOCK, voice: { ...STOCK.voice, voiceId: 'voice_9' } }))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    ['Neil with the ILMU model', { type: 'stock', model: ILMU_TTS_MODEL, voiceId: 'Neil' }],
    ['voice_1 with the DashScope model', { type: 'stock', model: DASHSCOPE_FLASH_TTS_MODEL, voiceId: 'voice_1' }],
  ])('rejects %s before inserting, charging, or synthesising', async (_name, voice) => {
    const res = await POST(req({ ...STOCK, voice }))
    expect(res.status).toBe(400)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('routes a DashScope stock voice and bills the approved model rate', async () => {
    mockStudioSynthesis.mockResolvedValue({
      audio: new ArrayBuffer(96_044),
      extension: 'wav',
      contentType: 'audio/wav',
      durationSec: 3.25,
      providerModel: DASHSCOPE_FLASH_TTS_MODEL,
    })

    const dashscopeStock = {
        generationId: '33333333-3333-4333-8333-333333333333',
        text: 'One two three four five.',
        voice: { type: 'stock' as const, model: DASHSCOPE_FLASH_TTS_MODEL, voiceId: 'Neil' },
      }
    const res = await POST(req(dashscopeStock))

    expect(res.status).toBe(200)
    expect(mockStudioSynthesis).toHaveBeenCalledWith(
        dashscopeStock.text,
        { type: 'dashscope', voiceId: 'Neil', model: DASHSCOPE_FLASH_TTS_MODEL },
        expect.any(Number),
      )
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: 1 }))
    expect(inserted[0]).toMatchObject({
        model: DASHSCOPE_FLASH_TTS_MODEL,
        voice_id: 'Neil',
        voice_label: 'Neil',
        word_count: 5,
      credits_charged: 1,
    })
  })

  it('uses the enabled DashScope model character limit before any spend', async () => {
    const res = await POST(req({
        ...STOCK,
        text: 'x'.repeat(601),
        voice: { type: 'stock', model: DASHSCOPE_FLASH_TTS_MODEL, voiceId: 'Neil' },
      }))
    expect(res.status).toBe(400)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('normalizes the deployed legacy stock request into the typed stock path', async () => {
    const res = await POST(req(LEGACY_STOCK))
    expect(res.status).toBe(200)
    expect(mockStudioSynthesis).toHaveBeenCalledWith(
      LEGACY_STOCK.text,
      { type: 'stock', voiceId: 'voice_1' },
      expect.any(Number),
    )
    expect(inserted[0]).toMatchObject({
      model: ILMU_TTS_MODEL,
      voice_id: 'voice_1',
      voice_label: 'Malaysian Female',
    })
  })

  it('requires a valid browser UUID for the canonical typed request', async () => {
    const { generationId: _generationId, ...withoutId } = STOCK
    expect((await POST(req(withoutId))).status).toBe(400)
    expect((await POST(req({ ...STOCK, generationId: 'not-a-uuid' }))).status).toBe(400)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('returns 429 before charging when three voiceovers are already active', async () => {
    insertResult = { data: null, error: { code: 'P0001', message: 'Voice concurrency limit reached' } }
    const res = await POST(req(STOCK))
    expect(res.status).toBe(429)
    expect((await res.json()).error).toMatch(/three voiceovers/i)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it.each([
    ['stock', STOCK],
    ['clone', CLONE],
  ])('returns the existing completed %s generation after a lost response without a second debit or synthesis', async (_kind, requestBody) => {
    generationLookupResult = {
      data: {
        id: requestBody.generationId,
        publisher_id: 'user-1',
        request_fingerprint: requestFingerprint(requestBody),
        model: ILMU_TTS_MODEL,
        voice_id: requestBody.voice.type === 'clone' ? 'clone-1' : 'voice_1',
        voice_label: requestBody.voice.type === 'clone' ? 'Maya' : 'Female 1',
        input_text: requestBody.text,
        word_count: 2,
        credits_charged: 1,
        credits_refunded: false,
        status: 'completed',
        storage_path: `user-1/${requestBody.generationId}.mp3`,
        duration_sec: 2,
        error_code: null,
        error_message: null,
        created_at: '2026-08-18T00:00:00.000Z',
        completed_at: '2026-08-18T00:01:00.000Z',
      },
      error: null,
    }

    const res = await POST(req(requestBody))

    expect(res.status).toBe(200)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('returns an owned in-flight retry as outcome-unconfirmed without a second debit or synthesis', async () => {
    generationLookupResult = {
      data: {
        id: STOCK.generationId,
        publisher_id: 'user-1',
        request_fingerprint: requestFingerprint(STOCK),
        status: 'processing',
        storage_path: null,
      },
      error: null,
    }

    const res = await POST(req(STOCK))
    expect(res.status).toBe(202)
    expect((await res.json()).error).toMatch(/outcome is unconfirmed/i)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('rejects a generation ID owned by another publisher without disclosing its state', async () => {
    generationLookupResult = {
      data: {
        id: STOCK.generationId,
        publisher_id: 'other-user',
        request_fingerprint: requestFingerprint(STOCK),
        status: 'completed',
      },
      error: null,
    }

    const res = await POST(req(STOCK))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'That generation ID is already in use.' })
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('rejects an owned generation ID replayed with a different payload', async () => {
    generationLookupResult = {
      data: {
        id: STOCK.generationId,
        publisher_id: 'user-1',
        request_fingerprint: 'DELIBERATELY_DIFFERENT',
        status: 'completed',
      },
      error: null,
    }

    const res = await POST(req(STOCK))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/different request/i)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('does not synthesise when a newly inserted browser ID collides with a generic debit sentinel', async () => {
    mockRpc.mockResolvedValue({ data: -1, error: null })
    const res = await POST(req(STOCK))
    expect(res.status).toBe(409)
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it.each([
    { text: 'Hi', cloneId: 'clone-1' },
    { text: 'Hi', model: ILMU_TTS_MODEL, voiceId: 'voice_1', cloneId: 'clone-1' },
    { text: 'Hi', model: ILMU_TTS_MODEL },
    { text: 'Hi', voiceId: 'voice_1' },
  ])('rejects malformed or clone-like legacy payload %# before lookup or spend', async (body) => {
    const res = await POST(req(body))
    expect(res.status).toBe(400)
    expect(cloneFilters).toEqual([])
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each(['dashscopeVoiceId', 'dashscope_voice_id', 'providerVoiceId'])(
    'rejects a legacy stock payload carrying %s',
    async (providerKey) => {
      const res = await POST(req({ ...LEGACY_STOCK, [providerKey]: 'stolen-provider-id' }))
      expect(res.status).toBe(400)
      expect(inserted).toEqual([])
      expect(mockRpc).not.toHaveBeenCalled()
    },
  )

  it('rejects a canonical clone payload carrying a provider ID outside the selection', async () => {
    const res = await POST(req({ ...CLONE, dashscopeVoiceId: 'stolen-provider-id' }))
    expect(res.status).toBe(400)
    expect(cloneFilters).toEqual([])
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rejects a browser-supplied clone provider ID before lookup or spend', async () => {
    const res = await POST(req({
      text: 'Hi',
      voice: { type: 'clone', cloneId: 'clone-1', dashscopeVoiceId: 'stolen-provider-id' },
    }))
    expect(res.status).toBe(400)
    expect(cloneFilters).toEqual([])
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('rejects a browser-supplied clone adapter before lookup or spend', async () => {
    const res = await POST(req({
      text: 'Hi',
      voice: { type: 'clone', cloneId: 'clone-1', providerAdapter: 'qwen_audio' },
    }))
    expect(res.status).toBe(400)
    expect(cloneFilters).toEqual([])
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    ['missing', { data: null, error: { code: 'PGRST116' } }],
    ['foreign', { data: null, error: null }],
    ['registering', { data: null, error: null }],
    ['deleting', { data: null, error: null }],
    ['failed', { data: null, error: null }],
  ])(
    'returns the same unavailable response for a %s clone before inserting or charging',
    async (_scenario, result) => {
      ownedCloneResult = result
      const res = await POST(req(CLONE))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'That cloned voice is unavailable.' })
      expect(inserted).toEqual([])
      expect(mockRpc).not.toHaveBeenCalled()
      expect(mockStudioSynthesis).not.toHaveBeenCalled()
    },
  )

  it('fences clone resolution to a ready clone with a real provider ID', async () => {
    // ENG-481 PR 2 moved the OWNERSHIP arm out of the query — a client's clone must be usable by
    // any teammate who can reach that workspace, and folding a workspace id into a PostgREST
    // filter string is the shape this route avoids. What stays in the query is the lifecycle
    // fence; ownership has its own tests below.
    await POST(req(CLONE))
    expect(cloneSelectColumns).toBe(
      'id, name, publisher_id, client_workspace_id, dashscope_voice_id, dashscope_model, provider_adapter',
    )
    expect(cloneFilters).toEqual([
      ['id', 'clone-1'],
      ['status', 'ready'],
      ['dashscope_voice_id.is', null],
    ])
  })

  it('treats a malformed ready clone with no provider ID as unavailable before charging', async () => {
    ownedCloneResult = { data: { ...READY_CLONE, dashscope_voice_id: null }, error: null }
    const res = await POST(req(CLONE))
    expect(res.status).toBe(404)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    ['legacy adapter with a Qwen-Audio model', 'qwen_tts_legacy', 'qwen-audio-3.0-tts-flash'],
    ['Qwen-Audio adapter with a legacy model', 'qwen_audio', 'qwen3-tts-vc-2026-01-22'],
  ])('rejects a ready clone with %s before charging', async (_scenario, providerAdapter, model) => {
    ownedCloneResult = {
      data: { ...READY_CLONE, provider_adapter: providerAdapter, dashscope_model: model },
      error: null,
    }

    const res = await POST(req(CLONE))

    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'That cloned voice is unavailable.' })
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('resolves an owned clone server-side and snapshots its display name', async () => {
    const res = await POST(req(CLONE))
    expect(res.status).toBe(200)
    expect(mockStudioSynthesis).toHaveBeenCalledWith(
      'Selamat pagi.',
      {
        type: 'clone',
        dashscopeVoiceId: READY_CLONE.dashscope_voice_id,
        model: READY_CLONE.dashscope_model,
        providerAdapter: READY_CLONE.provider_adapter,
      },
      expect.any(Number),
    )
    expect(inserted[0]).toMatchObject({
      model: READY_CLONE.dashscope_model,
      voice_id: 'clone-1',
      voice_label: 'Maya',
    })
    const body = await res.json()
    expect(body.generation.voice_label).toBe('Maya')
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({
      p_amount: 1,
      p_dedupe_id: CLONE.generationId,
    }))
    expect(JSON.stringify(mockRpc.mock.calls)).not.toContain(READY_CLONE.dashscope_voice_id)
  })

  it('snapshots the stock label and routes stock synthesis through the adapter', async () => {
    await POST(req(STOCK))
    expect(inserted[0]).toMatchObject({
      model: ILMU_TTS_MODEL,
      voice_id: 'voice_1',
      voice_label: 'Malaysian Female',
    })
    expect(mockStudioSynthesis).toHaveBeenCalledWith(
      STOCK.text,
      { type: 'stock', voiceId: 'voice_1' },
      expect.any(Number),
    )
  })

  it('rejects clone input over its conservative input cap before inserting or charging', async () => {
    const res = await POST(req({ ...CLONE, text: 'x'.repeat(6_001) }))
    expect(res.status).toBe(400)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  it('rejects clone input requiring too many chunks before inserting or charging', async () => {
    const text = Array.from({ length: 12 }, () => `${'x'.repeat(398)}. `).join('').trim()
    expect(text.length).toBeLessThan(6_000)
    const res = await POST(req({ ...CLONE, text }))
    expect(res.status).toBe(400)
    expect(inserted).toEqual([])
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  // Covers AE3
  it('rejects text over the stock model cap before deduct_credits is called', async () => {
    const res = await POST(req({ ...STOCK, text: 'a '.repeat(5001) + 'x'.repeat(10001) }))
    expect(res.status).toBe(400)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
  })

  // Covers AE5
  it('bills on the SERVER character count — a client-sent word count is ignored', async () => {
    const text = Array.from({ length: 320 }, (_, i) => `kata${i}`).join(' ')
    const expectedCharacters = billableCharacters(text)
    const expectedCredits = calculateVoiceCreditCost(ILMU_TTS_MODEL, expectedCharacters)
    await POST(req({ ...STOCK, text, wordCount: 1 }))
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: expectedCredits }))
    expect(inserted[0]).toMatchObject({ char_count: expectedCharacters, credits_charged: expectedCredits })
  })

  it('charges a spaceless script by its characters', async () => {
    const spaceless = 'x'.repeat(6_000)
    await POST(req({ ...STOCK, text: spaceless }))
    const charged = (mockRpc.mock.calls[0][1] as { p_amount: number }).p_amount
    expect(charged).toBeGreaterThan(1)
    expect(charged).toBe(calculateVoiceCreditCost(ILMU_TTS_MODEL, billableCharacters(spaceless)))
  })

  it('402 on insufficient credits, names the required amount, provider never called', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Insufficient credits' } })
    const res = await POST(req(STOCK))
    expect(res.status).toBe(402)
    const body = await res.json()
    expect(body.required).toBe(1)
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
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
    const res = await POST(req(STOCK))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).not.toMatch(/no usage was taken/i)
    expect(body.error).toMatch(/notified/i)
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_code: 'validation' }))
  })

  it('does not refund an indeterminate clone generation debit', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'network reply lost' } })
    const res = await POST(req(CLONE))
    expect(res.status).toBe(500)
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
    expect(mockRefund).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
  })

  // Covers AE4
  it('provider failure after deduction refunds in full and marks the row failed', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    const res = await POST(req(STOCK))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), STOCK.generationId, 'user-1', 1, 'provider')
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_code: 'provider' }))
  })

  it('logs safe clone-provider diagnostics at the route boundary', async () => {
    mockStudioSynthesis.mockRejectedValue(new StudioVoiceSynthesisError('PROVIDER', {
      stage: 'synthesis', status: 400, code: 'InvalidParameter.VoiceNotReady', requestId: 'dashscope-request-789',
    }))
    await POST(req(CLONE))
    expect(console.error).toHaveBeenCalledWith(
      `[ai-voice] generation ${CLONE.generationId} failed (provider)`,
      { stage: 'synthesis', status: 400, code: 'InvalidParameter.VoiceNotReady', requestId: 'dashscope-request-789' },
    )
  })

  it('labels an unstructured clone-provider failure as transport at the route boundary', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('fetch failed: provider-voice-secret'))
    await POST(req(CLONE))
    expect(console.error).toHaveBeenCalledWith(
      `[ai-voice] generation ${CLONE.generationId} failed (provider)`,
      { stage: 'transport', status: null, code: null, requestId: null },
    )
  })

  it('labels rejected WAV data as audio validation instead of transport', async () => {
    mockStudioSynthesis.mockRejectedValue(new StudioVoiceSynthesisError('INVALID_AUDIO'))
    await POST(req(CLONE))
    expect(console.error).toHaveBeenCalledWith(
      `[ai-voice] generation ${CLONE.generationId} failed (provider)`,
      { stage: 'audio-validation', status: null, code: 'INVALID_AUDIO', requestId: null },
    )
  })

  it('a quota failure refunds, is classified quota, and raises ONE provider-deduped ops alert', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] [ilmu-quota] ILMU account cannot be billed'))
    const res = await POST(req(STOCK))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), STOCK.generationId, 'user-1', 1, 'quota')
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_code: 'quota' }))
    expect(mockQuotaAlert).toHaveBeenCalledWith(expect.anything(), 'ilmu', expect.any(String))
    // user-facing message stays generic — no provider billing detail leaks
    const body = await res.json()
    expect(body.error).not.toMatch(/billed|balance|PAYG/i)
  })

  it('an ordinary provider failure does NOT raise a quota alert', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    await POST(req(STOCK))
    expect(mockQuotaAlert).not.toHaveBeenCalled()
  })

  it('storage upload failure after deduction also refunds', async () => {
    mockUpload.mockResolvedValue({ error: { message: 'bucket unavailable' } })
    const res = await POST(req(STOCK))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledOnce()
  })

  it('uses clone adapter MIME, extension, and duration for the stored WAV', async () => {
    const audio = new ArrayBuffer(96_044)
    mockStudioSynthesis.mockResolvedValue({
      audio,
      extension: 'wav',
      contentType: 'audio/wav',
      durationSec: 3.25,
      providerModel: READY_CLONE.dashscope_model,
    })
    await POST(req(CLONE))
    expect(mockUpload).toHaveBeenCalledWith(
      `user-1/${CLONE.generationId}.wav`,
      audio,
      { contentType: 'audio/wav', upsert: true },
    )
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({
      storage_path: `user-1/${CLONE.generationId}.wav`,
      duration_sec: 3.25,
    }))
  })

  it('keeps stock output as MP3 with its existing duration approximation', async () => {
    const audio = new ArrayBuffer(32_000)
    mockStudioSynthesis.mockResolvedValue({
      audio,
      extension: 'mp3',
      contentType: 'audio/mpeg',
      durationSec: null,
      providerModel: ILMU_TTS_MODEL,
    })
    await POST(req(STOCK))
    expect(mockUpload).toHaveBeenCalledWith(
      `user-1/${STOCK.generationId}.mp3`,
      audio,
      { contentType: 'audio/mpeg', upsert: true },
    )
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ duration_sec: 2 }))
  })

  it('rejects adapter output above the bucket cap before upload and refunds the confirmed charge', async () => {
    mockStudioSynthesis.mockResolvedValue({
      audio: new ArrayBuffer(25 * 1_024 * 1_024 + 1),
      extension: 'wav',
      contentType: 'audio/wav',
      durationSec: 1,
      providerModel: READY_CLONE.dashscope_model,
    })
    const res = await POST(req(CLONE))
    expect(res.status).toBe(502)
    expect(mockUpload).not.toHaveBeenCalled()
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), CLONE.generationId, 'user-1', 1, 'provider')
    expect((await res.json()).error).toMatch(/too large/i)
  })

  it('happy path: charges, uploads, completes, returns a signed URL', async () => {
    const res = await POST(req(STOCK))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.audioUrl).toContain('https://signed.example')
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_amount: 1, p_dedupe_id: STOCK.generationId, p_related_id: null }))
    expect(mockRefund).not.toHaveBeenCalled()
  })

  // ENG-1983: a long MCP reading defers only the vendor call; checks, row and charge answer now.
  describe('deferSynthesis', () => {
    function deferred() {
      const queued: Array<() => Promise<void>> = []
      return { queued, deferSynthesis: (work: () => Promise<void>) => { queued.push(work) } }
    }

    it('returns a 402 to the caller and defers nothing', async () => {
      mockRpc.mockResolvedValue({ data: null, error: { message: 'Insufficient credits' } })
      const later = deferred()
      const res = await runPublisherVoicePost(req(STOCK), 'user-1', later)
      expect(res.status).toBe(402)
      expect(later.queued).toHaveLength(0)
      expect(mockStudioSynthesis).not.toHaveBeenCalled()
    })

    it('returns a 429 to the caller before charging and defers nothing', async () => {
      insertResult = { data: null, error: { code: 'P0001', message: 'Voice concurrency limit reached' } }
      const later = deferred()
      const res = await runPublisherVoicePost(req(STOCK), 'user-1', later)
      expect(res.status).toBe(429)
      expect(mockRpc).not.toHaveBeenCalled()
      expect(later.queued).toHaveLength(0)
    })

    it('charges now, answers 202, and only then runs the vendor call', async () => {
      const later = deferred()
      const res = await runPublisherVoicePost(req(STOCK), 'user-1', later)
      expect(res.status).toBe(202)
      const body = await res.json()
      expect(body.outcome).toBe('started')
      expect(body.generation.id).toBe(STOCK.generationId)
      expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({ p_dedupe_id: STOCK.generationId }))
      expect(mockStudioSynthesis).not.toHaveBeenCalled()
      expect(later.queued).toHaveLength(1)
      await later.queued[0]?.()
      expect(mockStudioSynthesis).toHaveBeenCalledTimes(1)
      expect(mockUpload).toHaveBeenCalled()
    })
  })

  // --- the finalize-UPDATE branch (previously unreachable in these mocks) ----
  it('a failed finalize UPDATE still refunds and removes the orphaned object', async () => {
    completeOverride = { data: null, error: { message: 'update rejected' } }
    const res = await POST(req(STOCK))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledOnce()
    // The audio landed but no row points at it — it must not be left behind.
    expect(mockRemove).toHaveBeenCalledWith([`user-1/${STOCK.generationId}.mp3`])
  })

  it('ENG-2487 — a finalize whose reply was lost but landed (the row reads completed) is delivered: kept, not deleted, not refunded', async () => {
    completeOverride = { data: null, error: { message: 'connection reset' } }
    statusLookupResult = { data: { status: 'completed', credits_refunded: false }, error: null }
    const res = await POST(req(STOCK))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.generation).toMatchObject({ status: 'completed' })
    expect(body.audioUrl).toBe('https://signed.example/a.mp3')
    expect(mockRefund).not.toHaveBeenCalled()
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
  })

  it('ENG-2487 — a failure whose usage the stranded sweep already returned says it was returned', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    statusLookupResult = { data: { status: 'failed', credits_refunded: true }, error: null }
    mockRefund.mockResolvedValue(false) // the -1 sentinel: already refunded
    const body = await (await POST(req(STOCK))).json()
    expect(body.refunded).toBe(true)
    expect(body.error).toMatch(/has been returned/i)
  })

  // --- refund honesty -------------------------------------------------------
  it('does NOT claim credits were refunded when the refund failed', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    mockRefund.mockResolvedValue(false)
    const res = await POST(req(STOCK))
    const body = await res.json()
    expect(body.refunded).toBe(false)
    expect(body.error).not.toMatch(/has been returned/i)
    expect(body.error).toMatch(/could not return your usage/i)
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
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    mockRefund.mockResolvedValue(true)
    const body = await (await POST(req(STOCK))).json()
    expect(body.refunded).toBe(true)
    expect(body.error).toMatch(/has been returned/i)
  })

  // --- ENG-1644: a reading someone cancelled ------------------------------
  it('a reading cancelled before it started answers cancelled (its cancel refunded it) and is never made', async () => {
    claimOverride = { data: null, error: null }
    statusLookupResult = { data: { status: 'cancelled', credits_refunded: true }, error: null }
    const body = await (await POST(req(STOCK))).json()
    expect(mockStudioSynthesis).not.toHaveBeenCalled()
    expect(mockRefund).not.toHaveBeenCalled()
    expect(body).toMatchObject({ refunded: true })
    expect(body.error).toMatch(/usage was returned/)
  })

  it('a reading stopped while it was being made is refunded by this request (the cancel left it the usage)', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    statusLookupResult = { data: { status: 'cancelled', credits_refunded: false }, error: null }
    mockRefund.mockResolvedValue(true)
    const body = await (await POST(req(STOCK))).json()
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), STOCK.generationId, 'user-1', 1, 'cancelled while being made')
    expect(body).toMatchObject({ refunded: true })
    // The row stays cancelled: it is never rewritten as failed.
    expect(mockUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }))
  })

  it('a stopped reading whose refund did not land never claims the usage came back', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500)'))
    statusLookupResult = { data: { status: 'cancelled', credits_refunded: false }, error: null }
    mockRefund.mockResolvedValue(false)
    const body = await (await POST(req(STOCK))).json()
    expect(body.refunded).toBe(false)
    expect(body.error).toMatch(/could not return your usage/)
  })

  // --- classifyError timeout branch ----------------------------------------
  it('classifies a synthesis timeout as timeout, not provider', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] [ilmu-timeout] ILMU synthesis timed out.'))
    const res = await POST(req(STOCK))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), STOCK.generationId, 'user-1', 1, 'timeout')
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'timeout' }))
  })

  it('classifies the out-of-budget refusal as timeout too', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] [ilmu-timeout] ILMU synthesis ran out of time before it could finish.'))
    await POST(req(STOCK))
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'timeout' }))
  })

  it('maps a clone adapter deadline error to a controlled timeout and refunds', async () => {
    mockStudioSynthesis.mockRejectedValue(new StudioVoiceSynthesisError('TIMEOUT'))
    const res = await POST(req(CLONE))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), CLONE.generationId, 'user-1', 1, 'timeout')
    expect((await res.json()).error).toMatch(/too long|timed out/i)
  })

  it('maps a clone adapter output-limit error to a controlled message and refunds', async () => {
    mockStudioSynthesis.mockRejectedValue(new StudioVoiceSynthesisError('OUTPUT_LIMIT'))
    const res = await POST(req(CLONE))
    expect(res.status).toBe(502)
    expect(mockRefund).toHaveBeenCalledWith(expect.anything(), CLONE.generationId, 'user-1', 1, 'provider')
    expect((await res.json()).error).toMatch(/too large/i)
  })

  it('classifies the trusted DashScope timeout tag without exposing or logging raw provider detail', async () => {
    mockStudioSynthesis.mockRejectedValue(
      new Error('[dashscope-timeout] provider-voice-secret internal shard ds-9'),
    )
    const res = await POST(req(CLONE))
    const body = await res.json()
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'timeout' }))
    expect(body.error).not.toMatch(/provider-voice-secret|ds-9|dashscope/i)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(
      /provider-voice-secret|ds-9|dashscope/i,
    )
  })

  // Classification reads our own tag, so vendor prose cannot steer it.
  it('a provider error merely mentioning "timeout" is NOT classified as timeout', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (400): unsupported timeout parameter'))
    await POST(req(STOCK))
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ error_code: 'provider' }))
  })

  // --- the provider gets a deadline, not a fresh per-attempt timeout --------
  it('passes a deadline to the provider so retries cannot outlive the route', async () => {
    await POST(req(STOCK))
    const deadlineMs = mockStudioSynthesis.mock.calls[0][2] as number
    expect(deadlineMs).toBeGreaterThan(Date.now())
    // Must leave headroom under the route's own 300s ceiling for the refund.
    expect(deadlineMs - Date.now()).toBeLessThan(300_000)
  })

  // --- no provider internals reach the browser ------------------------------
  it('does not echo the upstream provider message to the user', async () => {
    mockStudioSynthesis.mockRejectedValue(new Error('[non-retryable] ILMU API error (500): internal shard xyz-9 unavailable'))
    const body = await (await POST(req(STOCK))).json()
    expect(body.error).not.toMatch(/shard|xyz-9|ILMU/i)
  })



  /**
   * ENG-481 PR 2 — Brand Setup lets any teammate hear a CLIENT's cloned voice read a line, so the
   * clone fence cannot be its creator alone. These pin both directions, plus who pays.
   */
  describe('POST /api/ai-voice — a clone owned by a client workspace', () => {
    const COLLEAGUE = 'colleague-9'
    const WORKSPACE = 'workspace-7'

    beforeEach(() => {
      ownedCloneResult = {
        data: { ...READY_CLONE, publisher_id: COLLEAGUE, client_workspace_id: WORKSPACE },
        error: null,
      }
      mockResolveWorkspaceActor.mockResolvedValue({ ok: true })
    })

    it('lets a teammate synthesise with it, authorized against the workspace that owns it', async () => {
      const res = await POST(req(CLONE))
      expect(res.status).toBe(200)
      expect(mockResolveWorkspaceActor).toHaveBeenCalledWith(WORKSPACE, 'user-1')
    })

    it('charges the CALLER, not the person who recorded the voice', async () => {
      await POST(req(CLONE))
      const deduct = mockRpc.mock.calls.find(([name]) => name === 'deduct_credits')
      expect(deduct?.[1]).toMatchObject({ p_publisher_id: 'user-1' })
    })

    it('refuses someone who cannot reach the workspace, before any charge', async () => {
      mockResolveWorkspaceActor.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
      const res = await POST(req(CLONE))
      // 404 rather than 403: distinguishing them confirms the id exists.
      expect(res.status).toBe(404)
      expect(inserted).toEqual([])
      expect(mockRpc).not.toHaveBeenCalled()
    })

    it('never consults a workspace for a personal clone that has none', async () => {
      ownedCloneResult = { data: { ...READY_CLONE, publisher_id: 'someone-else', client_workspace_id: null }, error: null }
      const res = await POST(req(CLONE))
      expect(res.status).toBe(404)
      expect(mockResolveWorkspaceActor).not.toHaveBeenCalled()
      expect(mockRpc).not.toHaveBeenCalled()
    })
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
  })

  it('500 when the history query fails, rather than reporting an empty library', async () => {
    historyResult = { data: null, error: { message: 'query blew up' } }
    const res = await GET()
    expect(res.status).toBe(500)
  })

  it('includes failed rows so an open studio can release their active slots', async () => {
    historyResult = { data: [{ id: 'failed-voice', status: 'failed', storage_path: null }], error: null }
    const body = await (await GET()).json()
    expect(body.generations).toEqual([expect.objectContaining({ id: 'failed-voice', status: 'failed' })])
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
    expect(body.generations.find((g: { id: string }) => g.id === 'a').audio_format).toBe('mp3')
    expect(body.generations.every((g: Record<string, unknown>) => !('storage_path' in g))).toBe(true)
    expect(JSON.stringify(body)).not.toContain('user-1/a.mp3')
    // A row with no object must not inherit a neighbour's URL.
    expect(body.generations.find((g: { id: string }) => g.id === 'c').audioUrl).toBeNull()
    expect(mockCreateSignedUrls).toHaveBeenCalledWith(['user-1/a.mp3', 'user-1/b.mp3'], expect.any(Number))
  })
})
