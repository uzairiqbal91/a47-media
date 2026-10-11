/**
 * A `next/navigation` mock that actually navigates.
 *
 * Since ENG-439 U17 the open content piece lives in a search param rather than component state, so a
 * test that opens a piece needs `router.push` to CHANGE what `useSearchParams` returns and to
 * re-render the tree — a mock returning a fixed `new URLSearchParams()` makes every open a no-op and
 * every such test fail for a reason that has nothing to do with what it is checking.
 *
 * Backed by `useSyncExternalStore` so a push re-renders every subscriber the way the real router
 * does, rather than mutating a variable React never hears about.
 */
import { vi } from 'vitest'

let params = new URLSearchParams()
let path = '/w/ws-1'
const listeners = new Set<() => void>()

export const routerMockState = {
  get params() {
    return params
  },
  get pathname() {
    return path
  },
  /** Reset between tests — a leaked `?piece=` opens a panel in the next test's first render. */
  reset(pathname = '/w/ws-1') {
    params = new URLSearchParams()
    path = pathname
    listeners.forEach((l) => l())
  },
}

function navigate(url: string) {
  const q = url.indexOf('?')
  path = q === -1 ? url : url.slice(0, q)
  params = new URLSearchParams(q === -1 ? '' : url.slice(q + 1))
  listeners.forEach((l) => l())
}

export const routerPush = vi.fn(navigate)
export const routerReplace = vi.fn(navigate)
export const routerRefresh = vi.fn()
export const routerPrefetch = vi.fn()

export async function makeRouterMock() {
  const React = await import('react')
  const subscribe = (l: () => void) => {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }
  const snapshot = () => params
  return {
    useRouter: () => ({ push: routerPush, replace: routerReplace, refresh: routerRefresh, prefetch: routerPrefetch, back: vi.fn() }),
    usePathname: () => path,
    useSearchParams: () => React.useSyncExternalStore(subscribe, snapshot, snapshot),
  }
}
