import { describe, it, expect, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useIsPhoneViewport, useViewport, PHONE_VIEWPORT_QUERY } from '@/hooks/useIsPhoneViewport'

type ChangeHandler = (event: MediaQueryListEvent) => void

const realMatchMedia = window.matchMedia

/**
 * `vitest.setup.ts` stubs `matchMedia` to `matches: false` for every test in the
 * suite, so any test asserting the phone branch has to override it here. That is
 * also why the hook exists at all: it is the one phone/desktop split a test can
 * drive, and the Verification Contract's testability rule permits asserting only
 * splits that run through it.
 */
function stubMatchMedia(matches: boolean) {
  const handlers = new Set<ChangeHandler>()

  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: (_type: string, handler: ChangeHandler) => handlers.add(handler),
    removeEventListener: (_type: string, handler: ChangeHandler) => handlers.delete(handler),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia

  return {
    /** Fire a resize across the breakpoint, the way rotating a tablet would. */
    emit(next: boolean) {
      handlers.forEach((handler) => handler({ matches: next } as MediaQueryListEvent))
    },
    get listenerCount() {
      return handlers.size
    },
  }
}

afterEach(() => {
  window.matchMedia = realMatchMedia
  vi.restoreAllMocks()
})

describe('useIsPhoneViewport', () => {
  it('queries the desktop breakpoint from the design tokens and component contract', () => {
    const spy = vi.fn(
      () =>
        ({
          matches: true,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList
    )
    window.matchMedia = spy as unknown as typeof window.matchMedia

    renderHook(() => useIsPhoneViewport())

    expect(spy).toHaveBeenCalledWith(PHONE_VIEWPORT_QUERY)
    expect(PHONE_VIEWPORT_QUERY).toContain('1023.98px')
  })

  it('reports the phone branch once mounted when the query matches', () => {
    stubMatchMedia(true)

    const { result } = renderHook(() => useIsPhoneViewport())

    expect(result.current).toBe(true)
  })

  it('reports desktop when the query does not match', () => {
    stubMatchMedia(false)

    const { result } = renderHook(() => useIsPhoneViewport())

    expect(result.current).toBe(false)
  })

  it('reports desktop on the first render, before the mount effect runs', () => {
    stubMatchMedia(true)

    const seen: boolean[] = []
    renderHook(() => {
      seen.push(useIsPhoneViewport())
      return null
    })

    // The server has no viewport to measure, so the first client render has to
    // agree with it or React tears the tree down and rebuilds it on hydration.
    expect(seen[0]).toBe(false)
    expect(seen[seen.length - 1]).toBe(true)
  })

  it('follows the viewport across the breakpoint', () => {
    const media = stubMatchMedia(false)

    const { result } = renderHook(() => useIsPhoneViewport())
    expect(result.current).toBe(false)

    act(() => media.emit(true))
    expect(result.current).toBe(true)
  })

  it('detaches its listener on unmount', () => {
    const media = stubMatchMedia(true)

    const { unmount } = renderHook(() => useIsPhoneViewport())
    expect(media.listenerCount).toBe(1)

    unmount()
    expect(media.listenerCount).toBe(0)
  })
})

describe('useViewport — the non-mounting gate (R14, R24)', () => {
  it('reports unresolved on the first render and resolved after mount', () => {
    stubMatchMedia(true)

    const seen: Array<{ isPhone: boolean; isResolved: boolean }> = []
    renderHook(() => {
      seen.push(useViewport())
      return null
    })

    // A gate that must not MOUNT its subtree cannot use `isPhone` alone: it reads
    // `false` for this first render, which is long enough to mount the Story Studio
    // wizard, fire its state fetch, and pull the canvas chunk over the network.
    expect(seen[0]).toEqual({ isPhone: false, isResolved: false })
    expect(seen[seen.length - 1]).toEqual({ isPhone: true, isResolved: true })
  })

  it('resolves to desktop when the query does not match', () => {
    stubMatchMedia(false)
    const { result } = renderHook(() => useViewport())
    expect(result.current).toEqual({ isPhone: false, isResolved: true })
  })

  it('stays resolved across a breakpoint change', () => {
    const media = stubMatchMedia(false)
    const { result } = renderHook(() => useViewport())

    act(() => media.emit(true))
    expect(result.current).toEqual({ isPhone: true, isResolved: true })
  })
})
