import { useEffect, useRef, useState } from 'react'
import type { ChatMessageData } from './ChatMessage'

/** How much of a reply a screen reader is read out: the rest stays in the transcript. */
const MAX_ANNOUNCED_CHARS = 400

/** The newest agent reply in the transcript: the last agent text message with words in it. PURE. */
export function latestAgentReply(messages: readonly ChatMessageData[]): { id: string; text: string } | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'agent' || message.messageType !== 'text') continue
    const text = plainReplyText(message.content)
    if (text) return { id: message.id, text }
  }
  return null
}

/**
 * A reply's Markdown as a screen reader should hear it: links as their words, without emphasis stars, code ticks, heading,
 * quote or list marks, and table bars; a `snake_case` name, "~5pm" or "a > b" kept as written. Cut short. PURE.
 */
export function plainReplyText(markdown: string): string {
  const plain = markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>+|[-*+])\s+/gm, '')
    // Emphasis only where its marks pair round words: `__init__`, `2*3` and `my_brand_page` stay.
    .replace(/(\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}_*])([*_])(?=[^\s*_])(.+?)(?<=[^\s*_])\1(?![\p{L}\p{N}_*])/gu, '$2')
    .replace(/`+/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // By character, not UTF-16 unit: an emoji is never cut in half.
  const chars = Array.from(plain)
  return chars.length > MAX_ANNOUNCED_CHARS ? `${chars.slice(0, MAX_ANNOUNCED_CHARS).join('').trimEnd()}…` : plain
}

/**
 * ENG-507 — what the chat's live region says: each new agent reply, once it has finished arriving (streamed, or saved by
 * a run in the background). The history a chat opens with is never read out, and a reply is read once, even when the
 * finished turn is swapped for its saved copy (the old row gone, a new id, the same words). A new reply with the same
 * words as the last ("Done." twice) is read; so is a reply that kept growing after it was read (a dropped stream that
 * picked up again).
 */
export function useAgentReplyAnnouncement(params: {
  messages: readonly ChatMessageData[]
  /** The agent is still answering: wait for the whole reply. */
  streaming: boolean
  /** The chat's history is loading: nothing to read out yet. */
  loading: boolean
  /** Changes when another chat is opened or a new one started: its history becomes the new starting point. */
  resetKey: string
}): string {
  const { messages, streaming, loading, resetKey } = params
  const [announcement, setAnnouncement] = useState({ text: '', count: 0 })
  // Undefined: this chat's starting point is not taken yet (it is taken once its history has loaded).
  const lastRef = useRef<{ id: string; text: string } | null | undefined>(undefined)

  useEffect(() => {
    lastRef.current = undefined
    setAnnouncement((current) => ({ text: '', count: current.count }))
  }, [resetKey])

  useEffect(() => {
    if (loading) return
    const latest = latestAgentReply(messages)
    if (lastRef.current === undefined) {
      lastRef.current = latest
      return
    }
    if (streaming || !latest) return
    const last = lastRef.current
    if (last && last.id === latest.id && last.text === latest.text) return
    const replaced = last !== null && last.id !== latest.id && !messages.some((message) => message.id === last.id)
    if (last && replaced && last.text === latest.text) {
      lastRef.current = latest
      return
    }
    lastRef.current = latest
    // Review: the same words twice ("Done.") must still change the live region, or nothing is read the second time.
    setAnnouncement((current) => ({ text: `Agent replied: ${latest.text}`, count: current.count + 1 }))
  }, [messages, streaming, loading, resetKey])

  // An unseen no-break space on every other reply: each one changes the region's text.
  return announcement.text ? `${announcement.text}${announcement.count % 2 === 0 ? '\u00a0' : ''}` : ''
}
