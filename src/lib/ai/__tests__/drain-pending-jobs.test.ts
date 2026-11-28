/**
 * Provider-scoped drain tests (ENG-205 U6 / KTD1).
 *
 * Pins: Kling's 5-slot ceiling is independent of BytePlus's, FIFO admission, the CAS claim,
 * the over-limit re-queue (charge held, no refund), moderation fail+refund, and Kling's
 * exclusion from the moderation-fallback chain (R16).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const { submitKlingJob, submitSeedanceJob, submitSeedance2Job, submitSeedance25DraftFinal, submitWanJob, submitHiggsfieldSeedanceFace, submitFalSeedanceFace, submitFalKlingJob, submitFalMinimaxH3Job, refundVideoCredits, attemptModerationFallback, withSeedanceRuntimeOptions, settlePendingLibraryOptions, reportOpsAlert } = vi.hoisted(() => ({
  reportOpsAlert: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ outcome: 'inserted' })),
  submitKlingJob: vi.fn<(...args: unknown[]) => Promise<string>>(),
  submitSeedanceJob: vi.fn(),
  submitSeedance2Job: vi.fn(),
  submitSeedance25DraftFinal: vi.fn<(...args: unknown[]) => Promise<string>>(),
  submitWanJob: vi.fn(),
  submitHiggsfieldSeedanceFace: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'hf-task-1'),
  submitFalSeedanceFace: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'fal-task-1'),
  submitFalKlingJob: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'fal-kling-task-1'),
  submitFalMinimaxH3Job: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'fal-h3-task-1'),
  refundVideoCredits: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  attemptModerationFallback: vi.fn<typeof import('@/lib/ai/moderation-fallback').attemptModerationFallback>(),
  withSeedanceRuntimeOptions: (options: Record<string, unknown>, publisherId: string, callbackUrl?: string) => ({
    ...options,
    safetyIdentifier: publisherId.replace(/-/g, '').slice(0, 64),
    ...(callbackUrl ? { callbackUrl } : {}),
  }),
  settlePendingLibraryOptions: vi.fn(async (...args: unknown[]): Promise<
    | { state: 'ready'; options: Record<string, unknown> }
    | { state: 'wait' }
    | { state: 'failed'; message: string }
  > => ({
    state: 'ready',
    options: (args[2] as Record<string, unknown>) ?? {},
  })),
}))

vi.mock('@/lib/ai/kling-video-provider', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/kling-video-provider')>()
  return { ...real, submitKlingJob }
})
vi.mock('@/lib/ai/ai-video-providers', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/ai-video-providers')>()
  return { ...real, submitSeedanceJob, submitSeedance2Job, submitSeedance25DraftFinal, withSeedanceRuntimeOptions }
})
vi.mock('@/lib/ai/dashscope-video-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/dashscope-video-provider')>()),
  submitWanJob,
}))
vi.mock('@/lib/ai/higgsfield-seedance-video', () => ({
  submitHiggsfieldSeedanceFace,
  higgsfieldCustomerCallbackUrl: (jobId: string) =>
    `https://app.test/api/webhook/higgsfield?job=${jobId}&token=abc&kind=video`,
}))
vi.mock('@/lib/ai/fal-seedance-video', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/fal-seedance-video')>()),
  submitFalSeedanceFace,
}))
vi.mock('@/lib/ai/fal-kling-video-provider', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/fal-kling-video-provider')>()
  return { ...real, submitFalKlingJob }
})
vi.mock('@/lib/ai/fal-minimax-h3-video', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/fal-minimax-h3-video')>()
  return { ...real, submitFalMinimaxH3Job }
})
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))
vi.mock('@/lib/ai/moderation-fallback', () => ({ attemptModerationFallback }))
vi.mock('@/lib/ai/byteplus-library', async () => ({
  carriedPortraitRelease: (await vi.importActual<typeof import('@/lib/ai/byteplus-library')>('@/lib/ai/byteplus-library')).carriedPortraitRelease,
  settlePendingLibraryOptions,
  existingPortraitAccount: vi.fn(async () => null),
  isBytePlusAssetUri: (url: string) => typeof url === 'string' && url.startsWith('asset://'),
  prepareStaffSeedanceReferences: vi.fn(async (_client: unknown, _publisherId: unknown, references: unknown[]) => ({
    references,
    pending: false,
    rejected: null,
  })),
  portraitAssetIds: (options: unknown) => {
    if (!options || typeof options !== 'object') return []
    const references = (options as { references?: unknown }).references
    if (!Array.isArray(references)) return []
    return references.flatMap(entry => {
      if (!entry || typeof entry !== 'object') return []
      const url = (entry as { url?: unknown }).url
      return typeof url === 'string' && url.startsWith('asset://') ? [url.slice('asset://'.length)] : []
    })
  },
}))
// The real portrait helpers run; a test can override one answer (ENG-1688).
vi.mock('@/lib/ai/seedance-face-portrait', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ai/seedance-face-portrait')>()
  return {
    ...real,
    registerDetectedFacePortraits: vi.fn(real.registerDetectedFacePortraits),
    uploadScannedPortraits: vi.fn(real.uploadScannedPortraits),
    retrySeedanceReferencesAsPortraits: vi.fn(real.retrySeedanceReferencesAsPortraits),
  }
})
vi.mock('@/lib/ai/byteplus-accounts', () => ({
  getAccountCounts: vi.fn(async () => new Map([[0, 0]])),
  getAccountCount: vi.fn(() => 1),
  portraitAccountCandidates: vi.fn(() => [0]),
  accountForSeedanceJob: vi.fn(() => 0),
  pickFillFirstAccount: vi.fn(() => 0),
  getKeyForAccount: vi.fn(() => 'bp-key'),
  getMaxGlobalConcurrent: vi.fn(() => 200),
}))

import { drainPendingJobs, recoverStuckGoogleJobs } from '@/lib/ai/drain-pending-jobs'
import { getKeyForAccount, pickFillFirstAccount } from '@/lib/ai/byteplus-accounts'
import { KlingApiError, KLING_OVER_LIMIT_MESSAGE } from '@/lib/ai/kling-video-provider'
import { HiggsfieldError } from '@/lib/studio/higgsfield-client'
import { SubmitOutcomeUnknownError } from '@/lib/ai/submit-indeterminate'
import { FalKlingApiError } from '@/lib/ai/fal-kling-video-provider'
import { registerDetectedFacePortraits, retrySeedanceReferencesAsPortraits, uploadScannedPortraits } from '@/lib/ai/seedance-face-portrait'

interface Scenario {
  /** Rows returned for the active-by-provider count (one entry per active row). */
  active?: Array<{ provider: string }>
  /** Active fal rows, split into H3 and Kling lanes by model. */
  falActive?: Array<{ model: string }>
  /** ENG-2374: row ids with no deduction on the ledger. Every other pending row is charged. */
  uncharged?: string[]
  /** ENG-2374: the ledger cannot be read. */
  ledgerError?: boolean
  /** Pending queue rows, oldest first. */
  pending?: Array<Record<string, unknown>>
  /** Running BytePlus Seedance rows for the face-slot count. */
  runningSeedance?: Array<{ provider: string; model: string; publisher_id: string }>
  publishers?: Array<{ id: string; is_staff: boolean }>
  /** Row ids whose CAS claim should LOSE (another drain already claimed them). */
  casLosers?: string[]
  /** Failure writes that lose because the row was cancelled first. */
  failWriteLosers?: string[]
  /** Overflow return finds the row already processing and refunds nothing. */
  overflowReturnLost?: boolean
  receipt?: { id: string; publisher_id: string; settings: unknown }
  /** ENG-2367: the recorded charge of the row's request, or an unreadable record. */
  charges?: Array<{ weekly_cents: number; extra_cents: number }> | 'error'
  /** Other generations that name the same request. */
  sharers?: Array<{ id: string }>
}

function makeClient(scenario: Scenario) {
  const updates: Array<{ payload: Record<string, unknown>; eqs: Record<string, unknown> }> = []
  const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = []
  const ors: string[] = []

  function builder(table: string) {
    const state = {
      verb: 'select' as 'select' | 'update',
      selectArg: '' as string,
      payload: null as Record<string, unknown> | null,
      eqs: {} as Record<string, unknown>,
      ins: {} as Record<string, unknown>,
      limitN: null as number | null,
      /** ENG-1688: the window's `portraitPoolRetryAt` cutoff, when one was asked for. */
      retryCutoff: null as string | null,
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {}
    const resolve = () => {
      if (state.verb === 'select') {
        if (table === 'credit_transactions') {
          if (scenario.ledgerError) return { data: null, error: { message: 'ledger down' } }
          const charged = (scenario.pending ?? []).filter(row => !(scenario.uncharged ?? []).includes(row.id as string))
          const requests = state.ins.media_request_id as string[] | undefined
          const ids = state.ins.dedupe_id as string[] | undefined
          return {
            data: requests
              ? charged.filter(row => requests.includes(row.media_request_id as string))
                .map(row => ({ publisher_id: row.publisher_id, media_request_id: row.media_request_id }))
              : charged.filter(row => ids?.includes(row.id as string))
                .map(row => ({ publisher_id: row.publisher_id, dedupe_id: row.id })),
            error: null,
          }
        }
        if (table === 'media_generation_requests' && Array.isArray(state.ins.id)) {
          return { data: scenario.receipt && state.ins.id.includes(scenario.receipt.id) ? [scenario.receipt] : [], error: null }
        }
        if (table === 'media_generation_requests') {
          const matches = scenario.receipt && Object.entries(state.eqs).every(
            ([column, value]) => scenario.receipt?.[column as 'id' | 'publisher_id'] === value,
          )
          return { data: matches ? { settings: scenario.receipt?.settings } : null, error: null }
        }
        if (table === 'ai_video_generations' && 'media_request_id' in state.eqs && state.verb === 'select') return { data: scenario.sharers ?? [], error: null }
        if (table === 'usage_charges') {
          return scenario.charges === 'error' ? { data: null, error: { message: 'down' } } : { data: scenario.charges ?? [], error: null }
        }
        if (table === 'publishers') return { data: scenario.publishers ?? [], error: null }
        if (state.selectArg === 'provider') return { data: scenario.active ?? [], error: null }
        if (state.selectArg === 'model' && state.eqs.provider === 'fal') {
          return { data: scenario.falActive ?? [], error: null }
        }
        if (state.selectArg.includes('publisher_id') && Array.isArray(state.ins.status)) {
          return { data: scenario.runningSeedance ?? [], error: null }
        }
        if (state.eqs.status === 'pending') {
          let rows = scenario.pending ?? []
          if (typeof state.eqs.provider === 'string') {
            rows = rows.filter(row => row.provider === state.eqs.provider)
          }
          if ('options->>previewMock' in state.eqs) {
            rows = rows.filter(row => (row.options as { previewMock?: unknown } | null)?.previewMock == null)
          }
          if ('options->>chargeHeldAt' in state.eqs) {
            rows = rows.filter(row => (row.options as { chargeHeldAt?: unknown } | null)?.chargeHeldAt == null)
          }
          if (state.retryCutoff) {
            const cutoff = state.retryCutoff
            rows = rows.filter(row => {
              const retryAt = (row.options as { portraitPoolRetryAt?: unknown } | null)?.portraitPoolRetryAt
              return typeof retryAt !== 'string' || retryAt < cutoff
            })
          }
          if (state.limitN != null) rows = rows.slice(0, state.limitN)
          const columns = state.selectArg.split(',').map(column => column.trim())
          return {
            data: rows.map(row => Object.fromEntries(columns.map(column => [column, row[column]]))),
            error: null,
          }
        }
        if (state.selectArg === 'options' && typeof state.eqs.id === 'string') {
          const row = (scenario.pending ?? []).find(entry => entry.id === state.eqs.id)
          return { data: row ? { options: row.options } : null, error: null }
        }
        return { data: [], error: null, count: 0 }
      }
      // update
      updates.push({ payload: state.payload!, eqs: { ...state.eqs } })
      if (state.eqs.status === 'pending' && (scenario.casLosers ?? []).includes(state.eqs.id as string)) {
        return { data: null, error: null } // CAS lost
      }
      if (state.payload?.status === 'failed' && (scenario.failWriteLosers ?? []).includes(state.eqs.id as string)) {
        return { data: null, error: null }
      }
      return { data: { id: state.eqs.id }, error: null }
    }
    b.select = (arg?: string) => { state.selectArg = arg ?? ''; return b }
    b.update = (p: Record<string, unknown>) => { state.verb = 'update'; state.payload = p; return b }
    b.eq = (c: string, v: unknown) => { state.eqs[c] = v; return b }
    b.neq = () => b
    b.is = (c: string, v: unknown) => { state.eqs[c] = v; return b }
    b.in = (c: string, v: unknown) => { state.ins[c] = v; return b }
    b.not = () => b
    b.or = (filter: string) => {
      ors.push(filter)
      const match = /portraitPoolRetryAt\.lt\.([^,)]+)/.exec(filter)
      if (match) state.retryCutoff = match[1]
      return b
    }
    b.like = () => b
    b.order = () => b
    b.limit = (n?: number) => { if (typeof n === 'number') state.limitN = n; return b }
    b.maybeSingle = async () => resolve()
    b.then = (onF: (v: unknown) => unknown) => Promise.resolve(resolve()).then(onF)
    void table
    return b
  }

  const client = {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcs.push({ fn, args })
      if (fn === 'return_seedance_overflow_to_byteplus' && scenario.overflowReturnLost) {
        return { data: -1, error: null }
      }
      return { data: 10, error: null }
    },
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: { signedUrl: 'https://signed.test/face.jpg' }, error: null }),
      }),
    },
  } as unknown as SupabaseClient
  return { client, updates, rpcs, ors }
}

const klingRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  publisher_id: 'user-1',
  prompt: 'a quiet street',
  negative_prompt: null,
  model: 'kling-3-0',
  provider: 'kling',
  options: { duration: 5, resolution: '720p', ratio: '16:9', generateAudio: false, callbackUrl: 'https://ours.test/api/webhook/kling-video?token=t' },
  credit_cost: 5,
  fallback_stage: 0,
  ...over,
})

const seedanceRow = (id: string, negative: string | null = null) => ({
  id,
  publisher_id: '123e4567-e89b-12d3-a456-426614174000',
  prompt: 'a quiet street',
  negative_prompt: negative,
  model: 'seedance-2-0',
  provider: 'byteplus',
  options: { duration: 5, resolution: '720p', ratio: '16:9', generate_audio: true, watermark: false },
  credit_cost: 5,
  fallback_stage: 0,
})

const klingActive = (n: number) => Array.from({ length: n }, () => ({ provider: 'kling' }))
const byteplusActive = (n: number) => Array.from({ length: n }, () => ({ provider: 'byteplus' }))

beforeEach(async () => {
  submitKlingJob.mockReset().mockResolvedValue('kling-task-1')
  submitSeedanceJob.mockReset()
  submitSeedance2Job.mockReset()
  submitSeedance25DraftFinal.mockReset()
  submitWanJob.mockReset()
  submitHiggsfieldSeedanceFace.mockReset().mockResolvedValue('hf-task-1')
  submitFalSeedanceFace.mockReset().mockResolvedValue('fal-task-1')
  submitFalKlingJob.mockReset().mockResolvedValue('fal-kling-task-1')
  submitFalMinimaxH3Job.mockReset().mockResolvedValue('fal-h3-task-1')
  refundVideoCredits.mockClear()
  reportOpsAlert.mockClear()
  settlePendingLibraryOptions.mockReset().mockImplementation(async (...args: unknown[]) => ({
    state: 'ready' as const,
    options: (args[2] as Record<string, unknown>) ?? {},
  }))
  const real = await vi.importActual<typeof import('@/lib/ai/moderation-fallback')>('@/lib/ai/moderation-fallback')
  attemptModerationFallback.mockReset().mockImplementation(real.attemptModerationFallback)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('drainPendingJobs — only charged rows reach a vendor (ENG-2374)', () => {
  it('holds a row with no recorded charge: not sent, failed or refunded, and staff are told', async () => {
    const forged = klingRow('forged', { media_request_id: 'request-old', credit_cost: 99999 })
    const { client, updates } = makeClient({ pending: [forged, klingRow('k2', { media_request_id: 'request-2' })], uncharged: ['forged'] })

    const result = await drainPendingJobs(client)

    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ submitted: 1, failed: 0, skipped: 1 })
    const held = updates.filter(update => update.eqs.id === 'forged')
    expect(held).toHaveLength(1)
    expect(held[0].payload).toEqual({ options: { ...forged.options, chargeHeldAt: expect.any(String) } })
    expect(held[0].eqs).toMatchObject({ status: 'pending', external_task_id: null })
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(reportOpsAlert).toHaveBeenCalledExactlyOnceWith(client, expect.objectContaining({ kind: 'video_charge_missing', dedupeKey: 'forged' }))
  })

  it('holds a face row without keeping its face place', async () => {
    const scans = [{ url: 'https://x.test/a.png', verdict: 'portrait' }]
    const row = { ...seedanceRow('face'), options: { duration: 5, referenceFaceScans: scans } }
    const { client, updates } = makeClient({ pending: [row], uncharged: ['face'] })
    await drainPendingJobs(client)
    expect(updates.map(update => update.payload)).toEqual([
      { options: { duration: 5, heldFaceScans: scans, chargeHeldAt: expect.any(String) } },
    ])
  })

  it('keeps a held row out of the window, so it cannot stop the line', async () => {
    const held = klingRow('held', { options: { ...klingRow('x').options, chargeHeldAt: '2026-11-25T00:00:00.000Z' } })
    const { client, updates } = makeClient({ pending: [held, klingRow('k2')], uncharged: ['held'] })

    expect((await drainPendingJobs(client)).submitted).toBe(1)
    expect(updates.some(update => update.eqs.id === 'held')).toBe(false)
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it.each([
    ['its media request', { media_request_id: 'request-1' }],
    ['its own id', { media_request_id: null }],
  ])('sends a row charged under %s', async (_label, over) => {
    const { client } = makeClient({ pending: [klingRow('k1', over)] })
    expect((await drainPendingJobs(client)).submitted).toBe(1)
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('sends an A47-paid remake, and no other row that costs 0', async () => {
    const row = klingRow('free', { media_request_id: 'request-1', credit_cost: 0 })
    const paid = makeClient({ pending: [row], uncharged: ['free'], receipt: { id: 'request-1', publisher_id: 'user-1', settings: { a47PaidCents: 62 } } })
    expect((await drainPendingJobs(paid.client)).submitted).toBe(1)

    for (const receipt of [
      { id: 'request-1', publisher_id: 'user-1', settings: { videoCount: 1 } },
      { id: 'request-1', publisher_id: 'someone-else', settings: { a47PaidCents: 62 } },
    ]) {
      const other = makeClient({ pending: [row], uncharged: ['free'], receipt })
      expect(await drainPendingJobs(other.client)).toEqual({ submitted: 0, failed: 0, skipped: 1 })
    }
  })

  it('waits for the next run when the ledger cannot be read: nothing is held, failed or sent', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') })
    try {
      const { client, updates } = makeClient({ pending: [klingRow('k1', { media_request_id: 'request-1' })], ledgerError: true })
      for (let minute = 0; minute < 6; minute++) {
        expect(await drainPendingJobs(client)).toEqual({ submitted: 0, failed: 0, skipped: 1 })
        vi.advanceTimersByTime(60_000)
      }
      expect(updates).toEqual([])
      // Staff are told at most every 5 minutes.
      expect(reportOpsAlert).toHaveBeenCalledTimes(2)
      expect(reportOpsAlert).toHaveBeenCalledWith(client, expect.objectContaining({ kind: 'video_queue_ledger_unreadable', dedupeKey: 'video_queue' }))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('drainPendingJobs — provider-scoped admission (KTD1)', () => {
  it('never sends a pending row a branch preview made to a vendor (ENG-1956)', async () => {
    const previewRow = klingRow('preview-1', { options: { ...klingRow('x').options, previewMock: true } })
    const { client, updates } = makeClient({ active: [], pending: [previewRow, klingRow('k2')] })

    const result = await drainPendingJobs(client)

    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    expect(updates.some(update => update.eqs.id === 'preview-1')).toBe(false)
    expect(updates.find(update => update.payload.status === 'processing')?.eqs.id).toBe('k2')
    expect(result.submitted).toBe(1)
  })

  it.each(['auto', 'manual'])('uses the saved %s receipt on a Seedance face-block', async (routingMode) => {
    const row = {
      ...seedanceRow('s1'),
      media_request_id: 'request-1',
      options: { duration: 5, references: [{ type: 'image', url: 'https://example.test/frame.png', role: 'first_frame' }] },
    }
    submitSeedance2Job.mockRejectedValueOnce(new Error('InputImageSensitiveContentDetected.PrivacyInformation'))
    const { client, updates } = makeClient({
      pending: [row],
      receipt: { id: 'request-1', publisher_id: row.publisher_id, settings: { routingMode } },
    })

    const result = await drainPendingJobs(client)

    expect(attemptModerationFallback).toHaveBeenCalledWith(client, expect.objectContaining({
      publisher_id: row.publisher_id,
      media_request_id: 'request-1',
    }), expect.any(String))
    if (routingMode === 'auto') {
      expect(result).toEqual({ submitted: 0, failed: 1, skipped: 0 })
      expect(updates.map(update => update.payload.status).filter(status => status !== undefined)).toEqual(['processing', 'failed'])
      expect(updates.every(update => !('model' in update.payload) && !('provider' in update.payload))).toBe(true)
      expect(refundVideoCredits).toHaveBeenCalledExactlyOnceWith(client, 's1', row.publisher_id, 5, 'queue submission failed')
    } else {
      expect(result).toEqual({ submitted: 0, failed: 0, skipped: 1 })
      expect(updates.find(update => update.payload.status === 'pending')?.payload).toMatchObject({ status: 'pending', provider: 'dashscope', fallback_stage: 1 })
      expect(refundVideoCredits).not.toHaveBeenCalled()
    }
  })

  it('adds Seedance safety metadata to a queued submit without writing it to stored options', async () => {
    submitSeedance2Job.mockResolvedValue('seedance-task-1')
    vi.stubEnv('BYTEPLUS_WEBHOOK_SECRET', 'shared-secret')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.test')
    const row = seedanceRow('s1')
    const { client } = makeClient({ active: [], pending: [row] })

    await drainPendingJobs(client)

    expect(submitSeedance2Job.mock.calls[0][2]).toMatchObject({
      safetyIdentifier: '123e4567e89b12d3a456426614174000',
      callbackUrl: 'https://app.test/api/webhook/byteplus-video?token=shared-secret&row=s1',
    })
    expect(row.options).not.toHaveProperty('safetyIdentifier')
    expect(row.options).not.toHaveProperty('callbackUrl')
  })

  it('ENG-2268: folds a queued Seedance job\'s negative prompt into its Avoid list instead of dropping it', async () => {
    submitSeedance2Job.mockResolvedValue('seedance-task-1')
    const { client } = makeClient({ active: [], pending: [seedanceRow('s1', 'warped or deformed hands, flicker')] })

    await drainPendingJobs(client)

    const sent = submitSeedance2Job.mock.calls[0][1] as string
    expect(sent.startsWith('a quiet street Avoid: warped or deformed hands, flicker, morphing')).toBe(true)
  })

  it('holds a Seedance job whose submit got no answer: no refund, no resend, no backup model (ENG-1335)', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    submitSeedance2Job.mockRejectedValueOnce(new SubmitOutcomeUnknownError('byteplus', timeout))
    const { client, updates } = makeClient({ active: [], pending: [seedanceRow('s-unknown')] })

    const result = await drainPendingJobs(client)

    expect(result.failed).toBe(0)
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(attemptModerationFallback).not.toHaveBeenCalled()
    expect(submitSeedance2Job).toHaveBeenCalledTimes(1)
    const marked = updates.find(update => update.payload.options && 'submitIndeterminate' in (update.payload.options as object))
    expect(marked?.payload).toMatchObject({ status: 'processing', options: { submitIndeterminate: { provider: 'byteplus' } } })
    expect(updates.some(update => update.payload.status === 'failed')).toBe(false)
  })

  it('still fails and refunds a Seedance refusal BytePlus actually returned', async () => {
    submitSeedance2Job.mockRejectedValueOnce(new Error('Seedance 2.0 submit failed: 400 InvalidParameter'))
    attemptModerationFallback.mockResolvedValueOnce(false)
    const { client, updates } = makeClient({ active: [], pending: [seedanceRow('s-refused')] })

    await drainPendingJobs(client)

    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(updates.some(update => update.payload.status === 'failed')).toBe(true)
  })

  it('sends a Seedance 2.5 preview as a 480p draft and does not hop models on a face block', async () => {
    submitSeedance2Job.mockRejectedValueOnce(new Error('InputImageSensitiveContentDetected.PrivacyInformation'))
    const row = {
      ...seedanceRow('preview-1'),
      model: 'seedance-2-5',
      seedance_draft_role: 'preview',
      media_request_id: 'request-1',
      options: { duration: 5, resolution: '720p', references: [{ type: 'image', url: 'https://example.test/frame.png', role: 'first_frame' }] },
    }
    const { client, updates } = makeClient({
      pending: [row],
      receipt: { id: 'request-1', publisher_id: row.publisher_id, settings: { routingMode: 'manual' } },
    })

    const result = await drainPendingJobs(client)

    expect(submitSeedance2Job.mock.calls[0][2]).toMatchObject({ draft: true, resolution: '480p' })
    expect(attemptModerationFallback).not.toHaveBeenCalled()
    expect(result).toEqual({ submitted: 0, failed: 1, skipped: 0 })
    expect(updates.map(update => update.payload.status).filter(status => status !== undefined)).toEqual(['processing', 'failed'])
    expect(refundVideoCredits).toHaveBeenCalledOnce()
  })

  it('promotes a draft final with only the preview task id', async () => {
    submitSeedance25DraftFinal.mockResolvedValue('final-task-1')
    const row = {
      ...seedanceRow('final-1'),
      model: 'seedance-2-5',
      prompt: 'do not send this prompt',
      seedance_draft_role: 'final',
      seedance_draft_task_id: 'cgt-preview-1',
      options: { duration: 5, resolution: '1080p', ratio: '16:9', references: [{ type: 'image', url: 'https://example.test/frame.png', role: 'first_frame' }] },
    }
    const { client } = makeClient({ pending: [row] })

    await drainPendingJobs(client)

    expect(submitSeedance2Job).not.toHaveBeenCalled()
    expect(submitSeedance25DraftFinal).toHaveBeenCalledWith(
      'dreamina-seedance-2-5-260628',
      'cgt-preview-1',
      expect.objectContaining({ safetyIdentifier: '123e4567e89b12d3a456426614174000' }),
      'bp-key',
    )
  })

  // ENG-1263: BytePlus keeps a draft on the account that made it.
  const finalRow = (id: string) => ({
    ...seedanceRow(id),
    model: 'seedance-2-5',
    seedance_draft_role: 'final',
    seedance_draft_task_id: 'cgt-preview-1',
    account_index: 1,
    options: { duration: 5, resolution: '1080p', ratio: '16:9' },
  })

  it('sends a draft final on the account that made its preview', async () => {
    vi.mocked(pickFillFirstAccount).mockImplementationOnce((_counts, options) => options?.only?.[0] ?? 0)
    vi.mocked(getKeyForAccount).mockImplementation(index => (index === 1 ? 'bp-key-1' : 'bp-key'))
    submitSeedance25DraftFinal.mockResolvedValue('final-task-1')
    const { client, updates } = makeClient({ pending: [finalRow('final-acct')] })

    await drainPendingJobs(client)

    expect(vi.mocked(pickFillFirstAccount).mock.lastCall?.[1]).toEqual({ only: [1] })
    expect(submitSeedance25DraftFinal.mock.calls[0][3]).toBe('bp-key-1')
    expect(updates[0].payload).toMatchObject({ status: 'processing', account_index: 1 })
    vi.mocked(getKeyForAccount).mockImplementation(() => 'bp-key')
  })

  it('keeps a draft final on its account when BytePlus is busy', async () => {
    vi.mocked(pickFillFirstAccount).mockImplementationOnce((_counts, options) => options?.only?.[0] ?? 0)
    submitSeedance25DraftFinal.mockRejectedValue(new Error('Seedance 2.5 draft final failed: 429 busy'))
    const { client, updates } = makeClient({ pending: [finalRow('final-busy')] })

    const result = await drainPendingJobs(client)

    expect(result).toEqual({ submitted: 0, failed: 0, skipped: 1 })
    expect(updates.at(-1)?.payload).toEqual({ status: 'pending', account_index: 1 })
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })

  it('does not submit a Kling row when Kling is at its cap, even with BytePlus idle', async () => {
    const { client } = makeClient({ active: klingActive(5), pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).not.toHaveBeenCalled()
    expect(result.submitted).toBe(0)
    expect(refundVideoCredits).not.toHaveBeenCalled() // charge held, row untouched
  })

  it('submits a Kling row when Kling is idle even with BytePlus saturated — ceilings are independent', async () => {
    const { client, updates } = makeClient({ active: byteplusActive(200), pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    expect(result.submitted).toBe(1)
    // CAS claim then task-id write
    expect(updates[0].payload).toMatchObject({ status: 'processing' })
    expect(updates[1].payload).toMatchObject({ external_task_id: 'kling-task-1' })
  })

  it('admits oldest-first and stops at the remaining Kling slots (FIFO, R9)', async () => {
    const { client } = makeClient({
      active: klingActive(4), // 1 slot remaining
      pending: [klingRow('k1'), klingRow('k2')],
    })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    // The submitted one is the oldest (k1): externalTaskId rides the row id
    expect(submitKlingJob.mock.calls[0][2]).toMatchObject({ externalTaskId: 'k1' })
    expect(result.submitted).toBe(1)
    expect(result.skipped).toBe(1)
  })

  it('honours the KLING_MAX_CONCURRENT_JOBS override', async () => {
    vi.stubEnv('KLING_MAX_CONCURRENT_JOBS', '20')
    const { client } = makeClient({ active: klingActive(5), pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).toHaveBeenCalledTimes(1)
    expect(result.submitted).toBe(1)
  })

  it('skips a row whose CAS claim loses — no double submission', async () => {
    const { client } = makeClient({ active: [], pending: [klingRow('k1')], casLosers: ['k1'] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).not.toHaveBeenCalled()
    expect(result.skipped).toBe(1)
  })
})

describe('drainPendingJobs — Kling failure handling', () => {
  it('re-queues on the async over-limit failure with the charge held — never a refund (KTD2)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError(`Kling submit failed: ${KLING_OVER_LIMIT_MESSAGE}`)
    )
    const { client, updates } = makeClient({ active: [], pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    // Claimed (processing) then reverted (pending)
    expect(updates[0].payload).toMatchObject({ status: 'processing' })
    expect(updates[1].payload).toMatchObject({ status: 'pending' })
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(result.failed).toBe(0)
    expect(result.skipped).toBe(1)
  })

  it('fails and refunds in full on a moderation block (R13)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError('content security policy', { httpStatus: 400, serviceCode: 1301 })
    )
    const { client, updates } = makeClient({ active: [], pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    const failWrite = updates.find(u => u.payload.status === 'failed')
    expect(failWrite?.payload.error_message).toContain('content policy')
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(refundVideoCredits.mock.calls[0][3]).toBe(5) // full credit_cost
    expect(result.failed).toBe(1)
  })

  it('never routes a Kling row through the moderation-fallback chain (R16)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError('content security policy', { httpStatus: 400, serviceCode: 1301 })
    )
    const { client } = makeClient({ active: [], pending: [klingRow('k1')] })
    await drainPendingJobs(client)
    expect(attemptModerationFallback).not.toHaveBeenCalled()
  })

  it('fails and refunds on a config-class error (bad key, invalid params)', async () => {
    submitKlingJob.mockRejectedValueOnce(
      new KlingApiError('Authorization is invalid', { httpStatus: 401, serviceCode: 1002 })
    )
    const { client } = makeClient({ active: [], pending: [klingRow('k1')] })
    const result = await drainPendingJobs(client)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(result.failed).toBe(1)
  })

  it('submits with the stored options — silent audio stays off on the wire', async () => {
    const { client } = makeClient({ active: [], pending: [klingRow('k1')] })
    await drainPendingJobs(client)
    const [modelId, prompt, opts] = submitKlingJob.mock.calls[0]
    expect(modelId).toBe('kling-3.0') // wire id, not the registry key
    expect(prompt).toBe('a quiet street')
    expect(opts).toMatchObject({ generateAudio: false, resolution: '720p', aspectRatio: '16:9', duration: 5 })
  })

  it('does not count Kling submissions against the DashScope pacing budget', async () => {
    // 4 Kling rows then a DashScope row: with the old `result.submitted` check, 3+ prior
    // submissions of ANY provider starved DashScope for the whole cycle.
    submitKlingJob.mockResolvedValue('kt')
    submitWanJob.mockResolvedValue('wt')
    const { client } = makeClient({
      active: [],
      pending: [
        klingRow('k1'), klingRow('k2'), klingRow('k3'), klingRow('k4'),
        { id: 'd1', publisher_id: 'user-1', prompt: 'p', negative_prompt: null, model: 'wan2.7-t2v', provider: 'dashscope', options: {}, credit_cost: 5, fallback_stage: 0 },
      ],
    })
    const result = await drainPendingJobs(client)
    expect(submitWanJob).toHaveBeenCalledTimes(1)
    expect(result.submitted).toBe(5)
  })

  it('submits persisted Wan R2V voice media through the real wire builder', async () => {
    submitWanJob.mockResolvedValue('wan-task-1')
    const { client, updates } = makeClient({
      active: [],
      pending: [{
        id: 'wan-r2v-1',
        publisher_id: 'user-1',
        prompt: 'Image 1 speaks to camera',
        negative_prompt: null,
        model: 'wan2.7-r2v',
        provider: 'dashscope',
        options: {
          duration: 5,
          resolution: '720P',
          media: [{
            type: 'reference_image',
            url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/presenter.png',
            name: 'presenter.png',
            reference_voice: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/presenter.wav',
          }],
        },
        credit_cost: 5,
        fallback_stage: 0,
      }],
    })

    await drainPendingJobs(client)

    expect(updates.find(update => update.payload.external_task_id === 'wan-task-1')?.eqs).toMatchObject({
      status: 'processing',
      external_task_id: null,
    })
    expect(submitWanJob).toHaveBeenCalledWith('wan2.7-r2v', {
      prompt: 'Image 1 speaks to camera',
      negative_prompt: undefined,
      media: [{
        type: 'reference_image',
        url: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/presenter.png',
        name: 'presenter.png',
        reference_voice: 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/presenter.wav',
      }],
    }, expect.objectContaining({ duration: 5, resolution: '720P' }))
  })

  it('does not refund a DashScope job that was cancelled before the failure write', async () => {
    submitWanJob.mockRejectedValueOnce(new Error('DashScope submit failed: 400 InvalidParameter'))
    const { client } = makeClient({
      pending: [{
        id: 'd-cancel',
        publisher_id: 'user-1',
        prompt: 'p',
        negative_prompt: null,
        model: 'wan2.7-t2v',
        provider: 'dashscope',
        options: {},
        credit_cost: 5,
        fallback_stage: 0,
      }],
      failWriteLosers: ['d-cancel'],
    })
    const result = await drainPendingJobs(client)
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(result).toMatchObject({ failed: 0, skipped: 1 })
  })

  it('skips the global active count when the pending FIFO is empty (ENG-623)', async () => {
    const { client, updates } = makeClient({ active: [{ provider: 'kling' }], pending: [] })
    const result = await drainPendingJobs(client)
    expect(result).toEqual({ submitted: 0, failed: 0, skipped: 0 })
    expect(updates).toEqual([])
    expect(submitKlingJob).not.toHaveBeenCalled()
  })

  describe('BytePlus asset room full (ENG-1688)', () => {
    const faceUrl = 'https://projectref.supabase.co/storage/v1/object/public/ai_videos/123e4567-e89b-12d3-a456-426614174000/uploads/face.png'

    it('keeps a queued face video waiting with its charge when the portrait cannot be made', async () => {
      vi.mocked(registerDetectedFacePortraits).mockResolvedValueOnce({
        rejected: null,
        scans: [{ url: faceUrl, verdict: 'portrait' }],
      })
      vi.mocked(uploadScannedPortraits).mockResolvedValueOnce({ rejected: null, quotaFull: true, rateLimited: false })
      const row = {
        ...seedanceRow('s-quota'),
        options: { duration: 5, references: [{ type: 'image', role: 'reference_image', url: faceUrl }] },
      }
      const { client, updates } = makeClient({ pending: [row] })

      const before = Date.now()
      const result = await drainPendingJobs(client)

      expect(result).toEqual({ submitted: 0, failed: 0, skipped: 1 })
      expect(submitSeedance2Job).not.toHaveBeenCalled()
      expect(refundVideoCredits).not.toHaveBeenCalled()
      // Only a retry time is written; the row stays pending and keeps its charge.
      expect(updates).toHaveLength(1)
      expect(updates[0].payload).not.toHaveProperty('status')
      expect(updates[0].eqs).toMatchObject({ id: 's-quota', status: 'pending' })
      const retryAt = Date.parse(String((updates[0].payload.options as Record<string, unknown>).portraitPoolRetryAt))
      expect(retryAt - before).toBeGreaterThanOrEqual(10 * 60 * 1000 - 1000)
      expect(retryAt - before).toBeLessThanOrEqual(10 * 60 * 1000 + 5000)
    })

    it('leaves a waiting video out of the window until its retry time, so the next one runs', async () => {
      submitSeedance2Job.mockResolvedValue('seedance-task-2')
      const waiting = {
        ...seedanceRow('s-waiting'),
        options: { duration: 5, portraitPoolRetryAt: new Date(Date.now() + 5 * 60 * 1000).toISOString() },
      }
      const next = seedanceRow('s-next')
      const { client, updates, ors } = makeClient({ pending: [waiting, next] })

      const before = Date.now()
      const result = await drainPendingJobs(client)

      // The exact PostgREST filter the window sends: no retry time, or one already passed.
      expect(ors).toHaveLength(1)
      const match = /^options->>portraitPoolRetryAt\.is\.null,options->>portraitPoolRetryAt\.lt\.(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(ors[0])
      expect(match).not.toBeNull()
      expect(Math.abs(Date.parse(match![1]) - before)).toBeLessThan(5000)

      expect(result).toEqual({ submitted: 1, failed: 0, skipped: 0 })
      expect(updates.some(update => update.eqs.id === 's-waiting')).toBe(false)
      expect(updates.some(update => update.eqs.id === 's-next' && update.payload.status === 'processing')).toBe(true)
    })

    it('fails and refunds a queued face video that waited 6 hours for asset room', async () => {
      vi.mocked(registerDetectedFacePortraits).mockResolvedValueOnce({
        rejected: null,
        scans: [{ url: faceUrl, verdict: 'portrait' }],
      })
      vi.mocked(uploadScannedPortraits).mockResolvedValueOnce({ rejected: null, quotaFull: true, rateLimited: false })
      const row = {
        ...seedanceRow('s-old'),
        created_at: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
        options: { duration: 5, references: [{ type: 'image', role: 'reference_image', url: faceUrl }] },
      }
      const { client, updates } = makeClient({ pending: [row] })

      const result = await drainPendingJobs(client)

      expect(result).toEqual({ submitted: 0, failed: 1, skipped: 0 })
      expect(updates[0].payload).toMatchObject({ status: 'failed' })
      expect(updates[0].eqs).toMatchObject({ id: 's-old', status: 'pending', external_task_id: null })
      expect(refundVideoCredits).toHaveBeenCalledExactlyOnceWith(client, 's-old', row.publisher_id, 5, 'BytePlus asset room stayed full')
      expect(submitSeedance2Job).not.toHaveBeenCalled()
    })

    it('skips a queued face video when CreateAsset is write-rate-limited (ENG-2426)', async () => {
      vi.mocked(registerDetectedFacePortraits).mockResolvedValueOnce({
        rejected: null,
        scans: [{ url: faceUrl, verdict: 'portrait' }],
      })
      vi.mocked(uploadScannedPortraits).mockResolvedValueOnce({ rejected: null, quotaFull: false, rateLimited: true })
      const row = {
        ...seedanceRow('s-qpm'),
        options: { duration: 5, references: [{ type: 'image', role: 'reference_image', url: faceUrl }] },
      }
      const { client, updates } = makeClient({ pending: [row] })

      const result = await drainPendingJobs(client)

      expect(result).toEqual({ submitted: 0, failed: 0, skipped: 1 })
      expect(submitSeedance2Job).not.toHaveBeenCalled()
      expect(refundVideoCredits).not.toHaveBeenCalled()
      // Account pinned for the next drain; facePortraitChecked stays unset so uploads finish later.
      expect(updates.some(update => update.eqs.id === 's-qpm' && update.payload.account_index !== undefined)).toBe(true)
      expect(updates.some(update => update.payload.status === 'failed')).toBe(false)
    })

    it('fails and refunds a rate-limited face video after the same 6-hour wait (ENG-2426)', async () => {
      vi.mocked(registerDetectedFacePortraits).mockResolvedValueOnce({
        rejected: null,
        scans: [{ url: faceUrl, verdict: 'portrait' }],
      })
      vi.mocked(uploadScannedPortraits).mockResolvedValueOnce({ rejected: null, quotaFull: false, rateLimited: true })
      const row = {
        ...seedanceRow('s-qpm-old'),
        created_at: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
        options: { duration: 5, references: [{ type: 'image', role: 'reference_image', url: faceUrl }] },
      }
      const { client, updates } = makeClient({ pending: [row] })

      const result = await drainPendingJobs(client)

      expect(result).toEqual({ submitted: 0, failed: 1, skipped: 0 })
      expect(updates[0].payload).toMatchObject({ status: 'failed' })
      expect(updates[0].eqs).toMatchObject({ id: 's-qpm-old', status: 'pending', external_task_id: null })
      expect(refundVideoCredits).toHaveBeenCalledExactlyOnceWith(client, 's-qpm-old', row.publisher_id, 5, 'BytePlus face upload stayed rate-limited')
      expect(submitSeedance2Job).not.toHaveBeenCalled()
    })

    it('fails and refunds a face-blocked video whose retry still finds no room after 6 hours', async () => {
      submitSeedance2Job.mockRejectedValueOnce(new Error('InputImageSensitiveContentDetected.PrivacyInformation'))
      vi.mocked(retrySeedanceReferencesAsPortraits).mockResolvedValueOnce({ ok: false, giveUp: false, quotaFull: true })
      const row = {
        ...seedanceRow('s-old-retry'),
        created_at: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(),
        options: { duration: 5, facePortraitChecked: true, references: [{ type: 'image', role: 'reference_image', url: faceUrl }] },
      }
      const { client, updates } = makeClient({ pending: [row] })

      const result = await drainPendingJobs(client)

      expect(result).toEqual({ submitted: 0, failed: 1, skipped: 0 })
      expect(updates.map(update => update.payload.status).filter(status => status !== undefined)).toEqual(['processing', 'failed'])
      expect(refundVideoCredits).toHaveBeenCalledExactlyOnceWith(client, 's-old-retry', row.publisher_id, 5, 'BytePlus asset room stayed full')
      expect(attemptModerationFallback).not.toHaveBeenCalled()
    })

    it('puts a face-blocked video back in the queue instead of failing it when the retry finds BytePlus full', async () => {
      vi.stubEnv('BYTEPLUS_WEBHOOK_SECRET', 'shared-secret')
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.test')
      submitSeedance2Job.mockRejectedValueOnce(new Error('InputImageSensitiveContentDetected.PrivacyInformation'))
      vi.mocked(retrySeedanceReferencesAsPortraits).mockResolvedValueOnce({ ok: false, giveUp: false, quotaFull: true })
      const row = {
        ...seedanceRow('s-retry-quota'),
        options: { duration: 5, facePortraitChecked: true, references: [{ type: 'image', role: 'reference_image', url: faceUrl }] },
      }
      const { client, updates } = makeClient({ pending: [row] })

      const result = await drainPendingJobs(client)

      expect(result).toEqual({ submitted: 0, failed: 0, skipped: 1 })
      expect(updates.map(update => update.payload.status).filter(status => status !== undefined)).toEqual(['processing', 'pending'])
      const requeue = updates.find(update => update.payload.status === 'pending')
      expect(requeue?.payload).toMatchObject({
        account_index: 0,
        processing_started_at: null,
        options: { facePortraitChecked: false },
      })
      expect(requeue?.eqs).toMatchObject({ id: 's-retry-quota', status: 'processing' })
      // The webhook secret is added for the submit only and never written back.
      expect(requeue?.payload.options).not.toHaveProperty('callbackUrl')
      expect(attemptModerationFallback).not.toHaveBeenCalled()
      expect(refundVideoCredits).not.toHaveBeenCalled()
    })
  })

  it('holds a staff video while the face library is still checking', async () => {
    settlePendingLibraryOptions.mockResolvedValueOnce({ state: 'wait' })
    submitSeedance2Job.mockResolvedValue('seedance-task-1')
    const row = {
      ...seedanceRow('s-wait'),
      options: { byteplusLibraryPending: true, references: [{ type: 'image', role: 'reference_image', url: 'https://projectref.supabase.co/x' }] },
    }
    const { client, updates } = makeClient({ pending: [row] })
    const result = await drainPendingJobs(client)
    expect(result).toEqual({ submitted: 0, failed: 0, skipped: 1 })
    expect(submitSeedance2Job).not.toHaveBeenCalled()
    expect(updates).toHaveLength(1)
    expect(updates[0].payload).toMatchObject({ account_index: 0 })
    expect(updates[0].payload).not.toHaveProperty('status')
    expect(updates[0].payload.options).toMatchObject({ byteplusLibraryPending: true, facePortraitChecked: true })
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })

  it('fails and refunds a staff video when the saved photo is rejected', async () => {
    settlePendingLibraryOptions.mockResolvedValueOnce({ state: 'failed', message: 'That photo does not match the verified face.' })
    const row = { ...seedanceRow('s-fail'), options: { byteplusLibraryPending: true, references: [] } }
    const { client, updates } = makeClient({ pending: [row] })
    const result = await drainPendingJobs(client)
    expect(result).toEqual({ submitted: 0, failed: 1, skipped: 0 })
    expect(updates[0].payload).toMatchObject({ status: 'failed' })
    expect(submitSeedance2Job).not.toHaveBeenCalled()
    expect(refundVideoCredits).toHaveBeenCalledWith(client, 's-fail', row.publisher_id, 5, 'face library rejected the photo')
  })

  it('submits asset:// once the saved photo is active', async () => {
    const ready = {
      duration: 5,
      resolution: '720p',
      ratio: '16:9',
      generate_audio: true,
      watermark: false,
      references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }],
    }
    settlePendingLibraryOptions.mockResolvedValueOnce({ state: 'ready', options: ready })
    submitSeedance2Job.mockResolvedValue('seedance-task-1')
    const row = { ...seedanceRow('s-ready'), options: { byteplusLibraryPending: true, references: [{ type: 'image', role: 'reference_image', url: 'https://projectref.supabase.co/x' }] } }
    const { client } = makeClient({ pending: [row] })
    const result = await drainPendingJobs(client)
    expect(result.submitted).toBe(1)
    expect(submitSeedance2Job.mock.calls[0][2]).toMatchObject({
      references: [{ url: 'asset://Asset-1' }],
    })
  })

  const faceOptions = {
    duration: 5,
    resolution: '720p',
    byteplusCreditCost: 5,
    referenceFaceScans: [{ verdict: 'portrait' }],
    references: [{ type: 'image', role: 'reference_image', url: 'https://example.test/face.png' }],
  }
  const fullSeedance = () => Array.from({ length: 10 }, (_, index) => ({
    provider: 'byteplus',
    model: 'seedance-2-0',
    publisher_id: `runner-${index}`,
  }))

  it('sends a confirmed face to Higgsfield when BytePlus is full, and records the task on that row', async () => {
    const row = {
      ...seedanceRow('hf-1'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: faceOptions,
    }
    const { client, updates } = makeClient({ pending: [row], runningSeedance: fullSeedance() })
    const result = await drainPendingJobs(client)
    expect(result.submitted).toBe(1)
    expect(submitHiggsfieldSeedanceFace).toHaveBeenCalledOnce()
    expect(submitHiggsfieldSeedanceFace.mock.calls[0][0]).toMatchObject({
      imageUrl: 'https://example.test/face.png',
      webhookUrl: 'https://app.test/api/webhook/higgsfield?job=hf-1&token=abc&kind=video',
    })
    expect(submitFalSeedanceFace).not.toHaveBeenCalled()
    expect(updates.some(update => update.payload.external_task_id === 'hf-task-1')).toBe(true)
  })

  it('signs a private portrait before Higgsfield fetches it', async () => {
    const publisherId = '123e4567-e89b-12d3-a456-426614174000'
    const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    try {
      const row = {
        ...seedanceRow('hf-signed'),
        provider: 'higgsfield',
        credit_cost: 13,
        options: {
          ...faceOptions,
          references: [{
            type: 'image',
            role: 'reference_image',
            url: `https://proj.supabase.co/storage/v1/object/public/ai_videos/${publisherId}/uploads/face.jpg`,
          }],
        },
      }
      const { client } = makeClient({ pending: [row], runningSeedance: fullSeedance() })
      const result = await drainPendingJobs(client)
      expect(result.submitted).toBe(1)
      expect(submitHiggsfieldSeedanceFace.mock.calls[0][0]).toMatchObject({
        imageUrl: 'https://signed.test/face.jpg',
      })
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = previous
    }
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })

  it('moves a Higgsfield video back to BytePlus and returns the extra credits when a slot is free', async () => {
    const row = {
      ...seedanceRow('hf-back'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: faceOptions,
    }
    const { client, rpcs } = makeClient({ pending: [row], runningSeedance: [] })
    const result = await drainPendingJobs(client)
    expect(result.submitted).toBe(0)
    expect(submitHiggsfieldSeedanceFace).not.toHaveBeenCalled()
    expect(rpcs.map(call => call.fn)).toEqual(['return_seedance_overflow_to_byteplus'])
    expect(rpcs[0]).toMatchObject({
      fn: 'return_seedance_overflow_to_byteplus',
      args: { p_video_gen_id: 'hf-back', p_amount: 8 },
    })
    expect(rpcs.some(call => call.fn === 'adjust_ai_video_credits')).toBe(false)
  })

  it('keeps a video sent to Higgsfield because the asset pool was full on Higgsfield, even with a free slot (ENG-1688)', async () => {
    const row = {
      ...seedanceRow('hf-pool'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: { ...faceOptions, overflowReason: 'asset_pool_full' },
    }
    const { client, rpcs, updates } = makeClient({ pending: [row], runningSeedance: [] })
    const result = await drainPendingJobs(client)
    expect(rpcs.map(call => call.fn)).not.toContain('return_seedance_overflow_to_byteplus')
    expect(updates.some(update => update.payload.provider === 'byteplus')).toBe(false)
    expect(submitHiggsfieldSeedanceFace).toHaveBeenCalledOnce()
    expect(result.submitted).toBe(1)
  })

  it('does not refund when the row is no longer a pending Higgsfield job', async () => {
    const row = {
      ...seedanceRow('hf-gone'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: faceOptions,
    }
    const { client, rpcs } = makeClient({ pending: [row], runningSeedance: [], overflowReturnLost: true })
    const result = await drainPendingJobs(client)
    expect(result.submitted).toBe(0)
    expect(submitHiggsfieldSeedanceFace).not.toHaveBeenCalled()
    expect(rpcs.map(call => call.fn)).toEqual(['return_seedance_overflow_to_byteplus'])
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })

  it('signs a private portrait before fal fetches a job that started on fal', async () => {
    const publisherId = '123e4567-e89b-12d3-a456-426614174000'
    const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    try {
      const row = {
        ...seedanceRow('fal-signed'),
        provider: 'fal',
        credit_cost: 13,
        options: {
          ...faceOptions,
          references: [{
            type: 'image',
            role: 'reference_image',
            url: `https://proj.supabase.co/storage/v1/object/public/ai_videos/${publisherId}/uploads/face.jpg`,
          }],
        },
      }
      const { client } = makeClient({ pending: [row], runningSeedance: fullSeedance() })
      const result = await drainPendingJobs(client)
      expect(result.submitted).toBe(1)
      expect(submitFalSeedanceFace).toHaveBeenCalledOnce()
      expect(submitFalSeedanceFace.mock.calls[0][0]).toMatchObject({
        imageUrl: 'https://signed.test/face.jpg',
      })
      expect(submitHiggsfieldSeedanceFace).not.toHaveBeenCalled()
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = previous
    }
  })

  it('sends a refused Higgsfield job to fal at the same credit cost', async () => {
    submitHiggsfieldSeedanceFace.mockRejectedValueOnce(new HiggsfieldError('Model is disabled', 503, 'unavailable'))
    const row = {
      ...seedanceRow('hf-no'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: faceOptions,
    }
    const { client, updates } = makeClient({ pending: [row], runningSeedance: fullSeedance() })
    const result = await drainPendingJobs(client)
    expect(result.submitted).toBe(1)
    expect(submitFalSeedanceFace).toHaveBeenCalledOnce()
    expect(updates.some(update => update.payload.provider === 'fal' && update.payload.external_task_id === 'fal-task-1')).toBe(true)
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })

  it.each([
    ['moved from Higgsfield', 'higgsfield'],
    ['that started on fal', 'fal'],
  ])('stores the fal endpoint and sends the row callback for a face job %s (ENG-1779)', async (_label, provider) => {
    if (provider === 'higgsfield') {
      submitHiggsfieldSeedanceFace.mockRejectedValueOnce(new HiggsfieldError('Model is disabled', 503, 'unavailable'))
    }
    const previous = { site: process.env.NEXT_PUBLIC_SITE_URL, key: process.env.FAL_KEY }
    process.env.NEXT_PUBLIC_SITE_URL = 'https://app.test'
    process.env.FAL_KEY = 'fal-test-key'
    try {
      const row = { ...seedanceRow('fal-endpoint'), provider, credit_cost: 13, options: faceOptions }
      const { client, updates } = makeClient({ pending: [row], runningSeedance: fullSeedance() })
      await drainPendingJobs(client)

      const stored = updates.findIndex(update =>
        (update.payload.options as { falEndpointId?: string } | undefined)?.falEndpointId === 'bytedance/seedance-2.0/reference-to-video')
      expect(stored).toBeGreaterThanOrEqual(0)
      expect(updates[stored].payload.provider).toBe('fal')
      expect(updates[stored].payload.options).toMatchObject({ transport: 'fal', references: faceOptions.references })
      expect(submitFalSeedanceFace).toHaveBeenCalledOnce()
      const webhookUrl = (submitFalSeedanceFace.mock.calls[0][0] as { webhookUrl?: string }).webhookUrl
      expect(webhookUrl).toContain('https://app.test/api/webhook/fal-kling-video')
      expect(webhookUrl).toContain('row=fal-endpoint')
    } finally {
      for (const [key, value] of [['NEXT_PUBLIC_SITE_URL', previous.site], ['FAL_KEY', previous.key]] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })

  it('holds a fal face job whose submit got no answer instead of refunding it (ENG-1386)', async () => {
    submitHiggsfieldSeedanceFace.mockRejectedValueOnce(new HiggsfieldError('Model is disabled', 503, 'unavailable'))
    submitFalSeedanceFace.mockRejectedValueOnce(new FalKlingApiError('FAL Seedance submit outcome indeterminate: timeout', 'indeterminate'))
    const row = {
      ...seedanceRow('fal-maybe'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: faceOptions,
    }
    const { client, updates } = makeClient({ pending: [row], runningSeedance: fullSeedance() })
    const result = await drainPendingJobs(client)
    expect(result.submitted).toBe(0)
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(updates.some(update => update.payload.status === 'failed')).toBe(false)
    expect(updates.some(update => {
      const options = update.payload.options as { submitIndeterminate?: { provider?: string } } | undefined
      return update.payload.status === 'processing' && options?.submitIndeterminate?.provider === 'fal'
    })).toBe(true)
  })

  it('does not refund or resend when Higgsfield may already have accepted the job', async () => {
    submitHiggsfieldSeedanceFace.mockRejectedValueOnce(new HiggsfieldError('Higgsfield did not answer in time.', 0, 'network'))
    const row = {
      ...seedanceRow('hf-maybe'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: faceOptions,
    }
    const { client, updates } = makeClient({ pending: [row], runningSeedance: fullSeedance() })
    const result = await drainPendingJobs(client)
    expect(result.submitted).toBe(0)
    expect(submitFalSeedanceFace).not.toHaveBeenCalled()
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(updates.some(update => {
      const options = update.payload.options as { submitIndeterminate?: { provider?: string } } | undefined
      return update.payload.status === 'processing' && options?.submitIndeterminate?.provider === 'higgsfield'
    })).toBe(true)
  })

  it('still sends a Higgsfield video waiting behind a long BytePlus line', async () => {
    const byteplusFaces = Array.from({ length: 50 }, (_, index) => ({
      ...seedanceRow(`bp-${index}`),
      options: { ...faceOptions, facePortraitChecked: true },
    }))
    const higgsfield = {
      ...seedanceRow('hf-behind'),
      provider: 'higgsfield',
      credit_cost: 13,
      options: faceOptions,
    }
    const { client } = makeClient({
      pending: [...byteplusFaces, higgsfield],
      runningSeedance: fullSeedance(),
    })
    const result = await drainPendingJobs(client)
    expect(submitHiggsfieldSeedanceFace).toHaveBeenCalledOnce()
    expect(submitHiggsfieldSeedanceFace.mock.calls[0][0]).toMatchObject({ prompt: 'a quiet street' })
    expect(result.submitted).toBe(1)
  })

  it('does not let a full MiniMax H3 lane stop a Kling fal job', async () => {
    vi.stubEnv('FAL_H3_MAX_CONCURRENT_JOBS', '1')
    const h3 = {
      ...klingRow('h3-waiting'),
      model: 'minimax-h3-max',
      provider: 'fal',
      options: {
        transport: 'fal',
        duration: 5,
        resolution: '768p',
        ratio: '16:9',
        promptExpansionMode: 'disabled',
        references: [],
      },
    }
    const kling = {
      ...klingRow('kling-waiting'),
      provider: 'fal',
      options: {
        transport: 'fal',
        falEndpointId: 'fal-ai/kling-video/v3/standard/text-to-video',
        duration: 5,
        resolution: '720p',
        ratio: '16:9',
        generateAudio: false,
      },
    }
    const { client } = makeClient({
      pending: [h3, kling],
      falActive: [{ model: 'minimax-h3-max' }],
    })
    const result = await drainPendingJobs(client)
    expect(submitFalMinimaxH3Job).not.toHaveBeenCalled()
    expect(submitFalKlingJob).toHaveBeenCalledOnce()
    expect(result.submitted).toBe(1)
  })
})

// ENG-2367 — a person can edit their own row's options, and the submit signs every file they name.
describe('a queued video that names somebody else\'s file', () => {
  const pub = (path: string) => `https://proj.supabase.co/storage/v1/object/public/ai_videos/${path}`
  it.each([
    ['a first frame', { firstFrameUrl: pub('user-2/uploads/secret.png') }],
    ['a reference', { references: [{ type: 'image', role: 'reference_image', url: pub('user-2/uploads/secret.png') }] }],
    ['a path that climbs out', { firstFrameUrl: pub('user-1/..%2fuser-2/secret.png') }],
  ])('%s: is never sent, fails, and the recorded charge goes back', async (_name, extra) => {
    const row = klingRow('forged')
    const { client, updates } = makeClient({ pending: [{ ...row, media_request_id: 'req-1', options: { ...row.options, ...extra } }], charges: [{ weekly_cents: 3, extra_cents: 2 }] })
    const result = await drainPendingJobs(client)
    expect(submitKlingJob).not.toHaveBeenCalled()
    expect(result.failed).toBe(1)
    expect(updates[0]).toMatchObject({ payload: { status: 'failed' }, eqs: { id: 'forged', status: 'pending', external_task_id: null } })
    expect(refundVideoCredits).toHaveBeenCalledWith(client, 'forged', 'user-1', 5, 'a file is not in this account')
  })
  const forged = (over: Record<string, unknown>) => ({ ...klingRow('forged', over), options: { firstFrameUrl: pub('user-2/uploads/secret.png') } })
  it('gives nothing back when no charge is recorded, whatever its credit_cost says', async () => {
    for (const media_request_id of [null, 'req-1']) {
      const { client } = makeClient({ pending: [forged({ credit_cost: 99_999, media_request_id })], charges: [] })
      expect((await drainPendingJobs(client)).failed).toBe(1)
    }
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(submitKlingJob).not.toHaveBeenCalled()
  })
  it('never gives back more than the recorded charge', async () => {
    const { client } = makeClient({ pending: [forged({ credit_cost: 99_999, media_request_id: 'req-1' })], charges: [{ weekly_cents: 3, extra_cents: 2 }] })
    await drainPendingJobs(client)
    expect(refundVideoCredits).toHaveBeenCalledWith(client, 'forged', 'user-1', 5, 'a file is not in this account')
  })
  it('gives nothing back for a request that another generation also names', async () => {
    const { client } = makeClient({ pending: [forged({ media_request_id: 'req-1' })], charges: [{ weekly_cents: 3, extra_cents: 2 }], sharers: [{ id: 'paid-video' }] })
    expect((await drainPendingJobs(client)).failed).toBe(1)
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })
  it('an unreadable record gives nothing back', async () => {
    const { client } = makeClient({ pending: [forged({ media_request_id: 'req-1' })], charges: 'error' })
    expect((await drainPendingJobs(client)).failed).toBe(1)
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })
  it('an own file is sent as before', async () => {
    const row = klingRow('mine')
    const { client } = makeClient({ pending: [{ ...row, options: { ...row.options, firstFrameUrl: pub('user-1/uploads/mine.png') } }] })
    await drainPendingJobs(client)
    expect(submitKlingJob).toHaveBeenCalledTimes(1)
  })
})
