import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDraft } from '@/components/mission-control/useDraft'

/**
 * ENG-477 — the transcript draft expires.
 *
 * The one thing this helper holds is an interview transcript: a real conversation, naming the
 * client's editorial owner and whoever else was on the call, in their own words. `clear()` runs only
 * after a successful submit, so an onboarding abandoned at screen 3 — a call that went badly, a
 * client who did not sign — left that text in a shared staff laptop's `localStorage` for as long as
 * the browser profile lived.
 *
 * The draft still has to survive the accident it was built for, so the case that matters most is
 * the first one: a recent draft comes back.
 *
 * Storage is stubbed rather than borrowed from the environment, the way
 * `transcript-submitted-latch.test.ts` does it — the runner's `localStorage` is a partial shim.
 */

const KEY = 'transcript:ws-1'
const STORAGE_KEY = `a47:onboarding-draft:${KEY}`
const DAY_MS = 24 * 60 * 60 * 1000

let store: Map<string, string>

beforeEach(() => {
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useDraft — a draft survives an accident, not a quarter', () => {
  it('restores a draft saved an hour ago', async () => {
    store.set(
      STORAGE_KEY,
      JSON.stringify({ text: 'half a transcript', savedAt: Date.now() - 60 * 60 * 1000 }),
    )

    const { result } = renderHook(() => useDraft(KEY))

    await waitFor(() => expect(result.current[0]).toBe('half a transcript'))
  })

  it('does NOT restore one saved eight days ago, and deletes it', async () => {
    store.set(
      STORAGE_KEY,
      JSON.stringify({ text: 'an abandoned onboarding', savedAt: Date.now() - 8 * DAY_MS }),
    )

    const { result } = renderHook(() => useDraft(KEY))

    await waitFor(() => expect(result.current[0]).toBe(''))
    // Removed, not merely ignored. Ignoring it would leave the transcript on disk indefinitely,
    // which is the whole defect.
    expect(store.has(STORAGE_KEY)).toBe(false)
  })

  it('still restores a draft stored in the pre-TTL format, rather than losing it to the change', async () => {
    // A staff browser mid-onboarding when this deploys holds the bare string. Dropping it would be
    // exactly the accident the helper exists to prevent.
    store.set(STORAGE_KEY, 'a transcript saved before the format changed')

    const { result } = renderHook(() => useDraft(KEY))

    await waitFor(() =>
      expect(result.current[0]).toBe('a transcript saved before the format changed'),
    )
  })

  it('stamps what it writes, so a new draft is bounded from the moment it is saved', async () => {
    const { result } = renderHook(() => useDraft(KEY))

    // The restore effect has to have run before a write is allowed to persist — otherwise the hook
    // would overwrite a real draft with the empty initial value.
    await waitFor(() => expect(result.current[0]).toBe(''))
    result.current[1]('freshly pasted')

    await waitFor(() => expect(store.has(STORAGE_KEY)).toBe(true))
    const stored = JSON.parse(store.get(STORAGE_KEY) as string) as {
      text?: string
      savedAt?: number
    }
    expect(stored.text).toBe('freshly pasted')
    expect(typeof stored.savedAt).toBe('number')
  })

  it('degrades to an ordinary empty field when storage throws', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    })

    const { result } = renderHook(() => useDraft(KEY))

    await waitFor(() => expect(result.current[0]).toBe(''))
    expect(() => result.current[1]('typed anyway')).not.toThrow()
  })
})
