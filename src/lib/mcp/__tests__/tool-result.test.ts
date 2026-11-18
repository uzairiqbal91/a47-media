import { describe, expect, it } from 'vitest'
import { textToolResult } from '../tool-result'

describe('textToolResult (ENG-2189)', () => {
  it('a reply with structured data carries the whole reply there too, so a client showing only that still sees it', () => {
    const text = 'Here is the draft voice for Kettle & Co:\nTone: Calm\n\n## Voice\nCalm.'
    expect(textToolResult(text, { versionId: 'v-1' })).toEqual({
      content: [{ type: 'text', text }],
      structuredContent: { versionId: 'v-1', reply: text },
    })
  })

  it('a plain reply has no structured copy', () => {
    expect(textToolResult('Three short questions.')).toEqual({ content: [{ type: 'text', text: 'Three short questions.' }] })
  })
})
