/**
 * ENG-1526 (part B) — what a suggested Voice/Rules update may be: grounded in the shelf word for
 * word, a Voice passage that really is in the document, and Rules additions only.
 */
import { describe, expect, it } from 'vitest'

import { buildSuggestionsPrompt, checkSuggestionsReply, locateVoicePassage, rulesValueWithAdditions, type SuggestionSourceDocs } from '../knowledge-suggestions-prompt'
import type { BriefSourceItem } from '../knowledge-brief-prompt'

const guide: BriefSourceItem = {
  id: 'guide',
  kind: 'file',
  title: 'Field guide.docx',
  sections: [{ label: 'section 1', text: 'We never start with the technology. Every story we tell starts with one child and one evening of homework.' }],
}
const docs: SuggestionSourceDocs = {
  clientName: 'Torchlight',
  voiceMd: '## Voice\n\nWe lead with   the technology and what the panels can do.\n\n## Structure\nShort paragraphs.',
  rules: { 'section_15.things_we_never_do': 'Never use exclamation marks.', 'section_3.banned_beats': ['Party politics'] },
}
const labels = new Map([['S1', 'guide']])

describe('buildSuggestionsPrompt', () => {
  it('sends Voice, Rules and the shelf in their own registered wrappers', () => {
    const { user, system } = buildSuggestionsPrompt(docs, [guide])
    expect(user).toContain('<master_lens>')
    expect(user).toContain('### section_15.things_we_never_do — Things we never do\nNever use exclamation marks.')
    expect(user).toContain('<knowledge_source>\nS1 · Field guide.docx')
    expect(system).toMatch(/Never suggest removing a rule/)
  })
})

describe('checkSuggestionsReply', () => {
  const evidence = { source: 'S1', quote: 'We never start with the technology.' }

  it('keeps a Voice change whose passage is in the document (spacing forgiven) and grounded in the shelf', () => {
    const { suggestions } = checkSuggestionsReply(
      { suggestions: [{ target: 'voice', voice_passage: 'We lead with the technology and what the panels can do.', replacement: 'We lead with one child and one evening of homework.', reason: 'The guide says never start with the technology.', ...evidence }] },
      docs, [guide], labels,
    )
    expect(suggestions).toEqual([expect.objectContaining({ target: 'voice', voicePassage: 'We lead with   the technology and what the panels can do.', itemTitle: 'Field guide.docx' })])
  })

  it('drops a Voice passage that is not in the document, a quote not in the shelf, and an unknown field', () => {
    const { suggestions, dropped } = checkSuggestionsReply(
      {
        suggestions: [
          { target: 'voice', voice_passage: 'Something the Voice never said at all.', replacement: 'x', reason: 'r', ...evidence },
          { target: 'rules', field_key: 'section_15.red_lines', add: ['Never show a child\'s face.'], reason: 'r', source: 'S1', quote: 'We protect every child\'s identity.' },
          { target: 'rules', field_key: 'section_99.made_up', add: ['x'], reason: 'r', ...evidence },
        ],
      },
      docs, [guide], labels,
    )
    expect(suggestions).toHaveLength(0)
    expect(dropped).toBe(3)
  })

  it('keeps only Rules additions that are not already there', () => {
    const { suggestions } = checkSuggestionsReply(
      { suggestions: [{ target: 'rules', field_key: 'section_3.banned_beats', add: ['party politics', 'Charity framing of solar light'], reason: 'r', ...evidence }] },
      docs, [guide], labels,
    )
    expect(suggestions).toEqual([expect.objectContaining({ target: 'rules', fieldKey: 'section_3.banned_beats', proposed: ['Charity framing of solar light'] })])
  })
})

describe('the review fixes', () => {
  it('drops a Voice change that alters headings, and a Rules line the routine owns', () => {
    const { suggestions, dropped } = checkSuggestionsReply(
      {
        suggestions: [
          { target: 'voice', voice_passage: 'We lead with the technology and what the panels can do.', replacement: '## Children first\nWe lead with one child.', reason: 'r', source: 'S1', quote: 'We never start with the technology.' },
          { target: 'rules', field_key: 'section_3.banned_beats', add: ['Routine off-limits: solar subsidies'], reason: 'r', source: 'S1', quote: 'We never start with the technology.' },
        ],
      },
      docs, [guide], labels,
    )
    expect(suggestions).toHaveLength(0)
    expect(dropped).toBe(2)
  })
})

describe('applying', () => {
  it('locates a passage despite spacing, and nothing when it has moved', () => {
    expect(locateVoicePassage(docs.voiceMd!, 'We lead with the technology')).toBe('We lead with   the technology')
    expect(locateVoicePassage(docs.voiceMd!, 'We lead with the people')).toBeNull()
  })

  it('adds to a text field as a new paragraph and to a list as new entries, never replacing', () => {
    expect(rulesValueWithAdditions('Never use exclamation marks.', ['Never start with the technology.'], false)).toBe('Never use exclamation marks.\n\nNever start with the technology.')
    expect(rulesValueWithAdditions(['Party politics'], ['Party politics', 'Charity framing'], true)).toEqual(['Party politics', 'Charity framing'])
    expect(rulesValueWithAdditions(undefined, ['First rule.'], false)).toBe('First rule.')
  })
})
