import { beforeEach, describe, expect, it, vi } from 'vitest'

const CLONE_ID = '123e4567-e89b-12d3-a456-426614174000'
const USER_ID = '11111111-1111-1111-1111-111111111111'

const mockGetUser = vi.fn()
const mockRpc = vi.fn()
const mockDeduct = vi.fn()
const mockRegister = vi.fn()
const mockDeleteProvider = vi.fn()
const mockRefundClone = vi.fn()
const mockReportFailure = vi.fn()
const mockOpsAlert = vi.fn()
const queryLog: Array<{ table: string; operation: string; filters: Array<[string, unknown]> }> = []
const rows = new Map<string, Record<string, unknown>>()
const objects = new Map<string, Uint8Array>()
const signedPaths: string[] = []
let signError = false
let removeError = false
let failReadyUpdate = false
let failFailedUpdate = false
let failProviderCoordinateUpdate = false
let pauseFirstInsert = false
let firstInsertPaused = false
let notifyInsertPaused: (() => void) | null = null
let releaseInsert: (() => void) | null = null
let notifyExistingSelect: (() => void) | null = null
let providerClaimBarrier = false
let providerClaimWaiters: Array<() => void> = []
let sampleClaimBarrier = false
let sampleClaimWaiters: Array<() => void> = []
let creditProof: Record<string, unknown> | null = null
let creditProofError: { message: string } | null = null
let deductResult: { data: number | null; error: { message: string } | null } = { data: 25, error: null }

function cloneRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CLONE_ID,
    publisher_id: USER_ID,
    name: 'Maya',
    preferred_name: 'a47_baLOwTUr4thA',
    dashscope_voice_id: null,
    dashscope_model: 'qwen3-tts-vc-2026-01-22',
    ref_audio_path: null,
    ref_text: null,
    sample_duration_seconds: 24,
    credits_charged: 0,
    credits_refunded: false,
    status: 'registering',
    error_code: null,
    error_message: null,
    created_at: '2026-08-18T00:00:00.000Z',
    updated_at: '2026-08-18T00:00:00.000Z',
    ...overrides,
  }
}

class Query {
  private operation = 'select'
  private payload: Record<string, unknown> | null = null
  private filters: Array<[string, unknown]> = []

  constructor(private table: string) {}
  select() { return this }
  order() { return this }
  limit() { return this }
  eq(column: string, value: unknown) { this.filters.push([column, value]); return this }
  is(column: string, value: unknown) { this.filters.push([column, value]); return this }
  insert(payload: Record<string, unknown>) { this.operation = 'insert'; this.payload = payload; return this }
  update(payload: Record<string, unknown>) { this.operation = 'update'; this.payload = payload; return this }
  delete() { this.operation = 'delete'; return this }
  maybeSingle() { return this.execute(true) }
  single() { return this.execute(true) }
  then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
    return this.execute(false).then(resolve, reject)
  }

  private matches(row: Record<string, unknown>) {
    return this.filters.every(([column, value]) => row[column] === value)
  }

  private async execute(single: boolean) {
    queryLog.push({ table: this.table, operation: this.operation, filters: [...this.filters] })
    if (this.table === 'credit_transactions') {
      return { data: creditProof, error: creditProofError }
    }
    if (this.table !== 'cloned_voices') return { data: single ? null : [], error: null }

    if (this.operation === 'insert') {
      const id = String(this.payload?.id)
      if (rows.has(id)) return { data: null, error: { code: '23505', message: 'duplicate key' } }
      const row = cloneRow(this.payload ?? {})
      rows.set(id, row)
      if (pauseFirstInsert && !firstInsertPaused) {
        firstInsertPaused = true
        notifyInsertPaused?.()
        await new Promise<void>((resolve) => { releaseInsert = resolve })
      }
      return { data: row, error: null }
    }

    const found = [...rows.values()].filter((row) => this.matches(row))
    if (this.operation === 'update') {
      if (providerClaimBarrier && this.payload?.error_message === 'provider_registration_started') {
        await new Promise<void>((resolve) => {
          providerClaimWaiters.push(resolve)
          if (providerClaimWaiters.length === 2) {
            for (const waiter of providerClaimWaiters) waiter()
          }
        })
      }
      if (this.payload?.status === 'ready' && failReadyUpdate) {
        return { data: null, error: { message: 'finalize unavailable' } }
      }
      if (this.payload?.status === 'failed' && failFailedUpdate) {
        return { data: null, error: { message: 'failure transition unavailable' } }
      }
      if (this.payload?.error_message === 'provider_registration_succeeded' && failProviderCoordinateUpdate) {
        return { data: null, error: { message: 'provider coordinates unavailable' } }
      }
      for (const row of found) Object.assign(row, this.payload)
      return { data: single ? (found[0] ?? null) : found, error: null }
    }
    if (this.operation === 'delete') {
      for (const row of found) rows.delete(String(row.id))
      return { data: null, error: null }
    }
    if (found.length > 0) notifyExistingSelect?.()
    return { data: single ? (found[0] ?? null) : found, error: null }
  }
}

const serviceClient = {
  from: (table: string) => new Query(table),
  rpc: (...args: unknown[]) => mockRpc(...args),
  storage: {
    from: (bucket: string) => ({
      upload: async (path: string, bytes: Buffer, options?: { upsert?: boolean }) => {
        if (objects.has(`${bucket}/${path}`) && options?.upsert === false) {
          return { error: { statusCode: 409, message: 'object already exists' } }
        }
        objects.set(`${bucket}/${path}`, new Uint8Array(bytes))
        return { error: null }
      },
      remove: async (paths: string[]) => {
        if (removeError) return { data: null, error: { message: 'storage unavailable' } }
        for (const path of paths) objects.delete(`${bucket}/${path}`)
        return { data: paths, error: null }
      },
      createSignedUrl: async (path: string, ttl: number) => signError
        ? { data: null, error: { message: `cannot sign ${path}` } }
        : (signedPaths.push(path), { data: { signedUrl: `https://signed.example/${path}?ttl=${ttl}` }, error: null }),
    }),
  },
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/ai/dashscope-tts', () => ({
  registerVoiceClone: (...args: unknown[]) => mockRegister(...args),
  deleteDashScopeVoice: (...args: unknown[]) => mockDeleteProvider(...args),
  isDashScopeVoiceNotFound: (error: unknown) => (error as { code?: string })?.code === 'VOICE_NOT_FOUND',
}))
vi.mock('@/lib/credits/refund-clone-credits', () => ({
  refundCloneCredits: (...args: unknown[]) => mockRefundClone(...args),
}))
vi.mock('@/lib/ops/report-refund-failure', () => ({
  reportRefundFailure: (...args: unknown[]) => mockReportFailure(...args),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => mockOpsAlert(...args),
}))

import { GET, POST } from '../route'

function cloneRequest(options: {
  mimeType?: string
  cloneId?: string
  name?: string
  refText?: string
  size?: number
} = {}) {
  const form = new FormData()
  const bytes = new Uint8Array(options.size ?? 2_048)
  form.set('audio', new File([bytes], 'client-controlled.exe', { type: options.mimeType ?? 'audio/mpeg; codecs=mp3' }))
  form.set('clone_id', options.cloneId ?? CLONE_ID)
  form.set('name', options.name ?? ' Maya ')
  form.set('sample_duration_seconds', '24')
  if (options.refText !== undefined) form.set('ref_text', options.refText)
  return { formData: async () => form } as Request
}

beforeEach(() => {
  vi.clearAllMocks()
  rows.clear()
  objects.clear()
  signedPaths.length = 0
  queryLog.length = 0
  signError = false
  removeError = false
  failReadyUpdate = false
  failFailedUpdate = false
  failProviderCoordinateUpdate = false
  pauseFirstInsert = false
  firstInsertPaused = false
  notifyInsertPaused = null
  releaseInsert = null
  notifyExistingSelect = null
  providerClaimBarrier = false
  providerClaimWaiters = []
  sampleClaimBarrier = false
  sampleClaimWaiters = []
  creditProof = null
  creditProofError = null
  deductResult = { data: 25, error: null }
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mockRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'claim_voice_clone_sample_upload' || name === 'claim_or_reclaim_voice_clone_sample_upload') {
      if (sampleClaimBarrier) {
        await new Promise<void>((resolve) => {
          sampleClaimWaiters.push(resolve)
          if (sampleClaimWaiters.length === 2) for (const waiter of sampleClaimWaiters) waiter()
        })
      }
      const row = rows.get(String(args.p_clone_id))
      const staleClaim = row?.error_message === 'voice_clone_sample_upload_started'
        && typeof args.p_stale_before === 'string'
        && String(row.updated_at) < args.p_stale_before
      if (row && row.publisher_id === args.p_publisher_id
        && row.status === 'registering'
        && (row.error_message === 'voice_clone_creation_started' || staleClaim)
        && !row.ref_audio_path
        && !row.dashscope_voice_id) {
        row.error_message = 'voice_clone_sample_upload_started'
        row.updated_at = new Date().toISOString()
        return { data: true, error: null }
      }
      return { data: false, error: null }
    }
    if (name === 'claim_voice_clone_provider_attempt') {
      if (providerClaimBarrier) {
        await new Promise<void>((resolve) => {
          providerClaimWaiters.push(resolve)
          if (providerClaimWaiters.length === 2) {
            for (const waiter of providerClaimWaiters) waiter()
          }
        })
      }
      const row = rows.get(String(args.p_clone_id))
      if (row && row.publisher_id === args.p_publisher_id
        && row.status === 'registering'
        && row.error_message === 'voice_clone_creation_started'
        && row.ref_audio_path
        && !row.dashscope_voice_id) {
        row.error_message = 'provider_registration_started'
        return { data: true, error: null }
      }
      return { data: false, error: null }
    }
    if (name === 'deduct_credits') mockDeduct(args)
    return deductResult
  })
  mockRegister.mockResolvedValue({ voiceId: 'provider-voice-1', targetModel: 'clone-model', requestId: 'req-1' })
  mockDeleteProvider.mockResolvedValue('delete-request')
  mockRefundClone.mockImplementation(async (_client, cloneId: string) => {
    const row = rows.get(cloneId)
    if (row?.status !== 'failed') return 'failed'
    row.credits_refunded = true
    return 'refunded'
  })
  mockReportFailure.mockResolvedValue(undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/voices', () => {
  it('returns 401 without touching service-owned clone state', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    const response = await POST(cloneRequest())
    expect(response.status).toBe(401)
    expect(rows.size).toBe(0)
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it.each([
    ['audio/ogg', 400],
    ['audio/mpeg', 200],
  ])('validates %s before deducting', async (mime, expectedStatus) => {
    const response = await POST(cloneRequest({ mimeType: mime }))
    expect(response.status).toBe(expectedStatus)
    if (expectedStatus === 400) {
      expect(rows.size).toBe(0)
      expect(mockRpc).not.toHaveBeenCalled()
    }
  })

  it.each([
    [{ cloneId: 'not-a-uuid' }, 'clone id'],
    [{ name: ' ' }, 'name'],
    [{ name: 'x'.repeat(101) }, 'name'],
    [{ refText: 'x'.repeat(5_001) }, 'transcript'],
    [{ size: 10 * 1024 * 1024 + 1 }, '10MB'],
  ])('rejects invalid input before storage, provider, or billing: %s', async (input, copy) => {
    const response = await POST(cloneRequest(input))
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatch(new RegExp(copy, 'i'))
    expect(objects.size).toBe(0)
    expect(mockRegister).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('derives the provider name, server-owned extension, and deducts exactly five credits after provider acceptance', async () => {
    const response = await POST(cloneRequest())
    expect(response.status).toBe(200)
    const stored = rows.get(CLONE_ID)
    expect(stored).toMatchObject({
      id: CLONE_ID,
      publisher_id: USER_ID,
      preferred_name: 'a47_baLOwTUr4thA',
      credits_charged: 5,
      status: 'ready',
      ref_audio_path: `${USER_ID}/clones/${CLONE_ID}/original.mp3`,
    })
    expect(objects.has(`voice-clone-samples/${USER_ID}/clones/${CLONE_ID}/original.mp3`)).toBe(true)
    expect(mockRegister).toHaveBeenCalledBefore(mockDeduct)
    expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({
      p_amount: 5,
      p_dedupe_id: CLONE_ID,
      p_related_id: null,
    }))
    expect((await response.json()).voice).toMatchObject({ status: 'ready', creditsCharged: 5, creditsRefunded: false })
  })

  it('provider-rejected audio is cleaned up and never charged', async () => {
    mockRegister.mockRejectedValue(Object.assign(new Error('provider rejected corrupt audio: request xyz'), { code: 'VALIDATION' }))
    const response = await POST(cloneRequest())
    expect(response.status).toBe(422)
    expect(mockDeduct).not.toHaveBeenCalled()
    expect(objects.size).toBe(0)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'failed', error_code: 'validation', credits_charged: 0 })
    const body = await response.json()
    expect(body.voice).toMatchObject({ status: 'failed', creditsCharged: 0, creditsRefunded: false })
    expect(JSON.stringify(body)).not.toContain('request xyz')
  })

  it('alerts reconciliation when enrollment times out with an unknown provider outcome', async () => {
    mockRegister.mockRejectedValue(Object.assign(new Error('enrollment reply was lost'), { code: 'TIMEOUT' }))
    const response = await POST(cloneRequest())
    expect(response.status).toBe(502)
    expect(mockDeduct).not.toHaveBeenCalled()
    expect(mockOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'voice_clone_provider_reconciliation',
      dedupeKey: 'a47_baLOwTUr4thA',
    }))
  })

  it('retains resources and emits an actionable preferred-name alert when provider coordinates cannot be persisted', async () => {
    failProviderCoordinateUpdate = true
    failFailedUpdate = true
    const response = await POST(cloneRequest())
    expect(response.status).toBe(502)
    expect(mockDeleteProvider).not.toHaveBeenCalled()
    expect(objects.size).toBe(1)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'registering', error_message: 'provider_registration_started' })
    expect(mockOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'voice_clone_provider_reconciliation',
      dedupeKey: 'a47_baLOwTUr4thA',
      context: expect.objectContaining({
        preferredName: 'a47_baLOwTUr4thA',
        action: expect.stringMatching(/DashScope/),
        runbook: 'docs/runbooks/voice-clone-provider-reconciliation.md',
      }),
    }))
  })

  it('insufficient credit after acceptance removes provider and sample without refunding', async () => {
    deductResult = { data: null, error: { message: 'Insufficient credits' } }
    const response = await POST(cloneRequest())
    expect(response.status).toBe(402)
    const body = await response.json()
    expect(body).toMatchObject({ required: 5 })
    expect(mockDeleteProvider).toHaveBeenCalledWith('provider-voice-1')
    expect(objects.size).toBe(0)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'failed', credits_charged: 0 })
    expect(body.voice).toMatchObject({ status: 'failed', creditsCharged: 0, creditsRefunded: false })
    expect(mockRefundClone).not.toHaveBeenCalled()
  })

  it('preserves a safe insufficient-credit code when the same clone ID is replayed', async () => {
    deductResult = { data: null, error: { message: 'Insufficient credits' } }

    const first = await POST(cloneRequest())
    const second = await POST(cloneRequest())
    const firstBody = await first.json()
    const secondBody = await second.json()

    expect(first.status).toBe(402)
    expect(second.status).toBe(200)
    expect(firstBody.voice).toMatchObject({ status: 'failed', errorCode: 'insufficient_credits' })
    expect(secondBody.voice).toMatchObject({ status: 'failed', errorCode: 'insufficient_credits' })
    expect(JSON.stringify(secondBody)).not.toMatch(/provider-secret|Insufficient credits/)
    expect(mockRegister).toHaveBeenCalledOnce()
    expect(mockDeduct).toHaveBeenCalledOnce()
  })

  it('does not remove provider or storage when the insufficient-credit failure transition cannot be persisted', async () => {
    deductResult = { data: null, error: { message: 'Insufficient credits' } }
    failFailedUpdate = true
    const response = await POST(cloneRequest())
    expect(response.status).toBe(502)
    expect(mockDeleteProvider).not.toHaveBeenCalled()
    expect(objects.size).toBe(1)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'registering', credits_charged: 0 })
    expect(mockOpsAlert).toHaveBeenCalled()
  })

  it('keeps an indeterminate debit durable and never creates a second provider registration on retry', async () => {
    deductResult = { data: null, error: { message: 'network reply lost' } }
    const first = await POST(cloneRequest())
    expect(first.status).toBe(500)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'failed', error_code: 'credit_indeterminate' })
    expect(mockReportFailure).toHaveBeenCalled()

    const second = await POST(cloneRequest())
    expect(second.status).toBe(200)
    expect(mockRegister).toHaveBeenCalledTimes(1)
    expect(mockDeduct).toHaveBeenCalledTimes(1)
  })

  it('retains external resources when the indeterminate-debit transition cannot be persisted', async () => {
    deductResult = { data: null, error: { message: 'network reply lost' } }
    creditProofError = { message: 'ledger unavailable' }
    failFailedUpdate = true
    const response = await POST(cloneRequest())
    expect(response.status).toBe(502)
    expect(mockDeleteProvider).not.toHaveBeenCalled()
    expect(objects.size).toBe(1)
    expect(rows.get(CLONE_ID)?.status).toBe('registering')
    expect(mockReportFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ dedupeKey: CLONE_ID }))
    expect(mockReportFailure).toHaveBeenCalled()
  })

  it('continues to ready when transaction proof confirms an indeterminate debit landed', async () => {
    deductResult = { data: null, error: { message: 'network reply lost' } }
    creditProof = { amount: -5 }
    const response = await POST(cloneRequest())
    expect(response.status).toBe(200)
    expect(rows.get(CLONE_ID)?.status).toBe('ready')
    expect(mockDeleteProvider).not.toHaveBeenCalled()
  })

  it('refunds a confirmed debit when finalization fails', async () => {
    failReadyUpdate = true
    const response = await POST(cloneRequest())
    expect(response.status).toBe(502)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'failed', credits_charged: 5 })
    expect(mockRefundClone).toHaveBeenCalledWith(expect.anything(), CLONE_ID, USER_ID, 5, 'finalize')
    expect((await response.json()).voice).toMatchObject({ creditsCharged: 5, creditsRefunded: true })
  })

  it('refunds a confirmed debit and retains resources even when the failure transition also fails', async () => {
    failReadyUpdate = true
    failFailedUpdate = true
    const response = await POST(cloneRequest())
    expect(response.status).toBe(502)
    expect(mockRefundClone).toHaveBeenCalledWith(expect.anything(), CLONE_ID, USER_ID, 5, 'finalize')
    expect(mockDeleteProvider).not.toHaveBeenCalled()
    expect(objects.size).toBe(1)
    expect(rows.get(CLONE_ID)?.status).toBe('registering')
    expect(mockReportFailure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      dedupeKey: CLONE_ID,
      message: expect.stringMatching(/requires refund/),
    }))
  })

  it('alerts operations and retains cleanup coordinates when post-provider cleanup is partial', async () => {
    deductResult = { data: null, error: { message: 'Insufficient credits' } }
    removeError = true
    const response = await POST(cloneRequest())
    expect(response.status).toBe(402)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'failed', ref_audio_path: `${USER_ID}/clones/${CLONE_ID}/original.mp3` })
    expect(mockOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'voice_clone_cleanup_failure' }))
  })

  it('same owned ready clone is an idempotent success without another debit or provider registration', async () => {
    rows.set(CLONE_ID, cloneRow({ status: 'ready', dashscope_voice_id: 'provider-voice-1', credits_charged: 5 }))
    const response = await POST(cloneRequest())
    expect(response.status).toBe(200)
    expect(mockRegister).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('a clone-id collision fails without charging', async () => {
    rows.set(CLONE_ID, cloneRow({ publisher_id: '22222222-2222-2222-2222-222222222222' }))
    const response = await POST(cloneRequest())
    expect(response.status).toBe(409)
    expect(mockRegister).not.toHaveBeenCalled()
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('atomically claims a resumable same-id provider attempt under concurrent POSTs', async () => {
    const path = `${USER_ID}/clones/${CLONE_ID}/original.mp3`
    rows.set(CLONE_ID, cloneRow({ ref_audio_path: path, error_message: 'voice_clone_creation_started' }))
    objects.set(`voice-clone-samples/${path}`, new Uint8Array([1]))
    providerClaimBarrier = true

    const [first, second] = await Promise.all([POST(cloneRequest()), POST(cloneRequest())])

    expect([first.status, second.status]).toContain(200)
    expect(mockRegister).toHaveBeenCalledTimes(1)
    expect(rows.get(CLONE_ID)).toMatchObject({ status: 'ready', credits_charged: 5 })
  })

  it('resumes an owned registering clone that crashed before its sample upload', async () => {
    rows.set(CLONE_ID, cloneRow({ error_message: 'voice_clone_creation_started', ref_audio_path: null }))

    const response = await POST(cloneRequest())

    expect(response.status).toBe(200)
    expect(rows.get(CLONE_ID)).toMatchObject({
      status: 'ready',
      ref_audio_path: `${USER_ID}/clones/${CLONE_ID}/original.mp3`,
      credits_charged: 5,
    })
    expect(mockRegister).toHaveBeenCalledTimes(1)
    expect(mockDeduct).toHaveBeenCalledTimes(1)
  })

  it('atomically admits one overlapping retry to upload a missing sample', async () => {
    rows.set(CLONE_ID, cloneRow({ error_message: 'voice_clone_creation_started', ref_audio_path: null }))
    sampleClaimBarrier = true

    const [first, second] = await Promise.all([POST(cloneRequest()), POST(cloneRequest())])

    expect([first.status, second.status]).toContain(200)
    expect([first.status, second.status].filter((status) => status === 409 || status === 200)).toHaveLength(2)
    expect(mockRegister).toHaveBeenCalledTimes(1)
    expect(mockDeduct).toHaveBeenCalledTimes(1)
    expect(objects.size).toBe(1)
    expect(rows.get(CLONE_ID)?.status).toBe('ready')
  })

  it('keeps a fresh sample-upload claim in progress without uploading or enrolling', async () => {
    rows.set(CLONE_ID, cloneRow({
      error_message: 'voice_clone_sample_upload_started',
      ref_audio_path: null,
      updated_at: new Date().toISOString(),
    }))

    const response = await POST(cloneRequest())

    expect(response.status).toBe(409)
    expect(objects.size).toBe(0)
    expect(mockRegister).not.toHaveBeenCalled()
    expect(mockDeduct).not.toHaveBeenCalled()
  })

  it('atomically reclaims one stale post-claim crash and creates one provider voice', async () => {
    rows.set(CLONE_ID, cloneRow({
      error_message: 'voice_clone_sample_upload_started',
      ref_audio_path: null,
      updated_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    }))
    sampleClaimBarrier = true

    const [first, second] = await Promise.all([POST(cloneRequest()), POST(cloneRequest())])

    expect([first.status, second.status]).toContain(200)
    expect(mockRegister).toHaveBeenCalledTimes(1)
    expect(mockDeduct).toHaveBeenCalledTimes(1)
    expect(objects.size).toBe(1)
    expect(rows.get(CLONE_ID)?.status).toBe('ready')
  })

  it('never overwrites an existing object while resuming a missing-path clone', async () => {
    const path = `${USER_ID}/clones/${CLONE_ID}/original.mp3`
    rows.set(CLONE_ID, cloneRow({
      error_message: 'voice_clone_sample_upload_started',
      ref_audio_path: null,
      updated_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    }))
    objects.set(`voice-clone-samples/${path}`, new Uint8Array([9, 9, 9]))

    const response = await POST(cloneRequest())

    expect(response.status).toBe(502)
    expect([...objects.get(`voice-clone-samples/${path}`) ?? []]).toEqual([9, 9, 9])
    expect(rows.get(CLONE_ID)).toMatchObject({
      status: 'failed',
      credits_charged: 0,
      ref_audio_path: path,
    })
    expect(mockRegister).not.toHaveBeenCalled()
    expect(mockDeduct).not.toHaveBeenCalled()
    expect(mockOpsAlert).toHaveBeenCalled()
  })
})

describe('GET /api/voices', () => {
  it('uses an owned service read, maps safe fields, and signs private samples for one hour', async () => {
    rows.set(CLONE_ID, cloneRow({ status: 'ready', dashscope_voice_id: 'provider-secret', ref_audio_path: `${USER_ID}/sample.mp3` }))
    const response = await GET()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.voices[0]).toMatchObject({ id: CLONE_ID, sampleUrl: `https://signed.example/${USER_ID}/sample.mp3?ttl=3600` })
    expect(JSON.stringify(body)).not.toMatch(/provider-secret|preferred_name|ref_audio_path|ref_text/)
    expect(queryLog).toContainEqual(expect.objectContaining({
      table: 'cloned_voices',
      filters: expect.arrayContaining([['publisher_id', USER_ID]]),
    }))
  })

  it('does not leak a private object path when signing fails', async () => {
    rows.set(CLONE_ID, cloneRow({ status: 'ready', ref_audio_path: `${USER_ID}/private-secret.mp3` }))
    signError = true
    const body = await (await GET()).json()
    expect(body.voices[0].sampleUrl).toBeNull()
    expect(JSON.stringify(body)).not.toContain('private-secret.mp3')
  })

  it('refuses to sign a stored path outside the owned publisher prefix', async () => {
    rows.set(CLONE_ID, cloneRow({ status: 'ready', ref_audio_path: 'other-user/stolen.mp3' }))
    const body = await (await GET()).json()
    expect(body.voices[0].sampleUrl).toBeNull()
    expect(signedPaths).toHaveLength(0)
  })
})
