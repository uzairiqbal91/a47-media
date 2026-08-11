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
import { readPipelineSource, functionBody } from './pipeline-source'

describe('generateContentForRun free-form guards (#369)', () => {
  const src = readPipelineSource()
  const body = functionBody(src, 'generateContentForRun')

  it('reads the free-form intent through the validating accessor', () => {
    // readFormatIntent is the ONE sanctioned metadata read: it validates the
    // modality and clamps every numeric target (runs.metadata is client-writable
    // under runs_update_own RLS). A raw cast here would trust tampered metadata.
    expect(body).toMatch(/const intent = readFormatIntent\(run\.metadata\)/)
    expect(body).toMatch(/const m = intent\?\.modality/)
  })

  it('the storyboard builder reads intent through the same validating accessor', () => {
    const storyboardBody = functionBody(src, 'generateStoryboardForRun')
    expect(storyboardBody).toMatch(/const storyboardIntent = readFormatIntent\(run\.metadata\)/)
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

  it('carousel honors a free-form slide count, clamped, still falling back to the preset', () => {
    // Stage 2: intent.slides overrides, but the legacy CAROUSEL_SLIDE_COUNTS
    // fallback must remain for non-free-form runs — and the whole expression
    // must pass through the 1-20 clamp (unit-tested in format-intent.test.ts).
    expect(body).toMatch(/clampSlideCount\(intent\?\.slides \?\? CAROUSEL_SLIDE_COUNTS\[format\.spec_name\] \?\? 7\)/)
  })

  it('free-form text still grounds in the selected angle and storyboard outline', () => {
    // The run pays for angle selection + an intent-aware storyboard before
    // content; the free-form branch must feed them in as optional guidance
    // (the requested format wins), not silently drop them.
    const freeform = body.indexOf('if (intent && isTextFormat)')
    const nextBranch = body.indexOf('} else if (audioPrompt && isAudioFormat)')
    const freeformSlice = body.slice(freeform, nextBranch)
    expect(freeformSlice).toContain('fetchSelectedAngleContext(client, runId, run.selected_angle_index)')
    expect(freeformSlice).toContain('NARRATIVE OUTLINE')
  })

  it('layers free-form guidance into audio/video prompts without replacing their system prompt', () => {
    // The intent style block is built once and injected; the audio/video SYSTEM
    // prompts still come from the preset (guaranteeing the TTS/render schema).
    expect(body).toMatch(/const intentStyleBlock = intent/)
    // Audio branch still selects the preset's audio prompt (schema anchor).
    expect(body).toMatch(/getAudioFormatPrompt\(format\.spec_name\)/)
  })

  it('uses the detailed completion for final text and rejects non-stop output before parsing', () => {
    expect(body).toMatch(/isTextFormat\s*\?\s*await callOpenRouterWithFinishReason/)
    const stopGuard = body.indexOf("finishReason !== 'stop'")
    const parse = body.indexOf('parseAIResponse(', stopGuard)
    expect(stopGuard).toBeGreaterThan(-1)
    expect(parse).toBeGreaterThan(stopGuard)
  })

  it('records only whitelisted final-writer diagnostics, never prompt or model-body text', () => {
    const start = body.indexOf('const writerDiagnostics = {')
    const end = body.indexOf('\n    let parsed = parseAIResponse', start)
    const recordedDiagnostics = body.slice(start, end)

    expect(recordedDiagnostics).toContain('model: completion.model')
    expect(recordedDiagnostics).toContain('finishReason: completion.finishReason')
    expect(recordedDiagnostics).toContain('usage: completion.usage')
    expect(recordedDiagnostics).toContain('lensChars: lensMarkdown.length')
    expect(recordedDiagnostics).toContain('protectedTopicPresent: protectedTopic.length > 0')
    expect(recordedDiagnostics).not.toContain('userPrompt')
    expect(recordedDiagnostics).not.toContain('systemPrompt')
    expect(recordedDiagnostics).not.toContain('completion.content')
    expect(recordedDiagnostics).not.toContain('aiResponse')
    expect(JSON.stringify(recordedDiagnostics)).not.toContain('full prompt text')
  })
})
