import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildAiImagePrompt,
  buildAiReferencePayload,
  selectContentReferenceUrls,
  carouselSlideDateLabel,
  formatCarouselReferenceDate,
  placedPhotosForFates,
  selectCarouselSlideArchetype,
  storedSlideCopy,
  unresolvedCarouselPhotoReason,
} from './render-html-carousel'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceLedStyleProfile,
  type CarouselStyleProfile,
} from './carousel-style-profile'

describe('buildAiImagePrompt', () => {
  it('ENG-2061 — the operator\'s picture note is in the prompt, in both registers', () => {
    const params = { position: 4, total: 6, articleTitle: 'Metro extension', headline: 'West Terminal links three networks', body: 'The Metro extension connects the airport.', brandContext: '', pictureWanted: 'an airplane taking off from the runway' }
    for (const register of ['photographic', 'illustration'] as const) {
      expect(buildAiImagePrompt({ ...params, register })).toContain("Picture to show (an editor asked for this; it comes before the slide's words): an airplane taking off from the runway")
    }
    expect(buildAiImagePrompt({ ...params, pictureWanted: undefined })).not.toContain('Picture to show')
  })

  it('ENG-1358 — the photographic register: a photo-style picture of a thing, with no people, writing or places', () => {
    const params = {
      position: 2,
      total: 5,
      articleTitle: 'Anthony Loke opens Penang Sentral',
      headline: 'Anthony Loke opens the terminal',
      body: 'The minister cut the ribbon.',
      brandContext: 'Use a restrained teal and black editorial look.',
      protectedPersonNames: ['Anthony Loke'],
      textBand: { top: 60, bottom: 90 },
    }
    const prompt = buildAiImagePrompt({ ...params, register: 'photographic' })
    expect(prompt).toContain('PHOTOGRAPHIC-STYLE image with no invented text for slide 2 of 5')
    // ENG-2233 — the real thing the slide names; never people or invented writing.
    expect(prompt).toContain('realistic photographic look, of the real thing this slide names')
    expect(prompt).toContain('NO PEOPLE AT ALL: no person, face, hand, body part, silhouette, figure, crowd or reflection of one, not even anonymous, at a distance or seen from behind.')
    expect(prompt).toContain('NO INVENTED WRITING')
    expect(prompt).not.toContain('NO PLACES')
    // No line may presuppose a face, and the illustrated register's lines are gone.
    expect(prompt).not.toContain('faces and the main subject')
    expect(prompt).toContain('with the main subject out of it')
    expect(prompt).not.toContain('an ILLUSTRATION, not a photograph')
    expect(prompt).not.toContain('no photorealistic rendering')
    expect(prompt).not.toContain('architecture')
    // The protected names are still redacted.
    expect(prompt).not.toContain('Loke')
    expect(prompt).toContain('Slide headline: the subject opens the terminal')
    // Absent, or the illustration register: ENG-476's artwork, exactly as before.
    expect(buildAiImagePrompt({ ...params, register: 'illustration' })).toBe(buildAiImagePrompt(params))
    expect(buildAiImagePrompt(params)).toContain('an ILLUSTRATION, not a photograph')
  })

  it('uses the unmatched slide copy and reserves the HTML/CSS text region', () => {
    const prompt = buildAiImagePrompt({
      position: 3,
      total: 5,
      articleTitle: 'Court orders compensation',
      headline: 'Why the ruling matters',
      body: 'The judgment establishes compensation for thirteen activists.',
      brandContext: 'Use a restrained teal and black editorial look.',
    })

    expect(prompt).toContain('slide 3 of 5')
    expect(prompt).toContain('Slide headline: Why the ruling matters')
    expect(prompt).toContain('Slide meaning: The judgment establishes compensation')
    expect(prompt).toContain('lower HTML/CSS text panel')
    expect(prompt).toContain('Do not draw words')
  })

  it('refuses to approximate a named person when no verified photo survived the gate', () => {
    const prompt = buildAiImagePrompt({
      position: 1,
      total: 5,
      articleTitle: 'Anthony Loke opens Penang Sentral',
      headline: 'Anthony Loke opens the terminal',
      body: 'The minister cut the ribbon.',
      brandContext: 'Use a restrained teal and black editorial look.',
      protectedPersonNames: ['Anthony Loke'],
    })

    expect(prompt).toContain('Do NOT depict, approximate, reconstruct, or imply the likeness')
    // ENG-720 — the ban is on FIGURES, not faces: a faceless silhouette satisfied "no discernible
    // faces" and read as the named person beside the client's pictures of politicians.
    expect(prompt).toContain('Do NOT depict any human figure at all')
    expect(prompt).toContain('A faceless figure is still a figure')
    expect(prompt).not.toContain('no discernible faces')
    // No line may presuppose a face exists beside the ban — a contradiction is what the model
    // arbitrates, and arbitration drew the silhouettes.
    expect(prompt).not.toContain('Keep faces')
    expect(prompt).toContain('Keep the main subject out of that lower text area')
    expect(prompt).not.toContain('Anthony Loke')
    expect(prompt).toContain('Article: the subject opens Penang Sentral')
    expect(prompt).toContain('Slide headline: the subject opens the terminal')
  })

  it('redacts leftover surname tokens so the generator cannot see Loke after Anthony Loke is stripped', () => {
    const prompt = buildAiImagePrompt({
      position: 1,
      total: 5,
      articleTitle: 'Loke opens Penang Sentral',
      headline: 'Loke cuts the ribbon',
      body: 'Loke said the hub was ready.',
      brandContext: 'Editorial look.',
      protectedPersonNames: ['Anthony Loke'],
    })
    expect(prompt).not.toContain('Loke')
    expect(prompt).not.toContain('Anthony')
    expect(prompt).toContain('the subject said the hub was ready.')
  })

  it('still bars identifiable individuals on a story that names nobody', () => {
    const prompt = buildAiImagePrompt({
      position: 2,
      total: 5,
      articleTitle: 'Commuter rail funding keeps slipping',
      headline: 'Costs keep outrunning budgets',
      body: '',
      brandContext: 'Editorial look.',
    })
    expect(prompt).toContain('Do not depict any identifiable real individual.')
  })
})

describe('ENG-994 — carouselSlideDateLabel', () => {
  const badge = { locale: 'en-US', format: 'month_day_year' as const }

  it('a news deck whose style shows a date chip carries the story\'s date', () => {
    expect(carouselSlideDateLabel({ sourceDate: '2026-10-01', dateBadge: badge, exactCopy: false, ownCopy: false })).toBe('October 1, 2026')
  })

  it('a deck written from the operator\'s own copy carries no date they never wrote (prod 2c305cb7)', () => {
    expect(carouselSlideDateLabel({ sourceDate: '2026-10-01T11:57:26Z', dateBadge: badge, exactCopy: false, ownCopy: true })).toBeUndefined()
    expect(carouselSlideDateLabel({ sourceDate: '2026-10-01', dateBadge: badge, exactCopy: true, ownCopy: false })).toBeUndefined()
  })
})

describe('formatCarouselReferenceDate', () => {
  it('formats the article date with the locale detected from the reference badge', () => {
    expect(formatCarouselReferenceDate('2026-08-04', {
      locale: 'ms-MY',
      format: 'day_month_year',
    })).toBe('4 Ogos 2026')
  })

  it('honours a detected month-first date format', () => {
    expect(formatCarouselReferenceDate('2026-08-04', {
      locale: 'en-US',
      format: 'month_day_year',
    })).toBe('August 4, 2026')
  })

  it('does not invent a date when the story has none', () => {
    expect(formatCarouselReferenceDate(undefined, {
      locale: 'ms-MY',
      format: 'day_month_year',
    })).toBeUndefined()
  })
})

describe('storedSlideCopy — the words on a slide are the words the copy pass stored', () => {
  // Measured on prod 2026-09-02 → 09-16: 0 of 579 stored slides carried an eyebrow, so the old
  // position-keyed fallback was the ONLY source of "What happened / The receipt / Why it matters /
  // The takeaway", on 101 of 101 multi-slide carousels, in English on a Malay workspace.
  it('ENG-685 — invents no eyebrow when none was stored, whatever the position', () => {
    const stored = { headline: 'Jean Smart makes Emmy history', body: 'The Hacks star won.' }
    expect(storedSlideCopy(stored, { isCover: true, articleTitle: 'Emmys 2026' }).eyebrow).toBeUndefined()
    expect(storedSlideCopy(stored, { isCover: false, articleTitle: 'Emmys 2026' }).eyebrow).toBeUndefined()
  })

  it('shows the eyebrow the copy pass stored — the seam ENG-688 writes into', () => {
    expect(storedSlideCopy(
      { headline: 'Empat Undang isytihar pengganti', eyebrow: 'Apa yang berlaku' },
      { isCover: false },
    ).eyebrow).toBe('Apa yang berlaku')
  })

  it('ENG-686 — a headline the layout forbade stays blank instead of becoming "Update N"', () => {
    // Saqib, 2026-09-16 10:20 UTC, slide 5 of 5: a `closing-minimal-brand` end card whose
    // `copy_policy.headline.presence` is 'forbidden'. The copy pass stored '' on purpose; the
    // renderer painted "UPDATE 5" onto a logo-only card.
    const endCard = storedSlideCopy(
      { headline: '', body: '' },
      { isCover: false, articleTitle: 'Your bedroom is five degrees too warm' },
    )
    expect(endCard.headline).toBe('')
    expect(endCard.eyebrow).toBeUndefined()
  })

  it('the cover alone falls back to the article title, and only when nothing was stored', () => {
    expect(storedSlideCopy({ headline: '' }, { isCover: true, articleTitle: 'Jebel Jais opens 80km Grand Loop' }).headline)
      .toBe('Jebel Jais opens 80km Grand Loop')
    expect(storedSlideCopy({ headline: 'Size was never the real barrier.' }, { isCover: true, articleTitle: 'IPO myths' }).headline)
      .toBe('Size was never the real barrier.')
    expect(storedSlideCopy({ headline: '' }, { isCover: true, articleTitle: null }).headline).toBe('')
  })

  it('ENG-2508 — a stored `"A" / "B"` headline is drawn as headline A over body B, never as one line with its slash', () => {
    // Staging fee2a8f3 (Calm Runners): stored before the exact-copy split read the pair.
    expect(storedSlideCopy({ headline: '"Your long-run bottle" / "Built for the whole run."', body: '' }, { isCover: true }))
      .toEqual({ eyebrow: undefined, headline: 'Your long-run bottle', body: 'Built for the whole run.' })
    // A body already there stays, under the second part.
    expect(storedSlideCopy({ headline: '"Chug lid" / "Fast sips."', body: 'At every stop.' }, { isCover: false }).body)
      .toBe('Fast sips.\nAt every stop.')
    // A real quote is left as it is.
    expect(storedSlideCopy({ headline: '"They never look long-term."', body: 'An investor on the sell-off.' }, { isCover: true }))
      .toEqual({ eyebrow: undefined, headline: '"They never look long-term."', body: 'An investor on the sell-off.' })
  })
})

describe('selectCarouselSlideArchetype', () => {
  it('ENG-609 — a persisted brand end card is the closer, before any photo or word-guessing', () => {
    // The end card's headline is a question with no follow/save/share word in it, and a matcher
    // that slipped a photo onto it would otherwise flip it to photo_explainer.
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'close',
      headline: 'Staying longer than you planned?',
      body: 'Follow us for more news and stories.',
      resolvedImageUrl: 'https://example.com/slipped-through.jpg',
      styleArchetypeRole: 'close_cta',
    })).toEqual({ id: 'close-cta', role: 'close_cta', reason: 'brand_end_card' })

    // Without the persisted role, a closing slide is still read from its words — the existing
    // path, unchanged: a story takeaway stays a content slide.
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'close',
      headline: 'The shift is real',
      body: 'Businesses built. Kids in schools. A life that is harder to leave.',
    }).role).toBe('text_editorial')
  })

  it('maps slides by content role and media rather than carousel index', () => {
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 1,
      kind: 'cover',
      headline: 'Court orders compensation',
      resolvedImageUrl: 'https://example.com/cover.jpg',
    })).toEqual({
      id: 'cover',
      role: 'cover',
      reason: 'first_slide',
    })
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'news',
      headline: 'What happened next',
      resolvedImageUrl: 'https://example.com/news.jpg',
    }).role).toBe('photo_explainer')
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'news',
      headline: 'What happened next',
    }).role).toBe('text_editorial')
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 3,
      kind: 'receipt',
      headline: 'The documents',
      resolvedImageUrl: 'https://example.com/document.jpg',
    }).role).toBe('screenshot_card')
    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 5,
      kind: 'close',
      headline: 'Follow us for more',
    }).role).toBe('close_cta')
  })

  it('uses positional reference styles and does not suppress final-slide media', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        { position: 2, archetypeId: 'screenshot-card' },
      ],
    }
    expect(selectCarouselSlideArchetype(profile, {
      position: 2,
      kind: 'news',
      headline: 'Government wins reprieve',
      body: 'The court upheld the payment freeze.',
      resolvedImageUrl: 'https://example.com/court.jpg',
    }, 2)).toEqual({
      id: 'screenshot-card',
      role: 'screenshot_card',
      reason: 'reference_position_match',
    })

    expect(selectCarouselSlideArchetype(DEFAULT_CAROUSEL_STYLE_PROFILE, {
      position: 2,
      kind: 'close',
      headline: 'Government wins reprieve',
      resolvedImageUrl: 'https://example.com/court.jpg',
    }, 2).role).toBe('photo_explainer')
  })
})

/**
 * The two url arrays have OPPOSITE contracts, and the bug was that both were compacted.
 *
 * `renderHtmlCarouselForRun` needs a browser, a run row, a style profile and a live Supabase
 * client, so its return value is not reachable from a unit test without mocking the very thing
 * under test. What IS checkable, and is the whole defect, is which of the two writes compacts.
 *
 * WHAT WENT WRONG. `urls` is `new Array(slides.length).fill('')` and a slide whose copy is
 * `blocked` never assigns `urls[index]`. Returning `urls.filter(Boolean)` closed that hole, so
 * every later slide shifted down one: `regenerate-slide` returns `imageUrls[slideIndex]` and the
 * panel maps `imageUrls[index]` onto its items, while the per-slide `content.image_url` stayed
 * correct — the screen and the database disagreeing about which picture is slide 3.
 *
 * WHY THE DB COLUMN STAYS COMPACTED. `generated_image_urls` is iterated by the publish surfaces to
 * upload files; an '' there is a broken upload, not a gap. `render-native-graphic.ts` documents the
 * same split.
 */
describe('slide url contracts — position-aligned out, compacted to the DB', () => {
  const SOURCE = readFileSync(resolve(__dirname, './render-html-carousel.ts'), 'utf8')

  it('the RETURNED imageUrls is position-aligned, never compacted', () => {
    expect(SOURCE).toContain('imageUrls: urls,')
    expect(SOURCE).not.toContain('imageUrls: urls.filter(Boolean)')
  })

  it('the DB column generated_image_urls IS compacted', () => {
    expect(SOURCE).toContain('generated_image_urls: urls.filter(Boolean)')
  })

  it('the array is allocated per slide, so an index means a position', () => {
    expect(SOURCE).toContain("new Array<string>(context.input.slides.length).fill('')")
  })

  it('ENG-848 — draws the layered renderer\'s story pictures on the shared story-picture setting, with no fallback model', () => {
    const call = SOURCE.slice(SOURCE.indexOf('export async function renderHtmlCarouselForRun('))
    const options = call.slice(call.indexOf('loadHtmlCarouselContext('), call.indexOf('})', call.indexOf('loadHtmlCarouselContext(')))
    expect(options).toContain('contentAssetModel: CAROUSEL_STORY_PICTURE_SETTINGS.model')
    expect(options).toContain('contentAssetResolution: CAROUSEL_STORY_PICTURE_SETTINGS.resolution')
    expect(options).not.toContain('contentAssetFallbackModels')
    expect(SOURCE).toContain('fallbackModels: options.contentAssetFallbackModels')
  })
})

/**
 * ENG-476 — a slide with no real photograph is drawn as an ILLUSTRATION, not a fake photograph.
 *
 * When the matcher finds no photograph for a slide, the pipeline generates one. Until now it asked
 * for "a text-free editorial news photograph", so the gap was filled with synthetic photorealism —
 * generic AI stock at best, and at worst a fabricated depiction of a real event. On prod run
 * b832690f the copy said "a green Ford Ranger" and the generated photograph showed a green SALOON
 * CAR, directly beneath the reporting that names a pickup.
 *
 * Measured on that same slide, one variable changed: the photograph register drew a saloon car
 * twice; the illustration register drew the pickup, with the cable coils the story describes. So
 * illustration is not a concession — it was both more honest AND more accurate.
 *
 * Published newsroom policy points the same way. Deutsche Welle, VG and the Denver Post all refuse
 * to generate photorealistic imagery while permitting illustration; AP requires AI imagery to be
 * labelled and never presented as documentary evidence.
 *
 * A real photograph is untouched by any of this. The register only decides what a GENERATED image
 * looks like, and generation only happens when the search for a real one came back empty.
 */
describe('buildAiImagePrompt — a generated image is an illustration, never a photograph', () => {
  const base = {
    position: 2,
    total: 5,
    articleTitle: 'Shots fired in car chase with cable thieves',
    headline: 'Pursuit began on Kesas Highway',
    body: 'Officers spotted suspected cable thieves in a green Ford Ranger.',
    brandContext: 'Deep navy with gold accents.',
  }

  it('asks for an illustration and never for a photograph', () => {
    const prompt = buildAiImagePrompt(base)

    expect(prompt).toContain('ILLUSTRATION')
    expect(prompt).toContain('not a photograph')
    // The photograph lead is REPLACED. Leaving it in to be outvoted by a later line is how the
    // register became whatever the model felt like — one slide came back photorealistic and another
    // as flat silhouettes from this same function.
    expect(prompt).not.toContain('editorial news photograph')
  })

  it('states the visual language rather than only forbidding photorealism', () => {
    const prompt = buildAiImagePrompt(base)
    expect(prompt).toContain('no photorealistic rendering')
    expect(prompt).toContain('A reader must recognise it as artwork at a glance')
  })

  // ENG-889 — "flat vector-style shapes" gave photo-led sets icons and infographic cards. The
  // picture is artwork in the SET's register: a scene from the slide, not a symbol for it.
  it('asks for a scene in the style set\'s register, not flat vector icons or infographic cards', () => {
    const prompt = buildAiImagePrompt(base)
    expect(prompt).not.toContain('Flat vector-style shapes')
    expect(prompt).toContain('Show a scene from this slide')
    expect(prompt).toContain('Not a flat icon, pictogram, chart, diagram or infographic card')
    expect(prompt).toContain('Match the attached STYLE references\' visual register and palette')
    expect(prompt).toContain('only if the STYLE references themselves are built from them')
    // Photo-led sets get artwork in their colours and framing, never a fake photograph.
    expect(prompt).toContain('When the STYLE references are photographs, interpret the scene as clearly illustrated artwork')
    expect(prompt).toContain('Never make it look like a real photograph of a real event')
    // ENG-2233 PR B — invented marks never; the drawn subject's own real logo may be on it.
    expect(prompt).toContain('invented logos, watermarks')
    expect(prompt).toContain('the real product, vehicle, building or place its copy names, drawn as it really looks')
    expect(prompt).toContain('Do not depict any identifiable real individual.')
  })

  it('with no STYLE references it leans on the brand palette, and never mentions references it lacks', () => {
    const prompt = buildAiImagePrompt({ ...base, styleReferenceCount: 0 })
    expect(prompt).not.toContain('STYLE references')
    expect(prompt).toContain('Use the brand palette below')
  })

  it('the one redraw after a refused figure asks for objects and setting only', () => {
    expect(buildAiImagePrompt(base)).not.toContain('OBJECTS AND SETTING ONLY')
    expect(buildAiImagePrompt({ ...base, objectsAndSettingOnly: true })).toContain('RETRY — OBJECTS AND SETTING ONLY')
  })

  it('still carries the slide copy, the text region and the identity policy', () => {
    const prompt = buildAiImagePrompt({ ...base, protectedPersonNames: ['Fadil Marsus'] })

    expect(prompt).toContain('Slide headline: Pursuit began on Kesas Highway')
    expect(prompt).toContain('Slide meaning: Officers spotted suspected cable thieves')
    expect(prompt).toContain('lower HTML/CSS text panel')
    expect(prompt).toContain('Do NOT depict, approximate, reconstruct, or imply the likeness')
    expect(prompt).not.toContain('Fadil')
  })
})

describe('buildAiReferencePayload', () => {
  it('keeps factual content references distinct from brand style references', () => {
    const payload = buildAiReferencePayload({
      contentReferenceUrls: ['https://cdn.example/photo.jpg'],
      brandReferenceUrls: ['https://brand.example/a.png', 'https://brand.example/b.png'],
    })

    expect(payload.referenceImageUrls).toEqual([
      'https://cdn.example/photo.jpg',
      'https://brand.example/a.png',
      'https://brand.example/b.png',
    ])
    expect(payload.referenceLabels).toEqual(['content', 'style', 'style'])
  })

  it('puts content first so a provider limit never drops the factual reference', () => {
    const payload = buildAiReferencePayload({
      contentReferenceUrls: ['https://cdn.example/photo.jpg'],
      brandReferenceUrls: Array.from({ length: 6 }, (_, i) => `https://brand.example/${i}.png`),
    })
    expect(payload.referenceImageUrls[0]).toBe('https://cdn.example/photo.jpg')
    expect(payload.referenceLabels[0]).toBe('content')
  })

  it('never labels the same image both content and style', () => {
    const payload = buildAiReferencePayload({
      contentReferenceUrls: ['https://cdn.example/photo.jpg'],
      brandReferenceUrls: ['https://cdn.example/photo.jpg', 'https://brand.example/a.png'],
    })
    expect(payload.referenceImageUrls).toEqual([
      'https://cdn.example/photo.jpg',
      'https://brand.example/a.png',
    ])
    expect(payload.referenceLabels).toEqual(['content', 'style'])
  })

  it('sends no references when the workspace has none', () => {
    expect(buildAiReferencePayload({ brandReferenceUrls: [] })).toEqual({
      referenceImageUrls: [],
      referenceLabels: [],
    })
  })
})

describe('selectContentReferenceUrls', () => {
  const candidates = [
    { id: 'building', imageUrl: 'https://cdn.example/building.jpg', sourceUrl: 'https://news.example/1' },
    { id: 'portrait', imageUrl: 'https://cdn.example/portrait.jpg', sourceUrl: 'https://news.example/2' },
  ]
  const analyses = [
    {
      candidateId: 'building',
      visualSummary: 'terminal exterior',
      subjects: ['building'],
      entities: ['Penang Sentral'],
      depictsIdentifiablePeople: false,
      textDensity: 0,
      editorialPhoto: true,
      cropSuitability: 0.9,
    },
    {
      candidateId: 'portrait',
      visualSummary: 'minister at a lectern',
      subjects: ['man'],
      entities: ['Anthony Loke'],
      depictsIdentifiablePeople: true,
      textDensity: 0,
      editorialPhoto: true,
      cropSuitability: 0.9,
    },
  ]
  const score = (candidateId: string, totalScore: number) => ({
    slidePosition: 1,
    candidateId,
    semanticRelevance: totalScore,
    entityMatch: 0.8,
    sameEvent: true,
    totalScore,
    rationale: 'fixture',
    reasonCodes: [],
  })
  const gate = (candidateId: string, passed: boolean) => ({
    slidePosition: 1,
    candidateId,
    kind: 'generic' as const,
    passed,
    reasonCodes: [],
  })

  it('never offers a photograph of a real person as a generation reference', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses,
        // The portrait scores higher and passed its gate, and is still not eligible.
        scores: [score('portrait', 0.95), score('building', 0.7)],
        gateResults: [gate('portrait', true), gate('building', true)],
      },
      candidates,
    })
    expect(selected.get(1)).toEqual(['https://cdn.example/building.jpg'])
  })

  it('ENG-2061 — does not offer a frame that does not show the slide\'s picture note', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses,
        scores: [{ ...score('building', 0.3), notPhotoWanted: true }],
        gateResults: [gate('building', true)],
      },
      candidates,
    })
    expect(selected.get(1)).toBeUndefined()
  })

  it('does not offer a candidate its subject gate refused', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses,
        scores: [score('building', 0.9)],
        gateResults: [gate('building', false)],
      },
      candidates,
    })
    expect(selected.get(1)).toBeUndefined()
  })

  it('offers nothing when the only person-free candidate is not https', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses,
        scores: [score('building', 0.9)],
        gateResults: [gate('building', true)],
      },
      candidates: [{ ...candidates[0], imageUrl: 'http://cdn.example/building.jpg' }],
    })
    expect(selected.get(1)).toBeUndefined()
  })

  it('does not treat a misflagged portrait as person-free just because the boolean is false', () => {
    const selected = selectContentReferenceUrls({
      match: {
        analyses: [{
          candidateId: 'misflagged-portrait',
          visualSummary: 'minister at a lectern',
          subjects: ['man'],
          entities: ['Anthony Loke'],
          depictsIdentifiablePeople: false,
          textDensity: 0,
          editorialPhoto: true,
          cropSuitability: 0.9,
        }],
        scores: [score('misflagged-portrait', 0.9)],
        gateResults: [{
          slidePosition: 1,
          candidateId: 'misflagged-portrait',
          kind: 'generic',
          passed: true,
          reasonCodes: ['depicts_story_participant'],
        }],
      },
      candidates: [{
        id: 'misflagged-portrait',
        imageUrl: 'https://cdn.example/loke.jpg',
        sourceUrl: 'https://news.example/loke',
      }],
    })
    expect(selected.get(1)).toBeUndefined()
  })
})

describe('unresolvedCarouselPhotoReason', () => {
  it('names an identity refusal even when there are fewer photos than slides', () => {
    expect(unresolvedCarouselPhotoReason({
      matcherStatus: 'matched',
      candidateCount: 2,
      assigned: false,
      gateResults: [{
        passed: false,
        reasonCodes: ['depicts_different_person_than_named'],
      }],
      requirementKind: 'named_person',
    })).toBe('exact_person_photo_unavailable')
  })

  it('does not call a scored miss a research-limit exhaustion', () => {
    expect(unresolvedCarouselPhotoReason({
      matcherStatus: 'matched',
      candidateCount: 2,
      assigned: false,
      gateResults: [{
        passed: true,
        reasonCodes: ['named_entity_confirmed'],
      }],
      requirementKind: 'named_person',
    })).toBe('no_semantic_image_match')
  })
})

describe("the carousel honours the operator's attachment (the wiring, not the helper)", () => {
  /**
   * A SOURCE assertion, deliberately, and worth explaining.
   *
   * The reference-led rule lives in `client-image-branding`, and its own suite passed throughout —
   * because the bug was never in the rule. `buildHtmlCarouselContext` called `loadBrandIdentity`
   * WITHOUT `adHocReferences`, so on the carousel path the option was permanently undefined, every
   * branch took the no-attachment route, and the piece came out in the client's usual palette no
   * matter what was attached. Verified on the preview 2026-08-30: the run carried
   * `ad_hoc_references`, the render logged its brand selection, and the ad-hoc lead line never
   * fired. Green tests, working helper, feature inert.
   *
   * `buildHtmlCarouselContext` is not unit-reachable (it opens with two Supabase reads and returns
   * a fully resolved render context), so the honest cheap guard is to assert the CALL SHAPE. If
   * this ever needs to become a behavioural test, that is an improvement — but an untestable seam
   * is not a reason to leave the seam unasserted.
   */
  const source = readFileSync(resolve(__dirname, 'render-html-carousel.ts'), 'utf8')

  it('passes ad-hoc references into loadBrandIdentity', () => {
    const call = source.slice(
      source.indexOf('const identity = await loadBrandIdentity('),
      source.indexOf('const baseTheme = resolveCarouselTheme(brand)'),
    )
    expect(call).toContain('withImageBranding: true')
    expect(call).toContain('adHocReferences')
    expect(call).toContain('identityForPieceStyle')
  })

  it('selects runs.metadata, without which the references can never be read', () => {
    // The original query selected only `client_workspace_id` and the joined news row, so even a
    // correct call site would have had nothing to pass.
    const query = source.slice(source.indexOf(".from('runs')"), source.indexOf('.eq(\'id\', runId)'))
    expect(query).toContain('metadata')
  })

  it('re-validates that client-writable metadata against the acting workspace', () => {
    // `runs.metadata` is writable under `runs_update_own` RLS, so a forged entry naming another
    // workspace must not reach the signer. Same boundary every other reader applies.
    expect(source).toContain('sanitizeAdHocReferencePaths')
  })
})

describe('the attachment reaches the per-slide anchors, not just the palette text', () => {
  /**
   * Third time in this branch that the RULE was right and the SEAM was wrong, so both ends are
   * asserted here rather than trusted:
   *   1. `client-image-branding` learned the reference-led rule    → its own suite
   *   2. the carousel asked for it                                 → the previous suite
   *   3. it reaches `buildCarouselReferenceManifests`, which is what each slide is conditioned on
   * Step 3 is this one. Without it, steps 1 and 2 pass while every slide still anchors on the
   * brand's configured style assets — exactly what shipped and what the operator saw.
   */
  const source = readFileSync(resolve(__dirname, 'render-html-carousel.ts'), 'utf8')
  const rendererSource = readFileSync(resolve(__dirname, 'render-ai-reference-carousel.ts'), 'utf8')

  it('the carousel context carries the attachment urls', () => {
    expect(source).toContain('adHocStyleReferenceUrls: string[]')
    // Both construction sites, or one render mode silently keeps the brand style.
    const constructed = source.split('adHocStyleReferenceUrls: adHocStyleReferenceUrls(brand)').length - 1
    expect(constructed).toBe(2)
  })

  it('the AI-reference renderer forwards them into the manifest builder', () => {
    expect(rendererSource).toContain('adHocStyleReferenceUrls: context.adHocStyleReferenceUrls')
  })

  it('the helper reads a field BrandIdentity actually has', () => {
    /**
     * This assertion replaces one that checked the helper mentioned `adHocCount` and sliced by it.
     * It passed while the feature was completely dead: `BrandIdentity` has no `adHocCount`, the
     * parameter was typed `{ adHocCount?: number }`, so the read compiled, returned `undefined`,
     * and the helper returned `[]` on every render. The attachment reached the branding layer and
     * went no further — verified on staging run e6b1ebad, whose manifest carried a BRAND
     * `source_asset_id` as its style anchor.
     *
     * Asserting the text of a helper says nothing about whether its input exists. So this now
     * checks the field name against the interface that has to supply it, and the count is REQUIRED
     * on `BrandIdentity` so the compiler catches the next one.
     */
    const helper = source.slice(
      source.indexOf('function adHocStyleReferenceUrls('),
      source.indexOf('function referenceLedStyleProfile('),
    )
    expect(helper).toContain('adHocReferenceCount')
    expect(helper).not.toContain('adHocCount')

    const identity = readFileSync(
      resolve(__dirname, '..', 'brand', 'brand-identity.ts'),
      'utf8',
    )
    // Required, not optional — an optional field is what let the dead read compile.
    expect(identity).toContain('adHocReferenceCount: number')
    expect(identity).not.toContain('adHocReferenceCount?:')
    expect(identity).toContain('adHocReferenceCount: imageBranding.adHocCount')
  })
})

describe("an attachment silences the brand's saved LOOK but keeps its skeleton", () => {
  /**
   * The fourth and deepest channel, found by comparing the rendered slides to the reference on
   * staging 2026-08-30. Replacing the reference IMAGES was not enough: the brand's look also
   * travels as STRUCTURED DATA in `visual_identity.carousel_style_profile` — exact hexes plus a
   * per-slide-class layout spec — and the theme merge spreads `styleProfile.colors` OVER the theme.
   * That profile's `background: '#586435'` painted the olive green the operator saw while their
   * bright reference sat in the slots being ignored. A prompt cannot outvote a literal hex.
   *
   * The split is deliberate: the LOOK yields, the SKELETON stays. `copyCapacity` is a fit
   * constraint a single poster cannot supply, and dropping it starves or overflows every slide.
   */
  const source = readFileSync(resolve(__dirname, 'render-html-carousel.ts'), 'utf8')

  /**
   * These read the RULE, not the file it happens to live in. They used to slice the helper out of
   * this module's source; when the helper moved to `carousel-style-profile.ts` (its only dependency
   * is `DEFAULT_CAROUSEL_STYLE_PROFILE`, and the copy pipeline needs it without importing `sharp`),
   * two of them failed on an empty slice and the third — a `not.toContain` — started passing
   * against nothing at all. A behavioural assertion cannot rot that way.
   */
  const brandProfile: CarouselStyleProfile = {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    colors: { background: '#586435', foreground: '#ffffff', accent: '#000000' },
    referenceSequence: [{ position: 1, archetypeId: 'brand-cover', slideClass: 'content' as const }],
    slideArchetypes: [
      { ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0], id: 'brand-cover' },
    ],
    middle: {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle,
      copyCapacity: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity, bodyMaxWords: 30 },
    },
  }

  it('swaps the brand profile for the neutral one when a reference is attached', () => {
    // The seam itself still lives here, and still gates on the sanitised attachment list.
    expect(source).toContain('referenceLedStyleProfile(brandStyleProfile)')
    expect(source).toMatch(
      /adHocReferences\.length > 0\s*\?\s*referenceLedStyleProfile\(brandStyleProfile\)\s*:\s*brandStyleProfile/,
    )
    // The olive green that painted over the operator's bright reference on staging 2026-08-30.
    expect(referenceLedStyleProfile(brandProfile).colors)
      .toEqual(DEFAULT_CAROUSEL_STYLE_PROFILE.colors)
  })

  it('carries the copy capacity across — the skeleton is not thrown away with the look', () => {
    expect(referenceLedStyleProfile(brandProfile).middle.copyCapacity.bodyMaxWords).toBe(30)
  })

  it('does NOT carry the brand deck mapping across', () => {
    // referenceSequence / slideArchetypes anchor slides onto the brand's own reference deck.
    // Keeping them while rendering from a different reference is how one carousel wore two
    // different brand templates.
    const swapped = referenceLedStyleProfile(brandProfile)
    expect(swapped.referenceSequence).toEqual(DEFAULT_CAROUSEL_STYLE_PROFILE.referenceSequence)
    expect(swapped.slideArchetypes).toEqual(DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes)
    expect(swapped.referenceSequence).not.toContainEqual(
      expect.objectContaining({ archetypeId: 'brand-cover' }),
    )
    expect(swapped.slideArchetypes.map((a) => a.id)).not.toContain('brand-cover')
  })

  it('ENG-1893 — an example-led deck made from a YouTube video lets every story slide take a picture (the video\'s stills)', () => {
    expect(source).toMatch(/const exampleFromVideo = adHocReferences\.length > 0 && !illustrationsOnly && youtubeVideoSource\(normalizeSources\(news\.sources\)\) !== null/)
    expect(source).toContain('storySlideDrafts.filter((slide) => exampleFromVideo || referenceSlideHasPictureBox(styleProfile, slide))')
  })

  it('tells the prompt this render is reference-led, at both construction sites', () => {
    const set = source.split('referenceLed: adHocReferences.length > 0').length - 1
    expect(set).toBe(2)
  })

  it('ENG-1893 — a look copied in chat takes the brand colours, keyed on the choice this version is painted in', () => {
    expect(source).toMatch(/const referenceBrand = adHocReferences\.length > 0 \|\| isChatReferenceChoice\(styleMetadata\)\s*\? referenceBrandColours\(identity\)/)
    // Its roles go over the set's own hexes, and its palette reaches the prompt at both sites.
    expect(source).toMatch(/\.\.\.\(styleProfile\.colors \?\? \{\}\),\s*\.\.\.\(referenceBrand\?\.roles \?\? \{\}\)/)
    expect(source.split('...(referenceBrand ? { referenceBrandPalette: referenceBrand.palette } : {})').length - 1).toBe(2)
    // Not reference-led: the set keeps its layout profile and the photo desk stays on.
    expect(source).toContain('const chosenStyleProfile = adHocReferences.length > 0')
  })
})

describe('ENG-983 — a story picture is never grounded on a photo another slide shows', () => {
  // Staging 8fb2ccfe (A47 mirror, 2 Oct): the cover placed verified-source-image-2 (the Museum of the
  // Future); it also passed the gate for slides 2 and 3, so both story pictures were grounded on it
  // and came back as the same photograph.
  const analysis = (candidateId: string) => ({
    candidateId, visualSummary: 'landmark', subjects: ['landmark'], entities: [], depictsIdentifiablePeople: false,
    textDensity: 0, editorialPhoto: true, cropSuitability: 0.9,
  })
  const score = (slidePosition: number, candidateId: string, totalScore: number) => ({
    slidePosition, candidateId, semanticRelevance: totalScore, entityMatch: 0.5, sameEvent: false, totalScore, rationale: 'fixture', reasonCodes: [],
  })
  const gate = (slidePosition: number, candidateId: string) => ({ slidePosition, candidateId, kind: 'generic' as const, passed: true, reasonCodes: [] })
  const candidates = [
    { id: 'verified-source-image-2', imageUrl: 'https://www.voiceofemirates.com/wp-content/uploads/2026/10/dubai.jpg', sourceUrl: 'https://www.voiceofemirates.com/en/a' },
    { id: 'visual-search-image-4', imageUrl: 'https://cdn.example/skyline.jpg', sourceUrl: 'https://news.example/b' },
  ]
  const match = {
    analyses: candidates.map((candidate) => analysis(candidate.id)),
    scores: [
      score(1, 'verified-source-image-2', 0.72), score(2, 'verified-source-image-2', 0.7), score(3, 'verified-source-image-2', 0.69),
      score(2, 'visual-search-image-4', 0.6), score(3, 'visual-search-image-4', 0.62),
    ],
    gateResults: [1, 2, 3].flatMap((position) => candidates.map((candidate) => gate(position, candidate.id))),
  }

  it('one photo grounds one story slide, never two', () => {
    // Slides 2 and 3 paint story pictures; both scored the landmark best.
    const refs = selectContentReferenceUrls({ match, candidates, slides: new Set([2, 3]) })
    expect(refs.get(2)).toEqual([candidates[0].imageUrl])
    expect(refs.get(3)).toEqual([candidates[1].imageUrl])
  })

  it('the photo on the cover is excluded, and the one other photo grounds one slide only', () => {
    const sameAs = new Map(candidates.map((candidate) => [candidate.id, candidate.id]))
    const refs = selectContentReferenceUrls({ match, candidates, exclude: new Set(['verified-source-image-2']), sameAs, slides: new Set([2, 3]) })
    expect([...refs.values()].flat()).not.toContain(candidates[0].imageUrl)
    // The skyline goes to the slide it scored best on; slide 2 is painted from its own copy.
    expect(refs.get(3)).toEqual([candidates[1].imageUrl])
    expect(refs.get(2)).toBeUndefined()
  })
})

describe('ENG-2444 review — the Google fates count a photo placed only where its slide\'s photo resolved', () => {
  it('leaves out an assignment whose slide has no real asset', () => {
    const placed = placedPhotosForFates(
      [{ candidateId: 'google-2-1', slidePosition: 2 }, { candidateId: 'google-3-1', slidePosition: 3 }],
      new Map([[2, {}]]),
    )
    expect([...placed]).toEqual([['google-2-1', 2]])
  })
})
