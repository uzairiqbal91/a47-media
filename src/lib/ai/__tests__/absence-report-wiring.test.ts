/**
 * ENG-443 — the guard must be WIRED, not merely correct.
 *
 * `absence-report.test.ts` proves the detector decides correctly. This proves `research-topic.ts`
 * actually calls it, on the persist path, BEFORE the insert — the failure this repo keeps meeting
 * is a correct helper with no caller (`docs/solutions/`, and a memory entry named for it).
 *
 * A full behavioural test would need to drive `researchTopicToArticle` through retrieval,
 * verification and a paid synthesis call. That is not worth building for a four-line guard, so this
 * asserts the wiring structurally — and the ORDER, which is the part that can silently rot: a guard
 * that runs after the insert refuses nothing.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SRC = readFileSync(resolve(process.cwd(), 'src/lib/ai/research-topic.ts'), 'utf8')

describe('the absence guard is wired into the persist path', () => {
  it('research-topic imports the detector', () => {
    expect(SRC).toMatch(/import\s*\{[^}]*looksLikeAbsenceReport[^}]*\}\s*from\s*'@\/lib\/ai\/absence-report'/)
  })

  it('CALLS it — an import alone is a helper with no caller', () => {
    expect(SRC).toMatch(/if\s*\(looksLikeAbsenceReport\(articleTitle\)\)/)
  })

  it('returns a refusal rather than falling through', () => {
    const at = SRC.indexOf('if (looksLikeAbsenceReport(articleTitle))')
    expect(at).toBeGreaterThan(-1)
    const block = SRC.slice(at, at + 400)
    expect(block).toContain("reason: 'absence_report'")
    expect(block).toContain('absenceReportMessage(topic)')
    expect(block).toMatch(/ok:\s*false/)
  })

  it('runs BEFORE the news insert — after it, the guard refuses nothing', () => {
    const guard = SRC.indexOf('if (looksLikeAbsenceReport(articleTitle))')
    const insert = SRC.indexOf(".from('news').insert(")
    expect(guard).toBeGreaterThan(-1)
    expect(insert).toBeGreaterThan(-1)
    expect(guard, 'the guard must precede the insert it is protecting').toBeLessThan(insert)
  })

  it('runs AFTER the title exists — it has nothing to read otherwise', () => {
    const title = SRC.indexOf('const articleTitle =')
    const guard = SRC.indexOf('if (looksLikeAbsenceReport(articleTitle))')
    expect(title).toBeGreaterThan(-1)
    expect(guard).toBeGreaterThan(title)
  })

  it('the refusal reason is a declared member of the union, not a loose string', () => {
    expect(SRC).toMatch(/\|\s*'absence_report'/)
  })
})
