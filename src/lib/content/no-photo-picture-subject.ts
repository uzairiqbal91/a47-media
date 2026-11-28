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
 *
 * ENG-2431 (Andre, 27 Nov) — except a real venue or landmark (Anfield, Zayed Sports City Stadium, Burj Khalifa): a
 * photo-style AI picture of one reads as a real photo of it, so a slide naming one is drawn (`landmarksNamedIn`,
 * `noPhotoPictureRegister`), its real crest or logo allowed. Cities and countries keep the photo-style picture.
 */
import { NAMED_PERSON_PAGE_PORTRAIT, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME } from '@/lib/content/carousel-subject-requirement'

/** The subject, as one phrase: what the VISIBLE COPY names, as it really looks. */
export const NO_PHOTO_STORY_SUBJECT = 'the real thing the VISIBLE COPY names: the named product, vehicle, object, building, place, interior or scene it is about, shown as it really looks (its own real logo, badge or name may appear on it). Only when the copy names nothing that can be pictured (a figure, a percentage, a rule) is it an object or close-up that fits what the copy says'

/** No people of any kind. */
export const NO_PHOTO_NO_PEOPLE = 'NO PEOPLE AT ALL: no person, face, hand, body, silhouette, crowd or figure, not even anonymous, at a distance or seen from behind.'

/**
 * ENG-2346 (Andre, 25 Nov) — AI never makes the cover, sleeve or poster of a real work: it has not seen the real one, so
 * a reader takes a fake for it (production 6292ec2a slide 2: a made-up "Disco Jazz" sleeve stood in for Rupa Biswas
 * Sen's real one). Covers of WORKS only: a product, a vehicle or a building keeps its own real logo or name (ENG-2233).
 */
export const NO_MADE_UP_ARTWORK = 'NO MADE-UP COVERS: when the words name a work (an album, song, book, film, show, game, magazine issue or painting, or a real, named mural or street artwork), never paint it, a copy of it, or its cover, sleeve, case or poster: you have not seen the real one, so it would be a fake. Show something plain of its kind or of its story instead: a record with no sleeve, a closed book with nothing on it, empty cinema seats, a games console, for a mural the street, the wall or the tools, or a place or an object the words name.'

/** ENG-2346 — the same, in a few words: in a closing note, and beside a person's likeness (which shows nothing instead). */
export const NO_MADE_UP_ARTWORK_SHORT = 'no made-up cover, sleeve or poster of an album, book, film, game or magazine, nor a real, named mural'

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

/** A cover named outright. What a subject MEANS is the planner's to say (`copy_of`); this is the belt beside it. */
const NAMED_COVER = /\b(?:albums?|records?|lps?|books?|novels?|magazines?|comics?|(?:video ?)?games?|dvds?|blu-?rays?)(?:['’]s?)?\s+(?:front\s+)?(?:covers?|sleeves?|jackets?)\b|\b(?:front\s+)?(?:covers?|sleeves?|jackets?|front)\s+of\s+(?:\p{L}+['’]?s?\s+){0,3}(?:album|record|lp|book|novel|magazine|comic|game|dvd)\b|\b(?:cover|album|key) art(?:work)?\b/giu
/** A cover with nothing on it, said right before it, stands for no real one. */
const PLAIN_COVER = /\b(?:blank|plain|unmarked|unprinted)\s+(?:(?:album|record|lp|book|novel|magazine)\s+)?(?:covers?|sleeves?|jackets?)\b/giu

/** A thing that is a copy of a work, or part of one: with none of them a title is the real thing's own name ("the Titanic wreck"). */
const COPY_NOUN = String.raw`(?:albums?|records?|vinyls?|lps?|cds?|cassettes?|discs?|dvds?|blu-?rays?|books?|novels?|paperbacks?|hardbacks?|hardcovers?|editions?|cop(?:y|ies)|issues?|magazines?|comics?|covers?|sleeves?|gatefolds?|jackets?|(?<!\b(?:display|glass|show|trophy)\s)cases?|(?<!\b(?:theatre|theater|royal|private)\s)box(?:es)?(?!\s+(?:seats?|office))|cartridges?|posters?|paintings?|canvas(?:es)?|prints?|artworks?|street art|murals?|fresco(?:e?s)?|mosaics?|graffiti|stencils?)`
const COPY_OF_A_WORK = new RegExp(`\\b${COPY_NOUN}\\b`, 'iu')
/** Said of the thing itself, nothing between but what it is made of: "plain black vinyl record", "blank blue plastic case". */
const PLAIN_COPY = new RegExp(`\\b(?:plain|blank|unmarked|unprinted)\\s+(?:(?!(?:with|and|on|of|the|an?|in|by|beside|near|behind|under|over|next)\\b)[\\p{L}-]+\\s+){0,3}?(?:${COPY_NOUN}\\s*)+`, 'giu')
/** "a vinyl record without a sleeve", "a record with no cover": bare, so a copy of nothing. */
const BARE_COPY = new RegExp(`(?:\\b${COPY_NOUN}\\s+)+(?:(?:resting|lying|sitting|playing|spinning|on|a|the|\\p{L}+)\\s+){0,5}?(?:without|with no)\\s+(?:an?\\s+|any\\s+|its\\s+)?(?:sleeves?|covers?|jackets?|cases?|labels?|print)\\b`, 'giu')

/** The subject shows a copy of some work: a book, a record, a case. A plain one, or one with no sleeve, is a copy of nothing. */
export function showsCopyOfAWork(subject: string): boolean {
  return COPY_OF_A_WORK.test(subject.replace(BARE_COPY, ' ').replace(PLAIN_COPY, ' '))
}

/**
 * ENG-2346 — a subject that names a work's cover outright ("The 1982 Disco Jazz album cover by Rupa Biswas Sen", the
 * repeat check's own words), or a copy of one of the story's `works` by its title ("the Disco Jazz record", "the Vogue
 * September issue"): painted, it would be a fake of the real one, so it is planned again, and never given to a redraw.
 */
export function subjectIsMadeUpArtwork(subject: string, works: readonly string[] = []): boolean {
  return (subject.replace(PLAIN_COVER, ' ').match(NAMED_COVER)?.length ?? 0) > 0 || (COPY_OF_A_WORK.test(subject) && works.some((title) => namesTitle(subject, title)))
}

/** Chinese, Japanese and Thai are written without spaces: a title there is found as written, marks or none. */
const WRITTEN_WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u

const titleWords = (value: string): string[] => value.match(/[\p{L}\p{N}]+/gu) ?? []

/** The title's words stand together in the subject, written as a title is: "a sand dune" does not name "Dune". */
function namesTitle(subject: string, title: string): boolean {
  if (WRITTEN_WITHOUT_SPACES.test(title)) return subject.includes(title)
  const wanted = titleWords(title)
  const words = titleWords(subject)
  if (wanted.join('').length < 3) return false
  return words.some((_, at) => wanted.every((word, index) => words[at + index]?.toLowerCase() === word.toLowerCase())
    && (wanted.length > 1 || /^(?:\p{Lu}|\p{N})/u.test(words[at]) || !/^\p{Lu}/u.test(wanted[0])))
}

/** The works the slides really name: a title the planner listed that stands in the deck's own words. */
export function worksNamedIn(titles: readonly string[], texts: readonly string[]): string[] {
  const deck = ` ${texts.flatMap(titleWords).join(' ').toLowerCase()} `
  return [...new Set(titles.map((title) => title.trim().replace(/^[《「『“"']+|[》」』”"']+$/gu, ''))
    .filter((title) => title && (WRITTEN_WITHOUT_SPACES.test(title) ? texts.some((text) => text.includes(title)) : deck.includes(` ${titleWords(title).join(' ').toLowerCase()} `))))]
}

/** The work a subject would be a copy of, as a model answered: undefined for nothing, however it says nothing. */
export function copiedWork(answer: unknown): string | undefined {
  const work = typeof answer === 'string' ? answer.trim().replace(/^["'“]+|["'”.]+$/gu, '').trim() : ''
  return /[\p{L}\p{N}]/u.test(work) && !/^(?:none|no|nil|null|n\/?a|not applicable|false|undefined|unknown|nothing|empty|unnamed|untitled|generic|tiada|无|無)$/iu.test(work) ? work : undefined
}

/** Nouns that are people, as the thing a phrase is about ("a nurse", "anonymous hands"). */
const PEOPLE_NOUNS = new Set(`people person persons man men woman women child children kid kids baby babies toddler toddlers boy boys girl girls teen teens teenager teenagers adult adults
crowd crowds audience audiences spectator spectators passenger passengers commuter commuters pedestrian pedestrians tourist tourists visitor visitors shopper shoppers customer customers diner diners guest guests
hand hands finger fingers fingertip fingertips foot feet face faces selfie selfies
worker workers employee employees colleague colleagues staff boss manager managers executive executives ceo official officials officer officers minister ministers president presidents politician politicians mayor governor judge judges lawyer lawyers
pilot pilots captain captains sailor sailors soldier soldiers police policeman policewoman firefighter firefighters nurse nurses doctor doctors surgeon surgeons dentist dentists patient patients paramedic paramedics pharmacist pharmacists
teacher teachers student students pupil pupils professor scientist scientists researcher researchers engineer engineers technician technicians mechanic mechanics electrician electricians plumber plumbers carpenter carpenters builder builders architect architects
farmer farmers fisherman fishermen gardener gardeners chef chefs waiter waiters waitress waitresses barista baristas bartender bartenders butcher baker tailor tailors weaver weavers potter artisan artisans craftsman craftsmen
athlete athletes footballer footballers cyclist cyclists swimmer swimmers jogger joggers hiker hikers climber climbers golfer golfers goalkeeper referee dancer dancers singer singers musician musicians actor actors actress artist artists painter photographer photographers
journalist journalists reporter reporters presenter presenters influencer influencers speaker speakers founder founders entrepreneur investor investors trader traders banker bankers cashier cashiers shopkeeper vendor vendors salesperson accountant accountants analyst analysts operator operators driver drivers courier couriers guard guards resident residents family families couple couples bride groom mother father parent parents grandmother grandfather king queen prince princess celebrity celebrities`.split(/\s+/))
/** Nouns that may be people or a thing ("a table runner", "trainers", "a robot arm"). */
const MAYBE_PEOPLE_NOUNS = new Set('figure figures model models team teams player players runner runners fan fans server servers host coach star guide trainer trainers cook head heads body bodies arm arms leg legs eye eyes silhouette silhouettes portrait portraits family families couple couples speaker speakers driver drivers operator baker butcher tailor potter judge captain king queen'.split(' '))
/** A thing whose name ends on such a noun. */
const THING_COMPOUNDS = /\b(?:(?:watch|clock|second|minute|hour)[- ]hands?|(?:watch|clock|rock|cliff|building|card|coin|mountain)[- ]faces?|(?:record|music|media|dvd|cd|vinyl|video|cassette|mp3|disc|blu-ray)[- ]players?|(?:golf|screw|disk|flash|hard|graphics)[- ]?drivers?|(?:table|carpet|rug|hallway|stair)[- ]runners?|(?:audio|loud|bluetooth|stereo|bookshelf|smart|wireless|portable|concert|tower)[- ]?speakers?|(?:shower|sprinkler|arrow|bed|toothbrush|pump)[- ]?heads?|(?:robot|robotic|crane|chair|sofa|tone)[- ]arms?|(?:chair|table|desk|trouser|pant|piano|tripod)[- ]legs?|(?:car|camera|guitar|bottle|watch)[- ]bod(?:y|ies)|(?:scale|architectural|house|building|train|aircraft|car|ship|data)[- ]models?|(?:ceiling|desk|electric|extractor|exhaust|cooling)[- ]fans?|(?:web|data|rack|network|file)[- ]servers?|(?:running|walking|cross|white|leather|retro)[- ]trainers?)\b/giu
/** A gerund that names a kind of product ("women running shoes"), not what someone is doing. */
const PRODUCT_GERUND = 'running|hiking|walking|training|cycling|climbing|swimming|riding|fishing|cooking|racing|driving|sleeping|dining|living|washing|shopping|sewing|knitting|drinking|brewing|baking|writing|working|building|ceiling|railing|clothing|packaging|painting|string|ring|spring|king|wedding|evening|morning|clothing'

const phrasesOf = (subject: string): string[][] => subject.toLowerCase()
  .replace(/\bhand[- ]?(?:drawn|made|crafted|painted|held|woven|stitched|rolled|poured|built|cut|finished)\b/g, ' ')
  .replace(THING_COMPOUNDS, ' thing ')
  // "a worker's helmet" is a helmet; "a woman's face" is a face.
  .replace(/\p{L}+['’]s?(?=\s+\p{L})/gu, ' ')
  .split(new RegExp(`[,;:()—–]|\\b(?:on|in|at|of|with|by|beside|behind|near|over|under|above|below|from|to|into|onto|inside|outside|against|across|through|around|between|among|for|and|or|while|as|who|that|which|where|is|are)\\b|\\b(?!(?:${PRODUCT_GERUND})\\b)\\p{L}+ing\\b`, 'u'))
  .map((phrase) => (phrase.match(/[\p{L}\p{N}-]+/gu) ?? []))
  // What the phrase is about: its last word, past what is said of it ("a man seated alone").
  .map((words) => {
    const said = /(?:ed|ing|ly)$|^(?:alone|together|outdoors|indoors|asleep|seen|shown|worn|held)$/
    let end = words.length
    while (end > 1 && said.test(words[end - 1]) && !PEOPLE_NOUNS.has(words[end - 1]) && !MAYBE_PEOPLE_NOUNS.has(words[end - 1])) end -= 1
    return words.slice(0, end)
  })
  .filter((words) => words.length > 0)

/**
 * ENG-2241 review — does a subject put people in the picture? `yes` when a phrase of it is ABOUT a person or a body
 * part ("a nurse at a desk", "shoe on a foot") or one of the story's own people ("Jensen Huang on stage"); `maybe`
 * when the word may be either, or the name may be a person's. A person's word inside a thing's name ("face cream",
 * "record player", "family SUV", "a runner's shoe print") is the thing: `no`.
 */
export function subjectShowsPeople(subject: string, names: { people?: readonly string[]; maybe?: readonly string[] } = {}): 'yes' | 'maybe' | 'no' {
  const phrases = phrasesOf(subject)
  const endsOn = (words: string[], name: string) => {
    const parts = name.toLowerCase().match(/[\p{L}\p{N}-]+/gu) ?? []
    const tail = words.join(' ')
    const full = parts.join(' ')
    return parts.length > 0 && (tail === full || tail.endsWith(` ${full}`) || (parts.length > 1 && parts.at(-1)!.length >= 4 && words.at(-1) === parts.at(-1)))
  }
  // A likeness of someone that is itself a thing.
  const effigy = /\b(?:statues?|sculptures?|busts?|mannequins?|figurines?|dolls?|murals?|paintings?)\b/i.test(subject)
  let verdict: 'yes' | 'maybe' | 'no' = 'no'
  for (const words of phrases) {
    const head = words.at(-1)!
    if (names.people?.some((name) => endsOn(words, name)) || (PEOPLE_NOUNS.has(head) && !MAYBE_PEOPLE_NOUNS.has(head))) {
      if (!effigy) return 'yes'
      verdict = 'maybe'
    } else if (MAYBE_PEOPLE_NOUNS.has(head) || names.maybe?.some((name) => endsOn(words, name))) verdict = 'maybe'
  }
  return verdict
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
/**
 * ENG-2446 (Andre, 27 Nov: "No approval step, because it's clearly a drawing") — a likeness DRAWN in a drawn set from a
 * real photo of the person, that shipped as a drawing: labelled and captioned as AI-made, credited to the photo's
 * outlet, never held. Not in {@link PERSON_CHECK_CODES}. A photo-real likeness, or one drawn without the photo, keeps
 * {@link AI_PERSON_LIKENESS_CODE} and its hold.
 */
export const PERSON_DRAWN_FROM_PHOTO_CODE = 'person_drawn_from_photo'
/**
 * ENG-2385 — the codes that say WHO a slide's picture shows, where only a person can check it: an AI likeness, a
 * portrait on an event slide, (ENG-2402) a photo its page names only by a short form of the person's name, and (ENG-2444) a
 * portrait on a slide naming no event that only its own page names. Every path that could post or approve a piece with no person looking, and every path that
 * rewrites a slide's codes, reads this list, so the two never drift.
 */
export const PERSON_CHECK_CODES: readonly string[] = [AI_PERSON_LIKENESS_CODE, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, NAMED_PERSON_PAGE_PORTRAIT]
/** What a slide holding each {@link PERSON_CHECK_CODES} code shows, completing "This post shows …" (one wording everywhere). */
export const PERSON_CHECK_SHOWS: Readonly<Record<string, string>> = {
  [AI_PERSON_LIKENESS_CODE]: 'an AI-made image of a real person',
  [NAMED_PERSON_PORTRAIT]: 'a portrait of a person, not a photo of the event',
  [PERSON_NAMED_BY_SHORT_NAME]: 'a photo found under a shorter form of the person\'s name',
  [NAMED_PERSON_PAGE_PORTRAIT]: 'a portrait found by its page\'s caption, not confirmed from the photo itself',
}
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
  return `THE REAL PERSON (no real photo of them was found, and the slide or an editor asked for them): this picture shows ${who}, ${look}. ${personLikenessCountLine(names)} A neutral, respectful portrait or head-and-shoulders view: no caricature, and no actions, props, places or company the story does not state. No invented writing. The person themself, never a picture of them on a record sleeve, a book or magazine cover or a poster: ${NO_MADE_UP_ARTWORK_SHORT}.`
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
  return `THE PICTURE SHOWS ${who.toUpperCase()}: ${source}, ${look}. ${personLikenessCountLine(names)} This overrides any earlier line that says no people or no identifiable person for this picture. A neutral, respectful portrait: no caricature, no actions, props or places the story does not state, no invented writing, ${NO_MADE_UP_ARTWORK_SHORT}. Keep this slide's words, typefaces and layout as STYLE sets them.`
}
