/**
 * ENG-1323 (Andre, 15 Oct) — a video started in the chat is made after the turn ends; a failure note
 * written minutes later must appear without reopening the chat, so the chat keeps looking for it.
 */
import { describe, expect, it } from 'vitest'

import { awaitsBackgroundVideo } from '../ChatPanel'
import type { ChatMessageData } from '../ChatMessage'

const user = (content: string): ChatMessageData => ({ id: `u-${content}`, role: 'user', messageType: 'text', content })
const agent = (content: string): ChatMessageData => ({ id: `a-${content}`, role: 'agent', messageType: 'text', content })
const tool = (name: string): ChatMessageData => ({ id: `t-${name}`, role: 'agent', messageType: 'tool_call', content: `${name}: Done`, metadata: { toolName: name, done: true } })

describe('awaitsBackgroundVideo', () => {
  it('waits after a video tool and its own note; stops once the next message lands', () => {
    const asked = [user('find that video'), tool('make_reel')]
    expect(awaitsBackgroundVideo(asked)).toBe(true)
    expect(awaitsBackgroundVideo([...asked, agent("I've started looking for it.")])).toBe(true)
    expect(awaitsBackgroundVideo([...asked, agent("I've started looking for it."), agent("I couldn't make that video.")])).toBe(false)
    expect(awaitsBackgroundVideo([...asked, agent('started'), user('thanks')])).toBe(false)
  })

  it('not after any other tool, nor in a chat with no tool at all', () => {
    expect(awaitsBackgroundVideo([user('hi'), tool('research_topic'), agent('done')])).toBe(false)
    expect(awaitsBackgroundVideo([user('hi'), agent('hello')])).toBe(false)
    // A slideshow is made in the background too.
    expect(awaitsBackgroundVideo([user('make a slideshow'), tool('make_slideshow'), agent('started')])).toBe(true)
  })
})
