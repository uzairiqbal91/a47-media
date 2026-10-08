import { describe, it, expect } from 'vitest'
import {
  groupToolMessagesForDisplay,
  toolGroupHeader,
  toolStepFromMessage,
  labelForToolName,
  toolStepDetail,
} from '@/components/workspace/chat-tool-group'
import { OPERATOR_STEP_FAILURE_TEXT } from '@/components/workspace/chat-ui-messages'
import type { ChatMessageData } from '@/components/workspace/ChatMessage'
import type { ToolGroupStep } from '@/components/workspace/chat-tool-group'

const msg = (over: Partial<ChatMessageData> & { id: string }): ChatMessageData => ({
  role: 'agent',
  messageType: 'text',
  content: '',
  ...over,
})

const stepsOf = (m: ChatMessageData) => (m.metadata?.steps ?? []) as ToolGroupStep[]

describe('groupToolMessagesForDisplay (ENG-212)', () => {
  it('collapses consecutive tool_call rows into one tool_group', () => {
    const out = groupToolMessagesForDisplay([
      msg({ id: 'user-1', role: 'user', content: 'hi' }),
      msg({
        id: 'tool-1',
        messageType: 'tool_call',
        content: 'research_topic: Done',
        metadata: { toolName: 'research_topic', toolCallId: 'c1', done: true },
      }),
      msg({
        id: 'tool-2',
        messageType: 'tool_call',
        content: 'generate_full_pipeline: Done',
        metadata: { toolName: 'generate_full_pipeline', toolCallId: 'c2', done: true },
      }),
      msg({ id: 'agent-1', content: 'Done.' }),
    ])

    expect(out.map((m) => m.messageType)).toEqual(['text', 'tool_group', 'text'])
    expect(stepsOf(out[1]).map((s) => s.toolCallId)).toEqual(['c1', 'c2'])
  })

  it('does not group tool calls separated by another row', () => {
    const out = groupToolMessagesForDisplay([
      msg({
        id: 'tool-1',
        messageType: 'tool_call',
        content: 'research_topic: Done',
        metadata: { toolName: 'research_topic', toolCallId: 'c1' },
      }),
      msg({ id: 'agent-1', content: 'mid' }),
      msg({
        id: 'tool-2',
        messageType: 'tool_call',
        content: 'search_articles: Done',
        metadata: { toolName: 'search_articles', toolCallId: 'c2' },
      }),
    ])

    expect(out.filter((m) => m.messageType === 'tool_group')).toHaveLength(2)
  })

  it('passes non-tool rows through unchanged and in place', () => {
    const status = msg({ id: 's1', messageType: 'status', content: 'Thinking' })
    const note = msg({ id: 'done-1', content: 'Content ready' })
    const out = groupToolMessagesForDisplay([status, note])

    expect(out).toEqual([status, note])
    // Identity, not just equality — `memo` on ChatMessage bails out on reference.
    expect(out[0]).toBe(status)
    expect(out[1]).toBe(note)
  })

  it('leaves a list with no tool calls untouched', () => {
    const input = [msg({ id: 'a', role: 'user', content: 'hi' }), msg({ id: 'b', content: 'hey' })]
    expect(groupToolMessagesForDisplay(input)).toEqual(input)
  })

  // The live turn runs through this too, so `done` has to be DERIVED. Assuming true — as the
  // pre-ENG-214 port did, where grouping only ever ran on settled history — would show a tick
  // beside a tool that is still running.
  it('marks a group with a running step as not done', () => {
    const out = groupToolMessagesForDisplay([
      msg({
        id: 'tool-1',
        messageType: 'tool_call',
        content: 'research_topic: Done',
        metadata: { toolName: 'research_topic', toolCallId: 'c1', done: true },
      }),
      msg({
        id: 'tool-2',
        messageType: 'tool_call',
        content: 'Calling generate_full_pipeline',
        metadata: { toolName: 'generate_full_pipeline', toolCallId: 'c2' },
      }),
    ])

    expect(out[0].metadata?.done).toBe(false)
    expect(stepsOf(out[0]).map((s) => s.status)).toEqual(['done', 'running'])
  })

  it('marks a fully settled group as done', () => {
    const out = groupToolMessagesForDisplay([
      msg({
        id: 'tool-1',
        messageType: 'tool_call',
        content: 'research_topic: Failed',
        metadata: { toolName: 'research_topic', toolCallId: 'c1' },
      }),
    ])

    // Failed is settled, not running — the group stops spinning even though the step went wrong.
    expect(out[0].metadata?.done).toBe(true)
  })
})

describe('toolStepFromMessage', () => {
  it('reads status back off the rendered content strings', () => {
    const running = toolStepFromMessage(
      msg({ id: 'm1', messageType: 'tool_call', content: 'Calling research_topic' }),
    )
    const done = toolStepFromMessage(
      msg({ id: 'm2', messageType: 'tool_call', content: 'research_topic: Done' }),
    )
    const failed = toolStepFromMessage(
      msg({ id: 'm3', messageType: 'tool_call', content: 'research_topic: Failed' }),
    )

    expect([running.status, done.status, failed.status]).toEqual(['running', 'done', 'failed'])
    expect(failed.errorText).toBe(OPERATOR_STEP_FAILURE_TEXT)
    expect(done.errorText).toBeUndefined()
  })

  it('treats metadata.success false as failed even when the content says Done', () => {
    const step = toolStepFromMessage(
      msg({
        id: 'm1',
        messageType: 'tool_call',
        content: 'watch_video: Done',
        metadata: { toolName: 'watch_video', done: true, success: false },
      }),
    )
    expect(step.status).toBe('failed')
    expect(step.errorText).toBe(OPERATOR_STEP_FAILURE_TEXT)
  })

  it('does not invent a failure sentence for a refused approval', () => {
    const step = toolStepFromMessage(
      msg({
        id: 'm1',
        messageType: 'tool_call',
        content: 'publish_content: Failed',
        metadata: { toolName: 'publish_content', done: true, success: false, denied: true },
      }),
    )
    expect(step.status).toBe('failed')
    expect(step.errorText).toBeUndefined()
  })

  it('treats metadata.done as done even when the content says otherwise', () => {
    const step = toolStepFromMessage(
      msg({
        id: 'm1',
        messageType: 'tool_call',
        content: 'Calling research_topic',
        metadata: { toolName: 'research_topic', done: true },
      }),
    )
    expect(step.status).toBe('done')
  })

  it('falls back to the row id when no toolCallId was persisted', () => {
    const step = toolStepFromMessage(msg({ id: 'row-9', messageType: 'tool_call', content: '' }))
    expect(step.toolCallId).toBe('row-9')
  })
})

describe('toolStepDetail', () => {
  it('names the subject from each tool\'s own argument', () => {
    expect(toolStepDetail('research_topic', { topic: 'AI regulation' })).toBe('AI regulation')
    expect(toolStepDetail('search_articles', { keywords: 'climate' })).toBe('climate')
    expect(toolStepDetail('generate_video', { prompt: 'a market explainer' })).toBe(
      'a market explainer',
    )
    expect(toolStepDetail('publish_content', { platforms: ['linkedin', 'x'] })).toBe('linkedin, x')
  })

  // "Researching from where?" is answered by the outlets, and only the result knows them.
  //
  // The envelope matters: EVERY executor in `agent-tools.ts` returns `{ success, data: { … } }`, so
  // the citations sit at `result.data.sources`. Reading `result.sources` — one level too shallow —
  // is the shape this panel shipped with, and it silently fell back to the topic and rendered no
  // chips at all. Both spellings are asserted so the unwrapping cannot regress to either extreme.
  it.each([
    ['the executor envelope', (sources: unknown) => ({ success: true, data: { sources } })],
    ['an unwrapped result', (sources: unknown) => ({ sources })],
  ])('prefers the researched outlets over the topic — %s', (_label, wrap) => {
    const result = wrap([
      { url: 'https://www.reuters.com/a' },
      { url: 'https://reuters.com/b' },
      { url: 'https://ft.com/c' },
    ])
    expect(toolStepDetail('research_topic', { topic: 'AI regulation' }, result)).toBe(
      'reuters.com, ft.com',
    )
  })

  it('summarises rather than listing every outlet', () => {
    const sources = ['a', 'b', 'c', 'd', 'e'].map((h) => ({ url: `https://${h}.com/x` }))
    expect(toolStepDetail('research_topic', {}, { sources })).toBe('a.com, b.com, c.com +2 more')
  })

  it('falls back to the topic when the research returned nothing', () => {
    expect(toolStepDetail('research_topic', { topic: 'AI regulation' }, { sources: [] })).toBe(
      'AI regulation',
    )
  })

  it('shows only the host for url arguments', () => {
    expect(toolStepDetail('watch_video', { url: 'https://www.youtube.com/watch?v=abc' })).toBe(
      'youtube.com',
    )
  })

  it('shows the remember candidate', () => {
    expect(toolStepDetail('remember_desk_habit', { candidate: 'Always default to LinkedIn carousel.' })).toBe(
      'Always default to LinkedIn carousel.',
    )
  })

  // An unmapped tool must lose detail, never gain a JSON dump — ids tell the operator nothing.
  it('returns nothing for an unmapped tool or a missing argument', () => {
    expect(toolStepDetail('get_workspace_status', {})).toBeUndefined()
    expect(toolStepDetail('some_new_tool', { anything: 'here' })).toBeUndefined()
    expect(toolStepDetail('research_topic', undefined)).toBeUndefined()
    expect(toolStepDetail('search_articles', { keywords: '   ' })).toBeUndefined()
  })

  it('rides onto the step so the accordion can render it', () => {
    const out = groupToolMessagesForDisplay([
      msg({
        id: 'tool-1',
        messageType: 'tool_call',
        content: 'Calling search_articles',
        metadata: { toolName: 'search_articles', args: { keywords: 'climate' } },
      }),
    ])
    expect(stepsOf(out[0])[0].detail).toBe('climate')
  })
})

describe('toolGroupHeader', () => {
  const step = (over: Partial<ToolGroupStep>): ToolGroupStep => ({
    toolCallId: 'c',
    toolName: 'research_topic',
    label: 'Researching the topic',
    status: 'done',
    ...over,
  })

  it('names the running step while the group is moving', () => {
    expect(toolGroupHeader([step({ status: 'done' }), step({ status: 'running' })])).toBe(
      'Researching the topic…',
    )
  })

  it('names the single tool once settled', () => {
    expect(toolGroupHeader([step({})])).toBe('Researching the topic')
  })

  it('counts the steps once a multi-tool group settles', () => {
    expect(toolGroupHeader([step({}), step({}), step({})])).toBe('Worked through 3 steps')
  })
})

describe('labelForToolName', () => {
  it('maps a known tool to its operator-facing label', () => {
    expect(labelForToolName('research_topic')).toBe('Researching the topic')
  })

  it('falls back to the raw name for an unknown tool', () => {
    // A tool shipped server-side ahead of its label must still render something.
    expect(labelForToolName('some_new_tool')).toBe('some_new_tool')
  })

  // A persisted row from before `toolName` was stored has only the display string. Without this
  // the whole group renders blank — the one regression grouping could quietly introduce.
  it('strips the display framing when the tool name is missing', () => {
    expect(labelForToolName('', 'Calling research_topic')).toBe('research_topic')
    expect(labelForToolName('', 'research_topic: Done')).toBe('research_topic')
    expect(labelForToolName('', 'research_topic: Failed')).toBe('research_topic')
  })

  it('prefers the known label over the display string', () => {
    expect(labelForToolName('research_topic', 'Calling research_topic')).toBe(
      'Researching the topic',
    )
  })
})
