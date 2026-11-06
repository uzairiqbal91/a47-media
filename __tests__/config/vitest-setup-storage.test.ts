/**
 * The test environment's own `localStorage`, asserted rather than assumed.
 *
 * Node 25 exposes a global `localStorage` whose every method is `undefined` unless the process was
 * started with a `--localstorage-file` path, and vitest's jsdom environment hands THAT object to
 * `window.localStorage` — it shadows jsdom's real Storage rather than filling a gap. Any suite that
 * stores anything then dies on `x is not a function`.
 *
 * That is not hypothetical: it took `main` red. `DashboardNav` began remembering its collapsed rail
 * in `localStorage`, which made it the first suite in the repo to store anything, and all six of its
 * tests failed on `window.localStorage.clear is not a function` — a defect that had been sitting in
 * the environment the whole time, invisible because nothing had reached for storage yet.
 *
 * `vitest.setup.dom.ts` installs a Map-backed Storage when the global one has no `setItem`. This file
 * guards that seam directly, so the next person to hit a broken storage API gets a failure that says
 * WHICH LAYER is wrong, instead of six unrelated component tests going red at once. It is also the
 * cheap way to notice when a future Node or jsdom starts behaving, and the stub can be deleted.
 */
import { describe, expect, it } from 'vitest'

describe.each(['localStorage', 'sessionStorage'] as const)('%s in the test environment', (key) => {
  const storage = () => (window as unknown as Record<string, Storage>)[key]

  it('exposes the whole Storage surface as callable functions', () => {
    for (const method of ['getItem', 'setItem', 'removeItem', 'clear', 'key'] as const) {
      expect(typeof storage()[method], `${key}.${method}`).toBe('function')
    }
    expect(typeof storage().length).toBe('number')
  })

  it('round-trips a value and clears it', () => {
    storage().clear()
    expect(storage().getItem('a47-probe')).toBeNull()

    storage().setItem('a47-probe', 'kept')
    expect(storage().getItem('a47-probe')).toBe('kept')
    expect(storage().length).toBe(1)
    expect(storage().key(0)).toBe('a47-probe')

    storage().removeItem('a47-probe')
    expect(storage().getItem('a47-probe')).toBeNull()

    storage().setItem('a47-probe', 'again')
    storage().clear()
    expect(storage().getItem('a47-probe')).toBeNull()
    expect(storage().length).toBe(0)
  })

  /**
   * Real Storage stringifies on the way in. A stub that kept the live reference would let a test
   * pass on an object it never actually serialised — the component would read back a live object in
   * tests and a JSON string in a browser, and only the browser would be wrong.
   */
  it('stringifies values, like the real Storage does', () => {
    storage().clear()
    storage().setItem('a47-probe', 42 as unknown as string)
    expect(storage().getItem('a47-probe')).toBe('42')
    storage().clear()
  })

  /** A missing key is `null`, never `undefined` — callers branch on `=== null`. */
  it('returns null for a key that was never set', () => {
    storage().clear()
    expect(storage().getItem('never-written')).toBeNull()
  })

  /**
   * `globalThis` matters as much as `window`: Node's broken copy lives there, so a module reaching
   * for the bare global must not get it back after the stub is installed on the window alone.
   */
  it('is the same object on window and globalThis', () => {
    expect((globalThis as unknown as Record<string, Storage>)[key]).toBe(storage())
  })
})
