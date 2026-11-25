/**
 * ENG-2231 (Andre, 22 Nov) — a slide whose words, or an editor's picture note, name a real person, with no real
 * photo of them found, shows that person: photo-real on a photographic deck (with a small "AI-generated image"
 * label), drawn in the deck's style on a drawn one. The slide carries `ai_person_likeness`, which holds the piece
 * for a person before any unattended publish, and the caption says "Some images are AI-generated.".
 *
 * Production, 22 Nov: a Fix slides note asking for "a real photo of Mattar Al Tayer" on a slide whose words did
 * not name him drew him with no hold at all — the note never reached the people logic.
 */
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ generateGraphicImage: vi.fn(), checkGeneratedFigure: vi.fn(), isSeedreamConfigured: vi.fn(), probe: vi.fn() }))
vi.mock('@/lib/content/extract-carousel-media-layer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: (...args: unknown[]) => mocks.probe(...args),
}))
vi.mock('@/lib/ai/generate-graphic-image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: mocks.generateGraphicImage,
}))
vi.mock('@/lib/content/generated-figure-check', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/generated-figure-check')>()),
  checkGeneratedFigure: mocks.checkGeneratedFigure,
}))
vi.mock('@/lib/ai/seedream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: mocks.isSeedreamConfigured,
}))

import { buildAiImagePrompt, checkedPictureNoteAsset, resolveAiAsset } from '../render-html-carousel'
import { carouselSubjectCandidatePhrases, deriveCarouselSubjectRequirements, foldPersonAliases, requestedLikenessNames, unconfirmedNoteNames, wordsLikenessNames } from '../carousel-subject-requirement'
import { rescueSlidePicture, stockPhotoAllowed } from '../carousel-rescue-picture'
import { isNamedPersonSlideAsset, personLikenessOf, pictureNoteCleared } from '../carousel-render-contract'
import { noContentPictureRule } from '../carousel-ai-reference-prompt'
import { photoArtworkPromptRules } from '../carousel-photo-window-render'
import { AI_PERSON_LIKENESS_CODE, personLikenessClosingNote, personLikenessNames, personLikenessRule } from '../no-photo-picture-subject'
import { aiPictureCaptionLines, AI_PICTURE_CAPTION_LINE } from '../photo-credits'
import { aiImageLabelBox, composedSlideLabelAvoid, paintedSlideLabelAvoid, stampAiImageLabel } from '../ai-image-label'

const BASE = {
  position: 3,
  total: 9,
  articleTitle: 'Al Ittihad Road upgrade targets shorter Dubai-Sharjah journeys',
  headline: 'Not your whole Dubai-Sharjah drive',
  body: 'The three-minute target is for key routes in the project area.',
  brandContext: 'Black and red editorial look.',
  referenceImageUrls: ['https://cdn.example/brand-1.jpg'],
  fallbackReason: 'no_eligible_real_image' as const,
  candidateCount: 0,
  model: 'seedream' as const,
}

async function painted(): Promise<Buffer> {
  return sharp({ create: { width: 400, height: 500, channels: 3, background: '#444444' } }).png().toBuffer()
}

afterEach(() => {
  vi.unstubAllEnvs()
})

beforeEach(async () => {
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.isSeedreamConfigured.mockReset().mockReturnValue(false)
  mocks.generateGraphicImage.mockReset().mockResolvedValue({
    bytes: await painted(), contentType: 'image/png', model: 'seedream', referenceTrace: [], fellBackFrom: [],
  })
  mocks.checkGeneratedFigure.mockReset().mockResolvedValue({ status: 'clear', confidence: 0.9 })
  // A drawn read: the sketch path's probe passes it as clearly drawn.
  mocks.probe.mockReset().mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', photoreal: false, confidence: 0.9, area: 0.9, people: true, signage: false, buildings: false, writing: false })
})

describe('who a likeness shows (detection)', () => {
  const kinds = { 'mattar al tayer': 'person', 'al ittihad road': 'place', 'dubai': 'place', 'elon musk': 'person', 'texas': 'place' } as const

  it('a person named in the editor\'s picture note, confirmed by the classifier', () => {
    expect(requestedLikenessNames('a real photo of Mattar Al Tayer, Director-General of the RTA, at the Al Ittihad Road works', kinds))
      .toEqual(['Mattar Al Tayer'])
  })

  it('never a possessive ("Musk\'s factory"), never with "no people", never without the classifier', () => {
    expect(requestedLikenessNames('Elon Musk\'s factory in Texas', kinds)).toEqual([])
    expect(requestedLikenessNames('Elon Musk at the factory, no people in the background', kinds)).toEqual([])
    expect(requestedLikenessNames('a real photo of Mattar Al Tayer', undefined)).toEqual([])
  })

  it('the slide\'s own words: only classifier-confirmed people, never the heuristic', () => {
    expect(wordsLikenessNames({ personEntities: ['Mattar Al Tayer'], entityKinds: kinds })).toEqual(['Mattar Al Tayer'])
    expect(wordsLikenessNames({ personEntities: ['Mattar Al Tayer'] })).toEqual([])
    expect(wordsLikenessNames({ personEntities: ['Al Ittihad Road'], entityKinds: kinds })).toEqual([])
  })
})

describe('ENG-2231 closing-slide gap — a picture note is checked on every slide', () => {
  // Staging 22 Nov, variant 3a78f758: Fix slides on slide 5 (the closing "Want the next update…" slide, no
  // picture box, outside the photo desk) with "a real photo of Mattar Al Tayer" — the painter drew him, unheld.
  const closing = { assetType: 'typographic_fallback' as const, reasonCode: 'no_eligible_real_image' as const }

  it('a slide outside the picture flow takes the likeness and its hold, like a desk slide', () => {
    const asset = checkedPictureNoteAsset(closing, {
      reasonCodes: [AI_PERSON_LIKENESS_CODE],
      rationale: 'No real photo of Mattar Al Tayer passed for this slide, so the painter paints a likeness of them.',
      personLikeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' },
    })
    expect(asset.reasonCodes).toContain(AI_PERSON_LIKENESS_CODE)
    expect(personLikenessOf(asset)?.depiction).toBe('photo_real')
    // The ban stays beside it (no unchecked stock photo), and stands down for the painter.
    expect(asset.figureBan).toBe('slide')
    expect(isNamedPersonSlideAsset(asset)).toBe(false)
    expect(pictureNoteCleared(asset)).toBe(true)
  })

  it('an unconfirmed name: the figure ban and its hold, the note checked (painted under the ban, as on a desk slide)', () => {
    const asset = checkedPictureNoteAsset(closing, { reasonCodes: ['picture_note_person_unconfirmed'], figureBan: 'slide' })
    expect(asset.reasonCodes).toEqual(['picture_note_person_unconfirmed'])
    expect(isNamedPersonSlideAsset(asset)).toBe(true)
    expect(personLikenessOf(asset)).toBeUndefined()
  })

  it('a slide whose own path already decided only records the check, changing nothing else', () => {
    const desk = { ...closing, reasonCodes: ['photo_desk_no_photo_artwork'] }
    expect(checkedPictureNoteAsset(desk)).toEqual({ ...desk, pictureNoteChecked: true })
  })

  it('a note never checked is not cleared for the painter (defence in depth)', () => {
    expect(pictureNoteCleared(closing)).toBe(false)
    expect(pictureNoteCleared(undefined)).toBe(false)
    // A likeness decided by any path clears it.
    expect(pictureNoteCleared({ ...closing, personLikeness: { names: ['Mattar Al Tayer'], depiction: 'drawn' } })).toBe(true)
  })
})

describe('the figure ban stands down on a likeness slide', () => {
  it('isNamedPersonSlideAsset is false when the picture is the person on purpose', () => {
    const asset = { assetType: 'typographic_fallback' as const, reasonCode: 'no_eligible_real_image' as const, figureBan: 'slide' as const, personLikeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' as const } }
    expect(isNamedPersonSlideAsset(asset)).toBe(false)
    expect(personLikenessOf(asset)?.names).toEqual(['Mattar Al Tayer'])
    expect(isNamedPersonSlideAsset({ ...asset, personLikeness: undefined })).toBe(true)
  })
})

describe('resolveAiAsset — a likeness instead of a ban', () => {
  it('photographic deck: a photo-real likeness, named to the model, held with ai_person_likeness, no figure or people check', async () => {
    const result = await resolveAiAsset({
      ...BASE,
      protectedPersonNames: ['Mattar Al Tayer'],
      personConfirmed: true,
      personLikeness: ['Mattar Al Tayer'],
      pictureWanted: 'a real photo of Mattar Al Tayer at the Al Ittihad Road works',
      pictureRegister: 'photographic',
    })
    const prompt = String(mocks.generateGraphicImage.mock.calls[0][0].prompt)
    expect(prompt).toContain('Mattar Al Tayer')
    expect(prompt).toContain('photo-real')
    expect(prompt).not.toContain('NO PEOPLE AT ALL')
    expect(prompt).not.toContain('Do NOT depict, approximate, reconstruct')
    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(mocks.probe).not.toHaveBeenCalled()
    expect(result.resolvedImageUrl).toMatch(/^data:image\/png/)
    expect(result.asset.assetType).toBe('ai_fallback')
    expect(result.asset.imageRegister).toBe('photographic')
    expect(result.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_CODE)
    expect(result.asset.personLikeness).toEqual({ names: ['Mattar Al Tayer'], depiction: 'photo_real' })
  })

  it('drawn deck: the likeness is drawn in the deck\'s style (the sketch path), still held', async () => {
    const result = await resolveAiAsset({
      ...BASE,
      personConfirmed: true,
      personLikeness: ['Mattar Al Tayer'],
      pictureRegister: 'illustration',
    })
    const prompt = String(mocks.generateGraphicImage.mock.calls[0][0].prompt)
    expect(prompt).toContain('Mattar Al Tayer')
    expect(prompt).toContain('never photoreal')
    expect(mocks.checkGeneratedFigure).not.toHaveBeenCalled()
    expect(result.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_CODE)
    expect(result.asset.personLikeness).toEqual({ names: ['Mattar Al Tayer'], depiction: 'drawn' })
  })

  it('a drawn likeness that came out photo-like is redrawn with nobody in it: no likeness, no hold', async () => {
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', photoreal: true, confidence: 0.9, area: 0.9, people: true, signage: false, buildings: false, writing: false })
    const result = await resolveAiAsset({
      ...BASE,
      personConfirmed: true,
      personLikeness: ['Mattar Al Tayer'],
      pictureRegister: 'illustration',
    })
    expect(result.asset.reasonCodes ?? []).not.toContain(AI_PERSON_LIKENESS_CODE)
    expect(result.asset.personLikeness).toBeUndefined()
  })

  it('no likeness asked: the ban and the figure check are unchanged', async () => {
    const result = await resolveAiAsset({ ...BASE, protectedPersonNames: ['Mattar Al Tayer'], personConfirmed: true, pictureRegister: 'illustration' })
    const prompt = String(mocks.generateGraphicImage.mock.calls[0][0].prompt)
    expect(prompt).toContain('Do NOT depict any human figure at all')
    expect(prompt).not.toContain('Mattar Al Tayer')
    expect(mocks.checkGeneratedFigure).toHaveBeenCalled()
    expect(result.asset.reasonCodes ?? []).not.toContain(AI_PERSON_LIKENESS_CODE)
  })
})

describe('the painter is told to paint the person', () => {
  it('the no-content rule names the person instead of banning people', () => {
    const rule = noContentPictureRule({ register: 'photographic', likenessNames: ['Mattar Al Tayer'] })
    expect(rule).toContain('Mattar Al Tayer')
    expect(rule).toContain(personLikenessRule(['Mattar Al Tayer'], 'photo_real'))
    expect(rule).not.toContain('NO PEOPLE AT ALL')
    expect(rule).not.toContain('do not generate any identifiable person or face')
  })

  it('the photo desk\'s artwork slide: the likeness rule, and its own closing note last (never "no people")', () => {
    const rules = photoArtworkPromptRules({ figureBan: false, register: 'photographic', likenessNames: ['Mattar Al Tayer'] })
    expect(rules.picture).toContain('Mattar Al Tayer')
    expect(rules.closingNote).toContain('MATTAR AL TAYER')
    expect(rules.closingNote).not.toMatch(/No people, faces/)
  })

  it('several people read as one phrase', () => {
    expect(personLikenessNames(['A Person', 'B Person', 'C Person'])).toBe('A Person, B Person and C Person')
  })
})

describe('the caption and the label', () => {
  it('a likeness slide, drawn or photo-real, puts "Some images are AI-generated." on the caption', () => {
    const copy = (slide: Record<string, unknown>) => ({ render_metadata: { qa_snapshot: { slides: [slide] } } })
    expect(aiPictureCaptionLines(copy({ position: 3, status: 'needs_review', reason_codes: ['photo_desk_no_photo_artwork', AI_PERSON_LIKENESS_CODE] }))).toEqual([AI_PICTURE_CAPTION_LINE])
    expect(aiPictureCaptionLines(copy({ position: 3, status: 'needs_review', reasonCodes: [AI_PERSON_LIKENESS_CODE], asset: { type: 'ai_fallback', imageRegister: 'illustration' } }))).toEqual([AI_PICTURE_CAPTION_LINE])
    expect(aiPictureCaptionLines(copy({ position: 3, status: 'needs_review', reason_codes: ['photo_desk_no_photo_artwork'] }))).toEqual([])
  })

  it('the label goes in the first corner clear of the words and the logo', () => {
    const free = aiImageLabelBox(1080, 1350)
    expect(free.corner).toBe('bottom_left')
    const words = [{ x: 0, y: 1100, width: 1080, height: 250 }]
    expect(aiImageLabelBox(1080, 1350, words).corner).toBe('top_left')
    const everywhere = [{ x: 0, y: 0, width: 1080, height: 1350 }]
    expect(aiImageLabelBox(1080, 1350, everywhere).corner).toBe('bottom_left')
  })

  it('ENG-2294 — a painted slide\'s stored copy block and logo keep a later label clear of them', () => {
    // Copy low on the slide (as on staging 5dd61d9c slide 1), the logo top-left.
    const slide = { text_geometry: { gaps_px: { top: 1050, left: 60, right: 60, bottom: 40 } }, logo_stamp: { box: { x: 0.05, y: 0.04, width: 0.13, height: 0.07 } } }
    const avoid = paintedSlideLabelAvoid({ width: 1080, height: 1350, slide })
    expect(avoid).toEqual([
      { x: 60, y: 1050, width: 960, height: 260 },
      { x: 54, y: 54, width: 140, height: 95 },
    ])
    // Both bottom corners touch the words and top-left has the logo: top-right.
    expect(aiImageLabelBox(1080, 1350, avoid).corner).toBe('top_right')
    // Nothing measured: nothing to avoid (bottom-left, as before).
    expect(paintedSlideLabelAvoid({ width: 1080, height: 1350, slide: { position: 1 } })).toEqual([])
  })

  it('stamps the label onto the slide, changing only its corner', async () => {
    const slide = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#ffffff' } }).png().toBuffer()
    const stamped = await stampAiImageLabel(slide)
    expect(stamped.stamped).toBe(true)
    const meta = await sharp(stamped.png).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1350])
    expect(Buffer.compare(stamped.png, slide)).not.toBe(0)
  })
})

describe('ENG-2231 review fixes', () => {
  const kinds = { 'mattar al tayer': 'person', 'al ittihad road': 'place', 'rta': 'organization', 'khalid rahman': 'unsure' } as const

  it('"nobody else" or "no one else" asks for the person alone: the likeness stands', () => {
    expect(requestedLikenessNames('Mattar Al Tayer at the podium, nobody else in frame', kinds)).toEqual(['Mattar Al Tayer'])
    expect(requestedLikenessNames('Mattar Al Tayer, no one else around', kinds)).toEqual(['Mattar Al Tayer'])
    expect(requestedLikenessNames('Al Ittihad Road at dusk, nobody in it', kinds)).toEqual([])
  })

  it('a note name the classifier could not place (cut, unavailable or unsure) is unconfirmed; people, places and firms are not', () => {
    expect(unconfirmedNoteNames('a real photo of Mattar Al Tayer at the RTA works on Al Ittihad Road', kinds)).toEqual([])
    expect(unconfirmedNoteNames('a photo of Khalid Rahman at the works', kinds)).toEqual(['Khalid Rahman'])
    expect(unconfirmedNoteNames('a real photo of Mattar Al Tayer', undefined)).toEqual(['Mattar Al Tayer'])
  })

  it('a likeness refused by the provider leaves the slide under the figure ban', async () => {
    mocks.generateGraphicImage.mockRejectedValue(new Error('moderation: blocked'))
    const result = await resolveAiAsset({ ...BASE, personLikeness: ['Mattar Al Tayer'], pictureRegister: 'photographic' })
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset.figureBan).toBe('slide')
    expect(result.asset.personLikeness).toBeUndefined()
  })

  it('a drawn likeness redrawn with nobody in it keeps the ban and is checked for any figure', async () => {
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', photoreal: true, confidence: 0.9, area: 0.9, people: true, signage: false, buildings: false, writing: false })
    mocks.checkGeneratedFigure.mockResolvedValue({ status: 'clear', confidence: 0.9, incidentalFigure: 'a man in the distance' })
    const result = await resolveAiAsset({ ...BASE, personLikeness: ['Mattar Al Tayer'], pictureRegister: 'illustration' })
    expect(mocks.checkGeneratedFigure).toHaveBeenCalledTimes(1)
    expect(result.resolvedImageUrl).toBeUndefined()
    expect(result.asset.figureBan).toBe('slide')
    expect(result.asset.reasonCodes).toContain('generated_figure_refused')
  })

  it('a stock photo never stands in for a likeness', () => {
    const asset = { assetType: 'typographic_fallback' as const, reasonCode: 'no_eligible_real_image' as const, personLikeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' as const } }
    expect(stockPhotoAllowed({ asset })).toBe(false)
    expect(stockPhotoAllowed({ asset: { ...asset, personLikeness: undefined } })).toBe(true)
  })

  it('the picture rescue paints the likeness (held), never the note unheld', async () => {
    const ai = vi.fn().mockResolvedValue({ resolvedImageUrl: 'data:image/png;base64,AA==', asset: { assetType: 'ai_fallback', reasonCode: 'no_eligible_real_image', reasonCodes: [AI_PERSON_LIKENESS_CODE] } })
    const stock = vi.fn()
    const slide = { position: 3, kind: 'body', headline: BASE.headline, body: BASE.body, asset: { assetType: 'typographic_fallback' as const, reasonCode: 'no_eligible_real_image' as const, personLikeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' as const } } }
    const rescued = await rescueSlidePicture({ slide: slide as never, total: 9, articleTitle: BASE.articleTitle, pictureWanted: 'a real photo of Mattar Al Tayer', deps: { stock, ai } })
    expect(stock).not.toHaveBeenCalled()
    expect(ai.mock.calls[0][0]).toMatchObject({ personLikeness: ['Mattar Al Tayer'], personConfirmed: true })
    expect(rescued?.asset.reasonCodes).toContain(AI_PERSON_LIKENESS_CODE)
  })

  it('the label keeps clear of a template slide\'s words and logo', () => {
    const avoid = composedSlideLabelAvoid({
      width: 1080,
      height: 1350,
      textItems: [{ text: 'Not your whole Dubai-Sharjah drive', x: 60, baseline: 1300, fontSize: 60 }],
      logoBox: { x: 0.8, y: 0.03, width: 0.15, height: 0.06 },
    })
    expect(aiImageLabelBox(1080, 1350, avoid).corner).toBe('top_left')
  })
})

describe('ENG-2231 — every likeness on a composed slide is labelled', () => {
  it('photo-real or drawn, unless the composer dropped the picture', async () => {
    const { likenessLabelApplies } = await import('@/lib/content/ai-image-label')
    const url = 'https://x/slide.png'
    expect(likenessLabelApplies({ resolvedImageUrl: url, personLikeness: { names: ['A'], depiction: 'photo_real' } })).toBe(true)
    // Staging 22 Nov (closing slide d0e52b99): a "drawn" likeness came out photo-real, unlabelled.
    expect(likenessLabelApplies({ resolvedImageUrl: url, personLikeness: { names: ['A'], depiction: 'drawn' } })).toBe(true)
    expect(likenessLabelApplies({ resolvedImageUrl: url, personLikeness: { names: ['A'], depiction: 'drawn' }, photoDropped: true })).toBe(false)
    expect(likenessLabelApplies({ resolvedImageUrl: url })).toBe(false)
    expect(likenessLabelApplies({ personLikeness: { names: ['A'], depiction: 'drawn' } })).toBe(false)
  })
})

describe('ENG-2231 staging (piece bc6c5798) — a slide whose own words name a person gets the likeness', () => {
  const input = {
    articleTitle: 'Eight bridges planned for Al Ittihad Road at Al Nahda',
    articleSummary: 'The UAE Ministry of Energy and Infrastructure plans eight bridges on Al Ittihad Road (E11) at Al Nahda.',
    slides: [
      { position: 1, headline: 'Eight bridges planned for Al Ittihad Road at Al Nahda', body: '' },
      // A chat-written slide: the headline is only the name, and the research never names him.
      { position: 2, headline: 'Mattar Al Tayer', body: 'He is Dubai RTA Director-General. The Al Nahda bridge upgrade is a UAE Ministry of Energy and Infrastructure project.' },
    ],
  }
  const kinds = { 'mattar al tayer': 'person', 'dubai rta director-general': 'person', 'al nahda': 'place' } as never

  it('a name-only headline is offered to the classifier, after every other phrase', () => {
    const phrases = carouselSubjectCandidatePhrases(input)
    expect(phrases[phrases.length - 1]).toBe('Mattar Al Tayer')
  })

  it("a classified person in the slide's words is a likeness, corroborated or not; a role is not", () => {
    const [cover, slide2] = deriveCarouselSubjectRequirements({ ...input, entityKinds: kinds })
    expect(wordsLikenessNames(slide2)).toEqual(['Mattar Al Tayer'])
    expect(wordsLikenessNames(cover)).toEqual([])
    // Real photo first: he is the slide's named person, so the photo desk searches for him and verifies his face.
    expect(slide2.kind).toBe('named_person')
    expect(slide2.identityEntities).toContain('Mattar Al Tayer')
    expect(slide2.protectedEntities).toContain('Mattar Al Tayer')
    expect(slide2.identityEntities).not.toContain('Dubai RTA Director-General')
    expect(slide2.reasonCodes).toContain('requires_named_person_photo')
  })

  it('without the classifier, or when it did not say person, nothing is drawn', () => {
    const [, noKinds] = deriveCarouselSubjectRequirements(input)
    expect(wordsLikenessNames(noKinds)).toEqual([])
    const [, unsure] = deriveCarouselSubjectRequirements({ ...input, entityKinds: { 'mattar al tayer': 'unsure' } as never })
    expect(wordsLikenessNames(unsure)).toEqual([])
  })

  it('a title-case headline that is not a name offers nothing', () => {
    const phrases = carouselSubjectCandidatePhrases({ ...input, slides: [{ position: 1, headline: 'Eight Bridges Planned For Al Nahda', body: '' }] })
    expect(phrases).not.toContain('Eight Bridges Planned For Al Nahda')
  })
})

describe('ENG-2231 staging (piece 3c622e35 slide 2) — one person, however many forms of their name', () => {
  // Stored on staging: the slide's words and the deck's classification.
  const input = {
    articleTitle: '8 bridges planned for Al Ittihad Road at Al Nahda, plus 4.5 km of service roads',
    slides: [
      { position: 1, headline: '8 bridges planned for Al Ittihad Road at Al Nahda, plus 4.5 km of service roads', body: '' },
      { position: 2, headline: 'Mattar Al Tayer’s RTA connection', body: 'Al Tayer is Dubai RTA’s Director-General. The federal Ministry of Energy and Infrastructure issued the Al Nahda tender.' },
    ],
  }
  const kinds = { 'dubai': 'place', 'energy': 'other', 'al nahda': 'place', 'al tayer': 'person', 'ministry': 'organization', 'dubai rta': 'organization', 'al ittihad road': 'place', 'mattar al tayer': 'person' } as never

  it('the surname is folded into the full name: one likeness, not two', () => {
    const [, slide2] = deriveCarouselSubjectRequirements({ ...input, entityKinds: kinds })
    // Staging recorded ["Mattar Al Tayer", "Al Tayer"].
    expect(slide2.personEntities).toEqual(expect.arrayContaining(['Mattar Al Tayer', 'Al Tayer']))
    expect(wordsLikenessNames(slide2)).toEqual(['Mattar Al Tayer'])
  })

  it('folds only a surname form into the longer name, and keeps different people apart', () => {
    expect(foldPersonAliases(['Al Tayer', 'Mattar Al Tayer'])).toEqual(['Mattar Al Tayer'])
    expect(foldPersonAliases(['Mattar Al Tayer', 'Saeed Al Tayer', 'Al Tayer'])).toEqual(['Mattar Al Tayer', 'Saeed Al Tayer'])
    expect(foldPersonAliases(['Elon Musk', 'Jensen Huang'])).toEqual(['Elon Musk', 'Jensen Huang'])
    expect(foldPersonAliases(['Musk', 'Elon Musk'])).toEqual(['Elon Musk'])
    // Review (PR #2661): words held in another order, a suffix the shorter name lacks, or a middle initial are
    // different people.
    expect(foldPersonAliases(['Sheikh Mohammed', 'Mohammed bin Salman'])).toEqual(['Sheikh Mohammed', 'Mohammed bin Salman'])
    expect(foldPersonAliases(['Donald Trump', 'Donald Trump Jr'])).toEqual(['Donald Trump', 'Donald Trump Jr'])
    expect(foldPersonAliases(['George Bush', 'George W Bush'])).toEqual(['George Bush', 'George W Bush'])
    expect(foldPersonAliases(['Mattar Al Tayer', 'Saeed Al Tayer'])).toEqual(['Mattar Al Tayer', 'Saeed Al Tayer'])
  })

  it('the same name twice is kept once, as first written', () => {
    expect(foldPersonAliases(['Elon  Musk', 'elon musk', 'Elon Musk'])).toEqual(['Elon Musk'])
    expect(foldPersonAliases(['Mattar AL Tayer', 'Mattar Al Tayer'])).toEqual(['Mattar AL Tayer'])
  })

  it('a picture note naming the full name and the surname asks for one person', () => {
    expect(requestedLikenessNames('A portrait of Mattar Al Tayer. Al Tayer at the RTA podium.', kinds)).toEqual(['Mattar Al Tayer'])
  })

  it('the prompt says exactly one person per distinct name', () => {
    expect(personLikenessRule(['Mattar Al Tayer'], 'drawn')).toContain('Exactly ONE person: Mattar Al Tayer')
    expect(personLikenessClosingNote(['Mattar Al Tayer'], 'photo_real', false)).toContain('Never a second person')
    expect(personLikenessRule(['Elon Musk', 'Jensen Huang'], 'photo_real')).toContain('Exactly 2 people, one each: Elon Musk and Jensen Huang')
    // No line beside the count invites anyone else in.
    expect(personLikenessRule(['Mattar Al Tayer'], 'photo_real')).not.toContain('Anyone else')
    expect(personLikenessClosingNote(['Mattar Al Tayer'], 'drawn', false)).not.toContain('Anyone else')
  })
  it('ENG-2346 (production 6292ec2a: her likeness came out on a made-up "Disco Jazz" sleeve) — the person, never a picture of them on a cover', () => {
    for (const depiction of ['photo_real', 'drawn'] as const) {
      expect(personLikenessRule(['Rupa Biswas Sen'], depiction)).toContain('never a picture of them on a record sleeve, book or magazine cover, poster, artwork or screen')
      expect(personLikenessClosingNote(['Rupa Biswas Sen'], depiction, false)).toContain('no made-up cover, sleeve, poster or artwork')
      // ENG-2231's portrait itself is as it was.
      expect(personLikenessRule(['Rupa Biswas Sen'], depiction)).toContain('A neutral, respectful portrait or head-and-shoulders view')
    }
    expect(personLikenessRule(['Rupa Biswas Sen'], 'photo_real')).toContain('photo-real, as close to how Rupa Biswas Sen really looks as you can')
    // A picture with no likeness is told what to show instead; a likeness is never given a record to hold.
    const params = { position: 2, total: 7, articleTitle: 'Disco Jazz', headline: 'Meet Aaj Shanibar', body: '', brandContext: '' }
    for (const register of ['photographic', undefined] as const) {
      expect(buildAiImagePrompt({ ...params, ...(register ? { register } : {}) })).toContain('a bare record or a turntable')
      expect(buildAiImagePrompt({ ...params, ...(register ? { register } : {}), personLikeness: ['Rupa Biswas Sen'] })).not.toContain('a bare record or a turntable')
    }
  })
})
