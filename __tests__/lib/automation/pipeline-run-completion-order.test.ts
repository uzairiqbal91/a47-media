/**
 * #368 — the automation run must be marked 'completed' BEFORE the pictures.
 *
 * `generateContentForRun` inserts the content_output, then (for text formats)
 * generated a 60-120s hero image, then flipped the run to 'completed'. The
 * automation cron runs under maxDuration=120, so a hero that ran past the
 * budget got the whole function killed with the content saved but the run
 * stuck at 'generating' forever — a finished piece invisible to the UI (the
 * run card only opens when status === 'completed').
 *
 * The fix moved the completion flip to immediately after the content_output
 * insert. ENG-859 then moved the pictures out of the pipeline altogether: the
 * saved row is handed to a background job (`startArticlePictures`) and nothing
 * here paints. This is an ORDERING invariant, so it's asserted structurally
 * against the source — the same approach pipeline-client-workspace.test.ts
 * uses, and a far cheaper, less brittle guard than mocking the whole flow.
 * (`pipeline-article-pictures-handoff.test.ts` drives the behaviour.)
 *
 * Anchors are chosen to be unambiguous:
 *   - the RUN completion flip is the only thing carrying `completed_at`;
 *   - the picture hand-off is `startArticlePictures(`, unique to the text branch.
 */
import { describe, it, expect } from 'vitest'
import { readPipelineSource, functionBody } from './pipeline-source'

describe('generateContentForRun completion ordering (#368, ENG-859)', () => {
  const body = functionBody(readPipelineSource(), 'generateContentForRun')

  const contentInsertIdx = body.indexOf('.insert(insertPayload)')
  const runFlipIdx = body.indexOf('completed_at: new Date().toISOString()')
  const handoffIdx = body.indexOf('startArticlePictures(')

  it('still contains the content insert, the run flip, and the picture hand-off', () => {
    expect(contentInsertIdx).toBeGreaterThan(-1)
    expect(runFlipIdx).toBeGreaterThan(-1)
    expect(handoffIdx).toBeGreaterThan(-1)
  })

  it('persists the content_output before flipping the run', () => {
    expect(contentInsertIdx).toBeLessThan(runFlipIdx)
  })

  it('flips the run to completed BEFORE handing the pictures off', () => {
    expect(runFlipIdx).toBeLessThan(handoffIdx)
  })

  it('paints no picture inline any more (ENG-859)', () => {
    for (const call of ['renderHeroImageBytes(', 'renderSourceHeroBytes(', 'applyHeroWatermark(', 'generateBodyImages(']) {
      expect(body, `${call} belongs to the background job now`).not.toContain(call)
    }
  })

  it('flips the run exactly once (no leftover post-hero completion)', () => {
    // `completed_at` is unique to the run flip; the hero status uses
    // `generated_at`. Two would mean a duplicate flip crept back in.
    const matches = body.match(/completed_at:/g) ?? []
    expect(matches).toHaveLength(1)
  })
})
