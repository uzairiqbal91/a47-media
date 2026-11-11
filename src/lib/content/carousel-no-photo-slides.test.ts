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

  it('names the slides, OFFERS the four choices (ENG-921: own photo, search again), never picks, and names the tool for each', () => {
    const ask = noPhotoSlidesAsk([2, 3])!
    expect(ask).toContain('slides 2 and 3')
    expect(ask).toContain('In your reply, name those slides and OFFER four choices for those slides only')
    expect(ask).toContain('never choose for them')
    expect(ask).toContain('(1) paint artwork for them in the style set\'s own look')
    expect(ask).toContain('(2) keep them text-only')
    expect(ask).toContain('(3) send their own photo for a slide')
    expect(ask).toContain('(4) search again for a real photo')
    expect(ask).toContain('When they answer (1) or (2), call resolve_no_photo_slides')
    expect(ask).toContain('When they answer (3), call change_carousel_slides with action "redo", that one slide, and own_photo_path')
    expect(ask).toContain('When they answer (4), call change_carousel_slides with action "redo", those slides, search_again true')
    expect(ask).not.toContain('not available')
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

  it("ENG-981 — when the client's lessons switched the rule on, the ask says so instead of crediting the operator", () => {
    const byLessons = noPhotoSlidesResultFields({
      attended: true,
      variantId: 'variant-1',
      renderMetadata: { ...DF785B88, no_illustrations_lessons: ['l-photo'] },
    }).noPhotoSlides?.ask
    expect(byLessons).toContain("this client's lessons from earlier rejections ask for real photos only")
    expect(byLessons).not.toContain('the operator asked for no illustrations')
    expect(noPhotoSlidesAsk([2, 3])).toContain('the operator asked for no illustrations')
  })

  it('review round 1 — the copy fingerprint changes with any slide\'s words, and only with them', () => {
    const copy = { slides: [{ position: 1, content: { headline: 'A', body: 'B' }, copy_policy: { status: 'pass' } }] }
    expect(carouselCopyFingerprint(copy)).toBe(carouselCopyFingerprint({ slides: [{ position: 1, content: { headline: 'A', body: 'B' }, copy_policy: { status: 'changed' } }] }))
    expect(carouselCopyFingerprint(copy)).not.toBe(carouselCopyFingerprint({ slides: [{ position: 1, content: { headline: 'A', body: 'B.' } }] }))
    expect(carouselCopyFingerprint(copy)).not.toBe(carouselCopyFingerprint({ slides: [{ position: 2, content: { headline: 'A', body: 'B' } }] }))
  })

  it('the tool the chat calls takes exactly those two choices, and its description routes the other two', () => {
    const tool = getAgentToolRegistration('resolve_no_photo_slides')!
    expect(tool.executionClass).toBe('external_effect')
    expect(tool.retry).toBe('proven_pre_submit_only')
    expect(tool.inputSchema.safeParse({ content_output_id: '00000000-0000-4000-8000-0000000000c0', variant_id: '00000000-0000-4000-8000-000000000001', slides: [2], choice: 'artwork' }).success).toBe(true)
    expect(tool.inputSchema.safeParse({ content_output_id: '00000000-0000-4000-8000-0000000000c0', variant_id: '00000000-0000-4000-8000-000000000001', slides: [2], choice: 'photos' }).success).toBe(false)
    expect(tool.inputSchema.safeParse({ content_output_id: '00000000-0000-4000-8000-0000000000c0', variant_id: '00000000-0000-4000-8000-000000000001', slides: [2], choice: 'search_again' }).success).toBe(false)
    // ENG-924 — a format name where the id belongs is refused before the call runs (staging, 30 Sep).
    expect(tool.inputSchema.safeParse({ content_output_id: 'CAROUSEL_FORMAT', slides: [2], choice: 'artwork' }).success).toBe(false)
    expect(tool.description).toContain('never choose for them')
    expect(tool.description).not.toContain('NOT available')
    expect(tool.description).toContain('are change_carousel_slides with action "redo" on that slide (own_photo_path, or search_again)')
    // ENG-921 (eng577 lesson) — the tool that carries them out takes them.
    const change = getAgentToolRegistration('change_carousel_slides')!
    const id = '00000000-0000-4000-8000-0000000000c0'
    expect(change.inputSchema.safeParse({ content_output_id: id, action: 'redo', slides: [2], own_photo_path: 'chat-attachments/ws/a.jpg' }).success).toBe(true)
    expect(change.inputSchema.safeParse({ content_output_id: id, action: 'redo', slides: [2, 3], search_again: true, photo_subject: 'MrBeast portrait' }).success).toBe(true)
    expect(change.description).toContain('search_again true')
  })

  it('the unattended review note names the slides and says why', () => {
    expect(noRealPhotoArtworkNote([2, 3], 'unattended')).toBe('No real photo passed for slides 2 and 3; given a photo-style AI picture in the set\'s style, with no person the story names (no operator to ask).')
    expect(noRealPhotoArtworkNote([2], 'operator')).toBe('No real photo passed for slide 2; given a photo-style AI picture in the set\'s style, as the operator chose.')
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
  it('the system prompt tells the assistant to name the slides and OFFER only the working choices', async () => {
    const source = readFileSync('src/lib/agent/workspace-context.ts', 'utf8')
    expect(source).toContain('when the result carries noPhotoSlides, follow its ask exactly: the piece is already made, so in your reply name the slides and OFFER the four choices')
    // ENG-921 — the two choices that were not built are now offered, each routed to the tool that does it.
    expect(source).toContain('When they send their own photo for a slide, or ask to search again, call change_carousel_slides')
    expect(source).not.toContain('never offer their own photos or a new photo search')
    expect(source).toContain('resolve_no_photo_slides')
    // Review round 1 — the generic "attach a photo" next step is for the OTHER causes only.
    expect(source).toContain('For every OTHER cause above, tell the operator the cause in plain words, then what to do next (re-render, add more image-bearing sources, or attach a photo).')
    expect(source).toContain('For no_real_photo_text_only slides the ONLY next steps you offer are the four in noPhotoSlides.ask (artwork, keep text-only, their own photo, search again): never suggest adding sources or re-rendering for those slides.')
    // …and nowhere else in the prompt is the old catch-all offered for every cause.
    expect(source).not.toContain('Tell the operator the cause in plain words, then what to do next (re-render, add more image-bearing sources, or attach a photo).')
  })
})

describe('ENG-917 (staging, Torchlight 10) — the offer is made even when the operator said not to ask questions', () => {
  /** The staging request: all four slides came out text-only, and the assistant offered nothing. */
  const OPERATOR = 'Make a 4-slide carousel on the new Ferrari F80. Real photos only, no illustrations. Don\'t ask me any questions, go ahead and make it now.'

  it('the ask is an OFFER made after the piece exists, and says it stands despite "don\'t ask me any questions"', () => {
    expect(OPERATOR).toMatch(/don't ask me any questions/i)
    const ask = noPhotoSlidesAsk([1, 2, 3, 4])!
    expect(ask.startsWith('The piece is made. No usable real photo passed the checks for slides 1, 2, 3 and 4')).toBe(true)
    expect(ask).toContain('Make this offer even when the operator said not to ask questions or to just go ahead: that asked you not to delay making the piece, and the piece is already made.')
    expect(ask).toContain('It is an offer of what can be done next, not a clarifying question: put it in your reply (not ask_operator)')
    // The answer needs no id the next turn may have lost.
    expect(ask).toContain('pass noPhotoSlides.variantId as variant_id when you have it (only if it is no longer in front of you, leave variant_id out: the piece\'s selected render is then used)')
    expect(ask.length).toBeLessThanOrEqual(2_000)
    // With an earlier change in flight too, it still fits the output contract.
    expect(noPhotoSlidesAsk([1, 2, 3, 4], { slides: [5], state: 'submitted', claimed_at: new Date().toISOString() })!.length).toBeLessThanOrEqual(2_000)
  })

  it('the system prompt and both tool descriptions say the same, and none sends it to ask_operator', () => {
    const prompt = readFileSync('src/lib/agent/workspace-context.ts', 'utf8')
    expect(prompt).toContain('Make that offer even when the operator said "don\'t ask me any questions" or "just go ahead": that was about not delaying the piece, which is done, and this is an offer of what can be done next, not a clarifying question (put it in your reply, not ask_operator).')
    expect(prompt).not.toContain('ASK the operator (with ask_operator when you have it) whether to paint artwork')
    // Review — the id is passed when known; leaving it out is the fallback, not the instruction.
    expect(prompt).toContain('passing noPhotoSlides.variantId as variant_id when you have it; only if it is no longer in context, leave variant_id out and the piece\'s selected render is used.')
    expect(prompt).not.toContain('variant_id is optional: leave it out')
    expect(readFileSync('src/lib/agent/tool-registrations.ts', 'utf8')).toContain('The render the answer is for: pass noPhotoSlides.variantId when you have it. Only if it is no longer in context, leave it out')
    const resolve = getAgentToolRegistration('resolve_no_photo_slides')!.description
    expect(resolve).toContain('OFFER the four choices (noPhotoSlides.ask lists them) in your reply even when the operator said not to ask questions')
    const pipeline = getAgentToolRegistration('generate_full_pipeline')!.description
    expect(pipeline).toContain('OFFER the four choices for those slides in your reply as its ask says (even when the operator said not to ask questions: the piece is already made)')
    // ENG-921 — the prompt no longer rules the two new choices out.
    expect(prompt).not.toContain('not available yet')
  })
})
