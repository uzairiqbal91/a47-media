'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * ENG-477 — text that survives the browser closing.
 *
 * Andre, from the Torchlight AI run-through: *"for whatever changes have been happening here, it
 * should be saved locally. Let's say if the user turns off the computer or it automatically breaks,
 * whatever changes are in progress that they're making here still stay and do not just completely
 * get wiped away."*
 *
 * ─── Why the browser and not the database ───
 *
 * He chose "anything typed or pasted but not yet submitted". That boundary is the point: a
 * half-pasted transcript is not a fact about the client yet, and writing it server-side would make
 * partially-onboarded clients real — rows the chain, the board and the writer would all have to
 * learn to ignore. The cost is that a draft does not follow you to another computer, which is the
 * right trade for something that only has to survive an accident at the same desk.
 *
 * ─── Written on a debounce, read once ───
 *
 * A keystroke-per-write would hit `localStorage` synchronously on the main thread on every letter
 * of a several-thousand-word transcript. The read happens once on mount, in an effect rather than
 * in `useState`'s initialiser, because the server render has no `localStorage` and initialising
 * from it would make the first client render disagree with the server's — a hydration mismatch that
 * React resolves by throwing the restored draft away, which is exactly the bug this prevents.
 *
 * ─── Every access is wrapped ───
 *
 * `localStorage` throws outright in a private window, with site data blocked, and inside some
 * embedded webviews. A draft helper that can crash the page it is protecting is worse than no
 * draft helper, so every read and write is guarded and failure degrades to an ordinary
 * uncontrolled field.
 */

const PREFIX = 'a47:onboarding-draft:'
const DEBOUNCE_MS = 400

export function useDraft(
  key: string,
  initialValue = '',
): [string, (next: string) => void, () => void] {
  const [value, setValue] = useState(initialValue)
  const storageKey = `${PREFIX}${key}`
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  /**
   * Until the restore has run, a write would persist the EMPTY initial value over a real saved
   * draft — the classic self-erasing restore. Nothing is written before this flips.
   */
  const restoredRef = useRef(false)

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(storageKey)
      if (stored) setValue(stored)
    } catch {
      // Private window, blocked site data, or a webview with no storage. Carry on without a draft.
    }
    restoredRef.current = true

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [storageKey])

  const update = useCallback(
    (next: string) => {
      setValue(next)
      if (!restoredRef.current) return

      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        try {
          // An empty field REMOVES the draft rather than storing '': a cleared box means the
          // operator does not want it back, and a stored empty string would restore over a draft
          // saved in another tab.
          if (next) window.localStorage.setItem(storageKey, next)
          else window.localStorage.removeItem(storageKey)
        } catch {
          // Quota exceeded on a very large transcript, or storage unavailable. The field still
          // works; only the safety net is missing.
        }
      }, DEBOUNCE_MS)
    },
    [storageKey],
  )

  /** Drop the draft — called once the SERVER has the content, never before. */
  const clear = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    setValue('')
    try {
      window.localStorage.removeItem(storageKey)
    } catch {
      // Nothing to do: if we cannot remove it, the next mount restores a draft the server already
      // has, which is harmless — the operator sees their own text and can clear it.
    }
  }, [storageKey])

  return [value, update, clear]
}
