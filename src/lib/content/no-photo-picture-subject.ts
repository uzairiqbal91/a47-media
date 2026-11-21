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
 * A review note, never a hold: a photographic-style AI picture shows a real-looking named place or a thing's own
 * mark, so a reviewer knows it is not a real photo of it ("AI picture of a named product or place").
 */
export const AI_PICTURE_NAMED_SUBJECT_CODE = 'ai_picture_named_subject'
