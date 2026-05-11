/**
 * Tests for `useDebouncedSave` (B4 / rel-001).
 *
 * Coverage:
 *   - Happy path: typing → wait debounceMs → saver fires once with latest value
 *   - Multiple changes within window batch into one fire
 *   - First render does NOT fire (server-loaded initial value)
 *   - Flush on unmount fires the latest pending value when the timer
 *     hasn't yet elapsed (the rel-001 fix)
 *   - Unmount with no pending change does NOT fire (no spurious save)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useDebouncedSave } from '@/lib/clients/use-debounced-save'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useDebouncedSave', () => {
  it('skips the initial render', () => {
    const saver = vi.fn()
    renderHook(({ value }) => useDebouncedSave(value, saver, 500), {
      initialProps: { value: 'a' },
    })
    vi.advanceTimersByTime(1000)
    expect(saver).not.toHaveBeenCalled()
  })

  it('fires the saver after the debounce window elapses', () => {
    const saver = vi.fn()
    const { rerender } = renderHook(
      ({ value }) => useDebouncedSave(value, saver, 500),
      { initialProps: { value: 'a' } },
    )
    rerender({ value: 'b' })
    vi.advanceTimersByTime(499)
    expect(saver).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(saver).toHaveBeenCalledTimes(1)
    expect(saver).toHaveBeenCalledWith('b')
  })

  it('batches multiple rapid changes into a single save with the latest value', () => {
    const saver = vi.fn()
    const { rerender } = renderHook(
      ({ value }) => useDebouncedSave(value, saver, 500),
      { initialProps: { value: 'a' } },
    )
    rerender({ value: 'b' })
    vi.advanceTimersByTime(200)
    rerender({ value: 'c' })
    vi.advanceTimersByTime(200)
    rerender({ value: 'd' })
    vi.advanceTimersByTime(499)
    expect(saver).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(saver).toHaveBeenCalledTimes(1)
    expect(saver).toHaveBeenCalledWith('d')
  })

  it('flush-on-unmount: fires the latest pending value when the timer has not fired', () => {
    // rel-001: the fix. Before this hook tracked pending vs saved, an
    // unmount during the debounce window dropped the AM's typing on the
    // floor.
    const saver = vi.fn()
    const { rerender, unmount } = renderHook(
      ({ value }) => useDebouncedSave(value, saver, 1000),
      { initialProps: { value: 'a' } },
    )
    rerender({ value: 'b' })
    // 200ms in — well before the 1000ms fire. Unmount now.
    vi.advanceTimersByTime(200)
    expect(saver).not.toHaveBeenCalled()
    unmount()
    // Flush ran synchronously inside the cleanup; the saver should have
    // been called exactly once with the latest value.
    expect(saver).toHaveBeenCalledTimes(1)
    expect(saver).toHaveBeenCalledWith('b')
  })

  it('flush-on-unmount: no fire when value never changed past the initial render', () => {
    const saver = vi.fn()
    const { unmount } = renderHook(
      ({ value }) => useDebouncedSave(value, saver, 1000),
      { initialProps: { value: 'a' } },
    )
    unmount()
    expect(saver).not.toHaveBeenCalled()
  })

  it('flush-on-unmount: no fire when the pending value already saved successfully', () => {
    const saver = vi.fn()
    const { rerender, unmount } = renderHook(
      ({ value }) => useDebouncedSave(value, saver, 500),
      { initialProps: { value: 'a' } },
    )
    rerender({ value: 'b' })
    vi.advanceTimersByTime(500)
    expect(saver).toHaveBeenCalledTimes(1)
    // Save already landed — unmount should NOT re-fire.
    unmount()
    expect(saver).toHaveBeenCalledTimes(1)
  })
})
