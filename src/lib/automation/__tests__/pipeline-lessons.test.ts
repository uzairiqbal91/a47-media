import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * ENG-892 — source-text guards on the two pipeline seams the lessons depend on. The same idiom as
 * `pipeline-writer-input-completeness.test.ts`: the seams live deep inside `generateContentForRun`,
 * and what rots is the ORDER and the TEMPLATE, which reading the source catches directly.
 */
const pipeline = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')

describe('the caption template no longer orders hashtags', () => {
  // Saqib: "Never use hashtags" applied, forwarded by the chat, and in his guideline — and 31 of 35
  // carousels still carried hashtags, because the output template said "then 3-6 relevant hashtags".
  it('asks for hashtags nowhere unless the guideline or a lesson does', () => {
    expect(pipeline).not.toMatch(/3-6 relevant hashtags/)
    expect(pipeline).toContain("add hashtags only if they ask for them")
    expect(pipeline).toContain("hashtags only if the brand guideline or the client's lessons ask for them")
  })
})

describe('the lesson check sits at the shared carousel funnel', () => {
  it('runs before the Sources gate, so a rewrite is held to that gate too', () => {
    const check = pipeline.indexOf('await enforceLessonsOnCarouselCopy(')
    const gate = pipeline.indexOf('if (hasUntrustedSourcesMarker(nonCanonicalGeneratedPayload))')
    expect(check).toBeGreaterThan(-1)
    expect(gate).toBeGreaterThan(check)
  })

  it('records its result only after the piece is saved', () => {
    const insert = pipeline.indexOf(".from('content_outputs')\n    .insert(insertPayload)")
    const record = pipeline.indexOf('await persistLessonCheck(')
    expect(insert).toBeGreaterThan(-1)
    expect(record).toBeGreaterThan(insert)
  })
})

describe('ENG-987 — the source-number check sits at the same funnel', () => {
  it('runs before the lesson check (whose rewrite may never add a figure back) and before the Sources gate', () => {
    const numbers = pipeline.indexOf('await enforceSourceNumbers(')
    const lessons = pipeline.indexOf('await enforceLessonsOnCarouselCopy(')
    const gate = pipeline.indexOf('if (hasUntrustedSourcesMarker(nonCanonicalGeneratedPayload))')
    expect(numbers).toBeGreaterThan(-1)
    expect(lessons).toBeGreaterThan(numbers)
    expect(gate).toBeGreaterThan(numbers)
  })

  it('checks against the SAME sources the piece stores, and holds a piece it could not clear', () => {
    const block = pipeline.slice(pipeline.indexOf('await enforceSourceNumbers('), pipeline.indexOf('await enforceLessonsOnCarouselCopy('))
    expect(block).toContain('sources: provenanceSources')
    expect(block).toContain("insertPayload.review_status = 'pending_review'")
    expect(pipeline).toContain('insertPayload.sources = provenanceSources')
  })

  it('ENG-980 — knows the brand\'s names (from the run\'s workspace) and whether the piece is the operator\'s own copy', () => {
    const block = pipeline.slice(pipeline.indexOf('await enforceSourceNumbers('), pipeline.indexOf('await enforceLessonsOnCarouselCopy('))
    expect(block).toContain('brandNames: brandNamesFor(')
    expect(block).toContain('ownCopy: Boolean(ownCopyArticle)')
    expect(pipeline).toMatch(/client_workspaces!runs_client_workspace_id_fkey \(\s*name, content_language/)
  })
})

describe('ENG-989 — a lesson still broken after the rewrites holds the piece', () => {
  it('saves it pending_review, read by THE hold rule on the record the check returned', () => {
    const block = pipeline.slice(pipeline.indexOf('await enforceLessonsOnCarouselCopy('), pipeline.indexOf('if (hasUntrustedSourcesMarker(nonCanonicalGeneratedPayload))'))
    expect(block).toContain("if (lessonCheckHold(enforced.record).broken) insertPayload.review_status = 'pending_review'")
  })
})

describe('ENG-990 — the reader-note check runs on every reader-facing text, not just the slides', () => {
  it('reads a text body after every mutator, before the §15 verdict hashes it and before the Sources append', () => {
    const check = pipeline.indexOf('await enforceReaderNotesOnText(')
    const requirements = pipeline.indexOf("console.error('[article-requirements] check did not complete'")
    const guideline = pipeline.indexOf('// §15 COMPLIANCE — the judge, one repair, and a re-judge')
    const append = pipeline.indexOf('parsed = appendFootnoteToTextContent(parsed, provenanceSources)')
    expect(requirements).toBeGreaterThan(-1)
    expect(check).toBeGreaterThan(requirements)
    expect(guideline).toBeGreaterThan(check)
    expect(append).toBeGreaterThan(check)
    expect(pipeline).toContain("...(readerNotesHeld ? { review_status: 'pending_review' } : {}),")
  })

  it('reads the caption at the carousel funnel, before the lesson check and the Sources gate, and holds what it cannot clear', () => {
    const check = pipeline.indexOf('await enforceReaderNotesOnCaption(')
    const lessons = pipeline.indexOf('await enforceLessonsOnCarouselCopy(')
    const gate = pipeline.indexOf('if (hasUntrustedSourcesMarker(nonCanonicalGeneratedPayload))')
    expect(check).toBeGreaterThan(pipeline.indexOf('await enforceSourceNumbers('))
    expect(lessons).toBeGreaterThan(check)
    expect(gate).toBeGreaterThan(check)
    const block = pipeline.slice(check, lessons)
    expect(block).toContain('operatorCopyOnly: isExactCopyDeck(carouselCopy)')
    expect(block).toContain("if (readerNotes.record.status === 'held') insertPayload.review_status = 'pending_review'")
  })
})
