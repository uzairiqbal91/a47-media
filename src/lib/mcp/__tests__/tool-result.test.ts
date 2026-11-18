import { describe, expect, it } from 'vitest'
import { textToolResult, withReply } from '../tool-result'

describe('textToolResult (ENG-2189)', () => {
  it('a reply with structured data carries the whole reply there too, so a client showing only that still sees it', () => {
    const text = 'Here is the draft voice for Kettle & Co:\nTone: Calm\n\n## Voice\nCalm.'
    expect(textToolResult(text, { versionId: 'v-1' })).toEqual({
      content: [{ type: 'text', text }],
      structuredContent: { versionId: 'v-1', reply: text },
    })
  })

  it('withReply adds the text to a structured copy built elsewhere, keeping every field (ENG-2196)', () => {
    expect(withReply({ photoToken: 't', mode: 'pick' }, 'Drop the photo in the card.')).toEqual({ photoToken: 't', mode: 'pick', reply: 'Drop the photo in the card.' })
  })

  it('a plain reply has no structured copy', () => {
    expect(textToolResult('Three short questions.')).toEqual({ content: [{ type: 'text', text: 'Three short questions.' }] })
  })
})
