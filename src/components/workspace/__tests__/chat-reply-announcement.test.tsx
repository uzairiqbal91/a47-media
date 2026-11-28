import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import { latestAgentReply, plainReplyText, useAgentReplyAnnouncement } from '../chat-reply-announcement'
import type { ChatMessageData } from '../ChatMessage'

const user = (id: string, content: string): ChatMessageData => ({ id, role: 'user', messageType: 'text', content })
const agent = (id: string, content: string, messageType: ChatMessageData['messageType'] = 'text'): ChatMessageData => ({ id, role: 'agent', messageType, content })

describe('latestAgentReply (ENG-507)', () => {
  it('is the newest agent text with words in it, never a tool row, a status or the operator', () => {
    expect(latestAgentReply([
      agent('a1', 'First reply'),
      user('u1', 'Hi'),
      agent('t1', 'research_topic', 'tool_group'),
      agent('s1', 'Working', 'status'),
      agent('a2', '  '),
    ])).toEqual({ id: 'a1', text: 'First reply' })
    expect(latestAgentReply([user('u1', 'Hi')])).toBeNull()
  })

  it('reads Markdown as words, and cuts a long reply short', () => {
    expect(plainReplyText('**Done.** See [the plan](https://x.test/p) and `step 2`\n\n# Next')).toBe('Done. See the plan and step 2 Next')
    // Review: only Markdown's own marks go; names, times and comparisons stay as written.
    expect(plainReplyText('- Scheduled for my_brand_page at ~5pm, reach > 10k\n> quoted *note* and _this_\n| a | b |')).toBe('Scheduled for my_brand_page at ~5pm, reach > 10k quoted note and this a b')
    expect(plainReplyText('Set retries to 2*3 in __config__ for *args, ~~old~~ **new**')).toBe('Set retries to 2*3 in __config__ for *args, old new')
    const long = plainReplyText('word '.repeat(200))
    expect(Array.from(long).length).toBeLessThanOrEqual(401)
    expect(long.endsWith('…')).toBe(true)
    // Never half an emoji at the cut.
    const rockets = plainReplyText('🚀'.repeat(450))
    expect(rockets).toBe(`${'🚀'.repeat(400)}…`)
  })
})

describe('useAgentReplyAnnouncement (ENG-507)', () => {
  type Props = Parameters<typeof useAgentReplyAnnouncement>[0]
  const start = (props: Props) => renderHook((p: Props) => useAgentReplyAnnouncement(p), { initialProps: props })

  it('never reads out the history a chat opens with', () => {
    const hook = start({ messages: [], streaming: false, loading: true, resetKey: 'c1' })
    hook.rerender({ messages: [user('u1', 'Hi'), agent('a1', 'Old reply')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('')
  })

  it('reads a new reply once it has finished arriving, and only once', () => {
    const history = [user('u1', 'Hi'), agent('a1', 'Old reply')]
    const hook = start({ messages: history, streaming: false, loading: false, resetKey: 'c1' })
    const asked = [...history, user('u2', 'Plan a reel')]
    hook.rerender({ messages: [...asked, agent('live', 'Here is')], streaming: true, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('')
    hook.rerender({ messages: [...asked, agent('live', 'Here is the **plan**.')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('Agent replied: Here is the plan.')
    // The finished turn swapped for its saved copy: a new id, the same words. Not read again.
    hook.rerender({ messages: [...asked, agent('saved-1', 'Here is the **plan**.')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('Agent replied: Here is the plan.')
  })

  it('reads a new reply with the same words as the last one ("Done." twice): the live region changes', () => {
    const asked = [user('u1', 'Publish A')]
    const hook = start({ messages: asked, streaming: false, loading: false, resetKey: 'c1' })
    const first = [...asked, agent('a1', 'Done.')]
    hook.rerender({ messages: first, streaming: false, loading: false, resetKey: 'c1' })
    const once = hook.result.current
    expect(once.trim()).toBe('Agent replied: Done.')
    hook.rerender({ messages: [...first, user('u2', 'Publish B'), agent('a2', 'Done.')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('Agent replied: Done.')
    expect(hook.result.current).not.toBe(once)
  })

  it('reads a reply again when it kept growing after it was read (a stream that dropped and picked up)', () => {
    const asked = [user('u1', 'Plan a reel')]
    const hook = start({ messages: asked, streaming: false, loading: false, resetKey: 'c1' })
    hook.rerender({ messages: [...asked, agent('live', 'Here is the')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('Agent replied: Here is the')
    hook.rerender({ messages: [...asked, agent('live', 'Here is the')], streaming: true, loading: false, resetKey: 'c1' })
    hook.rerender({ messages: [...asked, agent('live', 'Here is the full plan.')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('Agent replied: Here is the full plan.')
  })

  it('reads a reply a background run saved, without a stream', () => {
    const history = [agent('a1', 'Started your reel.')]
    const hook = start({ messages: history, streaming: false, loading: false, resetKey: 'c1' })
    hook.rerender({ messages: [...history, agent('a2', 'Your reel is ready.')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('Agent replied: Your reel is ready.')
  })

  it('starts again when another chat is opened: its history is not read out', () => {
    const hook = start({ messages: [], streaming: false, loading: false, resetKey: 'c1' })
    hook.rerender({ messages: [agent('a1', 'New reply')], streaming: false, loading: false, resetKey: 'c1' })
    expect(hook.result.current.trim()).toBe('Agent replied: New reply')
    hook.rerender({ messages: [], streaming: false, loading: true, resetKey: 'c2' })
    expect(hook.result.current.trim()).toBe('')
    hook.rerender({ messages: [agent('b1', 'Other chat reply')], streaming: false, loading: false, resetKey: 'c2' })
    expect(hook.result.current.trim()).toBe('')
  })
})
