import { beforeEach, describe, expect, it, vi } from 'vitest'

const { releaseVirtualPortraits, notePortraitReleaseTry, sweepOrphanPortraits } = vi.hoisted(() => ({
  releaseVirtualPortraits: vi.fn(),
  notePortraitReleaseTry: vi.fn(),
  sweepOrphanPortraits: vi.fn(),
}))

vi.mock('@/lib/ai/byteplus-library', () => ({
  releaseVirtualPortraits,
  notePortraitReleaseTry,
  sweepOrphanPortraits,
  PORTRAIT_RELEASE_RETRY_MS: 30 * 60 * 1000,
}))

import { sweepVirtualPortraits } from '@/lib/ai/byteplus-portrait-sweep'

type Row = { id: string; publisher_id: string; options: unknown; account_index: number | null }

/** Records each sweep's filters; completed videos come from `held`, failed and cancelled from `ended`. */
function sweepClient(rows: { held?: Row[]; ended?: Row[] } = {}) {
  const sweeps: Record<string, unknown>[] = []
  const client = {
    from: () => {
      const filters: Record<string, unknown> = {}
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = (col: string, val: unknown) => { filters[col] = val; return chain }
      chain.in = (col: string, val: unknown) => { filters[`in:${col}`] = val; return chain }
      chain.contains = (col: string, val: unknown) => { filters[`contains:${col}`] = val; return chain }
      chain.or = (filter: string) => { filters.or = filter; return chain }
      chain.order = (col: string, options: unknown) => { filters.order = [col, options]; return chain }
      chain.limit = async (n: number) => {
        filters.limit = n
        sweeps.push(filters)
        return { data: filters.status === 'completed' ? rows.held ?? [] : rows.ended ?? [], error: null }
      }
      return chain
    },
  }
  return { client, sweeps }
}

beforeEach(() => {
  vi.clearAllMocks()
  releaseVirtualPortraits.mockResolvedValue(undefined)
  notePortraitReleaseTry.mockResolvedValue(undefined)
  sweepOrphanPortraits.mockResolvedValue(0)
})

describe('sweepVirtualPortraits', () => {
  it('ENG-1688: releases the portraits of a failed or cancelled video on its own account', async () => {
    const failedOptions = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-1' }] }
    const cancelledOptions = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-2' }] }
    const { client, sweeps } = sweepClient({
      ended: [
        { id: 'failed-1', publisher_id: 'u1', options: failedOptions, account_index: 1 },
        { id: 'cancelled-1', publisher_id: 'u2', options: cancelledOptions, account_index: null },
      ],
    })
    await expect(sweepVirtualPortraits(client as never)).resolves.toEqual({ released: 2, orphans: 0 })
    expect(releaseVirtualPortraits).toHaveBeenCalledWith(client, 'u1', 'failed-1', failedOptions, 1)
    expect(releaseVirtualPortraits).toHaveBeenCalledWith(client, 'u2', 'cancelled-1', cancelledOptions, 0)
    expect(sweeps.find(sweep => Array.isArray(sweep['in:status']))).toMatchObject({
      'in:status': ['failed', 'cancelled'],
      'contains:options': { virtualPortraitRelease: 'pending' },
      limit: 5,
    })
  })

  it('ENG-1691: releases a finished video whose own saved copy failed, never one still saving', async () => {
    const options = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-3' }] }
    const { client, sweeps } = sweepClient({
      held: [{ id: 'save-failed-1', publisher_id: 'u1', options, account_index: 1 }],
    })
    await sweepVirtualPortraits(client as never)
    expect(releaseVirtualPortraits).toHaveBeenCalledWith(client, 'u1', 'save-failed-1', options, 1)
    expect(sweeps.find(sweep => sweep.status === 'completed')).toMatchObject({
      status: 'completed',
      'in:reupload_status': ['completed', 'failed'],
      'contains:options': { virtualPortraitRelease: 'pending' },
      limit: 5,
    })
  })

  it('ENG-1688: both release sweeps take the oldest attempt first, and a throw is recorded as an attempt', async () => {
    const stuck = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-9' }] }
    const { client, sweeps } = sweepClient({ ended: [{ id: 'failed-9', publisher_id: 'u1', options: stuck, account_index: 0 }] })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    releaseVirtualPortraits.mockRejectedValueOnce(new Error('database down'))

    await expect(sweepVirtualPortraits(client as never)).resolves.toEqual({ released: 0, orphans: 0 })
    expect(sweeps).toHaveLength(2)
    const before = Date.now()
    for (const sweep of sweeps) {
      expect(sweep.order).toEqual(['options->>virtualPortraitReleaseTriedAt', { ascending: true, nullsFirst: true }])
      // A release that could not finish waits 30 minutes before the sweep tries it again.
      const match = /^options->>virtualPortraitReleaseTriedAt\.is\.null,options->>virtualPortraitReleaseTriedAt\.lt\.(.+)$/.exec(String(sweep.or))
      expect(match).not.toBeNull()
      const cutoffAgo = before - Date.parse(match![1])
      expect(cutoffAgo).toBeGreaterThanOrEqual(30 * 60 * 1000 - 60_000)
      expect(cutoffAgo).toBeLessThanOrEqual(30 * 60 * 1000 + 60_000)
    }
    expect(notePortraitReleaseTry).toHaveBeenCalledExactlyOnceWith(client, 'u1', 'failed-9', stuck)
    error.mockRestore()
  })

  it('ENG-1692: sweeps leftover portraits too, and a failing orphan sweep does not stop the releases', async () => {
    const { client } = sweepClient()
    sweepOrphanPortraits.mockResolvedValueOnce(3)
    await expect(sweepVirtualPortraits(client as never)).resolves.toEqual({ released: 0, orphans: 3 })

    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    sweepOrphanPortraits.mockRejectedValueOnce(new Error('database down'))
    await expect(sweepVirtualPortraits(client as never)).resolves.toEqual({ released: 0, orphans: 0 })
    error.mockRestore()
  })
})
