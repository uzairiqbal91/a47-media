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
 *
 * ─── And it EXPIRES ───
 *
 * The one draft this holds is an interview transcript: a recording of a real conversation, naming
 * the client's editorial owner and whoever else was on the call, in their own words. `clear()` runs
 * only after a successful submit, so an onboarding abandoned at screen 3 — a call that went badly,
 * a client who did not sign — left that transcript sitting in a staff laptop's `localStorage`
 * indefinitely, on a machine several people use.
 *
 * Andre asked for this to survive "if the user turns off the computer or it automatically breaks".
 * That is an accident at the same desk, measured in hours. Seven days keeps a legitimately resumed
 * draft (a call written up the next morning, a week off in between) and stops the transcript from
 * being permanent. Expiry is checked on READ and deletes the entry, so an abandoned draft is gone
 * the next time anyone opens that screen rather than only when someone remembers to clear it.
 *
 * The sibling latch (`transcript-submitted-latch.ts`) already bounds its own value the same way.
 */

const PREFIX = 'a47:onboarding-draft:'
const DEBOUNCE_MS = 400
/** Seven days. Long enough to resume a real draft; short enough that an abandoned one goes away. */
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

interface StoredDraft {
  text: string
  /** `Date.now()` at the last write. Absent in the pre-TTL format; see `readDraft`. */
  savedAt?: number
}

/**
 * The stored draft, or null if there is none, it has expired, or storage is unavailable.
 *
 * An expired entry is REMOVED here rather than merely ignored — leaving it would mean the text
 * stays on disk for as long as the browser profile does, which is the thing being fixed.
 */
function readDraft(storageKey: string): string | null {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(storageKey)
  } catch {
    return null
  }
  if (!raw) return null

  let parsed: StoredDraft
  try {
    parsed = JSON.parse(raw) as StoredDraft
  } catch {
    // Pre-TTL format: the bare text. Restore it — losing a real draft to a format change would be
    // exactly the accident this helper exists to prevent — and the write that follows stamps it, so
    // it is bounded from here on.
    return raw
  }

  if (typeof parsed?.text !== 'string') return null
  if (typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt > DRAFT_TTL_MS) {
    try {
      window.localStorage.removeItem(storageKey)
    } catch {
      // Unreadable-but-unremovable is not a state worth handling; the value is not returned either
      // way, so the operator sees an empty box, which is correct.
    }
    return null
  }
  return parsed.text
}

function writeDraft(storageKey: string, text: string): void {
  const payload: StoredDraft = { text, savedAt: Date.now() }
  window.localStorage.setItem(storageKey, JSON.stringify(payload))
}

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
    // Private window, blocked site data, an expired draft or a webview with no storage all answer
    // null here, and the field is simply empty.
    const stored = readDraft(storageKey)
    if (stored) setValue(stored)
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
          if (next) writeDraft(storageKey, next)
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
