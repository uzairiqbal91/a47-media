import { describe, expect, it } from 'vitest'

import {
  carouselCopyFingerprint,
  NO_PHOTO_SLIDE_CHOICES,
  noPhotoSlidesAsk,
  noPhotoSlidesResultFields,
  noPhotoTextOnlyPositions,
} from '@/lib/content/carousel-no-photo-slides'
import { noRealPhotoArtworkNote } from '@/lib/content/carousel-qa-snapshot'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '@/lib/agent/tool-output-contracts'
import { readFileSync } from 'node:fs'

/** Prod df785b88 (30 Sep): slides 2 and 3 text-only for want of a real photo. */
const DF785B88 = {
  no_illustrations: true,
  slides: [
    { position: 1, reason_codes: ['ai_generated_whole_slide', 'photo_window'] },
    { position: 2, reason_codes: ['ai_generated_whole_slide', 'no_real_photo_text_only'] },
    { position: 3, reason_codes: ['ai_generated_whole_slide', 'no_real_photo_text_only', 'reference_faces_masked'] },
  ],
}

describe('ENG-917 — the chat is told which slides had no usable real photo, and the choices that work', () => {
  it('reads the text-only slides off the render record', () => {
    expect(noPhotoTextOnlyPositions(DF785B88)).toEqual([2, 3])
    expect(noPhotoTextOnlyPositions({ slides: [{ position: 1, reason_codes: ['photo_window'] }] })).toEqual([])
    expect(noPhotoTextOnlyPositions(null)).toEqual([])
  })

  it('names the slides, offers exactly artwork or text-only, tells it to ask and never pick, and rules out the unbuilt choices', () => {
    const ask = noPhotoSlidesAsk([2, 3])!
    expect(ask).toContain('slides 2 and 3')
    expect(ask).toContain('ASK what they want for those slides only — never choose for them')
    expect(ask).toContain('(1) paint artwork for them in the style set\'s own look')
    expect(ask).toContain('(2) keep them text-only')
    expect(ask).toContain('resolve_no_photo_slides')
    expect(ask).not.toContain('(3)')
    expect(ask).toContain('Using their own photos for those slides, or searching again for real photos, is not available yet')
    expect(noPhotoSlidesAsk([2])).toContain('slide 2, so it is text-only')
    expect(noPhotoSlidesAsk([])).toBeUndefined()
    expect(NO_PHOTO_SLIDE_CHOICES).toEqual(['artwork', 'text_only'])
  })

  it('the pipeline result carries it only on a chat run, with a render, and before the operator chose', () => {
    expect(noPhotoSlidesResultFields({ attended: true, variantId: 'variant-1', renderMetadata: DF785B88 })).toEqual({
      noPhotoSlides: { variantId: 'variant-1', slides: [2, 3], choices: ['artwork', 'text_only'], ask: noPhotoSlidesAsk([2, 3]) },
    })
    // Unattended: nobody to ask (and its slides are painted as artwork anyway).
    expect(noPhotoSlidesResultFields({ attended: false, variantId: 'variant-1', renderMetadata: DF785B88 })).toEqual({})
    expect(noPhotoSlidesResultFields({ attended: true, variantId: undefined, renderMetadata: DF785B88 })).toEqual({})
    const chose = (entries: Record<string, { choice: string; state: string }>) => ({
      ...DF785B88,
      no_photo_choices: Object.fromEntries(Object.entries(entries).map(([slide, entry]) => [slide, { ...entry, decided_by: 'a', decided_at: 't' }])),
    })
    // Every slide chosen for: nothing to ask.
    expect(noPhotoSlidesResultFields({ attended: true, variantId: 'variant-1', renderMetadata: chose({ 2: { choice: 'text_only', state: 'done' }, 3: { choice: 'artwork', state: 'done' } }) })).toEqual({})
    // Review round 2 — slide 3's artwork is in flight: never asked about again, and the chat says it is being carried out.
    const inFlight = noPhotoSlidesResultFields({
      attended: true,
      variantId: 'variant-1',
      renderMetadata: { ...chose({ 2: { choice: 'text_only', state: 'done' } }), no_photo_claim: { owner: 'e', slides: [3], state: 'submitted', claimed_by: 'a', claimed_at: 't', expires_at: '2000-01-01T00:00:00Z' } },
    })
    expect(inFlight.noPhotoSlides?.slides).toEqual([])
    expect(inFlight.noPhotoSlides?.ask).toBe('The operator\'s earlier artwork change for slide 3 is still being carried out: tell them so, and do not offer choices for that slide or repeat it.')
    // Review round 1 — a split answer: only the slide still open is asked about; a failed repaint is open again.
    expect(noPhotoSlidesResultFields({ attended: true, variantId: 'variant-1', renderMetadata: chose({ 3: { choice: 'text_only', state: 'done' } }) }).noPhotoSlides?.slides).toEqual([2])
    expect(noPhotoSlidesResultFields({ attended: true, variantId: 'variant-1', renderMetadata: chose({ 2: { choice: 'artwork', state: 'failed' }, 3: { choice: 'text_only', state: 'done' } }) }).noPhotoSlides?.slides).toEqual([2])
  })

  it('review round 1 — the copy fingerprint changes with any slide\'s words, and only with them', () => {
    const copy = { slides: [{ position: 1, content: { headline: 'A', body: 'B' }, copy_policy: { status: 'pass' } }] }
    expect(carouselCopyFingerprint(copy)).toBe(carouselCopyFingerprint({ slides: [{ position: 1, content: { headline: 'A', body: 'B' }, copy_policy: { status: 'changed' } }] }))
    expect(carouselCopyFingerprint(copy)).not.toBe(carouselCopyFingerprint({ slides: [{ position: 1, content: { headline: 'A', body: 'B.' } }] }))
    expect(carouselCopyFingerprint(copy)).not.toBe(carouselCopyFingerprint({ slides: [{ position: 2, content: { headline: 'A', body: 'B' } }] }))
  })

  it('the tool the chat calls takes exactly those two choices, and its description rules out the rest', () => {
    const tool = getAgentToolRegistration('resolve_no_photo_slides')!
    expect(tool.executionClass).toBe('external_effect')
    expect(tool.retry).toBe('proven_pre_submit_only')
    expect(tool.inputSchema.safeParse({ content_output_id: 'o', variant_id: '00000000-0000-4000-8000-000000000001', slides: [2], choice: 'artwork' }).success).toBe(true)
    expect(tool.inputSchema.safeParse({ content_output_id: 'o', variant_id: '00000000-0000-4000-8000-000000000001', slides: [2], choice: 'photos' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ content_output_id: 'o', variant_id: '00000000-0000-4000-8000-000000000001', slides: [2], choice: 'search_again' }).success).toBe(false)
    expect(tool.description).toContain('never choose for them')
    expect(tool.description).toContain('NOT available: never offer or promise either')
  })

  it('the unattended review note names the slides and says why', () => {
    expect(noRealPhotoArtworkNote([2, 3], 'unattended')).toBe('No real photo passed for slides 2 and 3; painted as artwork in the set\'s style (no operator to ask).')
    expect(noRealPhotoArtworkNote([2], 'operator')).toBe('No real photo passed for slide 2; painted as artwork in the set\'s style, as the operator chose.')
    expect(noRealPhotoArtworkNote([], 'unattended')).toBeUndefined()
  })
})

describe('ENG-917 — the ask reaches the model: both output-contract layers keep noPhotoSlides, and the durable finalize emits it', () => {
  const payload = {
    runId: 'r1', format: 'Carousel', reviewStatus: 'pending_review', article: 'Article', gatedForApproval: false,
    ...noPhotoSlidesResultFields({ attended: true, variantId: '00000000-0000-4000-8000-000000000001', renderMetadata: DF785B88 }),
  }
  it('layer 1 keeps it', () => {
    const parsed = TOOL_OUTPUT_SCHEMAS.generate_full_pipeline.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(parsed.data.noPhotoSlides).toEqual(payload.noPhotoSlides)
  })
  it('layer 2 — projection and strict re-validation keep it', () => {
    const contract = TOOL_SAFE_OUTPUT_CONTRACTS.generate_full_pipeline
    const projected = contract.projectionSchema.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(projected.data.noPhotoSlides).toEqual(payload.noPhotoSlides)
    expect(contract.safeOutputSchema.safeParse({ success: true, data: payload }).success).toBe(true)
  })
  it('the live-chat producer (durable finalize) spreads it for chat runs only', () => {
    const source = readFileSync('src/lib/agent/effects/handlers/content.ts', 'utf8')
    expect(source).toMatch(/noPhotoSlidesResultFields\(\{[\s\S]{0,120}attended: \(input\.context\.task\?\.triggerType \?\? 'chat'\) === 'chat'/)
  })
  it('the system prompt tells the assistant to ask, name the slides, and offer only the working choices', async () => {
    const source = readFileSync('src/lib/agent/workspace-context.ts', 'utf8')
    expect(source).toContain('when the result carries noPhotoSlides, follow its ask exactly')
    expect(source).toContain('never pick for them, and never offer their own photos or a new photo search')
    expect(source).toContain('resolve_no_photo_slides')
    // Review round 1 — the generic "attach a photo" next step is for the OTHER causes only.
    expect(source).toContain('For every OTHER cause above, tell the operator the cause in plain words, then what to do next (re-render, add more image-bearing sources, or attach a photo).')
    expect(source).toContain('For no_real_photo_text_only slides the ONLY next steps you offer are the two in noPhotoSlides (artwork for those slides, or keep them text-only): never suggest attaching a photo, adding sources or re-rendering for those slides.')
    // …and nowhere else in the prompt is the old catch-all offered for every cause.
    expect(source).not.toContain('Tell the operator the cause in plain words, then what to do next (re-render, add more image-bearing sources, or attach a photo).')
  })
})
