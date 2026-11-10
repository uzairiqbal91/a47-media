import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEBOUNCED_SAVE_WAIT_MS, useDebouncedSave } from '../use-debounced-save'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(r => {
    resolve = r
  })
  return { promise, resolve }
}

describe('useDebouncedSave', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('skips the first value and saves after the delay', async () => {
    const saver = vi.fn()
    const { rerender } = renderHook(({ value }) => useDebouncedSave(value, saver, 100), {
      initialProps: { value: 'a' },
    })
    expect(saver).not.toHaveBeenCalled()
    rerender({ value: 'b' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    expect(saver).toHaveBeenCalledTimes(1)
    expect(saver).toHaveBeenCalledWith('b')
  })

  // ENG-1985 — a slow save used to be overtaken by the next one, so the older value could land last.
  it('sends one save at a time, then only the latest value', async () => {
    const pending = [deferred(), deferred()]
    const calls: string[] = []
    const saver = vi.fn((value: string) => {
      calls.push(value)
      return pending[calls.length - 1]?.promise
    })
    const { rerender } = renderHook(({ value }) => useDebouncedSave(value, saver, 100), {
      initialProps: { value: 'a' },
    })

    rerender({ value: 'b' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    expect(calls).toEqual(['b'])

    // Two more values come due while 'b' is still saving: neither is sent yet.
    rerender({ value: 'c' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    rerender({ value: 'd' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    expect(calls).toEqual(['b'])

    await act(async () => {
      pending[0]!.resolve()
    })
    // 'c' is skipped: only the newest value is worth sending.
    expect(calls).toEqual(['b', 'd'])
  })

  it('sends the next value when a save never settles', async () => {
    const calls: string[] = []
    const saver = vi.fn((value: string) => {
      calls.push(value)
      if (value === 'b') return new Promise<void>(() => {})
    })
    const { rerender } = renderHook(({ value }) => useDebouncedSave(value, saver, 100), {
      initialProps: { value: 'a' },
    })
    rerender({ value: 'b' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    rerender({ value: 'c' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    expect(calls).toEqual(['b'])
    await act(async () => {
      vi.advanceTimersByTime(DEBOUNCED_SAVE_WAIT_MS)
    })
    expect(calls).toEqual(['b', 'c'])
  })

  it('keeps going after a failed save', async () => {
    const calls: string[] = []
    const saver = vi.fn(async (value: string) => {
      calls.push(value)
      if (value === 'b') throw new Error('offline')
    })
    const { rerender } = renderHook(({ value }) => useDebouncedSave(value, saver, 100), {
      initialProps: { value: 'a' },
    })
    rerender({ value: 'b' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    rerender({ value: 'c' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    expect(calls).toEqual(['b', 'c'])
  })

  it('flushes the pending value on unmount, behind a save still in flight', async () => {
    const first = deferred()
    const calls: string[] = []
    const saver = vi.fn((value: string) => {
      calls.push(value)
      return value === 'b' ? first.promise : undefined
    })
    const { rerender, unmount } = renderHook(({ value }) => useDebouncedSave(value, saver, 100), {
      initialProps: { value: 'a' },
    })
    rerender({ value: 'b' })
    await act(async () => {
      vi.advanceTimersByTime(100)
    })
    rerender({ value: 'c' })
    unmount()
    expect(calls).toEqual(['b'])
    await act(async () => {
      first.resolve()
    })
    expect(calls).toEqual(['b', 'c'])
  })
})
