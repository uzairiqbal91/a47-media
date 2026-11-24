/**
 * ENG-2233 (Andre, 22 Nov) — what a PHOTOGRAPHIC-style AI picture shows on a slide no real photo covered, in
 * one place for every prompt that paints or repaints one.
 *
 * Until now the painter was told to draw "an object, a material, a texture… that stands for the VISIBLE COPY"
 * with "no places" and no "product, device or branded object", so 12% of production slides (week to 21 Nov)
 * showed a generic prop: a fabric swatch for "the XT-6's mesh upper", a chrome mirror for "the BMW M 1000 RR",
 * a worn leather patch for "Etihad's older cabins". Andre's decision: the picture shows the real thing the
 * slide's words name, in a photographic style: the named product, vehicle, object, building, place, interior
 * or scene, its own real logo or name included (the 3 Oct "no buildings or real places" rule is retired for
 * these pictures). Still never people, never invented writing. A review note says the picture is AI-made.
 */

/** The subject, as one phrase: what the VISIBLE COPY names, as it really looks. */
export const NO_PHOTO_STORY_SUBJECT = 'the real thing the VISIBLE COPY names: the named product, vehicle, object, building, place, interior or scene it is about, shown as it really looks (its own real logo, badge or name may appear on it). Only when the copy names nothing that can be pictured (a figure, a percentage, a rule) is it an object or close-up that fits what the copy says'

/** No people of any kind. */
export const NO_PHOTO_NO_PEOPLE = 'NO PEOPLE AT ALL: no person, face, hand, body, silhouette, crowd or figure, not even anonymous, at a distance or seen from behind.'

/** No invented writing; the subject's own mark is allowed. */
export const NO_PHOTO_NO_INVENTED_WRITING = 'NO INVENTED WRITING: no headlines, captions, signs with words, labels, documents or screens showing words or numbers. The only lettering allowed is the subject\'s own real logo, badge or name, where it really is on it.'

/** The short form, for a list of what a repainted slide may show instead. */
export const NO_PHOTO_STORY_SUBJECT_SHORT = 'another view of the named product, vehicle, object, building, place or scene its words are about (a detail, a part, its interior or another angle), or another named thing its words mention (no people, no invented writing)'

/**
 * ENG-2241 — a subject that is mostly words, figures or a screen ("calendar showing dates"): it paints words the
 * slide does not have, so it is planned again, and never given to a redraw.
 */
export function subjectIsWriting(subject: string): boolean {
  return /\b(?:calendars?|charts?|graphs?|checklists?|screens?|screenshots?|interfaces?|webpages?|websites?|profile pages?|posters?|signs?|signage)\b/i.test(subject)
}

/**
 * ENG-2241 review — a subject that puts people in the picture: never planned, and never given to a redraw of a slide
 * whose picture may show none (the photographic register, or the figure ban on a slide naming a real person).
 */
export function subjectShowsPeople(subject: string): boolean {
  return /\b(?:people|persons?|m[ae]n|wom[ae]n|child(?:ren)?|kids?|boys?|girls?|crowds?|famil(?:y|ies)|couples?|hands?|fingers?|feet|faces?|figures?|silhouettes?|portraits?|players?|workers?|athletes?|runners?|customers?|shoppers?|engineers?|technicians?|doctors?|officers?|students?|farmers?|chefs?|executives?|officials?)\b/i
    // "hand-drawn", "a clock face" and "a worker's helmet" put no one in the picture.
    .test(subject.replace(/\b(?:hand[- ]?(?:drawn|made|crafted|painted|held|woven|stitched|rolled|poured)|(?:clock|watch|rock|cliff|building) faces?|(?:second|minute|hour) hands?|\p{L}+['’]s?(?=\s+\p{L}))/giu, ' '))
}

/**
 * A review note, never a hold: a photographic-style AI picture shows a real-looking named place or a thing's own
 * mark, so a reviewer knows it is not a real photo of it ("AI picture of a named product or place").
 */
export const AI_PICTURE_NAMED_SUBJECT_CODE = 'ai_picture_named_subject'

/**
 * ENG-2233 PR B (Andre, 22 Nov: a sketch of the real person is "allowed when asked") — a review note, never a
 * hold: the operator asked for the real people to be drawn (`photo_policy: illustrations_with_people`) and this
 * slide's picture may show the person its words name, as a hand-drawn sketch. A photo-like result is still held
 * by the paint checks.
 */
export const REQUESTED_PERSON_SKETCH_CODE = 'requested_person_sketch'

/**
 * ENG-2233 PR B — the last word on a slide carrying a requested sketch of a real person as CONTENT. Staging 22 Nov
 * (Design 8, a photo-led set): without it the painter repainted the sketch in STYLE's photographic treatment, and
 * Jensen Huang came out a near-realistic painted portrait.
 */
export const PERSON_SKETCH_KEEP_DRAWN_CLOSING_NOTE = 'THE PICTURE STAYS A HAND-DRAWN SKETCH: the CONTENT picture is a drawing of a real person, made as the editor asked. Keep it a drawing, with its visible pencil, ink or brush lines and simplified shading, whatever treatment STYLE or its description names: never a photograph, a photorealistic render or a realistic painted portrait. Keep everything else from STYLE: palette, typography, layout and composition.'

/** ENG-2233 PR B — how a real person is drawn when the operator asked for it. */
export const PERSON_SKETCH_RULE = 'THE REAL PERSON, AS A SKETCH (the editor asked for it): this picture may show the real person the slide names, drawn as a clearly hand-drawn sketch or illustration (visible pencil, ink or brush lines and simplified shading), never photoreal and never a likeness that could pass for a photograph. A neutral, respectful portrait or pose: no caricature, and no actions, props, places or company the story does not state.'

/**
 * ENG-2231 (Andre, 22 Nov) — a slide whose words, or an editor's picture note, name a real person, with no real
 * photo of them found: the picture shows THAT person, as close to how they really look as the model can. In a
 * photographic deck it is photo-real; in a drawn deck it is drawn in the deck's style. Either way the slide carries a
 * small "AI-generated image" label (the image providers' policies ask for disclosure) and this code, which HOLDS the piece for a person before any unattended publish (`publish-headless.ts`), and
 * the caption says "Some images are AI-generated.".
 */
export const AI_PERSON_LIKENESS_CODE = 'ai_person_likeness'
/** ENG-2231 review — the slide's picture note names someone the classifier could not place: banned from the picture, held. */
export const PICTURE_NOTE_PERSON_UNCONFIRMED_CODE = 'picture_note_person_unconfirmed'
/** ENG-2231 — a likeness slide whose small "AI-generated image" label could not be stamped. */
export const AI_IMAGE_LABEL_FAILED_CODE = 'ai_image_label_failed'
/**
 * ENG-2231 (staging 22 Nov, Graphic 32673d06) — the brief names someone, nothing decided a likeness, a ban or a hold,
 * and the painted picture shows a person (or could not be checked): held, so a real person never ships unlabelled
 * and unheld because a decision upstream went missing.
 */
export const PICTURE_PERSON_UNDECIDED_CODE = 'picture_person_undecided'
/**
 * ENG-2231 PR B — a review NOTE, never a hold: every image model refused to make the person (or the second had no
 * time), so the slide shows no person and no longer carries `ai_person_likeness`.
 */
export const AI_PERSON_LIKENESS_REFUSED_CODE = 'ai_person_likeness_refused'

/** ENG-2231 — how the likeness is made: photo-real on a photographic deck, drawn on a drawn one. */
export type PersonLikenessDepiction = 'photo_real' | 'drawn'

/** ENG-2231 — the people a likeness shows, as one phrase ("Mattar Al Tayer", "A and B"). */
export function personLikenessNames(names: readonly string[]): string {
  const list = [...new Set(names.map((name) => name.trim()).filter(Boolean))]
  if (list.length <= 1) return list[0] ?? 'the person the slide names'
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

/**
 * ENG-2231 — what a likeness picture may show, said the same in the story-picture prompt and the painter's. The
 * limits are the sketch rule's: a neutral, respectful portrait, nothing the story does not state.
 */
/**
 * ENG-2231 (staging 22 Nov: "Mattar Al Tayer" and "Al Tayer" painted as two different men) — how many people the
 * picture shows, said outright: exactly one per distinct name, never a second or a duplicate of one of them.
 */
export function personLikenessCountLine(names: readonly string[]): string {
  const list = [...new Set(names.map((name) => name.trim()).filter(Boolean))]
  if (list.length <= 1) return `Exactly ONE person: ${list[0] ?? 'the person the slide names'}, shown once. Never a second person, a twin, or two versions of them.`
  return `Exactly ${list.length} people, one each: ${personLikenessNames(list)}. Each appears once; no extra person and no duplicate of any of them.`
}

export function personLikenessRule(names: readonly string[], depiction: PersonLikenessDepiction): string {
  const who = personLikenessNames(names)
  const look = depiction === 'photo_real'
    ? `photo-real, as close to how ${who} really looks as you can: their real face, build, age and usual style of dress`
    : `drawn in this carousel's own illustration style, recognisably ${who}, never photoreal`
  return `THE REAL PERSON (no real photo of them was found, and the slide or an editor asked for them): this picture shows ${who}, ${look}. ${personLikenessCountLine(names)} A neutral, respectful portrait or head-and-shoulders view: no caricature, and no actions, props, places or company the story does not state. No invented writing.`
}

/**
 * ENG-2231 — the painter's last word on a slide showing a real person's likeness: the person stays in the picture,
 * as the rule above says, whatever the no-person lines earlier in the prompt or STYLE's description say.
 */
export function personLikenessClosingNote(names: readonly string[], depiction: PersonLikenessDepiction, fromContent: boolean): string {
  const who = personLikenessNames(names)
  const source = fromContent
    ? `The CONTENT picture shows ${who}: keep them as it shows them`
    : `Where STYLE shows a picture, this slide's picture shows ${who}`
  const look = depiction === 'photo_real'
    ? 'photo-real, as close to how they really look as you can'
    : 'drawn in this carousel\'s illustration style, never photoreal'
  return `THE PICTURE SHOWS ${who.toUpperCase()}: ${source}, ${look}. ${personLikenessCountLine(names)} This overrides any earlier line that says no people or no identifiable person for this picture. A neutral, respectful portrait: no caricature, no actions, props or places the story does not state, no invented writing. Keep this slide's words, typefaces and layout as STYLE sets them.`
}
