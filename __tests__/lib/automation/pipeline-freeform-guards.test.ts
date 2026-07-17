/**
 * #369 — free-form intent must guard modality detection and the text branch,
 * additively, so legacy runs (no `format_intent`) keep their exact path.
 *
 * Asserted structurally (the approach pipeline-client-workspace.test.ts uses):
 * a behavioral test of generateContentForRun would need the whole angles→
 * storyboard→AI flow mocked, whereas the invariant here is precisely that the
 * four detection expressions each have an `m ? … : <legacy>` form and that a
 * free-form text branch exists. If someone re-hardcodes spec_name-only
 * detection, or drops the free-form branch, this fails loudly.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const PIPELINE = join(process.cwd(), 'src/lib/automation/pipeline.ts')

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`)
  if (start === -1) throw new Error(`function ${name} not found`)
  const nextExport = source.indexOf('\nexport ', start + 1)
  return source.slice(start, nextExport === -1 ? source.length : nextExport)
}

describe('generateContentForRun free-form guards (#369)', () => {
  const src = readFileSync(PIPELINE, 'utf8')
  const body = functionBody(src, 'generateContentForRun')

  it('reads the free-form intent off runs.metadata', () => {
    expect(body).toMatch(/format_intent/)
    expect(body).toMatch(/const m = intent\?\.modality/)
  })

  it('each modality flag is intent-guarded AND retains the legacy fallback', () => {
    // Every guard must be `m ? <modality check> : <the original spec_name/format expression>`.
    expect(body).toMatch(/isInfographicFormat\s*=\s*m\s*\?[^\n]*format\.spec_name === 'Infographic'/)
    expect(body).toMatch(/isCarouselFormat\s*=\s*m\s*\?[^\n]*CAROUSEL_FORMATS\.includes\(format\.spec_name\)/)
    expect(body).toMatch(/isAudioFormat\s*=\s*m\s*\?[^\n]*format\.format === 'audio'/)
    expect(body).toMatch(/isTextFormat\s*=\s*m\s*\?[^\n]*format\.format \|\| ''/)
  })

  it('has a dedicated free-form text branch that runs before the legacy text/generic branches', () => {
    const freeform = body.indexOf('if (intent && isTextFormat)')
    const legacyText = body.indexOf('} else if (textPrompt && isTextFormat)')
    expect(freeform).toBeGreaterThan(-1)
    expect(legacyText).toBeGreaterThan(-1)
    expect(freeform).toBeLessThan(legacyText)
    // The free-form branch uses the free-form system prompt, not the spec table.
    expect(body).toMatch(/systemPrompt = GENERATE_FREEFORM_TEXT/)
  })

  it('carousel honors a free-form slide count, still falling back to the preset', () => {
    // Stage 2: intent.slides overrides, but the legacy CAROUSEL_SLIDE_COUNTS
    // fallback must remain for non-free-form runs.
    expect(body).toMatch(/intent\?\.slides \?\? CAROUSEL_SLIDE_COUNTS\[format\.spec_name\] \?\? 7/)
  })

  it('layers free-form guidance into audio/video prompts without replacing their system prompt', () => {
    // The intent style block is built once and injected; the audio/video SYSTEM
    // prompts still come from the preset (guaranteeing the TTS/render schema).
    expect(body).toMatch(/const intentStyleBlock = intent/)
    // Audio branch still selects the preset's audio prompt (schema anchor).
    expect(body).toMatch(/getAudioFormatPrompt\(format\.spec_name\)/)
  })
})
