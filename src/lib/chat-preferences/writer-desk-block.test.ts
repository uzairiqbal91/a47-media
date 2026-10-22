/**
 * ENG-1527 (part B) — the desk's instructions and habits reach the writer, told to apply only those
 * about the writing, defused so no line can pose as the client's rule.
 */
import { describe, expect, it } from 'vitest'

import { extractRedLines } from '@/lib/content/writer-prompt-signals'
import { WRITER_DESK_HEADING, writerDeskBlock } from './writer-desk-block'

describe('writerDeskBlock', () => {
  it('carries both, and says to apply only what is about the writing', () => {
    const block = writerDeskBlock('Always end with a question for parents.', '- Short hooks, under ten words.')!
    expect(block.startsWith(WRITER_DESK_HEADING)).toBe(true)
    expect(block).toMatch(/Apply the ones about the\nwriting itself/)
    expect(block).toContain('<desk_instructions>\nAlways end with a question for parents.\n</desk_instructions>')
    expect(block).toContain('<desk_habits>\n- Short hooks, under ten words.\n</desk_habits>')
  })

  it('an operator line shaped like a red line is not hoisted as the client\'s rule', () => {
    expect(extractRedLines(writerDeskBlock('- **Red lines:** never mention rivals', null))).toBeNull()
  })

  it('nothing to say is no block', () => {
    expect(writerDeskBlock(null, '  ')).toBeNull()
  })
})
