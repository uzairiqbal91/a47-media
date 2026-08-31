/**
 * ENG-436 U5 — remembered fold state.
 *
 * Every function here is allowed to fail and none is allowed to throw. Safari in private mode throws
 * on `localStorage` ACCESS, not just on write, so a `typeof window` check is not enough — and a page
 * that 500s because a browser will not remember an accordion is a worse product than one that
 * forgets.
 *
 * ─── Why this file installs its own Storage ───
 *
 * This repo's jsdom exposes `window.localStorage` as an EMPTY PLAIN OBJECT with none of the Storage
 * methods on it, so `getItem` is not a function. That is a faithful accident: it is the same shape
 * the guards exist for, and the last describe block below leans on it deliberately. But it means the
 * happy path cannot be tested against the environment — a suite that only ever saw the broken store
 * would pass with every persistence line deleted. So the working cases install a real in-memory
 * Storage first, and the broken-store cases restore the environment's own.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFoldState, writeFoldState, FOLD_IDS } from '@/lib/mission-control/fold-state'

const USER = 'user-1'
const OTHER = 'user-2'
const KEY = `a47.missionControl.folds.${USER}`

/** The parts of `Storage` this module touches, backed by a Map. */
function installStorage(): { store: Map<string, string> } {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  })
  return { store }
}

describe('fold state, with a working store', () => {
  let store: Map<string, string>

  beforeEach(() => {
    store = installStorage().store
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns nothing open on a first visit', () => {
    expect(readFoldState(USER)).toEqual([])
  })

  it('AE10 — returns what that person left open', () => {
    writeFoldState(USER, ['needs-you'])
    expect(readFoldState(USER)).toEqual(['needs-you'])
  })

  it('AE10 — does NOT apply one person\'s state to another', () => {
    // Two staff sharing a machine should not inherit each other's open sections.
    writeFoldState(USER, ['needs-you'])
    expect(readFoldState(OTHER)).toEqual([])
  })

  it('round-trips every known fold id', () => {
    writeFoldState(USER, [...FOLD_IDS])
    expect(readFoldState(USER)).toEqual([...FOLD_IDS])
  })

  it('persists an empty set — closing the last fold is a state, not a reset', () => {
    writeFoldState(USER, ['needs-you'])
    writeFoldState(USER, [])
    expect(readFoldState(USER)).toEqual([])
    // Proves it wrote the empty set rather than leaving the old value in place.
    expect(store.get(KEY)).toBe('[]')
  })

  it('drops fold ids it does not recognise on read', () => {
    // A stale id would sit in the controlled accordion's value forever — a value it can never clear.
    store.set(KEY, JSON.stringify(['needs-you', 'a-fold-that-was-removed']))
    expect(readFoldState(USER)).toEqual(['needs-you'])
  })

  it('never persists an unknown id', () => {
    writeFoldState(USER, ['needs-you', 'made-up'])
    expect(JSON.parse(store.get(KEY)!)).toEqual(['needs-you'])
  })

  it('returns nothing open for stored junk rather than throwing', () => {
    store.set(KEY, 'not json at all')
    expect(readFoldState(USER)).toEqual([])

    store.set(KEY, JSON.stringify({ needsYou: true }))
    expect(readFoldState(USER)).toEqual([])
  })

  it('returns nothing open when the store itself throws on read', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError: the operation is insecure')
      },
      setItem: () => {},
    })
    expect(() => readFoldState(USER)).not.toThrow()
    expect(readFoldState(USER)).toEqual([])
  })

  it('swallows a quota or private-mode failure on write', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    })
    expect(() => writeFoldState(USER, ['needs-you'])).not.toThrow()
  })
})

describe('fold state, with a store that has no methods at all', () => {
  // A browser with site data disabled exposes the `localStorage` PROPERTY while reading from it is a
  // TypeError. This installs that shape explicitly rather than asserting the host jsdom happens to
  // produce it — an earlier version did assert that, passed locally, and went red in CI, which is
  // the whole failure mode: a test that describes the environment instead of the code.
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('degrades to all-folds-closed instead of crashing the page', () => {
    vi.stubGlobal('localStorage', {})

    expect(() => readFoldState(USER)).not.toThrow()
    expect(readFoldState(USER)).toEqual([])
    expect(() => writeFoldState(USER, ['needs-you'])).not.toThrow()
  })

  it('survives localStorage being absent entirely', () => {
    vi.stubGlobal('localStorage', undefined)

    expect(() => readFoldState(USER)).not.toThrow()
    expect(readFoldState(USER)).toEqual([])
    expect(() => writeFoldState(USER, ['needs-you'])).not.toThrow()
  })
})
