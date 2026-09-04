import { describe, expect, it } from 'vitest'

import { buildLengthLine, NO_LENS_SENTINEL, type ResolvedWriterConstraints } from '../writer-constraints'
import { buildWriterPromptSpine } from '@/lib/content/writer-prompt-spine'

const HOUSE: ResolvedWriterConstraints = {
  constraints: {
    maxSentenceWords: 20, maxParagraphSentences: 4,
    forbidBodyQuestions: false, forbidBodyExclamations: false,
    questionExemption: null, exclamationExemption: null, derivedFields: [],
  },
  provenance: 'house', confirmationCoverage: null, confirmedForVersionId: null,
}

/**
 * ENG-549. This function exists because the length line was assembled inline in one writer branch
 * and simply absent from the one beside it — so a client who confirmed 600-800 words was told
 * nothing about length on 17 live articles. Nobody removed it; it was never there.
 *
 * A shared builder is the smallest thing that ends that for this constraint: a branch cannot forget
 * a line it does not write. These tests pin the precedence so a future edit cannot quietly reorder it.
 */

describe('buildLengthLine — precedence', () => {
  it('the operator\'s number wins over the client\'s band', () => {
    // A request is a specific instruction about THIS piece; the band is a standing default.
    const line = buildLengthLine({
      operatorWords: 400,
      targetArticleWords: 700,
      articleLength: { min: 600, max: 800 },
    })
    expect(line).toBe('Target length: about 400 words.')
    expect(line).not.toContain('600')
  })

  it('the confirmed band is used when no operator number was set', () => {
    const line = buildLengthLine({
      operatorWords: null,
      targetArticleWords: 700,
      articleLength: { min: 600, max: 800 },
    })
    expect(line).toContain('600-800 words')
    // The band is what the finished piece is COUNTED against, and the line says so.
    expect(line).toContain('checked against it')
  })

  it('falls back to the measured target when the client confirmed no band', () => {
    const line = buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: null })
    expect(line).toContain('words')
    // Different wording on purpose: this is what the publication WRITES, not what it requires.
    expect(line).toContain('actually writes')
    expect(line).not.toContain('checked against it')
  })

  it('says NOTHING when there is no length to state', () => {
    // Deliberate. It used to say "No fixed length — match what the format naturally calls for",
    // which is not permissive: the storyboard carries per-section word budgets, so that phrasing
    // was overridden by an outline the writer treated as the spec. Silence leaves the storyboard
    // as the only voice on length, which is honest.
    expect(buildLengthLine({ operatorWords: null, targetArticleWords: null, articleLength: null })).toBe('')
    expect(buildLengthLine({ operatorWords: null, targetArticleWords: 0, articleLength: null })).toBe('')
  })

  it('handles a one-sided band', () => {
    expect(buildLengthLine({ operatorWords: null, targetArticleWords: null, articleLength: { min: 600, max: null } }))
      .toContain('at least 600 words')
    expect(buildLengthLine({ operatorWords: null, targetArticleWords: null, articleLength: { min: null, max: 800 } }))
      .toContain('no more than 800 words')
  })
})

describe('the empty case leaves a prompt byte-identical', () => {
  it('returns an empty string, never a placeholder', () => {
    const line = buildLengthLine({ operatorWords: null, targetArticleWords: undefined, articleLength: undefined })
    expect(line).toBe('')
  })

  it('is rendered by the REAL spine, not a local template this test invents', () => {
    // ENG-549 review, finding 2. The previous version rendered its own `render()` string and
    // asserted a property no production code had — vacuous the moment the pipeline stopped
    // interpolating the line that way, which is exactly what the spine refactor did.
    //
    // Pointed at `buildWriterPromptSpine` instead: an empty line must leave no visible residue in
    // the prompt the writer actually receives, and a real one must appear in it.
    const base = {
      protectedTopicPrompt: 'x', articleTitle: 't', articleContent: 'c',
      verifiedEvidence: '', angleContext: '', storyboardBlock: '',
      lensMarkdown: NO_LENS_SENTINEL, writerConstraints: HOUSE, brandContext: null,
      framedRedLines: '', formatSection: '## REQUESTED FORMAT\nx', closingInstruction: 'Write it.',
    }
    const empty = buildWriterPromptSpine({ ...base, lengthLine: '' })
    expect(empty).not.toContain('Target length')

    const set = buildWriterPromptSpine({
      ...base,
      lengthLine: buildLengthLine({ operatorWords: 400, targetArticleWords: null, articleLength: null }),
    })
    expect(set).toContain('Target length: about 400 words.')
  })
})
