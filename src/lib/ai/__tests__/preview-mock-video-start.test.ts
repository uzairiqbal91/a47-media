import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const { refundVideoCredits, uploadVideoToStorage } = vi.hoisted(() => ({
  refundVideoCredits: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  uploadVideoToStorage: vi.fn(),
}))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits }))
vi.mock('@/lib/storage/upload-video', () => ({ uploadVideoToStorage }))

import {
  completePreviewMockRows,
  previewMockHttpResult,
  previewMockWriteShouldFail,
  PREVIEW_MOCK_FAIL_HEADER,
  PREVIEW_MOCK_START_FAILED_MESSAGE,
} from '@/lib/ai/preview-mock-video-start'

function makeClient(options?: {
  completeErrorIds?: string[]
  failMissIds?: string[]
  storedCost?: number
  creditsRefunded?: boolean
}) {
  const updates: Array<{ payload: Record<string, unknown>; eqs: Record<string, unknown> }> = []
  const client = {
    from: () => {
      const state = { payload: null as Record<string, unknown> | null, eqs: {} as Record<string, unknown> }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const done = () => {
        if (!state.payload) {
          return {
            data: { credits_refunded: options?.creditsRefunded === true, credit_cost: options?.storedCost },
            error: null,
          }
        }
        updates.push({ payload: state.payload, eqs: { ...state.eqs } })
        const id = String(state.eqs.id ?? '')
        if (state.payload.status === 'completed' && options?.completeErrorIds?.includes(id)) {
          return { data: null, error: { message: 'completion write failed' } }
        }
        if (state.payload.status === 'failed' && options?.failMissIds?.includes(id)) {
          return { data: null, error: null }
        }
        return { data: { id, credit_cost: options?.storedCost }, error: null }
      }
      b.update = (p: Record<string, unknown>) => { state.payload = p; return b }
      b.eq = (c: string, v: unknown) => { state.eqs[c] = v; return b }
      b.select = () => b
      b.maybeSingle = async () => done()
      b.then = (onF: (v: unknown) => unknown) => Promise.resolve(done()).then(onF)
      return b
    },
  } as unknown as SupabaseClient
  return { client, updates }
}

const uploaded = { videoUrl: 'https://store.test/v.mp4', storagePath: 'p/v.mp4', storageProvider: 'supabase' }

beforeEach(() => {
  refundVideoCredits.mockReset().mockResolvedValue(true)
  uploadVideoToStorage.mockReset().mockResolvedValue(uploaded)
})
afterEach(() => vi.unstubAllEnvs())

describe('completePreviewMockRows (ENG-1956)', () => {
  it('fails and refunds a row whose fake write throws after the charge, and completes the rest', async () => {
    uploadVideoToStorage.mockImplementation(async (_buf: unknown, _pub: unknown, rowId: string) => {
      if (rowId === 'row-bad') throw new Error('The specified bucket does not exist')
      return uploaded
    })
    const { client, updates } = makeClient()

    const result = await completePreviewMockRows(client, { rowIds: ['row-ok', 'row-bad'], publisherId: 'user-1', perVideoCost: 858 })

    expect(result).toEqual({ completed: ['row-ok'], failed: ['row-bad'], unresolved: [] })
    const failWrite = updates.find(u => u.eqs.id === 'row-bad')
    expect(failWrite?.payload).toEqual({ status: 'failed', error_message: PREVIEW_MOCK_START_FAILED_MESSAGE })
    expect(failWrite?.eqs.status).toBe('pending')
    expect(updates.find(u => u.eqs.id === 'row-ok')?.payload.status).toBe('completed')
    expect(refundVideoCredits).toHaveBeenCalledExactlyOnceWith(client, 'row-bad', 'user-1', 858, 'preview start failed')
  })

  it('never puts the raw storage error in the row or the result', async () => {
    uploadVideoToStorage.mockRejectedValue(new Error('The specified bucket does not exist'))
    const { client, updates } = makeClient()

    const result = await completePreviewMockRows(client, { rowIds: ['a'], publisherId: 'user-1', perVideoCost: 62 })

    expect(result.completed).toEqual([])
    expect(JSON.stringify(updates)).not.toContain('bucket')
    expect(PREVIEW_MOCK_START_FAILED_MESSAGE).toBe('The video could not start. You were not charged.')
  })

  it('the forced failure switch fails and refunds without touching storage', async () => {
    const { client } = makeClient()

    const result = await completePreviewMockRows(client, { rowIds: ['a', 'b'], publisherId: 'user-1', perVideoCost: 10, forceWriteFailure: true })

    expect(result.failed).toEqual(['a', 'b'])
    expect(result.unresolved).toEqual([])
    expect(uploadVideoToStorage).not.toHaveBeenCalled()
    expect(refundVideoCredits).toHaveBeenCalledTimes(2)
  })

  it('a completion update that errors is failed and refunded, not counted completed', async () => {
    const { client, updates } = makeClient({ completeErrorIds: ['row-bad'], storedCost: 858 })

    const result = await completePreviewMockRows(client, { rowIds: ['row-ok', 'row-bad'], publisherId: 'user-1', perVideoCost: 800 })

    expect(result).toEqual({ completed: ['row-ok'], failed: ['row-bad'], unresolved: [] })
    expect(updates.find(u => u.eqs.id === 'row-bad' && u.payload.status === 'failed')?.eqs.status).toBe('pending')
    // The row's stored cost is the Seedance hold, not the smaller number the caller passed.
    expect(refundVideoCredits).toHaveBeenCalledExactlyOnceWith(client, 'row-bad', 'user-1', 858, 'preview start failed')
  })

  it('does not claim a refund when the fail update matches no row', async () => {
    const { client } = makeClient({ failMissIds: ['a'] })

    const result = await completePreviewMockRows(client, {
      rowIds: ['a'],
      publisherId: 'user-1',
      perVideoCost: 858,
      forceWriteFailure: true,
    })

    expect(result).toEqual({ completed: [], failed: [], unresolved: ['a'] })
    expect(refundVideoCredits).not.toHaveBeenCalled()
  })

  it('does not claim a refund when refundVideoCredits returns false and the row is still charged', async () => {
    refundVideoCredits.mockResolvedValue(false)
    const { client } = makeClient({ storedCost: 858, creditsRefunded: false })

    const result = await completePreviewMockRows(client, {
      rowIds: ['a'],
      publisherId: 'user-1',
      perVideoCost: 858,
      forceWriteFailure: true,
    })

    expect(result).toEqual({ completed: [], failed: [], unresolved: ['a'] })
    expect(refundVideoCredits).toHaveBeenCalledExactlyOnceWith(client, 'a', 'user-1', 858, 'preview start failed')
  })
})

describe('previewMockHttpResult', () => {
  it('says the person was not charged only when every row was refunded', () => {
    expect(previewMockHttpResult({ completed: [], failed: ['a'], unresolved: [] })).toEqual({
      httpStatus: 500,
      body: { ids: ['a'], status: 'failed', error: PREVIEW_MOCK_START_FAILED_MESSAGE },
    })
  })

  it('does not say completed or not charged when a refund did not land', () => {
    const http = previewMockHttpResult({ completed: ['ok'], failed: [], unresolved: ['stuck'] })
    expect(http.httpStatus).toBe(500)
    expect(http.body.status).toBe('failed')
    expect(JSON.stringify(http.body)).not.toContain('not charged')
    expect(http.body.ids).toEqual(['ok'])
  })

  it('does not call a partial batch completed', () => {
    expect(previewMockHttpResult({ completed: ['ok'], failed: ['bad'], unresolved: [] }).body.status).toBe('partial')
  })
})

describe('previewMockWriteShouldFail', () => {
  const headers = new Headers({ [PREVIEW_MOCK_FAIL_HEADER]: 'storage' })

  it('is ignored on staging and production', () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'staging')
    expect(previewMockWriteShouldFail(headers)).toBe(false)
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'main')
    expect(previewMockWriteShouldFail(headers)).toBe(false)
  })

  it('works only on a deployment that mocks vendors', () => {
    vi.stubEnv('PREVIEW_FORCE_VENDOR_MOCK', 'true')
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'ken/eng-1956')
    expect(previewMockWriteShouldFail(headers)).toBe(true)
    expect(previewMockWriteShouldFail(new Headers())).toBe(false)
  })
})
