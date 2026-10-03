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
/** ENG-915 widened the condition (the model's own "No sources on…" H1), so the guard is matched by its opening. */
const GUARD = 'if (looksLikeAbsenceReport(articleTitle)'

describe('the absence guard is wired into the persist path', () => {
  it('research-topic imports the detector', () => {
    expect(SRC).toMatch(/import\s*\{[^}]*looksLikeAbsenceReport[^}]*\}\s*from\s*'@\/lib\/ai\/absence-report'/)
  })

  it('CALLS it — an import alone is a helper with no caller', () => {
    expect(SRC).toMatch(/if\s*\(looksLikeAbsenceReport\(articleTitle\)/)
  })

  it('returns a refusal rather than falling through', () => {
    const at = SRC.indexOf(GUARD)
    expect(at).toBeGreaterThan(-1)
    const block = SRC.slice(at, at + 400)
    expect(block).toContain("reason: 'absence_report'")
    expect(block).toContain('absenceReportMessage(topic)')
    expect(block).toMatch(/ok:\s*false/)
  })

  it('runs BEFORE the news insert — after it, the guard refuses nothing', () => {
    const guard = SRC.indexOf(GUARD)
    const insert = SRC.indexOf(".from('news').insert(")
    expect(guard).toBeGreaterThan(-1)
    expect(insert).toBeGreaterThan(-1)
    expect(guard, 'the guard must precede the insert it is protecting').toBeLessThan(insert)
  })

  it('runs AFTER the title exists — it has nothing to read otherwise', () => {
    const title = SRC.indexOf('const articleTitle =')
    const guard = SRC.indexOf(GUARD)
    expect(title).toBeGreaterThan(-1)
    expect(guard).toBeGreaterThan(title)
  })

  it('the refusal reason is a declared member of the union, not a loose string', () => {
    expect(SRC).toMatch(/\|\s*'absence_report'/)
  })
})

describe('ENG-915 — an article that narrates its sources is asked for once more, before it is kept', () => {
  it('reads the first draft with the detector and retries with the rewrite note', () => {
    expect(SRC).toContain('needsNarrationRetry(synthesizedArticle, { titleKept })')
    expect(SRC).toContain('synthesize(synthesisPrompt + NARRATED_SOURCES_RETRY, {')
  })

  it('keeps the retry only through keepNarrationRetry', () => {
    expect(SRC).toMatch(/if \(keepNarrationRetry\(retried, \{ titleKept \}\)\) synthesizedArticle = retried!/)
  })

  it('the retry is ONE attempt inside what is left of the clock, metered under its own tag', () => {
    const at = SRC.indexOf('synthesize(synthesisPrompt + NARRATED_SOURCES_RETRY, {')
    const call = SRC.slice(at, at + 300)
    expect(call).toContain('timeout: Math.min(SYNTHESIS_TIMEOUT_MS, remainingMs)')
    expect(call).toContain('maxRetries: 1')
    expect(call).toContain("tag: 'research.synthesis.renarrate'")
    expect(SRC).toContain('remainingMs >= NARRATION_RETRY_MIN_MS')
    // `deadlineAt` ends the search half; the callers' 60 s tail is what synthesis, insert and hero share.
    expect(SRC).toContain('params.deadlineAt + CALLER_TAIL_RESERVE_MS - AFTER_SYNTHESIS_RESERVE_MS - Date.now()')
  })

  it('runs before the absence guard (a retry may come back "No sources on…") and before the insert', () => {
    const retry = SRC.indexOf('synthesize(synthesisPrompt + NARRATED_SOURCES_RETRY, {')
    expect(retry).toBeGreaterThan(-1)
    expect(retry).toBeLessThan(SRC.indexOf(GUARD))
    expect(retry).toBeLessThan(SRC.indexOf(".from('news').insert("))
  })

  it("reads the model's own H1 for the no-sources title, where the topic is forced as the title", () => {
    expect(SRC).toContain('NO_SOURCES_TITLE.test(modelTitle)')
  })
})
