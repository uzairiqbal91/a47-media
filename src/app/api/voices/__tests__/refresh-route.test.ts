import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))

const CLONE_ID = '123e4567-e89b-12d3-a456-426614174000'
const USER_ID = '11111111-1111-1111-1111-111111111111'

const mockGetUser = vi.fn()
const mockQueryProvider = vi.fn()
const mockDeleteQwenAudio = vi.fn()
const mockDeleteLegacy = vi.fn()
const mockCommit = vi.fn()
const mockRelease = vi.fn()
const mockClaimRejection = vi.fn()
const mockCompleteRejection = vi.fn()
const mockDeleteSample = vi.fn()
const mockReportOps = vi.fn()
const queryLog: Array<{ operation: string; filters: Array<[string, unknown]> }> = []
let row: Record<string, unknown> | null
let rejectionClaim: { token: string; claimedAt: string } | null

function cloneRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CLONE_ID,
    publisher_id: USER_ID,
    name: 'Maya',
    preferred_name: 'a47baLOwTU',
    provider_adapter: 'qwen_audio',
    provider_status: 'deploying',
    dashscope_voice_id: 'qwen-provider-secret',
    dashscope_model: 'qwen-audio-3.0-tts-flash',
    ref_audio_path: `${USER_ID}/clones/${CLONE_ID}/original.mp3`,
    ref_audio_bucket: 'voice-clone-samples',
    sample_duration_seconds: 24,
    voice_clone_billing_id: '99999999-9999-4999-8999-999999999999',
    credits_charged: 0,
    credits_refunded: false,
    status: 'registering',
    error_code: null,
    error_message: 'provider_registration_succeeded',
    created_at: '2026-08-18T00:00:00.000Z',
    updated_at: '2026-08-18T00:00:00.000Z',
    ...overrides,
  }
}

class Query {
  private operation = 'select'
  private payload: Record<string, unknown> | null = null
  private filters: Array<[string, unknown]> = []

  select() { return this }
  update(payload: Record<string, unknown>) { this.operation = 'update'; this.payload = payload; return this }
  eq(column: string, value: unknown) { this.filters.push([column, value]); return this }
  is(column: string, value: unknown) { this.filters.push([column, value]); return this }
  maybeSingle() { return this.execute() }

  private execute() {
    queryLog.push({ operation: this.operation, filters: [...this.filters] })
    const matches = row && this.filters.every(([column, value]) => row?.[column] === value)
    if (!matches) return Promise.resolve({ data: null, error: null })
    if (this.operation === 'update' && this.payload) Object.assign(row!, this.payload)
    return Promise.resolve({ data: row, error: null })
  }
}

const serviceClient = {
  from: () => new Query(),
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (name === 'commit_voice_clone_charge') {
      mockCommit(args)
      if (row?.provider_status === 'ok') {
        Object.assign(row, { status: 'ready', credits_charged: 5, error_code: null, error_message: null })
        return { data: [{ outcome: 'charged', balance: 25 }], error: null }
      }
      return { data: null, error: { message: 'Provider acceptance is not durably recorded' } }
    }
    if (name === 'release_voice_clone_reservation') {
      mockRelease(args)
      Object.assign(row!, {
        status: 'failed', credits_charged: 0,
        error_code: args.p_error_code, error_message: args.p_error_message,
        ...(args.p_cleanup_complete ? { dashscope_voice_id: null, ref_audio_path: null } : {}),
      })
      return { data: [{ outcome: 'released', balance: 30 }], error: null }
    }
    if (name === 'claim_qwen_audio_voice_rejection') {
      mockClaimRejection(args)
      if (!row || row.status !== 'registering' || row.provider_status !== 'rejected') {
        return { data: [], error: null }
      }
      const cutoff = String(args.p_claim_stale_before)
      if (rejectionClaim && rejectionClaim.claimedAt >= cutoff) return { data: [], error: null }
      rejectionClaim = { token: crypto.randomUUID(), claimedAt: new Date().toISOString() }
      row.error_message = `qwen_audio_rejection_cleanup_claimed:${rejectionClaim.token}`
      return {
        data: [{
          id: row.id,
          publisher_id: row.publisher_id,
          dashscope_voice_id: row.dashscope_voice_id,
          ref_audio_path: row.ref_audio_path,
          ref_audio_bucket: row.ref_audio_bucket,
          claim_token: rejectionClaim.token,
        }],
        error: null,
      }
    }
    if (name === 'complete_qwen_audio_voice_rejection') {
      mockCompleteRejection(args)
      if (!row || !rejectionClaim || args.p_claim_token !== rejectionClaim.token) {
        return { data: null, error: { message: 'stale cleanup claim' } }
      }
      if (!args.p_cleanup_complete) {
        rejectionClaim.claimedAt = new Date().toISOString()
        return { data: [{ outcome: 'cleanup_retry', balance: 25 }], error: null }
      }
      rejectionClaim = null
      Object.assign(row, {
        status: 'failed', credits_charged: 0,
        error_code: 'validation', error_message: 'provider_rejected_sample',
        dashscope_voice_id: null, ref_audio_path: null,
      })
      return { data: [{ outcome: 'released', balance: 30 }], error: null }
    }
    return { data: null, error: { message: `unexpected rpc ${name}` } }
  },
  storage: {
    from: () => ({
      createSignedUrl: async (path: string, ttl: number) => ({
        data: { signedUrl: `https://preview.example/${path}?ttl=${ttl}` }, error: null,
      }),
    }),
  },
}

const mockResolveWorkspaceActor = vi.fn()
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: (...args: unknown[]) => mockResolveWorkspaceActor(...args),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => serviceClient,
}))
vi.mock('@/lib/ai/dashscope-qwen-audio-voice-clones', () => ({
  queryQwenAudioVoice: (...args: unknown[]) => mockQueryProvider(...args),
}))
vi.mock('@/lib/ai/dashscope-tts', () => ({
  getDashScopeVoiceCloneAdapter: (adapter: string) => ({
    deleteVoice: adapter === 'qwen_audio' ? mockDeleteQwenAudio : mockDeleteLegacy,
  }),
  isDashScopeVoiceNotFound: (error: unknown) => (error as { code?: string })?.code === 'VOICE_NOT_FOUND',
}))
vi.mock('@/lib/ai/voice-clone-storage', () => ({
  PRIVATE_VOICE_CLONE_BUCKET: 'voice-clone-samples',
  deleteVoiceCloneSample: (...args: unknown[]) => mockDeleteSample(...args),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...args: unknown[]) => mockReportOps(...args),
}))

import { POST } from '../[id]/refresh/route'

function refresh() {
  return POST(new Request(`https://example.test/api/voices/${CLONE_ID}/refresh`, { method: 'POST' }), {
    params: Promise.resolve({ id: CLONE_ID }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  queryLog.length = 0
  row = cloneRow()
  rejectionClaim = null
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mockQueryProvider.mockResolvedValue({ status: 'deploying', requestId: 'provider-request-secret' })
  mockDeleteQwenAudio.mockResolvedValue('delete-request-secret')
  mockDeleteLegacy.mockResolvedValue('legacy-delete-request')
  mockDeleteSample.mockResolvedValue(undefined)
  mockReportOps.mockResolvedValue(true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/voices/[id]/refresh', () => {
  it('authenticates before touching service-owned clone state', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })

    const response = await refresh()

    expect(response.status).toBe(401)
    expect(queryLog).toHaveLength(0)
    expect(mockQueryProvider).not.toHaveBeenCalled()
  })

  it("cannot refresh another publisher's personal clone", async () => {
    // ENG-481 PR 2 moved the OWNERSHIP arm out of the query so a CLIENT's clone can be advanced by
    // any teammate; the query now fences on id alone. A clone with no workspace is still personal,
    // and this must stay refused.
    row = cloneRow({ publisher_id: '22222222-2222-2222-2222-222222222222', client_workspace_id: null })

    const response = await refresh()

    expect(response.status).toBe(404)
    expect(mockQueryProvider).not.toHaveBeenCalled()
    expect(queryLog[0].filters).toEqual(expect.arrayContaining([
      ['id', CLONE_ID],
    ]))
  })

  it('keeps DEPLOYING registration and its reservation pending', async () => {
    const response = await refresh()

    expect(response.status).toBe(200)
    expect(row).toMatchObject({ status: 'registering', provider_status: 'deploying', credits_charged: 0 })
    expect(mockCommit).not.toHaveBeenCalled()
    expect(mockRelease).not.toHaveBeenCalled()
    expect(mockDeleteQwenAudio).not.toHaveBeenCalled()
    const bodyText = JSON.stringify(await response.json())
    expect(bodyText).not.toMatch(/qwen-provider-secret|provider-request-secret|ref_audio_path|preferred_name/)
  })

  it('persists OK before committing and never creates a second debit on replay', async () => {
    mockQueryProvider.mockResolvedValueOnce({ status: 'ok', requestId: 'provider-request-secret' })

    const first = await refresh()
    const second = await refresh()

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(row).toMatchObject({ status: 'ready', provider_status: 'ok', credits_charged: 5 })
    expect(mockQueryProvider).toHaveBeenCalledOnce()
    expect(mockCommit).toHaveBeenCalledOnce()
    expect(mockRelease).not.toHaveBeenCalled()
    expect((await second.json()).voice).toMatchObject({ status: 'ready', creditsCharged: 5 })
  })

  it('releases a confirmed rejection once after Qwen-Audio and sample cleanup', async () => {
    mockQueryProvider.mockResolvedValueOnce({ status: 'rejected', requestId: 'provider-request-secret' })

    const first = await refresh()
    const second = await refresh()

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(mockDeleteQwenAudio).toHaveBeenCalledOnce()
    expect(mockDeleteLegacy).not.toHaveBeenCalled()
    expect(mockDeleteSample).toHaveBeenCalledOnce()
    expect(mockClaimRejection).toHaveBeenCalledOnce()
    expect(mockCompleteRejection).toHaveBeenCalledOnce()
    expect(mockCompleteRejection).toHaveBeenCalledWith(expect.objectContaining({ p_cleanup_complete: true }))
    expect(mockRelease).not.toHaveBeenCalled()
    expect(row).toMatchObject({ status: 'failed', provider_status: 'rejected', credits_charged: 0 })
  })

  it('releases a confirmed missing voice without trying to delete it again', async () => {
    mockQueryProvider.mockRejectedValueOnce(Object.assign(new Error('provider payload secret'), {
      code: 'VOICE_NOT_FOUND',
    }))

    const response = await refresh()

    expect(response.status).toBe(200)
    expect(mockDeleteQwenAudio).not.toHaveBeenCalled()
    expect(mockDeleteSample).toHaveBeenCalledOnce()
    expect(mockCompleteRejection).toHaveBeenCalledWith(expect.objectContaining({ p_cleanup_complete: true }))
    expect(mockRelease).not.toHaveBeenCalled()
  })

  it('leases rejected cleanup so concurrent refreshes cannot duplicate provider or sample deletion', async () => {
    row = cloneRow({ provider_status: 'rejected' })
    let cleanupStarted!: () => void
    let finishCleanup!: () => void
    const started = new Promise<void>((resolve) => { cleanupStarted = resolve })
    const finish = new Promise<void>((resolve) => { finishCleanup = resolve })
    mockDeleteQwenAudio.mockImplementationOnce(async () => {
      cleanupStarted()
      await finish
    })

    const winner = refresh()
    await started
    const loser = await refresh()
    finishCleanup()
    const settled = await winner

    expect(loser.status).toBe(200)
    expect(settled.status).toBe(200)
    expect(mockDeleteQwenAudio).toHaveBeenCalledOnce()
    expect(mockDeleteSample).toHaveBeenCalledOnce()
    expect(mockCompleteRejection).toHaveBeenCalledOnce()
    expect(mockCompleteRejection).toHaveBeenCalledWith(expect.objectContaining({ p_cleanup_complete: true }))
  })

  it('keeps the reservation and a durable retry claim when rejected cleanup fails', async () => {
    row = cloneRow({ provider_status: 'rejected' })
    mockDeleteSample.mockRejectedValueOnce(new Error('private sample path secret'))

    const response = await refresh()

    expect(response.status).toBe(502)
    expect(row).toMatchObject({ status: 'registering', provider_status: 'rejected', credits_charged: 0 })
    expect(mockRelease).not.toHaveBeenCalled()
    expect(mockCompleteRejection).toHaveBeenCalledWith(expect.objectContaining({ p_cleanup_complete: false }))
    expect(mockReportOps).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'voice_clone_cleanup_failure',
      dedupeKey: CLONE_ID,
    }))
    expect(JSON.stringify(mockReportOps.mock.calls)).not.toMatch(/private sample path secret|qwen-provider-secret/)
  })

  it('keeps unknown and unavailable provider outcomes registering without settlement or cleanup', async () => {
    mockQueryProvider.mockResolvedValueOnce({ status: 'unknown', requestId: 'provider-response-secret' })
    const unknown = await refresh()
    row = cloneRow()
    mockQueryProvider.mockRejectedValueOnce(new Error('network response body secret'))
    const unavailable = await refresh()

    expect(unknown.status).toBe(200)
    expect(unavailable.status).toBe(502)
    expect(mockCommit).not.toHaveBeenCalled()
    expect(mockRelease).not.toHaveBeenCalled()
    expect(mockDeleteQwenAudio).not.toHaveBeenCalled()
    expect(mockDeleteSample).not.toHaveBeenCalled()
    expect(row).toMatchObject({ status: 'registering', credits_charged: 0 })
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/network response body secret|qwen-provider-secret/)
  })

  it('does not query or settle a legacy clone', async () => {
    row = cloneRow({ provider_adapter: 'qwen_tts_legacy', provider_status: null })

    const response = await refresh()

    expect(response.status).toBe(409)
    expect(mockQueryProvider).not.toHaveBeenCalled()
    expect(mockCommit).not.toHaveBeenCalled()
    expect(mockRelease).not.toHaveBeenCalled()
  })
})


/**
 * ENG-481 PR 2 — a `qwen_audio` clone only leaves `registering` when this route is asked, and a
 * CLIENT's voice is recorded by whichever staff member was on the call. If only they could ask,
 * everyone else would watch it spin.
 */
describe('POST /api/voices/[id]/refresh — a clone owned by a client workspace', () => {
  const WORKSPACE = '33333333-3333-3333-3333-333333333333'
  const COLLEAGUE = '22222222-2222-2222-2222-222222222222'

  it('lets a teammate advance it, authorized against the workspace', async () => {
    row = cloneRow({ publisher_id: COLLEAGUE, client_workspace_id: WORKSPACE })
    mockResolveWorkspaceActor.mockResolvedValue({ ok: true })

    const response = await refresh()

    expect(response.status).not.toBe(404)
    expect(mockResolveWorkspaceActor).toHaveBeenCalledWith(WORKSPACE, USER_ID)
  })

  it('refuses someone who cannot reach that workspace', async () => {
    row = cloneRow({ publisher_id: COLLEAGUE, client_workspace_id: WORKSPACE })
    mockResolveWorkspaceActor.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })

    const response = await refresh()

    expect(response.status).toBe(404)
    expect(mockQueryProvider).not.toHaveBeenCalled()
  })
})
