/**
 * ENG-126 U5/U6/U7 — the pipeline seams' WIRING (R14, R15, R17, KTD5).
 *
 * WHY THIS ASSERTS ON SOURCE STRUCTURE
 * ------------------------------------
 * The filter's behaviour is tested where it lives — `filter.test.ts`, `seam.test.ts`,
 * `deterministic.test.ts`. What those cannot see is the one thing that makes the seams correct:
 * WHERE the call sits relative to the other body-mutating passes. `generateContentForRun` needs a
 * run row, a storyboard artifact, a lens version, a format spec and an OpenRouter response before
 * it reaches the insertion point, and a harness that mocks all five would be asserting its own
 * mocks' ordering rather than the pipeline's.
 *
 * So these assert the ORDER in the module, which is the fact at issue, and they are deliberately
 * structural rather than comment-matching: each looks for the call expression, not for the prose
 * next to it.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const PIPELINE = readFileSync(resolve(__dirname, '../pipeline.ts'), 'utf8')

const indexOfAll = (needle: string): number[] => {
  const out: number[] = []
  let at = PIPELINE.indexOf(needle)
  while (at !== -1) {
    out.push(at)
    at = PIPELINE.indexOf(needle, at + 1)
  }
  return out
}

const firstIndex = (needle: string): number => {
  const at = PIPELINE.indexOf(needle)
  expect(at, `pipeline.ts no longer contains ${needle}`).toBeGreaterThan(-1)
  return at
}

describe('U5 — the text/audio seam sits between the placeholder strip and the Sources append (KTD5)', () => {
  it('filters AFTER the inline-image placeholder strip', () => {
    // Anchored on the CALL, not the identifier: `firstIndex('stripInlineImagePlaceholders')` matched
    // the IMPORT at the top of the file, which is before everything, so this could only fail if the
    // import were deleted.
    expect(firstIndex('stripInlineImagePlaceholders(resolvedBody.body)')).toBeLessThan(firstIndex('const seamContext = {'))
  })

  it('filters BEFORE the Sources footnote is appended', () => {
    // R7's footnote clause has nothing to protect at this seam precisely because the footnote does
    // not exist yet — and the claim check judges the string that actually ships.
    expect(firstIndex('const seamContext = {')).toBeLessThan(firstIndex('appendFootnoteToTextContent(parsed'))
  })

  it('filters BEFORE the content_outputs insert, so the persisted body is the filtered one', () => {
    expect(firstIndex('const seamContext = {')).toBeLessThan(firstIndex(".from('content_outputs')"))
  })

  it('reaches the SPOKEN body shape too, not only the article one', () => {
    // The seam was gated on `resolveArticleBody` alone, which resolves article shapes only, so an
    // audio row never entered the filter at all — caught by smoke test, not by a unit test.
    expect(PIPELINE).toContain('readSpokenScriptFields(parsed)')
    expect(PIPELINE).toContain('writeSpokenScriptField(next, field.path, value)')
    // Both readers run under the SAME seam context, so neither can drift from the other's gating.
    const seamAt = firstIndex('const seamContext = {')
    const region = PIPELINE.slice(seamAt, firstIndex('appendFootnoteToTextContent(parsed'))
    expect(region).toContain('resolveArticleBody(parsed)')
    expect(region).toContain('readSpokenScriptFields(parsed)')
  })

  it('gates the rule set on the format fork — written for text, spoken for audio and video', () => {
    // The insertion point sits AFTER the fork, so audio and generic-video bodies flow through it.
    expect(PIPELINE).toContain("seam: (isTextFormat ? 'pipeline-text' : 'pipeline-audio')")
    expect(PIPELINE).toContain("surface: (isTextFormat ? 'written' : 'spoken')")
  })

  it('resolves the body through the existing resolver and writes back through its counterpart', () => {
    const seamAt = firstIndex('const seamContext = {')
    const region = PIPELINE.slice(seamAt, seamAt + 1400)
    expect(region).toContain('resolveArticleBody(parsed)')
    expect(region).toContain('replaceArticleBody(parsed, resolvedBody, seamResult.text)')
  })

  it('takes the workspace id from the SERVER-owned run row, never from a request field', () => {
    expect(PIPELINE).toContain('workspaceId: run.client_workspace_id ?? null')
    expect(PIPELINE).not.toMatch(/workspaceId:\s*(body|request|req|params|searchParams)\./)
  })
})

describe('U6 — the carousel seam filters before slot-aware copy fitting, under each field’s cap', () => {
  it('filters before the slot-aware fitter enforces the reference contract', () => {
    // Same defect as above and the more dangerous of the two: `firstIndex('filterFieldsAtSeam')`
    // resolved to the import statement, so truncating the carousel fields BEFORE the filter — the
    // exact ordering this test names — was green.
    expect(firstIndex('await filterFieldsAtSeam(carouselFields')).toBeLessThan(
      firstIndex('await prepareCarouselCopyForSlots({'),
    )
  })

  it('no ordering needle resolves to an import line', () => {
    // The class fix, not just the two instances: an assertion that accidentally matches an import
    // is always true and reads as coverage. Every needle these tests order on must sit below the
    // last import.
    const lastImport = PIPELINE.lastIndexOf('\nimport ')
    expect(lastImport).toBeGreaterThan(-1)
    for (const needle of [
      'stripInlineImagePlaceholders(resolvedBody.body)',
      'await filterFieldsAtSeam(carouselFields',
      'const seamContext = {',
      'appendFootnoteToTextContent(parsed',
    ]) {
      expect(firstIndex(needle), `${needle} matches an import, not a call site`).toBeGreaterThan(lastImport)
    }
  })

  it('passes each field’s own hard cap into the filter', () => {
    const seamAt = firstIndex('const carouselFields = [')
    const region = PIPELINE.slice(seamAt, seamAt + 700)
    expect(region).toContain('charCap: CAROUSEL_HEADLINE_CAP')
    expect(region).toContain('charCap: CAROUSEL_BODY_CAP')
    expect(region).toContain('charCap: CAROUSEL_CAPTION_CAP')
  })

  it('passes filtered copy through the slot-aware fitter and still caps the caption', () => {
    expect(PIPELINE).toContain('const prepared = await prepareCarouselCopyForSlots({')
    expect(PIPELINE).toContain("headline: String(carouselFiltered.values[index * 2] ?? '').trim()")
    expect(PIPELINE).toContain("body: String(carouselFiltered.values[index * 2 + 1] ?? '').trim()")
    expect(PIPELINE).toContain('CAROUSEL_CAPTION_CAP,\n      )')
  })

  it('leaves the carousel row’s content sentinel untouched', () => {
    expect(PIPELINE).toContain("content: 'CAROUSEL_FORMAT'")
  })
})

describe('U7 — the storyboard seam filters before the artifacts row is written', () => {
  it('filters BEFORE the artifacts insert, so the persisted graphic_structure is the filtered one', () => {
    // The graphics queue re-reads that row out of band to letter the image; filtering an in-memory
    // storyboard later would reach the derived caption and never the on-image copy.
    expect(firstIndex("seam: 'graphic-storyboard'")).toBeLessThan(firstIndex("artifact_type: 'storyboard'"))
  })

  it('persists the filtered structure rather than the parsed one', () => {
    expect(PIPELINE).toContain('content: storyboardContent')
    expect(PIPELINE).toContain('return { data: storyboardContent, version: 1 }')
  })

  it('uses the reader-facing allowlist, never a walk of the whole artifact', () => {
    expect(PIPELINE).toContain('readStoryboardField(parsed?.graphic_structure)')
    expect(PIPELINE).toContain('writeStoryboardField(structure, field.path, next)')
  })
})

describe('U9 — every marker write happens AFTER the artifact it certifies', () => {
  // There are TWO runs.metadata writers in this file, not one: the content funnel and the
  // graphic-storyboard seam. The old assertion counted `slopFilterMetadata = ` occurrences, which
  // the storyboard writer never used — so it reported "exactly one place" while a second writer
  // existed AND wrote its marker BEFORE the artifacts insert, permanently exempting a re-drive.
  it('has exactly the two known runs.metadata writers — a third cannot appear unnoticed', () => {
    expect(indexOfAll('.update({ metadata')).toHaveLength(2)
    expect(indexOfAll('slop filter record not persisted')).toHaveLength(2)
  })

  it('the content funnel persists AFTER the content_outputs insert', () => {
    expect(firstIndex(".from('content_outputs')")).toBeLessThan(
      firstIndex('[generateContentForRun] slop filter record not persisted'),
    )
  })

  it('the storyboard seam persists AFTER the artifacts insert', () => {
    // The twin of the Story Studio ordering fix. Written first, a failed artifacts insert left the
    // run marked for a storyboard that was never persisted.
    // Anchored on the storyboard artifact specifically — `.from('artifacts')` appears six times in
    // this file, mostly reads.
    expect(firstIndex("artifact_type: 'storyboard'")).toBeLessThan(
      firstIndex('[generateStoryboardForRun] slop filter record not persisted'),
    )
    // And the marker is HELD in a variable inside the filter block rather than written inline —
    // that holding is what makes the ordering possible at all.
    expect(firstIndex('storyboardSlopMetadata = filtered.metadata')).toBeLessThan(
      firstIndex("artifact_type: 'storyboard'"),
    )
  })

  it('neither write fails the run', () => {
    for (const needle of [
      '[generateContentForRun] slop filter record not persisted',
      '[generateStoryboardForRun] slop filter record not persisted',
    ]) {
      const at = firstIndex(needle)
      const region = PIPELINE.slice(at - 400, at + 200)
      expect(region).toContain('console.warn')
      expect(region).not.toContain('throw new Error')
    }
  })

  it('the content funnel still assigns from exactly one place per branch', () => {
    expect(indexOfAll('slopFilterMetadata = ')).toHaveLength(3) // article body, spoken body, carousel
  })
})
