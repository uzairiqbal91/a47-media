'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'

import { composeFirstArticleInstruction } from '@/lib/clients/first-article-instruction'
import {
  FIRST_PIECE_PARAM,
  FIRST_PIECE_TOPIC_PARAM,
  isFirstPieceRequest,
  readFirstPieceTopic,
} from './first-piece-param'

/**
 * ENG-477 U7 (KTD5) — **the reader that never existed.**
 *
 * `OnboardingReceipt` has emitted `/w/{id}?prompt=first-piece` since ENG-421 shipped. Nothing read
 * it. Grepped across `src/` on 2026-09-01, `first-piece` occurred exactly once — at the link. The
 * workspace page took no `searchParams` at all, so the button dropped the operator into an empty
 * chat with a dangling query string and had done from day one.
 *
 * This is the destination. `first-piece-param.ts` owns the spelling so the two halves cannot drift,
 * and `first-piece-param-has-a-reader.test.ts` asserts this consumer exists — because a named
 * constant with no reader is the same dead link with better spelling.
 *
 * ─── Why it SENDS rather than prefills ───
 *
 * A prefilled composer would mean onboarding ends on a text box, not an article, which is the one
 * thing ENG-477 exists to change. The operator already consented by clicking "write it" on the
 * previous screen; carrying that consent through the navigation is the point of the param.
 *
 * ─── The three guards, and why each is load-bearing ───
 *
 * Auto-sending on mount is how you get duplicate agent turns, so:
 *
 *   1. **A ref fired-once latch.** React StrictMode double-invokes effects in development, and a
 *      re-render must never re-send. The ref is checked and set synchronously.
 *   2. **Only into an EMPTY conversation.** If there is already a conversation or any message, an
 *      operator is mid-work — this fires into a fresh chat or not at all.
 *   3. **The params are stripped immediately**, before the send. A refresh, a back-navigation or a
 *      restored tab then carries no instruction to re-fire, which is the guard the ref cannot give
 *      because a reload builds a new one.
 *
 * Order matters: strip first, send second. Sending first and stripping after leaves a window where
 * a reload during the request re-arms the whole thing.
 *
 * ─── It fails silently ───
 *
 * A missing or malformed topic sends nothing and leaves a normal, usable chat. The operator can
 * still type. There is no error state, because there is no failure a person watching this screen
 * could act on — and an error card is a bad last impression of onboarding.
 */
export function useFirstPiece({
  workspaceName,
  ready,
  isEmptyConversation,
  onSend,
}: {
  workspaceName: string
  /** The panel is mounted and able to send — history has loaded, transport is up. */
  ready: boolean
  /** No conversation loaded and no messages: a genuinely fresh chat (guard 2). */
  isEmptyConversation: boolean
  onSend: (text: string) => void | Promise<void>
}): { sentFirstPiece: boolean } {
  const searchParams = useSearchParams()
  const router = useRouter()
  const firedRef = useRef(false)
  // Mirrors the ref as STATE, because the caller renders on it (U8's "does this sound like them?"
  // bar). The ref is what guards the send — a ref cannot drive a render, and state cannot be read
  // synchronously inside the effect without reintroducing the double-send this is built to avoid.
  const [sentFirstPiece, setSentFirstPiece] = useState(false)

  useEffect(() => {
    if (firedRef.current) return
    if (!ready || !isEmptyConversation) return

    const intent = searchParams.get(FIRST_PIECE_PARAM) ?? undefined
    if (!isFirstPieceRequest(intent)) return

    const topic = readFirstPieceTopic(searchParams.get(FIRST_PIECE_TOPIC_PARAM) ?? undefined)
    // No topic, nothing to write. The receipt's plain "Write my first piece" link (no topic) lands
    // here too — it opens a usable chat rather than guessing a subject, which is the honest
    // outcome for a link that carries an intent but no story.
    if (!topic) return

    // Latch BEFORE any await, so a re-render during the send cannot start a second one.
    firedRef.current = true

    // Guard 3 — disarm the URL first. `replace`, not `push`: the armed URL must not sit in history
    // where a back-navigation would re-fire it.
    const stripped = new URLSearchParams(searchParams.toString())
    stripped.delete(FIRST_PIECE_PARAM)
    stripped.delete(FIRST_PIECE_TOPIC_PARAM)
    const query = stripped.toString()
    router.replace(query ? `?${query}` : window.location.pathname, { scroll: false })

    let instruction: string
    try {
      instruction = composeFirstArticleInstruction({ topic, workspaceName })
    } catch {
      // A topic that survived `readFirstPieceTopic` and still fails to compose is not something a
      // person on this screen can act on. A usable chat beats an error card.
      return
    }

    setSentFirstPiece(true)
    void onSend(instruction)
  }, [ready, isEmptyConversation, searchParams, router, workspaceName, onSend])

  return { sentFirstPiece }
}
