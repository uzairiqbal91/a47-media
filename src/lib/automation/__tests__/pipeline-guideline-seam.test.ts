/**
 * §15 U4 — WHERE the compliance check sits in `pipeline.ts`, which is the one fact only the source
 * order can establish.
 *
 * The DECISION is unit-tested with injected dependencies in `guideline-check-pass.test.ts`. What
 * that cannot see is the seam position, and the seam position is a correctness property here:
 *
 *   - Judged BEFORE the article-requirements repair (KTD12) → the verdict describes text that never
 *     shipped, and because the clearance recomputes its hash over the SHIPPING body, every
 *     clearance returns a version mismatch and no blocked piece can ever be unblocked.
 *   - Judged AFTER the canonical Sources append → the client's own provenance block is judged
 *     against their editorial rules, and counted against their word cap.
 *
 * The predecessor to this code shipped with NO test proving the pipeline called it at all. These
 * are structural for the reason the sibling seam file states: `generateContentForRun` needs a run
 * row, a storyboard, a lens version, a format spec and an OpenRouter response before it reaches
 * this point, and a harness mocking all five asserts its own mocks' ordering.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const PIPELINE = readFileSync(resolve(__dirname, '../pipeline.ts'), 'utf8')

const at = (needle: string): number => {
  const index = PIPELINE.indexOf(needle)
  expect(index, `pipeline.ts no longer contains ${needle}`).toBeGreaterThan(-1)
  return index
}

describe('the §15 seam sits after the article-requirements repair (KTD12)', () => {
  it('runs AFTER the article-requirements validate/repair block', () => {
    expect(at('validateArticleRequirements(originalBody, requirements)'))
      .toBeLessThan(at('await runGuidelineCheckPass({'))
  })

  it('runs AFTER the repair assigns its result, so it judges the repaired body', () => {
    // The precise thing that made the OLD position wrong: the repair rewrites `parsed`, and a
    // verdict taken before that assignment describes text nobody will ever read.
    expect(at('parsed = repairedContent as typeof parsed'))
      .toBeLessThan(at('await runGuidelineCheckPass({'))
  })

  it('runs BEFORE the canonical Sources append', () => {
    expect(at('await runGuidelineCheckPass({'))
      .toBeLessThan(at('appendFootnoteToTextContent(parsed'))
  })

  it('runs BEFORE the content_outputs insert, so the persisted row carries the verdict', () => {
    expect(at('await runGuidelineCheckPass({')).toBeLessThan(at(".from('content_outputs')"))
  })

  it('has NO second call anywhere — one judge pass per article', () => {
    expect(PIPELINE.split('runGuidelineCheckPass(').length - 1).toBe(1)
  })

  it('no longer calls the old pre-repair red-line seam', () => {
    // The seam MOVED; it was not duplicated. A leftover call would judge the wrong body and write
    // the wrong hash, and the two writes would race for the same column.
    expect(PIPELINE).not.toContain('checkRedLines(')
  })
})

describe('a THROWN check records judge_failed — it must not leave the row unjudged (R7, KTD7)', () => {
  it('the catch WRITES a verdict rather than only logging', () => {
    // The defect this pins: logging and leaving the verdict undefined means a post-migration NULL
    // on the row, which U6's gate refuses as `guideline_unjudged` — and that refusal is NOT
    // clearable. A CHECK that failed would have blocked the piece permanently, which is exactly
    // the fail-closed behaviour KTD7 rejects.
    const start = at("console.error('[guideline-check] check did not run'")
    const region = PIPELINE.slice(start, start + 1200)
    expect(region).toContain("guidelineVerdict = 'judge_failed'")
    expect(region).toContain('guidelineCheckRecord = {')
    // And the judged body is captured too, so the hash written beside the verdict still names a
    // real body rather than the empty string standing in for one.
    expect(region).toContain('guidelineJudgedBody = resolveArticleBody(parsed)?.body')
  })

  it('records the THROWN reason, so the row can explain itself', () => {
    const start = at("console.error('[guideline-check] check did not run'")
    expect(PIPELINE.slice(start, start + 1200)).toContain('the §15 check threw')
  })
})

describe('the seam cannot end the run (R7, R11)', () => {
  it('the whole block is inside a try/catch that logs rather than rethrows', () => {
    // Anchored on the SEAM'S OWN header, not on `if (isArticleTextFormat)` — that guard appears
    // three times in this file, and the first is 300 lines earlier.
    const start = at('// §15 COMPLIANCE — the judge, one repair, and a re-judge')
    const region = PIPELINE.slice(start, at('// The anti-slop seam and requirements repair are model-backed mutators.'))
    expect(region).toContain('try {')
    expect(region).toContain("console.error('[guideline-check] check did not run'")
    // No throw of any kind in the CODE. Comments are stripped first: this file's own prose says
    // "the article-requirements arm above throws", and matching that would be matching the
    // explanation rather than the behaviour.
    const code = region.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/\bthrow\b/)
  })
})

describe('the KTD6 flag gates the judge, the repair AND the verdict together', () => {
  it('the whole block is behind the workspace-scoped enablement predicate', () => {
    const guard = at('isGuidelineEnforcementEnabledForWorkspace(run.client_workspace_id')
    expect(guard).toBeLessThan(at('await runGuidelineCheckPass({'))
  })

  it('reads the workspace id from the SERVER-owned run row, never from a request field', () => {
    expect(PIPELINE).toContain('isGuidelineEnforcementEnabledForWorkspace(run.client_workspace_id ?? null)')
  })

  it('logs when the gate is skipped, so a fleet-wide disablement is visible', () => {
    // A total disablement drives the block rate to zero, which reads exactly like success.
    expect(PIPELINE).toContain("console.warn('[guideline-check] disabled by GUIDELINE_ENFORCEMENT_*")
  })
})

describe('the article-requirements arm cannot end the run either (ENG-326 R1)', () => {
  /** The arm's own region: its header through the §15 seam header that follows it. */
  const armRegion = (): string => PIPELINE.slice(
    at('// CONFIRMED ARTICLE REQUIREMENTS — one repair attempt, then SAVE AND FLAG'),
    at('// §15 COMPLIANCE — the judge, one repair, and a re-judge'),
  )

  it('contains NO throw of any kind, in code', () => {
    // The four throws that used to live here are the incident. Comments are stripped first so the
    // prose explaining what they used to do cannot satisfy the assertion.
    const code = armRegion().replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/\bthrow\b/)
  })

  it('has a belt that RECORDS a status rather than only logging', () => {
    const region = armRegion()
    expect(region).toContain("console.error('[article-requirements] check did not complete'")
    expect(region).toContain("articleRequirementsStatus = failedAfterFindingViolations ? 'repair_failed' : 'unchecked'")
  })

  it('assigns a status on every path a throw used to take', () => {
    const region = armRegion()
    for (const status of ["'unchecked'", "'passed'", "'repair_failed'", "'repaired'"]) {
      expect(region).toContain(`articleRequirementsStatus = ${status}`)
    }
  })

  it('never assigns the repaired body on a refusal — the assignment is inside the accepted branch', () => {
    const region = armRegion()
    // Exactly one place ships a repaired body, and it sits after the refusal branch.
    expect(region.split('parsed = repairedContent as typeof parsed').length - 1).toBe(1)
    expect(region.indexOf("articleRequirementsStatus = 'repair_failed'"))
      .toBeLessThan(region.indexOf('parsed = repairedContent as typeof parsed'))
  })

  it('SKIPS the §15 judge when the arm could not resolve a body (KTD7)', () => {
    // Not `status === 'unchecked'`: the arm also records `unchecked` when it throws with a readable
    // body, and that piece still deserves a verdict. What must never happen is a hash over ''.
    expect(PIPELINE).toContain('if (isArticleTextFormat && !articleRequirementsBodyUnresolved) {')
    expect(PIPELINE).toContain('articleRequirementsBodyUnresolved = true')
  })

  it('re-counts the requirements AFTER an accepted §15 repair and BEFORE the insert (KTD8)', () => {
    const recount = at('// ─── ENG-326 KTD8 — THE STAMP FOLLOWS THE SHIPPING BODY ───')
    expect(at('await runGuidelineCheckPass({')).toBeLessThan(recount)
    expect(recount).toBeLessThan(at('insertPayload.article_requirements_status ='))
    expect(recount).toBeLessThan(at(".from('content_outputs')"))
    expect(PIPELINE).toContain('guidelineRepairReplacedBody = true')
  })

  it('writes the two flag fields together, keyed on the status being set', () => {
    const start = at('if (articleRequirementsStatus !== undefined) {')
    const region = PIPELINE.slice(start, start + 400)
    expect(region).toContain('insertPayload.article_requirements_status =')
    expect(region).toContain('insertPayload.article_requirements_check =')
  })
})

describe('the verdict and its hash ride the SAME insert (KTD13)', () => {
  it('generates the content_output id before the insert, so the hash can name the row', () => {
    const idAt = at('const contentOutputId = randomUUID()')
    expect(idAt).toBeLessThan(at(".from('content_outputs')"))
    expect(PIPELINE).toContain('insertPayload.id = contentOutputId')
  })

  it('hashes the JUDGED body against that id, through the §15 NORMALISING digest', () => {
    // `guidelineBodyHash`, never the raw `gateBodyHash`. The judge runs at the writer seam; the
    // body then gains our Sources footnote and, after the insert, our inlined images. Measured on
    // production output `2a8c7663`: the raw digest mismatched on the very first real article, and
    // the gate would have refused every piece as "the text changed since it was checked".
    expect(PIPELINE).toContain("guidelineBodyHash(contentOutputId, guidelineJudgedBody ?? '')")
    expect(PIPELINE).not.toContain('gateBodyHash(contentOutputId')
  })

  it('writes verdict, hash and record together — never a verdict with no hash', () => {
    const start = at('if (guidelineVerdict !== undefined) {')
    const region = PIPELINE.slice(start, start + 900)
    expect(region).toContain('insertPayload.guideline_verdict =')
    expect(region).toContain('insertPayload.guideline_verdict_body_hash =')
    expect(region).toContain('insertPayload.guideline_check =')
  })

  it('does NOT dual-write the verdict into the client-writable runs.metadata', () => {
    // `runs.metadata` is client-writable under `runs_update_own`, and a gate now reads this
    // verdict. The retired `red_line_check` key must not come back.
    expect(PIPELINE).not.toContain('red_line_check:')
  })
})
