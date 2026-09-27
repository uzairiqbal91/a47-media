import { describe, expect, it, vi } from 'vitest'

import { createPaintProgressReporter, paintProgressFrom } from './render-paint-progress'

/**
 * ENG-848 (C3) — the per-slide progress write must be cheap (coalesced, one at a time), must never
 * fail a render, and must never land after the render has completed.
 */

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => { resolve = r })
  return { promise, resolve }
}

describe('createPaintProgressReporter', () => {
  it('coalesces a burst into one write carrying the latest count, one write at a time', async () => {
    const gate = deferred()
    const writes: number[] = []
    let concurrent = 0
    let maxConcurrent = 0
    const reporter = createPaintProgressReporter({
      client: {} as never,
      variantId: 'v-1',
      total: 5,
      write: async (progress) => {
        concurrent += 1
        maxConcurrent = Math.max(maxConcurrent, concurrent)
        writes.push(progress.done)
        if (writes.length === 1) await gate.promise
        concurrent -= 1
      },
    })
    reporter.slideFinished()
    reporter.slideFinished()
    reporter.slideFinished()
    expect(writes).toEqual([1])
    gate.resolve()
    await new Promise((r) => setTimeout(r, 0))
    // Slides 2 and 3 finished while the first write was out: ONE follow-up write, with 3.
    expect(writes).toEqual([1, 3])
    expect(maxConcurrent).toBe(1)
    await reporter.close()
  })

  it('close waits for the write in flight, so nothing lands after the render completes', async () => {
    const gate = deferred()
    const writes: number[] = []
    const reporter = createPaintProgressReporter({
      client: {} as never,
      variantId: 'v-1',
      total: 5,
      write: async (progress) => {
        writes.push(progress.done)
        await gate.promise
      },
    })
    reporter.slideFinished()
    reporter.slideFinished()
    let closed = false
    const closing = reporter.close().then(() => { closed = true })
    await Promise.resolve()
    expect(closed).toBe(false)
    gate.resolve()
    await closing
    expect(writes).toEqual([1])
  })

  it('never fails the render when a write throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const reporter = createPaintProgressReporter({
      client: {} as never,
      variantId: 'v-1',
      total: 2,
      write: async () => { throw new Error('db down') },
    })
    reporter.slideFinished()
    await expect(reporter.close()).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('writes nothing after close', async () => {
    const write = vi.fn(async () => {})
    const reporter = createPaintProgressReporter({ client: {} as never, variantId: 'v-1', total: 2, write })
    await reporter.close()
    reporter.slideFinished()
    await new Promise((r) => setTimeout(r, 0))
    expect(write).not.toHaveBeenCalled()
  })

  it('by default merges ONE key, and only onto a variant that is still rendering', async () => {
    const updates: Array<Record<string, unknown>> = []
    let status = 'rendering'
    const row = () => ({
      id: 'v-1',
      content_output_id: 'co-1',
      run_id: 'run-1',
      client_workspace_id: 'ws-1',
      method: 'ai_reference',
      status,
      attempt_number: 1,
      is_selected: false,
      image_urls: [],
      render_metadata: { renderer: 'ai_reference' },
      created_at: '2026-09-26T00:00:00Z',
      updated_at: '2026-09-26T00:00:00Z',
    })
    const client = {
      from: vi.fn(() => {
        const q: Record<string, unknown> = {}
        let isUpdate = false
        q.select = vi.fn(() => q)
        q.eq = vi.fn(() => q)
        q.update = vi.fn((patch: Record<string, unknown>) => {
          isUpdate = true
          updates.push(patch)
          return q
        })
        q.maybeSingle = vi.fn(async () => ({ data: isUpdate ? { ...row(), ...updates[updates.length - 1] } : row(), error: null }))
        return q
      }),
    }
    const reporter = createPaintProgressReporter({ client: client as never, variantId: 'v-1', total: 4 })
    reporter.slideFinished()
    await reporter.close()
    expect(updates).toHaveLength(1)
    expect(updates[0].render_metadata).toEqual({ renderer: 'ai_reference', paint_progress: { done: 1, total: 4 } })

    status = 'pass'
    const late = createPaintProgressReporter({ client: client as never, variantId: 'v-1', total: 4 })
    late.slideFinished()
    await late.close()
    expect(updates).toHaveLength(1)
  })
})

describe('paintProgressFrom', () => {
  it('reads a well-formed record and clamps done to total', () => {
    expect(paintProgressFrom({ done: 3, total: 5 })).toEqual({ done: 3, total: 5 })
    expect(paintProgressFrom({ done: 9, total: 5 })).toEqual({ done: 5, total: 5 })
  })

  it('rejects anything else', () => {
    for (const value of [null, 'x', [], { done: '3', total: 5 }, { done: 1, total: 0 }, { done: -1, total: 3 }]) {
      expect(paintProgressFrom(value)).toBeNull()
    }
  })
})
