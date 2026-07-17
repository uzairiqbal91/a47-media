/**
 * #368 — the automation run must be marked 'completed' BEFORE the hero image.
 *
 * `generateContentForRun` inserts the content_output, then (for text formats)
 * generates a 60-120s hero image, then flipped the run to 'completed'. The
 * automation cron runs under maxDuration=120, so a hero that ran past the
 * budget got the whole function killed with the content saved but the run
 * stuck at 'generating' forever — a finished piece invisible to the UI (the
 * run card only opens when status === 'completed').
 *
 * The fix moves the completion flip to immediately after the content_output
 * insert, before the hero call, so completion never depends on the decorative
 * image. This is an ORDERING invariant, so it's asserted structurally against
 * the source — the same approach pipeline-client-workspace.test.ts uses, and a
 * far cheaper, less brittle guard than mocking the whole generation flow.
 *
 * Anchors are chosen to be unambiguous:
 *   - the RUN completion flip is the only thing carrying `completed_at`
 *     (the hero image's own status field uses `generated_at`);
 *   - the TEXT hero call is `callOpenRouterImageGen(prompt, '4:3')` — the
 *     infographic branch also calls callOpenRouterImageGen, but with a
 *     variable ratio, and that one legitimately precedes the content insert.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const PIPELINE = join(process.cwd(), 'src/lib/automation/pipeline.ts')

/** Body of a top-level `export async function <name>`, up to the next top-level export. */
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`)
  if (start === -1) throw new Error(`function ${name} not found in pipeline.ts`)
  const nextExport = source.indexOf('\nexport ', start + 1)
  return source.slice(start, nextExport === -1 ? source.length : nextExport)
}

describe('generateContentForRun completion ordering (#368)', () => {
  const body = functionBody(readFileSync(PIPELINE, 'utf8'), 'generateContentForRun')

  const contentInsertIdx = body.indexOf('.insert(insertPayload)')
  const runFlipIdx = body.indexOf('completed_at: new Date().toISOString()')
  const textHeroIdx = body.indexOf("callOpenRouterImageGen(prompt, '4:3')")

  it('still contains the content insert, the run flip, and the text hero call', () => {
    expect(contentInsertIdx).toBeGreaterThan(-1)
    expect(runFlipIdx).toBeGreaterThan(-1)
    expect(textHeroIdx).toBeGreaterThan(-1)
  })

  it('persists the content_output before flipping the run', () => {
    expect(contentInsertIdx).toBeLessThan(runFlipIdx)
  })

  it('flips the run to completed BEFORE generating the hero image', () => {
    expect(runFlipIdx).toBeLessThan(textHeroIdx)
  })

  it('flips the run exactly once (no leftover post-hero completion)', () => {
    // `completed_at` is unique to the run flip; the hero status uses
    // `generated_at`. Two would mean a duplicate flip crept back in.
    const matches = body.match(/completed_at:/g) ?? []
    expect(matches).toHaveLength(1)
  })
})
