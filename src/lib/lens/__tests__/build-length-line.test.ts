import { describe, expect, it } from 'vitest'

import { buildLengthLine } from '../writer-constraints'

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

  it('RENDERS byte-identically to the pre-change template', () => {
    // The previous version of this test asserted `''` and called that byte-identity without
    // rendering anything. It was not: interpolating the bare builder left `---\n\n\nGenerate`
    // where the old template had `---\n\nGenerate` — a stray blank line for every workspace with
    // no confirmed length. The separator has to ride WITH the line.
    const render = (line: string) => `---${line ? `\n${line}\n` : ''}\nGenerate publish-ready content`
    const before = '---\nGenerate publish-ready content'

    expect(render(buildLengthLine({ operatorWords: null, targetArticleWords: null, articleLength: null })))
      .toBe(before)
    expect(render(buildLengthLine({ operatorWords: 400, targetArticleWords: null, articleLength: null })))
      .toBe('---\nTarget length: about 400 words.\n\nGenerate publish-ready content')
  })
})
